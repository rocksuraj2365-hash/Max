'use strict';

const db = require('./db');

/**
 * Reply threads: remembers which Discord message was an AI answer (and its history), so a
 * reply to that message continues the same conversation.
 * Stored in the database so a restart does not break the thread.
 */

const DB_KEY = 'app.ai.threads';
const MAX_THREADS = 150;
const TTL_MS = 6 * 60 * 60 * 1000;
const MAX_HISTORY_CHARS = 10000;

function all() {
  const raw = db.getConfig('app', DB_KEY, {});
  return raw && typeof raw === 'object' ? raw : {};
}

function prune(map, now = Date.now()) {
  const out = {};
  for (const [id, entry] of Object.entries(map)) {
    if (!entry || typeof entry !== 'object') continue;
    if (now - Number(entry.at || 0) > TTL_MS) continue;
    out[id] = entry;
  }
  const ids = Object.keys(out);
  if (ids.length > MAX_THREADS) {
    ids.sort((a, b) => Number(out[a].at) - Number(out[b].at));
    for (const id of ids.slice(0, ids.length - MAX_THREADS)) delete out[id];
  }
  return out;
}

function boundedHistory(history) {
  const out = [];
  let remaining = MAX_HISTORY_CHARS;
  for (const turn of (Array.isArray(history) ? history : []).slice(-12).reverse()) {
    if (!turn || !['user', 'assistant'].includes(turn.role) || remaining <= 0) continue;
    const content = String(turn.content || '').slice(0, remaining);
    if (!content) continue;
    out.push({ role: turn.role, content });
    remaining -= content.length;
  }
  return out.reverse();
}

function remember(messageId, { userId, history = [], model = '', guildId = null, channelId = null }) {
  if (!messageId) return null;
  const map = prune(all());
  map[String(messageId)] = {
    userId: String(userId || ''),
    guildId: guildId ? String(guildId) : null,
    channelId: channelId ? String(channelId) : null,
    history: boundedHistory(history),
    model,
    at: Date.now(),
  };
  db.setConfig('app', DB_KEY, map);
  return map[String(messageId)];
}

function get(messageId) {
  if (!messageId) return null;
  const entry = prune(all())[String(messageId)];
  return entry || null;
}

function forget(messageId) {
  const map = prune(all());
  if (!map[String(messageId)]) return false;
  delete map[String(messageId)];
  db.setConfig('app', DB_KEY, map);
  return true;
}

function forgetUser(userId) {
  const id = String(userId || '');
  if (!id) return 0;
  const map = prune(all());
  let removed = 0;
  for (const [messageId, entry] of Object.entries(map)) {
    if (String(entry.userId || '') === id) { delete map[messageId]; removed += 1; }
  }
  if (removed) db.setConfig('app', DB_KEY, map);
  return removed;
}

function count() {
  return Object.keys(prune(all())).length;
}

module.exports = { remember, get, forget, forgetUser, count, prune, boundedHistory, TTL_MS, MAX_THREADS, MAX_HISTORY_CHARS, DB_KEY };
