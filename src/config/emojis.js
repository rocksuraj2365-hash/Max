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

/**
 * The approved icon vocabulary — flat geometric only (blurple / emerald / red / gold).
 *
 * Nothing else is allowed to become an emoji slot: no memes, no anime, no gradients.
 * `APPROVED` is the closed allowlist the verify suite enforces, and it is also the
 * upload checklist (docs/EMOJI_MAP.md lists name, glyph, colour and where each is used).
 *
 *   navigation (static): home, shield, wrench, code, arrow, dot, search, tag, link, wallet
 *   signal (animated):   check, cross, rosette, gift, crown, padlock, megaphone, hammer,
 *                        boot, clock, diamond, trophy
 *   supporting (static): info, note, log, star, heart, staff, premium, loading, mod
 */
const CORE = {
  // --- signal: outcomes ---------------------------------------------------------
  check: { name: 'max_check', fallback: '✅', animated: true },
  cross: { name: 'max_cross', fallback: '❌', animated: true },
  warn: { name: 'max_warn', fallback: '⚠️', animated: true },
  megaphone: { name: 'max_megaphone', fallback: '📣', animated: true },
  rosette: { name: 'max_rosette', fallback: '🎖️', animated: true },
  gift: { name: 'max_gift', fallback: '🎁', animated: true },
  crown: { name: 'max_crown', fallback: '👑', animated: true },
  padlock: { name: 'max_padlock', fallback: '🔒', animated: true },
  shield: { name: 'max_shield', fallback: '🛡️', animated: false }, // nav + moderation, so static
  hammer: { name: 'max_hammer', fallback: '🔨', animated: true },
  boot: { name: 'max_boot', fallback: '👢', animated: true },
  clock: { name: 'max_clock', fallback: '⏳', animated: true },
  diamond: { name: 'max_diamond', fallback: '💎', animated: true },
  trophy: { name: 'max_trophy', fallback: '🏆', animated: true },

  // --- navigation: static -------------------------------------------------------
  // shield doubles as the Moderation nav icon, which is why it is static.
  home: { name: 'max_home', fallback: '🏠', animated: false },
  wrench: { name: 'max_wrench', fallback: '🔧', animated: false },
  code: { name: 'max_code', fallback: '⌨️', animated: false },
  arrow: { name: 'max_arrow', fallback: '➜', animated: false },
  dot: { name: 'max_dot', fallback: '•', animated: false },
  search: { name: 'max_search', fallback: '🔍', animated: false },
  tag: { name: 'max_tag', fallback: '🏷️', animated: false },
  link: { name: 'max_link', fallback: '🔗', animated: false },
  wallet: { name: 'max_wallet', fallback: '👛', animated: false },

  // --- supporting ---------------------------------------------------------------
  info: { name: 'max_info', fallback: '💬', animated: false },
  note: { name: 'max_note', fallback: '📌', animated: false },
  log: { name: 'max_log', fallback: '📜', animated: false },
  star: { name: 'max_star', fallback: '⭐', animated: false },
  heart: { name: 'max_heart', fallback: '💙', animated: false },
  staff: { name: 'max_staff', fallback: '🧑‍💼', animated: false },
  premium: { name: 'max_premium', fallback: '💠', animated: false },
  mod: { name: 'max_mod', fallback: '🛡️', animated: false },
  loading: { name: 'max_loading', fallback: '🔄', animated: false },
};

/** Closed allowlist: an emoji slot that is not in here fails `npm run verify`. */
const APPROVED = Object.freeze(Object.keys(CORE));

/** Tone -> icon key, so every card wears the vocabulary above. */
const TONE_ICONS = Object.freeze({
  ok: 'check',
  error: 'cross',
  warn: 'warn',
  info: 'info',
  mod: 'shield',
  neutral: 'dot',
  premium: 'diamond',
  boost: 'crown',
});

const EMOJIS = Object.freeze({ ...CORE });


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
  APPROVED,
  TONE_ICONS,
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
