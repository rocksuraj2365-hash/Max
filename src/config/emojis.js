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

const fs = require('node:fs');
const path = require('node:path');
const { PACK } = require('./emoji-pack');

/** Semantic keys used by cards. Pack keys are merged in so one upload brands everything. */
const CORE = {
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
  info: { name: 'max_info', fallback: '💬', animated: false },
  mod: { name: 'max_mod', fallback: '🛡️', animated: false },
  premium: { name: 'max_premium', fallback: '💎', animated: true },
  boost: { name: 'max_boost', fallback: '🚀', animated: false },
  crown: { name: 'max_crown', fallback: '👑', animated: true },
  note: { name: 'max_note', fallback: '📌', animated: true },
  case: { name: 'max_case', fallback: '📋', animated: false },
  heart: { name: 'max_heart', fallback: '💙', animated: true },
  star: { name: 'max_star', fallback: '⭐', animated: false },
  welcome: { name: 'max_welcome', fallback: '👋', animated: true },
  dev: { name: 'max_dev', fallback: '🧑‍💻', animated: false },
  champion: { name: 'max_champion', fallback: '🏆', animated: false },
  staff: { name: 'max_staff', fallback: '🧑‍💼', animated: false },
  // Navigation + help surfaces (category icons, search, log views).
  harmod: { name: 'max_help_mod', fallback: '🛡️', animated: false },
  helpconfig: { name: 'max_help_config', fallback: '⚙️', animated: false },
  helputil: { name: 'max_help_util', fallback: '🧰', animated: false },
  search: { name: 'max_search', fallback: '🔍', animated: false },
  log: { name: 'max_log', fallback: '📜', animated: false },
  automod: { name: 'max_automod', fallback: '🤖', animated: false },
  raid: { name: 'max_raid', fallback: '🚨', animated: true },
  lock: { name: 'max_lock', fallback: '🔒', animated: false },
  ticket: { name: 'max_ticket', fallback: '🎫', animated: false },
  home: { name: 'max_home', fallback: '🏠', animated: false },
};

const EMOJIS = Object.freeze({
  ...CORE,
  // Pack entries that are not card keys yet still resolve by name (e.g. custom cards).
  ...Object.keys(PACK).reduce((acc, key) => {
    if (!CORE[key]) acc[key] = { name: key, fallback: PACK[key].fallback, animated: PACK[key].animated };
    return acc;
  }, {}),
});

/**
 * Application emoji uploaded by `npm run emojis:upload` are cached in data/emojis.json.
 * That lets a fresh install use the pack without hand-copying a single ID.
 */
let appEmojiCache = null;

function loadAppEmojis() {
  if (appEmojiCache) return appEmojiCache;
  appEmojiCache = {};
  try {
    const file = path.join(process.cwd(), 'data', 'emojis.json');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object') appEmojiCache = parsed;
  } catch {
    /* no upload yet — env IDs or Unicode fallback are used */
  }
  return appEmojiCache;
}

function resetAppEmojiCache() {
  appEmojiCache = null;
}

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

  // 3. An uploaded application emoji with this name.
  const uploaded = loadAppEmojis()[entry.name];
  if (uploaded?.id && SNOWFLAKE.test(String(uploaded.id))) {
    const animated = uploaded.animated ?? entry.animated;
    return `<${animated ? 'a' : ''}:${entry.name}:${uploaded.id}>`;
  }

  // 4. Fall back to Unicode.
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
  CORE,
  emoji,
  loadAppEmojis,
  resetAppEmojiCache,
  emojiSet,
  isCustomEmoji,
  isAnimated,
  auditEmojiSet,
  SNOWFLAKE,
  FULL_TAG,
};
