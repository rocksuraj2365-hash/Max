'use strict';

const db = require('./db');
const owners = require('./owners');

const STORE = 'max-owner';
const KEY = 'mode-enabled';

function isActive(userId) {
  return owners.isOwner(userId) && db.getConfig(STORE, KEY, false) === true;
}

function setActive(userId, enabled) {
  if (!owners.isOwner(userId)) return { ok: false, error: 'owner-only' };
  db.setConfig(STORE, KEY, Boolean(enabled));
  db.recordAction({
    guildId: 'global',
    userId: String(userId),
    moderatorId: String(userId),
    action: enabled ? 'owner-mode:enable' : 'owner-mode:disable',
    reason: 'Owner Mode state changed by verified owner',
  });
  return { ok: true, enabled: Boolean(enabled) };
}

module.exports = { isActive, setActive };
