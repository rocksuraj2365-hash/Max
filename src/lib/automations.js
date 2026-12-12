'use strict';

const db = require('./db');

/**
 * Event automations created through the AI.
 *
 * Only reactive, permission-gated types exist — no arbitrary code. Every run is logged as
 * a mod action so the owner can audit what the bot did on its own.
 */

const MAX_PER_GUILD = 10;

const TYPES = Object.freeze({
  'role-rename-reward': {
    label: 'Reward whoever renames a role',
    permissions: ['ManageRoles'],
    params: ['prize', 'channel'],
    description: 'When a member renames a role, give them the prize role and announce it.',
  },
});

const key = (guildId) => `automations.${guildId}`;

function list(guildId) {
  const raw = db.getConfig(guildId, key(guildId), []);
  return Array.isArray(raw) ? raw.filter((entry) => entry && TYPES[entry.type]) : [];
}

function create({ guildId, type, prizeRoleId, channelId, createdBy }) {
  if (!TYPES[type]) return { ok: false, reason: 'Unknown automation type.' };
  const existing = list(guildId);
  if (existing.length >= MAX_PER_GUILD) return { ok: false, reason: `Limit ${MAX_PER_GUILD} automations per server.` };
  if (existing.some((entry) => entry.type === type && entry.prizeRoleId === prizeRoleId)) {
    return { ok: false, reason: 'That reward already exists.' };
  }
  const entry = { type, prizeRoleId: String(prizeRoleId), channelId: String(channelId || ''), createdBy: String(createdBy || ''), createdAt: Date.now() };
  db.setConfig(guildId, key(guildId), [...existing, entry]);
  db.recordAction({ guildId, userId: String(createdBy || ''), moderatorId: String(createdBy || ''), action: 'automation', reason: `${type} prize=${prizeRoleId}` });
  return { ok: true, entry };
}

function remove(guildId, index) {
  const entries = list(guildId);
  if (!entries[index]) return false;
  entries.splice(index, 1);
  db.setConfig(guildId, key(guildId), entries);
  return true;
}

/** Called from the audit-log event. Returns the automations it fired (for logging). */
async function handleAudit(client, entry, guild) {
  if (!guild || !entry) return [];
  // RoleUpdate = 31 in Discord's audit log.
  if (entry.action !== 31) return [];
  const fired = [];

  for (const automation of list(guild.id)) {
    if (automation.type !== 'role-rename-reward') continue;
    const executorId = entry.executorId;
    if (!executorId || executorId === client.user?.id) continue;

    const member = await guild.members.fetch(executorId).catch(() => null);
    const prize = guild.roles.cache.get(automation.prizeRoleId) || (await guild.roles.fetch(automation.prizeRoleId).catch(() => null));
    if (!member || !prize) continue;
    if (prize.position >= (guild.members.me?.roles.highest.position ?? 0)) continue;

    if (!member.roles.cache.has(prize.id)) await member.roles.add(prize, 'Automation: role rename reward').catch(() => {});
    db.recordAction({ guildId: guild.id, userId: member.id, moderatorId: client.user?.id || 'automation', action: 'automation:reward', reason: `role rename -> ${prize.name}` });

    const channel = automation.channelId
      ? guild.channels.cache.get(automation.channelId) || (await guild.channels.fetch(automation.channelId).catch(() => null))
      : null;
    if (channel?.isTextBased?.()) {
      await channel
        .send(`🏆 ${member} ne role rename kiya — prize: ${prize}`)
        .catch(() => {});
    }
    fired.push({ memberId: member.id, prize: prize.id });
  }
  return fired;
}

module.exports = { TYPES, MAX_PER_GUILD, list, create, remove, handleAudit };
