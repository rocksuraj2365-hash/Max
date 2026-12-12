'use strict';

const ID_PREFIXES = /^(?:<@!?|<@&|<#)(\d{15,20})>$/;

/** Split a prefix-command argument string, honouring "quoted reasons". */
function parseArgs(input) {
  if (typeof input !== 'string') return [];
  const out = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match = pattern.exec(input);
  while (match) {
    out.push(match[1] ?? match[2] ?? match[3]);
    match = pattern.exec(input);
  }
  return out;
}

/** Accept a raw ID or any mention form; return a plain snowflake or null. */
function extractId(input) {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const value = String(input).trim();
  const mention = ID_PREFIXES.exec(value);
  if (mention) return mention[1];
  return /^\d{15,20}$/.test(value) ? value : null;
}

/** Resolve a user by mention, ID or username (cache first, then API). */
async function resolveUser(client, guild, input) {
  if (!input) return null;
  const id = extractId(input);
  if (id) {
    return client.users.cache.get(id) || (await client.users.fetch(id).catch(() => null));
  }
  const query = String(input).trim().toLowerCase().replace(/^@/, '');
  if (!query) return null;
  const members = guild ? await guild.members.fetch({ query, limit: 5 }).catch(() => null) : null;
  if (members?.size) {
    const exact = members.find((m) => m.user.username.toLowerCase() === query);
    return (exact || members.first()).user;
  }
  const cached = client.users.cache.find((u) => u.username.toLowerCase() === query);
  return cached || null;
}

/** Resolve a guild member (used for hierarchy checks, may be null if they left). */
async function resolveMember(guild, userOrId) {
  if (!guild) return null;
  const id = typeof userOrId === 'string' ? extractId(userOrId) : userOrId?.id;
  if (!id) return null;
  return guild.members.cache.get(id) || (await guild.members.fetch(id).catch(() => null));
}

async function resolveChannel(guild, input) {
  if (!guild || !input) return null;
  const id = extractId(input);
  if (id) return guild.channels.cache.get(id) || (await guild.channels.fetch(id).catch(() => null));

  const query = String(input).trim().toLowerCase().replace(/^#/, '');
  const channels = await guild.channels.fetch().catch(() => null);
  if (!channels) return null;
  return (
    channels.find((c) => c && c.name && c.name.toLowerCase() === query) ||
    channels.find((c) => c && c.name && c.name.toLowerCase().includes(query)) ||
    null
  );
}

async function resolveRole(guild, input) {
  if (!guild || !input) return null;
  const id = extractId(input);
  if (id) return guild.roles.cache.get(id) || (await guild.roles.fetch(id).catch(() => null));
  const query = String(input).trim().toLowerCase().replace(/^@/, '');
  return guild.roles.cache.find((r) => r.name.toLowerCase() === query) || null;
}

/** "2h" -> ms, or a UserError-friendly message. */
function requireDuration(input, { parser, max }) {
  if (!input) return { ok: false, message: 'Give a duration like `10m`, `2h` or `1d`.' };
  const ms = parser(input, max ? { max } : undefined);
  if (!ms) return { ok: false, message: `\`${input}\` is not a valid duration (use s, m, h, d, w).` };
  return { ok: true, ms };
}

module.exports = {
  parseArgs,
  extractId,
  resolveUser,
  resolveMember,
  resolveChannel,
  resolveRole,
  requireDuration,
};
