'use strict';

const db = require('./db');
const { isOwner } = require('./owners');

/**
 * No-prefix access: a member who can run commands without the prefix.
 * Stored per guild in the config table, so it survives restarts and is easy to audit.
 */

const MAX_USERS = 50;

const key = (guildId) => `noprefix.${guildId}`;

function list(guildId) {
  if (!guildId) return [];
  const raw = db.getConfig(guildId, key(guildId), []);
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry) => typeof entry === 'string' && /^\d{15,20}$/.test(entry));
}

function has(guildId, userId) {
  if (!guildId || !userId) return false;
  return list(guildId).includes(String(userId));
}

function add(guildId, userId) {
  const users = list(guildId);
  if (users.length >= MAX_USERS) {
    return { ok: false, reason: `No-prefix list is full (${MAX_USERS} users max).` };
  }
  if (users.includes(String(userId))) {
    return { ok: false, reason: 'Already has no-prefix access.' };
  }
  users.push(String(userId));
  db.setConfig(guildId, key(guildId), users);
  return { ok: true, users };
}

function remove(guildId, userId) {
  const users = list(guildId);
  if (!users.includes(String(userId))) {
    return { ok: false, reason: 'That member does not have no-prefix access.' };
  }
  const next = users.filter((entry) => entry !== String(userId));
  db.setConfig(guildId, key(guildId), next);
  return { ok: true, users: next };
}

function clear(guildId) {
  db.setConfig(guildId, key(guildId), []);
}

/** Can this member run a command without the prefix? */
function canUse(guildId, userId) {
  return isOwner(userId) || has(guildId, userId);
}

module.exports = { list, has, add, remove, clear, canUse, MAX_USERS };
