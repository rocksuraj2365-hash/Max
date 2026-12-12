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

/**
 * Every custom command maps to one of these actions.
 * `permissions` = what the CREATOR must already have. A member cannot build a command that
 * outranks their own permissions; the owner bypasses this (see `maker` in validate()).
 * `destructive` actions are real moderation — they delegate to the curated command.
 */
const ACTIONS = Object.freeze({
  say: { label: 'Send a fixed message', permissions: ['SendMessages'], params: ['template'] },
  serverinfo: { label: 'Show server statistics', permissions: [] },
  userinfo: { label: 'Show a member profile (id, joined, roles)', permissions: ['ModerateMembers'], params: ['user?'] },
  avatar: { label: 'Show a member avatar', permissions: [], params: ['user?'] },
  ping: { label: 'Show gateway latency', permissions: [] },
  poll: { label: 'Post a yes/no poll', permissions: ['SendMessages'], params: ['template'] },
  ai: { label: 'Answer using the AI model', permissions: ['SendMessages'], params: ['prompt'] },
  search: { label: 'Search the web and summarise', permissions: ['SendMessages'], params: ['query'] },
  warn: { label: 'Warn a member (curated /warn)', permissions: ['ModerateMembers'], params: ['user', 'reason'], destructive: true, preset: 'warn' },
  timeout: { label: 'Timeout a member (curated /timeout)', permissions: ['ModerateMembers'], params: ['user', 'duration'], destructive: true, preset: 'timeout' },
  kick: { label: 'Kick a member (curated /kick)', permissions: ['KickMembers'], params: ['user', 'reason'], destructive: true, preset: 'kick' },
  ban: { label: 'Ban a member (curated /ban)', permissions: ['BanMembers'], params: ['user', 'reason'], destructive: true, preset: 'ban' },
  purge: { label: 'Delete recent messages (curated /purge)', permissions: ['ManageMessages'], params: ['amount', 'user?'], destructive: true, preset: 'purge' },
  slowmode: { label: 'Set channel slowmode (curated /slowmode)', permissions: ['ManageChannels'], params: ['seconds'], destructive: true, preset: 'slowmode' },
});

/** Never creatable, whatever permissions the maker has. */
const HARD_BLOCKED = ['eval', 'exec', 'shell', 'spawn', 'token', 'credential', 'rm -rf'];

const SAFE_ACTIONS = Object.freeze(
  Object.keys(ACTIONS).reduce((acc, key) => {
    acc[key] = ACTIONS[key].label;
    return acc;
  }, {}),
);

const BLOCKED = [
  'eval', 'exec', 'shell', 'spawn', 'token', 'credential', 'rm -rf',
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

/** Permissions the maker is missing for an action (owner bypasses). */
function missingPermissions(action, maker) {
  const spec = ACTIONS[action];
  if (!spec) return ['unknown-action'];
  if (!spec.permissions.length) return [];
  if (maker?.isOwner) return [];
  const held = maker?.permissions;
  if (!held || typeof held.has !== 'function') return ['unknown'];
  return spec.permissions.filter((name) => !held.has(name));
}

function validate({ guildId, name, action, template, description, commands = null, maker = null }) {
  const cleanName = String(name || '').toLowerCase().trim();
  if (!NAME_RE.test(cleanName)) return { ok: false, reason: 'Naam 2-20 chars, sirf a-z 0-9 _ - ho sakta hai.' };
  if (!ACTIONS[action]) return { ok: false, reason: `Action allowlist me nahi hai. Allowed: ${Object.keys(ACTIONS).join(', ')}` };
  // No maker = trusted internal call (tests, migrations): skip the gate.
  const missing = maker ? missingPermissions(action, maker) : [];
  if (missing.length) {
    return { ok: false, reason: `Tumhare paas ${missing.join(', ')} nahi hai — is action ka command nahi bana sakte.` };
  }
  if (commands && commands.has(cleanName)) return { ok: false, reason: `\`${cleanName}\` pehle se built-in command hai.` };
  if (find(guildId, cleanName)) return { ok: false, reason: `\`${cleanName}\` already exists.` };
  const text = String(template || '').slice(0, TEMPLATE_MAX);
  if (text.length < 4) return { ok: false, reason: 'Template/description bahut chhota hai.' };
  const blocked = blockedReason(`${cleanName} ${description || ''} ${text}`);
  if (blocked) return { ok: false, reason: blocked };
  if (list(guildId).length >= MAX_PER_GUILD) return { ok: false, reason: `Limit ${MAX_PER_GUILD} custom commands per server.` };
  return {
    ok: true,
    spec: {
      name: cleanName,
      action,
      template: text,
      description: String(description || '').slice(0, 100),
      destructive: Boolean(ACTIONS[action].destructive),
    },
  };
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
    case 'warn':
    case 'timeout':
    case 'kick':
    case 'ban':
    case 'purge':
    case 'slowmode': {
      // Destructive custom commands re-run the curated command, so hierarchy, reason,
      // confirmation and case recording all still apply.
      const { preset } = require('../generated/handlers');
      const argsFor = {
        warn: () => [ctx.arg(0), spec.template || 'Custom command'],
        timeout: () => [ctx.arg(0), spec.template || '10m', 'Custom command'],
        kick: () => [ctx.arg(0), spec.template || 'Custom command'],
        ban: () => [ctx.arg(0), spec.template || 'Custom command', 0],
        purge: () => [Number(spec.template) || 10, ctx.arg(0) ?? null, 'Custom command', true],
        slowmode: () => [Number(spec.template) || 30, 'Custom command'],
      }[spec.action];
      return preset(ACTIONS[spec.action].preset, argsFor)(ctx);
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
  ACTIONS,
  SAFE_ACTIONS,
  HARD_BLOCKED,
  missingPermissions,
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
