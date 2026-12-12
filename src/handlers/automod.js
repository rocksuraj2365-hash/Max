'use strict';

const { PermissionsBitField } = require('discord.js');
const db = require('../lib/db');
const { warn } = require('../lib/cards');
const { formatDuration } = require('../lib/duration');
const { logTo } = require('../lib/modlog');

const MODULES = ['spam', 'link', 'invite', 'caps', 'mentions', 'duplicate'];

const DEFAULT_SETTINGS = Object.freeze({
  spam: { enabled: false, threshold: 5, action: 'delete', timeoutMinutes: 10 },
  link: { enabled: false, threshold: 0, action: 'delete', timeoutMinutes: 10 },
  invite: { enabled: true, threshold: 0, action: 'delete', timeoutMinutes: 10 },
  caps: { enabled: false, threshold: 70, action: 'delete', timeoutMinutes: 10 },
  mentions: { enabled: false, threshold: 5, action: 'delete', timeoutMinutes: 10 },
  duplicate: { enabled: false, threshold: 3, action: 'delete', timeoutMinutes: 10 },
});

const SPAM_WINDOW_MS = 5000;
const DUPLICATE_WINDOW_MS = 30000;

const INVITE = /(?:discord\.(?:gg|com\/invite|me\/invite)|discordapp\.com\/invite)\/[a-z0-9-]+/i;
const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"']+/gi;

/** Merge stored overrides over the defaults, defensively. */
function getSettings(guildId) {
  const out = {};
  for (const module of MODULES) {
    const stored = guildId ? db.getConfig(guildId, `automod.${module}`, null) : null;
    const base = DEFAULT_SETTINGS[module];
    const merged = { ...base };
    if (stored && typeof stored === 'object') {
      if (typeof stored.enabled === 'boolean') merged.enabled = stored.enabled;
      const threshold = Number(stored.threshold);
      if (Number.isFinite(threshold) && threshold >= 0) merged.threshold = threshold;
      if (['delete', 'timeout', 'log'].includes(stored.action)) merged.action = stored.action;
      const timeout = Number(stored.timeoutMinutes);
      if (Number.isFinite(timeout) && timeout > 0 && timeout <= 40320) merged.timeoutMinutes = timeout;
    }
    out[module] = merged;
  }
  return out;
}

function extractHosts(content) {
  const hosts = [];
  for (const match of String(content).matchAll(URL_PATTERN)) {
    try {
      const raw = match[0].startsWith('http') ? match[0] : `http://${match[0]}`;
      hosts.push(new URL(raw).hostname.toLowerCase());
    } catch {
      hosts.push(match[0].toLowerCase());
    }
  }
  return hosts;
}

function isAllowedHost(host, allowlist) {
  return allowlist.some((entry) => host === entry || host.endsWith(`.${entry}`));
}

/**
 * Pure automod decision. No Discord objects, no side effects — this is what the tests drive.
 * Returns a list of hits: { module, reason, action, timeoutMinutes }.
 */
function evaluate(input, settings, { linkAllowlist = [] } = {}) {
  const {
    content = '',
    mentionCount = 0,
    isBot = false,
    isExempt = false,
    timestamps = [],
    duplicateCount = 0,
    now = Date.now(),
  } = input || {};

  if (isBot || isExempt) return [];

  const hits = [];
  const text = String(content);
  const push = (module) => {
    const config = settings[module];
    if (!config?.enabled) return;
    hits.push({
      module,
      reason: REASONS[module](config),
      action: config.action,
      timeoutMinutes: config.timeoutMinutes,
    });
  };

  // Invite links first: they also match the generic link rule.
  const hasInvite = INVITE.test(text);
  if (hasInvite) push('invite');

  if (!hasInvite) {
    const hosts = extractHosts(text);
    const blocked = hosts.filter((host) => !isAllowedHost(host, linkAllowlist));
    if (blocked.length) push('link');
  }

  const recent = timestamps.filter((stamp) => now - stamp <= SPAM_WINDOW_MS);
  if (settings.spam?.enabled && recent.length >= settings.spam.threshold) push('spam');

  if (settings.mentions?.enabled && mentionCount >= settings.mentions.threshold) push('mentions');

  const letters = text.replace(/[^A-Za-z]/g, '');
  if (settings.caps?.enabled && letters.length >= 10) {
    const upper = letters.replace(/[^A-Z]/g, '').length;
    const percent = Math.round((upper / letters.length) * 100);
    if (percent >= settings.caps.threshold) push('caps');
  }

  if (settings.duplicate?.enabled && duplicateCount >= settings.duplicate.threshold) push('duplicate');

  return hits;
}

const REASONS = {
  spam: (config) => `Sent ${config.threshold}+ messages in ${SPAM_WINDOW_MS / 1000}s`,
  link: () => 'Posted a link that is not on the allowlist',
  invite: () => 'Posted a Discord invite',
  caps: (config) => `Excessive caps (threshold ${config.threshold}%)`,
  mentions: (config) => `Mentioned ${config.threshold}+ people at once`,
  duplicate: (config) => `Repeated the same message ${config.threshold}+ times`,
};

/** In-memory rate state: guild:user -> recent timestamps, and duplicate counters. */
function createTracker() {
  const messages = new Map();
  const duplicates = new Map();

  return {
    note(guildId, userId, content) {
      const key = `${guildId}:${userId}`;
      const now = Date.now();
      const stamps = (messages.get(key) || []).filter((stamp) => now - stamp <= SPAM_WINDOW_MS);
      stamps.push(now);
      messages.set(key, stamps);

      const dkey = `${key}:${content.slice(0, 120)}`;
      const entry = duplicates.get(dkey);
      const count = entry && now - entry.first <= DUPLICATE_WINDOW_MS ? entry.count + 1 : 1;
      duplicates.set(dkey, { first: entry && now - entry.first <= DUPLICATE_WINDOW_MS ? entry.first : now, count });
      return { timestamps: stamps, duplicateCount: count };
    },
    reset(guildId, userId) {
      const prefix = `${guildId}:${userId}`;
      for (const key of [...messages.keys()]) if (key === prefix) messages.delete(key);
      for (const key of [...duplicates.keys()]) if (key.startsWith(`${prefix}:`)) duplicates.delete(key);
    },
    size() {
      return messages.size + duplicates.size;
    },
  };
}

const tracker = createTracker();

/**
 * Run automod for one message. Returns the hits that were acted on.
 */
async function handleMessage(client, message) {
  if (!message?.guild || message.author?.bot || !message.content) return [];

  const member = message.member;
  const exempt =
    member?.id === message.guild.ownerId ||
    member?.permissions?.has(PermissionsBitField.Flags.ManageMessages) ||
    member?.permissions?.has(PermissionsBitField.Flags.Administrator);

  const settings = getSettings(message.guild.id);
  const allowlist = db.getConfig(message.guild.id, 'automod.linkAllowlist', []);
  const { timestamps, duplicateCount } = tracker.note(
    message.guild.id,
    message.author.id,
    message.content,
  );

  const hits = evaluate(
    {
      content: message.content,
      mentionCount: message.mentions?.users?.size || 0,
      isBot: message.author.bot,
      isExempt: Boolean(exempt),
      timestamps,
      duplicateCount,
    },
    settings,
    { linkAllowlist: Array.isArray(allowlist) ? allowlist : [] },
  );

  if (!hits.length) return [];

  const worst = hits.find((hit) => hit.action === 'timeout') || hits[0];

  if (worst.action !== 'log') {
    await message.delete().catch((error) => console.warn(`[automod] delete failed: ${error.message}`));
  }

  if (worst.action === 'timeout' && member?.moderatable) {
    const ms = Math.min(28 * 24 * 60 * 60 * 1000, worst.timeoutMinutes * 60 * 1000);
    await member.timeout(ms, `Automod: ${worst.reason}`).catch((error) => console.warn(`[automod] timeout failed: ${error.message}`));

    await message.author
      .send(
        warn(
          `Automod in ${message.guild.name}`,
          `**Reason** ${worst.reason}\n**Timeout** ${formatDuration(ms)}`,
          { emojiKey: 'shield' },
        ),
      )
      .catch(() => {});
  }

  db.recordAction({
    guildId: message.guild.id,
    userId: message.author.id,
    moderatorId: client.user?.id || 'automod',
    action: `automod:${worst.module}`,
    reason: worst.reason,
  });

  await logTo(
    message.guild,
    'automodlog',
    warn(
      'Automod action',
      `**Member** ${message.author.tag} \`${message.author.id}\`\n**Channel** <#${message.channel.id}>\n**Reason** ${worst.reason}\n**Action** ${worst.action}`,
      { fields: [{ name: 'Message', value: message.content.slice(0, 500) || '—' }] },
    ),
  );

  return hits;
}

module.exports = {
  MODULES,
  DEFAULT_SETTINGS,
  SPAM_WINDOW_MS,
  DUPLICATE_WINDOW_MS,
  REASONS,
  getSettings,
  evaluate,
  extractHosts,
  isAllowedHost,
  createTracker,
  tracker,
  handleMessage,
};
