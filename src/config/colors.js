'use strict';

/**
 * The one palette, taken from the flat-geometric icon pack so cards and icons agree:
 *   blurple #5865F2  -> info + moderation
 *   emerald #2ECC71  -> success
 *   red     #ED4245  -> danger / error
 *   gold    #F5B942  -> owner + premium
 *   amber   #F0B232  -> warnings
 * Every card accent comes from these five; nothing else is allowed.
 */
const COLORS = Object.freeze({
  ok: 0x2ecc71, // emerald
  error: 0xed4245, // red
  warn: 0xf0b232, // amber
  info: 0x5865f2, // blurple
  mod: 0x5865f2, // blurple — moderation shares the info accent
  neutral: 0x4e5058, // grey, for quiet cards only
  premium: 0xf5b942, // gold
  boost: 0xf5b942, // gold
});

/** The five accent colours a card may actually use. */
const ACCENTS = Object.freeze([0x5865f2, 0x2ecc71, 0xed4245, 0xf5b942, 0xf0b232]);

const TONES = Object.freeze(Object.keys(COLORS));

function toneColor(tone) {
  return Object.prototype.hasOwnProperty.call(COLORS, tone) ? COLORS[tone] : COLORS.info;
}

function isTone(tone) {
  return Object.prototype.hasOwnProperty.call(COLORS, tone);
}

module.exports = { COLORS, ACCENTS, TONES, toneColor, isTone };
