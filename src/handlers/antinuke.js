'use strict';

const { AuditLogEvent, PermissionsBitField } = require('discord.js');
const db = require('../lib/db');
const { warn } = require('../lib/cards');
const { logTo } = require('../lib/modlog');

const WINDOW_MS = 60_000;
const WATCHED = new Map([
  [AuditLogEvent.ChannelDelete, 'channel deletions'],
  [AuditLogEvent.RoleDelete, 'role deletions'],
  [AuditLogEvent.MemberBanAdd, 'bans'],
  [AuditLogEvent.WebhookCreate, 'webhook creations'],
]);

/** executorId -> [{ at, event }] */
const history = new Map();

function getConfig(guildId) {
  return {
    enabled: db.getConfig(guildId, 'antinuke.enabled', true) !== false,
    threshold: Math.max(2, Number(db.getConfig(guildId, 'antinuke.threshold', 3)) || 3),
    action: db.getConfig(guildId, 'antinuke.action', 'alert'),
    whitelist: (() => {
      const list = db.getConfig(guildId, 'antinuke.whitelist', []);
      return Array.isArray(list) ? list : [];
    })(),
  };
}

function recentCount(executorId, now = Date.now()) {
  const entries = (history.get(executorId) || []).filter((entry) => now - entry.at <= WINDOW_MS);
  history.set(executorId, entries);
  return entries.length;
}

function note(executorId, event, now = Date.now()) {
  const entries = (history.get(executorId) || []).filter((entry) => now - entry.at <= WINDOW_MS);
  entries.push({ at: now, event });
  history.set(executorId, entries);
  return entries.length;
}

function reset() {
  history.clear();
}

/**
 * Anti-nuke monitor. Watches destructive audit-log entries and escalates when one
 * executor crosses the threshold inside the window. Alerts by default; punishment
 * is opt-in because a wrong punishment is itself destructive.
 */
async function handleAuditEntry(client, entry, guild) {
  if (!guild || !entry || !WATCHED.has(entry.action)) return null;

  const config = getConfig(guild.id);
  if (!config.enabled) return null;

  const executorId = entry.executorId;
  if (!executorId || executorId === client.user?.id || executorId === guild.ownerId) return null;
  if (config.whitelist.includes(executorId)) return null;

  const executor = await client.users.fetch(executorId).catch(() => null);
  if (!executor || executor.bot) return null;

  const count = note(executorId, entry.action);
  if (count < config.threshold) return null;

  const member = await guild.members.fetch(executorId).catch(() => null);
  let punished = false;

  if (config.action === 'punish' && member) {
    const me = guild.members.me;
    const canAct =
      member.manageable &&
      me?.permissions?.has(PermissionsBitField.Flags.ManageRoles) &&
      (member.roles.highest.position ?? 0) < (me.roles.highest.position ?? 0);

    if (canAct) {
      const removable = member.roles.cache.filter(
        (role) => role.id !== guild.id && role.editable && !role.managed,
      );
      await member.roles.remove(removable, 'Anti-nuke: destructive audit activity').then(
        () => {
          punished = true;
        },
        (error) => console.warn(`[antinuke] role strip failed: ${error.message}`),
      );
    }
  }

  db.recordAction({
    guildId: guild.id,
    userId: executorId,
    moderatorId: client.user?.id || 'antinuke',
    action: 'antinuke',
    reason: `${count}× ${WATCHED.get(entry.action)} in ${WINDOW_MS / 1000}s`,
  });

  await logTo(
    guild,
    'modlog',
    warn(
      'Anti-nuke alert',
      `**Account** ${executor.tag} \`${executorId}\`\n**Trigger** ${count}× ${WATCHED.get(entry.action)} within ${WINDOW_MS / 1000}s\n**Punishment** ${punished ? 'roles removed' : config.action === 'punish' ? 'requested, could not apply' : 'alert only'}`,
      {
        footer: 'Review the audit log now. If this is legitimate, add the ID to antinuke.whitelist.',
      },
    ),
  );

  return { executorId, count, punished };
}

module.exports = { handleAuditEntry, getConfig, recentCount, note, reset, WATCHED, WINDOW_MS };
