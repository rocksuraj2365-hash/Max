'use strict';

const db = require('./db');

/**
 * Custom commands created by server managers *through the AI*, stored per guild.
 *
 * Safety model — this is the whole point:
 *  - only actions in SAFE_ACTIONS can be created; there is no eval, no shell, no file access
 *  - destructive intents are refused outright (ban/kick/purge/lockdown/role or channel edits)
 *  - names must be new, lowercase, 2-20 chars, and cannot shadow a built-in command
 *  - 50 commands per guild, template length 4..500, every creation is recorded as a mod action
 */

const MAX_PER_GUILD = 50;
const NAME_RE = /^[a-z0-9_-]{2,20}$/;
const TEMPLATE_MAX = 500;

const SAFE_ACTIONS = Object.freeze({
  say: 'Send a fixed message',
  serverinfo: 'Show server statistics',
  userinfo: 'Show a member profile (id, joined, roles)',
  avatar: 'Show a member avatar',
  ai: 'Answer using the AI model',
  search: 'Search the web and summarise',
  ping: 'Show gateway latency',
  poll: 'Post a simple yes/no prompt',
});

const BLOCKED = [
  'ban', 'kick', 'purge', 'clear', 'delete', 'remove', 'wipe', 'nuke', 'raid', 'lockdown', 'lock',
  'mute', 'timeout', 'warn', 'role', 'permission', 'admin', 'eval', 'exec', 'shell', 'spawn',
  'token', 'webhook create', 'mass', 'unban', 'slowmode', 'shutdown', 'restart',
];

const key = (guildId) => `custom.${guildId}`;

function list(guildId) {
  const raw = db.getConfig(guildId, key(guildId), []);
  return Array.isArray(raw) ? raw.filter((entry) => entry && entry.name && SAFE_ACTIONS[entry.action]) : [];
}

function find(guildId, name) {
  return list(guildId).find((entry) => entry.name === String(name).toLowerCase()) || null;
}

/** Words in a request that would make it destructive. */
function blockedReason(text) {
  const value = String(text || '').toLowerCase();
  const hit = BLOCKED.find((word) => new RegExp(`(^|[^a-z])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(value));
  return hit ? `“${hit}” destructive hai — custom command se moderation action allow nahi hai.` : null;
}

function validate({ guildId, name, action, template, description, commands = null }) {
  const cleanName = String(name || '').toLowerCase().trim();
  if (!NAME_RE.test(cleanName)) return { ok: false, reason: 'Naam 2-20 chars, sirf a-z 0-9 _ - ho sakta hai.' };
  if (!SAFE_ACTIONS[action]) return { ok: false, reason: `Action allowlist me nahi hai. Allowed: ${Object.keys(SAFE_ACTIONS).join(', ')}` };
  if (commands && commands.has(cleanName)) return { ok: false, reason: `\`${cleanName}\` pehle se built-in command hai.` };
  if (find(guildId, cleanName)) return { ok: false, reason: `\`${cleanName}\` already exists.` };
  const text = String(template || '').slice(0, TEMPLATE_MAX);
  if (text.length < 4) return { ok: false, reason: 'Template/description bahut chhota hai.' };
  const blocked = blockedReason(`${cleanName} ${description || ''} ${text}`);
  if (blocked) return { ok: false, reason: blocked };
  if (list(guildId).length >= MAX_PER_GUILD) return { ok: false, reason: `Limit ${MAX_PER_GUILD} custom commands per server.` };
  return { ok: true, spec: { name: cleanName, action, template: text, description: String(description || '').slice(0, 100) } };
}

function create({ guildId, spec, authorId }) {
  const entry = { ...spec, createdBy: String(authorId || ''), createdAt: Date.now() };
  const next = [...list(guildId), entry];
  db.setConfig(guildId, key(guildId), next);
  db.recordAction({ guildId, userId: String(authorId || ''), moderatorId: String(authorId || ''), action: 'custom-command', reason: `${spec.name} -> ${spec.action}` });
  return entry;
}

function remove(guildId, name) {
  const existing = list(guildId);
  const next = existing.filter((entry) => entry.name !== String(name).toLowerCase());
  if (next.length === existing.length) return false;
  db.setConfig(guildId, key(guildId), next);
  return true;
}

/** Build the reply for a safe action; `ctx` carries the resolved arguments. */
async function execute(spec, ctx) {
  const { card } = require('./cards');
  switch (spec.action) {
    case 'say':
      return { content: spec.template.slice(0, 2000), allowedMentions: { parse: [] } };
    case 'poll':
      return { content: `📊 ${spec.template}\n\n👍 = haan   👎 = nahi`, allowedMentions: { parse: [] } };
    case 'ping':
      return { content: `🏓 Pong — gateway ${Math.round(ctx.client.ws.ping)}ms` };
    case 'serverinfo':
      return { content: `**${ctx.guild.name}**\nMembers: ${ctx.guild.memberCount}\nCreated: <t:${Math.floor(ctx.guild.createdTimestamp / 1000)}:d>\nID: ${ctx.guild.id}` };
    case 'userinfo': {
      const user = (await ctx.user(0)) || ctx.author;
      const member = await ctx.memberFor(0);
      return {
        content: `**${user.tag}**\nID: \`${user.id}\`\nAccount: <t:${Math.floor(user.createdTimestamp / 1000)}:d>${member ? `\nJoined: <t:${Math.floor(member.joinedTimestamp / 1000)}:d>\nTop role: ${member.roles.highest}` : ''}`,
      };
    }
    case 'avatar': {
      const user = (await ctx.user(0)) || ctx.author;
      return { content: user.displayAvatarURL({ size: 512 }) };
    }
    case 'ai': {
      const aiLib = require('./ai');
      if (!aiLib.configured()) return card({ tone: 'warn', title: 'AI off', body: '`AI_API_KEY` missing on the host.' });
      const result = await aiLib.ask({ prompt: spec.template });
      return result.ok ? card({ tone: 'info', emojiKey: 'max_ai', title: spec.name, body: result.text.slice(0, 3400) }) : card({ tone: 'error', title: 'AI failed', body: aiLib.explain(result) });
    }
    case 'search': {
      const searchLib = require('./search');
      const query = spec.template;
      const found = await searchLib.search(query);
      if (!found.ok) return card({ tone: 'warn', title: 'Search off', body: searchLib.explain(found) });
      const body = found.results.map((entry, index) => `**[${index + 1}] ${entry.title}**\n${entry.snippet}\n${entry.url}`).join('\n\n');
      return card({ tone: 'info', title: `Web: ${query}`, body: body.slice(0, 3400), footer: `${found.results.length} results • ${found.provider}` });
    }
    default:
      return { content: 'Unsupported action.' };
  }
}

module.exports = {
  SAFE_ACTIONS,
  BLOCKED,
  MAX_PER_GUILD,
  NAME_RE,
  list,
  find,
  create,
  remove,
  validate,
  blockedReason,
  execute,
};
