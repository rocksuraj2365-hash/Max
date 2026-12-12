'use strict';

const fs = require('node:fs');
const path = require('node:path');
const db = require('./db');

/**
 * Where uploaded application-emoji IDs live.
 *
 * Stored in the database (key `app.emojis`) so it survives restarts on hosts whose
 * working directory is ephemeral, with the old data/emojis.json kept as a fallback for
 * installs that already have it.
 */

const DB_KEY = 'app.emojis';
const FILE = () => path.join(process.cwd(), 'data', 'emojis.json');

function readFile() {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function all() {
  const stored = db.getConfig('app', DB_KEY, null);
  if (stored && typeof stored === 'object' && Object.keys(stored).length) return stored;
  return readFile();
}

function get(name) {
  if (!name) return null;
  return all()[name] || null;
}

function save(map) {
  const clean = map && typeof map === 'object' ? map : {};
  db.setConfig('app', DB_KEY, clean);
  try {
    fs.mkdirSync(path.dirname(FILE()), { recursive: true });
    fs.writeFileSync(FILE(), JSON.stringify(clean, null, 2));
  } catch {
    /* the database copy is the source of truth */
  }
  return clean;
}

function merge(entries) {
  return save({ ...all(), ...entries });
}

function reset() {
  save({});
}

function count() {
  return Object.keys(all()).length;
}

module.exports = { all, get, save, merge, reset, count, DB_KEY };
