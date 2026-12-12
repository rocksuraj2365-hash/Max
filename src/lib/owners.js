'use strict';

/**
 * Owner / developer access.
 *
 * The default owner ID is the bot's owner so a fresh install is never locked out.
 * Add more with OWNER_IDS=123,456 in the environment. Owners bypass *user* permission
 * checks (Discord's own bot permissions still apply — a bot cannot do what it cannot do).
 */

const DEFAULT_OWNER_IDS = ['1329092621083086874'];

function parseIds(value) {
  if (!value) return [];
  return String(value)
    .split(/[,\s]+/)
    .map((entry) => entry.trim())
    .filter((entry) => /^\d{15,20}$/.test(entry));
}

function ownerIds(env = process.env) {
  return new Set([...DEFAULT_OWNER_IDS, ...parseIds(env.OWNER_IDS)]);
}

function isOwner(userId, env = process.env) {
  if (!userId) return false;
  return ownerIds(env).has(String(userId));
}

/** Extra IDs that bypass permission checks but are not full owners (OWNER_IDS only). */
function isOwnerLike(userId, env = process.env) {
  return isOwner(userId, env);
}

module.exports = { DEFAULT_OWNER_IDS, ownerIds, isOwner, isOwnerLike, parseIds };
