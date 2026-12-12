'use strict';

const { PermissionsBitField } = require('discord.js');

const MOD_PERMS = [
  PermissionsBitField.Flags.Administrator,
  PermissionsBitField.Flags.ManageGuild,
  PermissionsBitField.Flags.ModerateMembers,
  PermissionsBitField.Flags.KickMembers,
  PermissionsBitField.Flags.BanMembers,
];

function hasAnyModPermission(member) {
  if (!member?.permissions) return false;
  return MOD_PERMS.some((flag) => member.permissions.has(flag));
}

/**
 * Role-hierarchy guard for destructive actions.
 * Returns a user-facing reason string when the action must be refused, otherwise null.
 */
function hierarchyError({ actor, target, bot, guild, action = 'act on' }) {
  if (!guild) return 'This command only works inside a server.';
  if (!target) return null; // target is not a member (e.g. already left) — Discord handles it
  if (target.id === guild.ownerId) return `I cannot ${action} the server owner.`;
  if (target.id === bot?.id) return `I cannot ${action} myself.`;
  if (actor?.id === target.id) return `You cannot ${action} yourself.`;

  const actorTop = actor?.roles?.highest?.position ?? 0;
  const botTop = bot?.roles?.highest?.position ?? 0;
  const targetTop = target?.roles?.highest?.position ?? 0;

  if (actor && actor.id !== guild.ownerId && actorTop <= targetTop) {
    return 'That member has a role equal to or higher than yours.';
  }
  if (bot && bot.id !== guild.ownerId && botTop <= targetTop) {
    return 'My role is not high enough to act on that member — move my role above theirs.';
  }
  return null;
}

/** Turn a permission bitfield miss into a readable message. */
function missingPermissions(member, needed = []) {
  const flags = Array.isArray(needed) ? needed : [needed];
  const missing = flags.filter((flag) => flag && !member?.permissions?.has(flag));
  return missing;
}

module.exports = { MOD_PERMS, hasAnyModPermission, hierarchyError, missingPermissions };
