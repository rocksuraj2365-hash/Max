'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Storage layer. Prefers SQLite (better-sqlite3) and falls back to a JSON document
 * with the exact same synchronous API, so the bot runs in environments where the
 * native module cannot be built.
 *
 * Every write goes through this module: no SQL is ever built from user input.
 */

let impl = null;
let implKind = 'none';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS guild_config (
  guild_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (guild_id, key)
);
CREATE TABLE IF NOT EXISTS warnings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  moderator_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_warnings_lookup ON warnings (guild_id, user_id);
CREATE TABLE IF NOT EXISTS mod_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  moderator_id TEXT NOT NULL,
  action TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_actions_lookup ON mod_actions (guild_id, user_id);
`;

function createSqlite(file) {
  // eslint-disable-next-line global-require
  const Database = require('better-sqlite3');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);

  const q = {
    getConfig: db.prepare('SELECT value FROM guild_config WHERE guild_id = ? AND key = ?'),
    setConfig: db.prepare(
      'INSERT INTO guild_config (guild_id, key, value) VALUES (?, ?, ?) ON CONFLICT(guild_id, key) DO UPDATE SET value = excluded.value',
    ),
    allConfig: db.prepare('SELECT key, value FROM guild_config WHERE guild_id = ?'),
    addWarn: db.prepare(
      'INSERT INTO warnings (guild_id, user_id, moderator_id, reason, created_at) VALUES (?, ?, ?, ?, ?)',
    ),
    listWarn: db.prepare(
      'SELECT id, guild_id, user_id, moderator_id, reason, created_at FROM warnings WHERE guild_id = ? AND user_id = ? ORDER BY id DESC',
    ),
    removeWarn: db.prepare('DELETE FROM warnings WHERE guild_id = ? AND id = ?'),
    clearWarn: db.prepare('DELETE FROM warnings WHERE guild_id = ? AND user_id = ?'),
    addAction: db.prepare(
      'INSERT INTO mod_actions (guild_id, user_id, moderator_id, action, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ),
    listActions: db.prepare(
      'SELECT id, guild_id, user_id, moderator_id, action, reason, created_at FROM mod_actions WHERE guild_id = ? ORDER BY id DESC LIMIT ?',
    ),
    countActions: db.prepare(
      'SELECT COUNT(*) AS n FROM mod_actions WHERE guild_id = ? AND user_id = ? AND action = ? AND created_at >= ?',
    ),
  };

  return {
    kind: 'sqlite',
    getConfig(guildId, key, fallback = null) {
      const row = q.getConfig.get(guildId, key);
      if (!row) return fallback;
      try {
        return JSON.parse(row.value);
      } catch {
        return fallback;
      }
    },
    setConfig(guildId, key, value) {
      q.setConfig.run(guildId, key, JSON.stringify(value ?? null));
      return value ?? null;
    },
    allConfig(guildId) {
      const out = {};
      for (const row of q.allConfig.all(guildId)) {
        try {
          out[row.key] = JSON.parse(row.value);
        } catch {
          out[row.key] = null;
        }
      }
      return out;
    },
    addWarning({ guildId, userId, moderatorId, reason, createdAt = Date.now() }) {
      const info = q.addWarn.run(guildId, userId, moderatorId, reason, createdAt);
      return Number(info.lastInsertRowid);
    },
    listWarnings(guildId, userId) {
      return q.listWarn.all(guildId, userId);
    },
    removeWarning(guildId, id) {
      return q.removeWarn.run(guildId, Number(id)).changes > 0;
    },
    clearWarnings(guildId, userId) {
      return q.clearWarn.run(guildId, userId).changes;
    },
    recordAction({ guildId, userId, moderatorId, action, reason, createdAt = Date.now() }) {
      const info = q.addAction.run(guildId, userId, moderatorId, action, reason, createdAt);
      return Number(info.lastInsertRowid);
    },
    listActions(guildId, limit = 20) {
      return q.listActions.all(guildId, Math.max(1, Math.min(200, Number(limit) || 20)));
    },
    countActions(guildId, userId, action, sinceMs) {
      return q.countActions.get(guildId, userId, action, sinceMs).n;
    },
    close() {
      db.close();
    },
  };
}

function createJson(file) {
  const target = file.endsWith('.json') ? file : `${file}.json`;
  const empty = { guilds: {}, warnings: [], actions: [], seq: { warning: 0, action: 0 } };
  let state = { ...empty };

  try {
    if (fs.existsSync(target)) {
      const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
      state = {
        guilds: parsed.guilds && typeof parsed.guilds === 'object' ? parsed.guilds : {},
        warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
        actions: Array.isArray(parsed.actions) ? parsed.actions : [],
        seq: {
          warning: Number(parsed.seq?.warning) || 0,
          action: Number(parsed.seq?.action) || 0,
        },
      };
    }
  } catch (error) {
    console.warn('[db] could not read JSON store, starting empty:', error.message);
  }

  const persist = () => {
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, JSON.stringify(state, null, 2));
    } catch (error) {
      console.error('[db] failed to persist JSON store:', error.message);
    }
  };

  return {
    kind: 'json',
    getConfig(guildId, key, fallback = null) {
      const row = state.guilds[guildId]?.[key];
      return row === undefined ? fallback : row;
    },
    setConfig(guildId, key, value) {
      state.guilds[guildId] = { ...(state.guilds[guildId] || {}), [key]: value ?? null };
      persist();
      return value ?? null;
    },
    allConfig(guildId) {
      return { ...(state.guilds[guildId] || {}) };
    },
    addWarning({ guildId, userId, moderatorId, reason, createdAt = Date.now() }) {
      state.seq.warning += 1;
      state.warnings.push({
        id: state.seq.warning,
        guild_id: guildId,
        user_id: userId,
        moderator_id: moderatorId,
        reason,
        created_at: createdAt,
      });
      persist();
      return state.seq.warning;
    },
    listWarnings(guildId, userId) {
      return state.warnings
        .filter((w) => w.guild_id === guildId && w.user_id === userId)
        .sort((a, b) => b.id - a.id);
    },
    removeWarning(guildId, id) {
      const before = state.warnings.length;
      state.warnings = state.warnings.filter(
        (w) => !(w.guild_id === guildId && w.id === Number(id)),
      );
      const changed = state.warnings.length !== before;
      if (changed) persist();
      return changed;
    },
    clearWarnings(guildId, userId) {
      const before = state.warnings.length;
      state.warnings = state.warnings.filter(
        (w) => !(w.guild_id === guildId && w.user_id === userId),
      );
      const count = before - state.warnings.length;
      if (count) persist();
      return count;
    },
    recordAction({ guildId, userId, moderatorId, action, reason, createdAt = Date.now() }) {
      state.seq.action += 1;
      state.actions.push({
        id: state.seq.action,
        guild_id: guildId,
        user_id: userId,
        moderator_id: moderatorId,
        action,
        reason,
        created_at: createdAt,
      });
      persist();
      return state.seq.action;
    },
    listActions(guildId, limit = 20) {
      return state.actions
        .filter((a) => a.guild_id === guildId)
        .sort((a, b) => b.id - a.id)
        .slice(0, Math.max(1, Math.min(200, Number(limit) || 20)));
    },
    countActions(guildId, userId, action, sinceMs) {
      return state.actions.filter(
        (a) =>
          a.guild_id === guildId &&
          a.user_id === userId &&
          a.action === action &&
          a.created_at >= sinceMs,
      ).length;
    },
    close() {
      persist();
    },
  };
}

function init({ file } = {}) {
  if (impl) return impl;
  const target = file || process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'max.sqlite');
  try {
    impl = createSqlite(target);
  } catch (error) {
    console.warn(`[db] SQLite unavailable (${error.message}); using JSON store.`);
    impl = createJson(target);
  }
  implKind = impl.kind;
  return impl;
}

function store() {
  return impl || init();
}

module.exports = {
  init,
  store,
  get kind() {
    return implKind;
  },
  getConfig: (...args) => store().getConfig(...args),
  setConfig: (...args) => store().setConfig(...args),
  allConfig: (...args) => store().allConfig(...args),
  addWarning: (...args) => store().addWarning(...args),
  listWarnings: (...args) => store().listWarnings(...args),
  removeWarning: (...args) => store().removeWarning(...args),
  clearWarnings: (...args) => store().clearWarnings(...args),
  recordAction: (...args) => store().recordAction(...args),
  listActions: (...args) => store().listActions(...args),
  countActions: (...args) => store().countActions(...args),
  close: () => (impl ? impl.close() : undefined),
};
