'use strict';

const db = require('./db');
const { ok, warn, mod } = require('./cards');

const LOG_KEYS = ['modlog', 'joinlog', 'leavelog', 'messagelog', 'automodlog'];

/** Resolve a configured log channel without throwing on a stale ID. */
async function resolveLogChannel(guild, key = 'modlog') {
  if (!guild) return null;
  const id = db.getConfig(guild.id, `log.${key}`, null);
  if (!id) return null;
  return guild.channels.cache.get(id) || (await guild.channels.fetch(id).catch(() => null));
}

/**
 * Send a card to a log channel. Logging never breaks the action that triggered it.
 * Returns true when the card was delivered.
 */
async function logTo(guild, key, payload) {
  try {
    const channel = await resolveLogChannel(guild, key);
    if (!channel?.isTextBased?.()) return false;
    await channel.send(payload);
    return true;
  } catch (error) {
    console.error(`[modlog:${key}] ${error.message}`);
    return false;
  }
}

const logModAction = (guild, payload) => logTo(guild, 'modlog', payload);

/** Standard moderation entry card. */
function actionCard({ action, target, moderator, reason, extra = [], tone = 'mod' }) {
  const body = [
    `**Member** ${target?.tag || target?.id || 'unknown'} \`${target?.id || '—'}\``,
    `**Moderator** ${moderator?.tag || moderator || 'unknown'}`,
    `**Reason** ${reason || 'No reason provided'}`,
    ...extra,
  ].join('\n');
  const build = tone === 'warn' ? warn : tone === 'ok' ? ok : mod;
  return build(`${action}`, body, {
    footer: `Case logged ${new Date().toISOString()}`,
  });
}

module.exports = { LOG_KEYS, resolveLogChannel, logTo, logModAction, actionCard };
