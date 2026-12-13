'use strict';

const os = require('node:os');
const db = require('./db');
const emojiCache = require('./emoji-cache');
const aiLib = require('./ai');
const searchLib = require('./search');

/**
 * Read-only ops console for the AI.
 *
 * Deliberately NOT a shell: no child_process, no fs writes, no eval. The model can look at
 * the bot's own state and answer questions about it, but a compromised prompt can never
 * execute code — a Discord bot holding a token is the juiciest RCE target there is.
 */

const TTL = 5000;
const cache = new Map();

function memo(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const value = fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

function memory() {
  const used = process.memoryUsage();
  return {
    rssMB: Math.round(used.rss / 1048576),
    heapMB: Math.round(used.heapUsed / 1048576),
    systemFreeGB: Math.round((os.freemem() / 1073741824) * 10) / 10,
    systemTotalGB: Math.round((os.totalmem() / 1073741824) * 10) / 10,
  };
}

function diagnostics(client) {
  const commands = client.commands ? client.commands.size : 0;
  const slash = client.commands ? [...client.commands.values()].filter((c) => c.slashEnabled !== false).length : 0;
  return {
    bot: client.user ? `${client.user.tag}` : 'not logged in',
    uptime: `${Math.floor((client.uptime || 0) / 60000)} min`,
    guilds: client.guilds?.cache?.size ?? 0,
    pingMs: client.ws ? Math.round(client.ws.ping) : null,
    commands: { total: commands, slash, prefixOnly: Math.max(0, commands - slash) },
    storage: db.kind,
    emojiUploaded: emojiCache.count(),
    ai: { configured: aiLib.configured(), provider: aiLib.config().provider, model: aiLib.config().model },
    search: { provider: searchLib.provider() },
    memory: memory(),
    node: process.version.replace(/^v/, ''),
    env: {
      // presence only — values are never read out
      DISCORD_TOKEN: Boolean(process.env.DISCORD_TOKEN),
      CLIENT_ID: Boolean(process.env.CLIENT_ID),
      GUILD_ID: Boolean(process.env.GUILD_ID),
      AI_API_KEY: Boolean(process.env.AI_API_KEY),
      DATABASE_PATH: Boolean(process.env.DATABASE_PATH),
      PREFIX: process.env.PREFIX || '!',
    },
  };
}

function guildInfo(guild) {
  if (!guild) return { error: 'no guild' };
  return {
    name: guild.name,
    id: guild.id,
    members: guild.memberCount,
    ownerId: guild.ownerId,
    created: new Date(guild.createdTimestamp).toISOString().slice(0, 10),
    channels: guild.channels.cache.size,
    roles: guild.roles.cache.size,
    boosts: guild.premiumSubscriptionCount ?? 0,
    features: (guild.features || []).slice(0, 5),
  };
}

function roles(guild, limit = 20) {
  if (!guild) return [];
  return [...guild.roles.cache.values()]
    .sort((a, b) => b.position - a.position)
    .slice(0, limit)
    .map((role) => ({ name: role.name, id: role.id, members: role.members?.size ?? null, position: role.position }));
}

function channels(guild, limit = 25) {
  if (!guild) return [];
  return [...guild.channels.cache.values()]
    .slice(0, limit)
    .map((channel) => ({ name: channel.name, id: channel.id, type: channel.type }));
}

function cases(guild, limit = 5) {
  if (!guild) return [];
  return db.listActions(guild.id, limit).map((entry) => ({
    action: entry.action,
    userId: entry.user_id,
    moderator: entry.moderator_id,
    reason: String(entry.reason || '').slice(0, 80),
    at: new Date(entry.created_at).toISOString().slice(0, 16),
  }));
}

function memberInfo(client, guild, id) {
  const user = client.users.cache.get(id);
  const member = guild?.members.cache.get(id);
  if (!user && !member) return { error: 'not found in cache' };
  const target = user || member.user;
  return {
    tag: target.tag || target.username,
    id: target.id,
    bot: target.bot,
    created: new Date(target.createdTimestamp).toISOString().slice(0, 10),
    joined: member?.joinedTimestamp ? new Date(member.joinedTimestamp).toISOString().slice(0, 10) : null,
    roles: member ? member.roles.cache.filter((r) => r.id !== guild.id).size : null,
    moderatable: member?.moderatable ?? null,
  };
}

/** Tools the model may ask for by name (read-only). */
const TOOL_NAMES = ['http_get', 'dns', 'github', 'diagnostics', 'guild', 'roles', 'channels', 'cases', 'emojis'];

/** Which tool a plain-language question is asking for. */
function detectTool(text) {
  const t = String(text || '').toLowerCase();
  // Member/user questions must not be swallowed by broad words like "status" or "server".
  if (/\b(member|members|user|users)\b/.test(t) && !/\b(member count|user count|how many|kitne log|kitne members|total members)\b/.test(t)) return null;
  if (/\b(diagnostic|status|health|memory|ram|uptime|ping|setup|config|env)\b/.test(t)) return 'diagnostics';
  if (/\b(kitne log|kitne members|user count|member count|how many members|total members|server|guild)\b/.test(t)) return 'guild';
  if (/\b(role|roles)\b/.test(t)) return 'roles';
  if (/\b(channel|channels)\b/.test(t)) return 'channels';
  if (/\b(case|cases|warn history|mod history)\b/.test(t)) return 'cases';
  if (/\b(emoji|emojis)\b/.test(t)) return 'emojis';
  if (/\b(fetch|curl|url|page|website|http)\b/.test(t)) return 'http_get';
  if (/\b(dns|resolve|ip address|nameserver)\b/.test(t)) return 'dns';
  if (/\b(github|repo|repository|stars?)\b/.test(t)) return 'github';
  return null;
}

/** Extract the argument a tool needs (URL, host or owner/repo) from the prompt. */
function extractArg(text) {
  const value = String(text || '');
  const url = value.match(/https?:\/\/\S+/i);
  if (url) return url[0].replace(/[),.]+$/, '');
  const repo = value.match(/\b([\w.-]+\/[\w.-]+)\b/);
  if (repo && !repo[1].includes('://')) return repo[1];
  const host = value.match(/\b((?:[a-z0-9-]+\.)+[a-z]{2,24})\b/i);
  return host ? host[1] : null;
}

/** Run a tool and return a compact text block for the model. */
function run(tool, { client, guild, memberId } = {}) {
  switch (tool) {
    case 'diagnostics':
      return JSON.stringify(diagnostics(client), null, 1);
    case 'guild':
      return JSON.stringify(guildInfo(guild), null, 1);
    case 'roles':
      return JSON.stringify(roles(guild), null, 1);
    case 'channels':
      return JSON.stringify(channels(guild), null, 1);
    case 'cases':
      return JSON.stringify(cases(guild), null, 1);
    case 'emojis':
      return JSON.stringify({ uploaded: emojiCache.count(), sample: Object.keys(emojiCache.all()).slice(0, 10) }, null, 1);
    case 'member':
      return JSON.stringify(memberInfo(client, guild, memberId), null, 1);
    default:
      return null;
  }
}

function reset() {
  cache.clear();
}

module.exports = {
  TOOL_NAMES,
  extractArg,
  diagnostics,
  guildInfo,
  roles,
  channels,
  cases,
  memberInfo,
  detectTool,
  run,
  reset,
  memo,
};
