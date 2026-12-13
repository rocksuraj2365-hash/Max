'use strict';

const db = require('./db');
const owners = require('./owners');

const STORE = 'max-owner';
const KEY = 'mode-enabled';
const VERIFIED_KEY = 'verified-owner-id';

function isVerified(userId) {
  return owners.isOwner(userId) && db.getConfig(STORE, VERIFIED_KEY, '') === owners.PRIMARY_OWNER_ID;
}

function verify(userId) {
  if (!owners.isOwner(userId)) return { ok: false, error: 'owner-only' };
  db.setConfig(STORE, VERIFIED_KEY, owners.PRIMARY_OWNER_ID);
  db.recordAction({ guildId: 'global', userId: String(userId), moderatorId: String(userId), action: 'owner:verified', reason: 'Immutable Discord owner ID verified' });
  return { ok: true, verified: true };
}

function isActive(userId) {
  return isVerified(userId) && db.getConfig(STORE, KEY, false) === true;
}

function setActive(userId, enabled) {
  if (!owners.isOwner(userId)) return { ok: false, error: 'owner-only' };
  if (enabled && !isVerified(userId)) return { ok: false, error: 'owner-not-verified' };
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

module.exports = { isVerified, verify, isActive, setActive };
