'use strict';

/** One palette for the whole bot — brighter, Discord-native tones. */
const COLORS = Object.freeze({
  ok: 0x23a55a, // green
  error: 0xf23f43, // red
  warn: 0xf0b232, // amber
  info: 0x5865f2, // blurple
  mod: 0xa78bfa, // violet
  neutral: 0x4e5058, // grey
  premium: 0xff73fa, // pink
  boost: 0xeb459e,
});

const TONES = Object.freeze(Object.keys(COLORS));

function toneColor(tone) {
  return Object.prototype.hasOwnProperty.call(COLORS, tone) ? COLORS[tone] : COLORS.info;
}

function isTone(tone) {
  return Object.prototype.hasOwnProperty.call(COLORS, tone);
}

module.exports = { COLORS, TONES, toneColor, isTone };
