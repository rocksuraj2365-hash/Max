'use strict';

/**
 * Custom emoji registry with animated support.
 *
 * Every entry is `{ name, fallback, animated }`.
 *
 * Resolution order for `EMOJI_<KEY>`:
 *   1. a full emoji tag  `<a:name:id>` / `<:name:id>`  -> used verbatim (name is taken from the tag)
 *   2. a snowflake ID     -> rendered as `<a:name:id>` when animated, else `<:name:id>`
 *   3. anything else      -> Unicode fallback, so a broken ID never renders a broken tag
 *
 * Animated is decided by `EMOJI_<KEY>_ANIMATED=1` (or `true`), else the entry's default.
 * Discord only serves an animated tag if the emoji really is animated, and the bot needs
 * access to that emoji (it must be in a server the bot is in, or an application emoji).
 */

const EMOJIS = Object.freeze({
  ok: { name: 'max_ok', fallback: '✅', animated: true },
  error: { name: 'max_error', fallback: '❌', animated: true },
  warn: { name: 'max_warn', fallback: '⚠️', animated: false },
  ban: { name: 'max_ban', fallback: '🔨', animated: true },
  kick: { name: 'max_kick', fallback: '👢', animated: true },
  timeout: { name: 'max_timeout', fallback: '⏳', animated: true },
  warnAdd: { name: 'max_warn_add', fallback: '📝', animated: false },
  shield: { name: 'max_shield', fallback: '🛡️', animated: true },
  arrow: { name: 'max_arrow', fallback: '➜', animated: false },
  dot: { name: 'max_dot', fallback: '•', animated: false },
  spark: { name: 'max_spark', fallback: '✨', animated: true },
  loading: { name: 'max_loading', fallback: '🔄', animated: true },
});

const SNOWFLAKE = /^\d{15,20}$/;
const FULL_TAG = /^<(a?):([a-zA-Z0-9_]{2,32}):(\d{15,20})>$/;
const ANY_TAG = /<a?:[a-zA-Z0-9_]{2,32}:\d{15,20}>/;

const TRUTHY = new Set(['1', 'true', 'yes', 'on']);

function isTruthy(value) {
  return typeof value === 'string' && TRUTHY.has(value.trim().toLowerCase());
}

/**
 * Resolve one emoji to a Discord-ready string.
 * `EMOJI_<KEY>` may hold an ID or a complete tag; `EMOJI_<KEY>_ANIMATED` overrides animation.
 */
function emoji(key, env = process.env) {
  const entry = EMOJIS[key];
  if (!entry) return '';

  const envKey = key.toUpperCase();
  const raw = typeof env[`EMOJI_${envKey}`] === 'string' ? env[`EMOJI_${envKey}`].trim() : '';

  // 1. A complete tag: trust the author's name and animation flag.
  const tag = FULL_TAG.exec(raw);
  if (tag) return `<${tag[1]}:${tag[2]}:${tag[3]}>`;

  // 2. A bare snowflake.
  if (SNOWFLAKE.test(raw)) {
    const animated = env[`EMOJI_${envKey}_ANIMATED`] === undefined
      ? Boolean(entry.animated)
      : isTruthy(env[`EMOJI_${envKey}_ANIMATED`]);
    return `<${animated ? 'a' : ''}:${entry.name}:${raw}>`;
  }

  // 3. Fall back to Unicode.
  return entry.fallback;
}

/** Resolve the whole set once per call site that needs branding. */
function emojiSet(env = process.env) {
  return Object.keys(EMOJIS).reduce((acc, key) => {
    acc[key] = emoji(key, env);
    return acc;
  }, {});
}

/** True when the resolved value is a custom (possibly animated) emoji tag. */
function isCustomEmoji(value) {
  return typeof value === 'string' && ANY_TAG.test(value);
}

function isAnimated(value) {
  return typeof value === 'string' && /^<a:/.test(value);
}

/**
 * Validate a set of resolved emojis; returns the keys that will render as Unicode.
 * Used by the `/emojis` health card so a wrong ID is visible before a member sees it.
 */
function auditEmojiSet(env = process.env) {
  const resolved = emojiSet(env);
  const unicode = Object.keys(resolved).filter((key) => !isCustomEmoji(resolved[key]));
  const animated = Object.keys(resolved).filter((key) => isAnimated(resolved[key]));
  return { resolved, unicode, animated, total: Object.keys(resolved).length };
}

module.exports = {
  EMOJIS,
  emoji,
  emojiSet,
  isCustomEmoji,
  isAnimated,
  auditEmojiSet,
  SNOWFLAKE,
  FULL_TAG,
};
