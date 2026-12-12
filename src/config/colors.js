'use strict';

/** One palette for the whole bot. */
const COLORS = Object.freeze({
  ok: 0x2ecc71,
  error: 0xe74c3c,
  warn: 0xf1c40f,
  info: 0x5865f2,
  mod: 0x9b59b6,
  neutral: 0x2b2d31,
});

const TONES = Object.freeze(Object.keys(COLORS));

function toneColor(tone) {
  return Object.prototype.hasOwnProperty.call(COLORS, tone) ? COLORS[tone] : COLORS.info;
}

function isTone(tone) {
  return Object.prototype.hasOwnProperty.call(COLORS, tone);
}

module.exports = { COLORS, TONES, toneColor, isTone };
