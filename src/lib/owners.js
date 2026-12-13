'use strict';

/**
 * Single-account owner authentication.
 * Discord user IDs are immutable; usernames and display names are not identities.
 */
const PRIMARY_OWNER_ID = '1329092621083086874';

function ownerIds() {
  return new Set([PRIMARY_OWNER_ID]);
}

function isOwner(userId) {
  return String(userId || '') === PRIMARY_OWNER_ID;
}

function isOwnerLike(userId) {
  return isOwner(userId);
}

function parseIds() {
  return [];
}

module.exports = { PRIMARY_OWNER_ID, DEFAULT_OWNER_IDS: [PRIMARY_OWNER_ID], ownerIds, isOwner, isOwnerLike, parseIds };
