'use strict';

const UNITS = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
};

const MAX_DURATION = 28 * 24 * 60 * 60 * 1000; // Discord timeout ceiling

const PATTERN = /^(\d{1,6})\s*(s|m|h|d|w)?$/i;

/**
 * Parse "10m", "2h", "30", "1d" into milliseconds.
 * A bare number is read as minutes. Returns null when unparseable or out of range.
 */
function parseDuration(input, { max = MAX_DURATION } = {}) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null;
    return input > max ? null : Math.floor(input);
  }
  if (typeof input !== 'string') return null;
  const match = PATTERN.exec(input.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  const unit = (match[2] || 'm').toLowerCase();
  const ms = amount * UNITS[unit];
  if (!Number.isFinite(ms) || ms <= 0 || ms > max) return null;
  return ms;
}

/** 3_725_000 -> "1h 2m 5s" */
function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  let rest = Math.floor(ms / 1000);
  const parts = [];
  const table = [
    ['d', 86400],
    ['h', 3600],
    ['m', 60],
    ['s', 1],
  ];
  for (const [unit, size] of table) {
    const value = Math.floor(rest / size);
    if (value > 0) {
      parts.push(`${value}${unit}`);
      rest -= value * size;
    }
  }
  return parts.join(' ') || '0s';
}

/** Human timestamp for a future moment, e.g. "in 10m". */
function fromNow(ms) {
  const when = Math.floor(Date.now() + ms);
  return `<t:${Math.floor(when / 1000)}:R>`;
}

module.exports = { parseDuration, formatDuration, fromNow, MAX_DURATION, UNITS };
