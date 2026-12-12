'use strict';

/**
 * The uploaded emoji pack, mapped to MAX's semantic keys.
 *
 * Each entry names the file from `discord_emojis.zip` and the canonical emoji name that
 * MAX needs on Discord (emoji names allow only letters, digits and underscores). The
 * uploader renames on the way in, so `<a:max_ok:ID>` always matches.
 */

const { EXTRA } = require('./emoji-pack-extra');

const BASE_PACK = Object.freeze({
  max_ok: { file: '_Yes-11.gif', fallback: '✅', animated: true },
  max_error: { file: 'Z_Luxury_role_icons-3.gif', fallback: '❌', animated: true },
  max_ban: { file: 'metin2trade-12.gif', fallback: '🔨', animated: true },
  max_kick: { file: 'ORedBunnyAnimated-13.gif', fallback: '👢', animated: true },
  max_spark: { file: 'rwelcome-7.gif', fallback: '✨', animated: true },
  max_mod: { file: '31750moderatorroleicon-4.png', fallback: '🛡️', animated: false },
  max_info: { file: 'Communication_Team-25.png', fallback: '💬', animated: false },
  max_premium: { file: 'boost-14.gif', fallback: '💎', animated: true },
  max_boost: { file: 'server_boosting_role_icon-6.png', fallback: '🚀', animated: false },
  max_shield: { file: 'management-10.png', fallback: '🛡️', animated: false },
  max_crown: { file: 'queen83-2.gif', fallback: '👑', animated: true },
  max_note: { file: 'pinned-1.gif', fallback: '📌', animated: true },
  max_case: { file: 'rxz-17.png', fallback: '📋', animated: false },
  max_edit: { file: 'rxz-18.png', fallback: '✏️', animated: false },
  max_home: { file: 'rxz-20.png', fallback: '🏠', animated: false },
  max_staff: { file: 'Staff_Manager-22.png', fallback: '🧑‍💼', animated: false },
  max_champion: { file: 'Champion-5.png', fallback: '🏆', animated: false },
  max_mail: { file: 'discord_mail-24.png', fallback: '✉️', animated: false },
  max_voice: { file: 'discord_unmuted-23.png', fallback: '🎙️', animated: false },
  max_joinvc: { file: 'emoji_87-9.gif', fallback: '🔊', animated: true },
  max_heart: { file: 'heart-16.gif', fallback: '💙', animated: true },
  max_star: { file: 'Star-15.png', fallback: '⭐', animated: false },
  max_welcome: { file: 'WelcomeToTheServer-8.gif', fallback: '👋', animated: true },
  max_dev: { file: 'Development_Team-21.png', fallback: '🧑‍💻', animated: false },
  max_check: { file: 'successful-19.png', fallback: '☑️', animated: false },
});

/** Base pack + the emoji.gg wave (see emoji-pack-extra.js). */
const PACK = Object.freeze({ ...BASE_PACK, ...EXTRA });

/** key -> emoji name (the name Discord must store it under). */
const NAME_BY_KEY = Object.freeze(
  Object.keys(PACK).reduce((acc, key) => {
    acc[key] = key;
    return acc;
  }, {}),
);

/** filename (lowercase) -> pack key */
const KEY_BY_FILE = Object.freeze(
  Object.keys(PACK).reduce((acc, key) => {
    acc[PACK[key].file.toLowerCase()] = key;
    return acc;
  }, {}),
);

/** Turn any filename into a legal Discord emoji name. */
function emojiName(input) {
  const base = String(input || '')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-zA-Z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase();
  const trimmed = base.slice(0, 32);
  return trimmed.length >= 2 ? trimmed : `max_${trimmed || 'emoji'}`;
}

/** Canonical name for a pack file, or a sanitized name for anything else. */
function nameForFile(filename) {
  const key = KEY_BY_FILE[String(filename).toLowerCase()];
  return key || emojiName(filename);
}

module.exports = { PACK, NAME_BY_KEY, KEY_BY_FILE, emojiName, nameForFile };
