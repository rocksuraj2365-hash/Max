'use strict';

/**
 * The command registry: 1000 moderation commands from 12 families.
 *
 * The 13 curated commands stay hand-written. Everything here is generated from a
 * catalog of real rules/reasons or from a numeric preset, and every generated command
 * delegates to a curated command — so a preset cannot skip a permission or hierarchy
 * check that the curated command performs.
 *
 * Discord allows 100 chat-input (slash) commands per scope, so the registry marks the
 * 987 generated commands as prefix-first and lets only the highest-priority ones
 * (`SLASH_BUDGET`) register as slash commands. All 1000 work as prefix commands.
 */

const { MODULES } = require('../handlers/automod');
const {
  WARN_RULES,
  BAN_REASONS,
  KICK_REASONS,
  MUTE_RULES,
  UNBAN_REASONS,
} = require('./catalog');
const { handlers } = require('./handlers');
const { caseList, modstats } = require('./extras');

const TARGET_TOTAL = 1000;
const SLASH_LIMIT = 100;

const USER_OPTION = { type: 'user', name: 'user', description: 'Member to act on', required: true };
const OPTIONAL_USER = { type: 'user', name: 'user', description: 'Only act on this member', required: false };
const REASON_OPTION = { type: 'string', name: 'reason', description: 'Why (optional)', required: false, maxLength: 300 };

/** Short form for a generated command: `warn-spam` -> `w-spam`, `purge-25` -> `p25`. */
function shortAlias(name) {
  const table = { warn: 'w', ban: 'b', kick: 'k', mute: 'm', unban: 'u' };
  let match = /^(warn|ban|kick|mute|unban)-(.+)$/.exec(name);
  if (match) return `${table[match[1]]}-${match[2]}`;

  match = /^timeout-(\d+)([mh])$/.exec(name);
  if (match) return `t${match[1]}${match[2]}`;

  match = /^purge-(\d+)$/.exec(name);
  if (match) return `p${match[1]}`;

  match = /^purgeuser-(\d+)$/.exec(name);
  if (match) return `pu${match[1]}`;

  match = /^slowmode-(\d+)$/.exec(name);
  if (match) return `sm${match[1]}`;

  match = /^automod-(.+)-(on|off|status)$/.exec(name);
  if (match) return `am-${match[1]}-${match[2]}`;

  if (name === 'case-list') return 'cl';
  if (name === 'modstats') return 'ms';
  return null;
}

/** Human duration label for timeout presets. */
function durationLabel(minutes) {
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

/** Build every generated command spec. Deterministic: same input, same order. */
function buildGenerated() {
  const commands = [];
  let sequence = 0;

  const add = (spec) => {
    sequence += 1;
    const alias = spec.aliases === undefined ? shortAlias(spec.name) : null;
    commands.push({
      sequence,
      category: 'moderation',
      botPermissions: [],
      ...spec,
      aliases: spec.aliases === undefined ? (alias ? [alias] : []) : spec.aliases,
    });
  };

  // --- Curated-behaviour extras -------------------------------------------------
  add({ ...caseList, priority: 1 });
  add({ ...modstats, priority: 2 });

  // --- Automod switches (6 modules × on / off / status) -------------------------
  let priority = 3;
  for (const module of MODULES) {
    for (const mode of ['on', 'off', 'status']) {
      add({
        name: `automod-${module}-${mode}`,
        description: `Automod: turn ${module} ${mode === 'status' ? 'status view' : mode}`,
        usage: '',
        guildOnly: true,
        userPermissions: [require('discord.js').PermissionsBitField.Flags.ManageGuild],
        options: [],
        priority,
        slashEnabled: true,
        execute: handlers.automod(module, mode),
      });
      priority += 1;
    }
  }

  // --- Timeout presets: 1..99 minutes, 1..48 hours ------------------------------
  const timeoutMinutePriorities = new Map([[10, 21], [15, 22], [30, 23], [45, 24], [60, 25]]);
  for (let minutes = 1; minutes <= 99; minutes += 1) {
    add({
      name: `timeout-${minutes}m`,
      description: `Timeout a member for ${minutes} minute${minutes === 1 ? '' : 's'}`,
      usage: '<user> [reason]',
      guildOnly: true,
      userPermissions: [require('discord.js').PermissionsBitField.Flags.ModerateMembers],
      botPermissions: [require('discord.js').PermissionsBitField.Flags.ModerateMembers],
      options: [USER_OPTION, REASON_OPTION],
      priority: timeoutMinutePriorities.get(minutes) ?? 500,
      slashEnabled: timeoutMinutePriorities.has(minutes),
      execute: handlers.timeoutMinutes(minutes),
    });
  }

  const timeoutHourPriorities = new Map([[1, 26], [6, 27], [12, 28], [24, 29], [48, 30]]);
  for (let hours = 1; hours <= 48; hours += 1) {
    add({
      name: `timeout-${hours}h`,
      description: `Timeout a member for ${hours} hour${hours === 1 ? '' : 's'}`,
      usage: '<user> [reason]',
      guildOnly: true,
      userPermissions: [require('discord.js').PermissionsBitField.Flags.ModerateMembers],
      botPermissions: [require('discord.js').PermissionsBitField.Flags.ModerateMembers],
      options: [USER_OPTION, REASON_OPTION],
      priority: timeoutHourPriorities.get(hours) ?? 500,
      slashEnabled: timeoutHourPriorities.has(hours),
      execute: handlers.timeoutHours(hours),
    });
  }

  // --- Purge presets 1..100 (all messages / one member) -------------------------
  const purgePriorities = new Map([[10, 31], [25, 32], [50, 33], [100, 34]]);
  for (let amount = 1; amount <= 100; amount += 1) {
    add({
      name: `purge-${amount}`,
      description: `Delete ${amount} recent message${amount === 1 ? '' : 's'} (pre-confirmed)`,
      usage: '[user] [reason]',
      guildOnly: true,
      userPermissions: [require('discord.js').PermissionsBitField.Flags.ManageMessages],
      botPermissions: [
        require('discord.js').PermissionsBitField.Flags.ManageMessages,
        require('discord.js').PermissionsBitField.Flags.ReadMessageHistory,
      ],
      options: [OPTIONAL_USER, REASON_OPTION],
      priority: purgePriorities.get(amount) ?? 500,
      slashEnabled: purgePriorities.has(amount),
      execute: handlers.purgeAmount(amount),
    });
  }

  for (let amount = 1; amount <= 100; amount += 1) {
    add({
      name: `purgeuser-${amount}`,
      description: `Delete up to ${amount} messages from one member`,
      usage: '<user> [reason]',
      guildOnly: true,
      userPermissions: [require('discord.js').PermissionsBitField.Flags.ManageMessages],
      botPermissions: [
        require('discord.js').PermissionsBitField.Flags.ManageMessages,
        require('discord.js').PermissionsBitField.Flags.ReadMessageHistory,
      ],
      options: [USER_OPTION, REASON_OPTION],
      priority: amount === 25 ? 35 : 500,
      slashEnabled: amount === 25,
      execute: handlers.purgeUserAmount(amount),
    });
  }

  // --- Slowmode presets 1..120 seconds -----------------------------------------
  const slowmodePriorities = new Map([[5, 36], [30, 37], [60, 38], [120, 39]]);
  for (let seconds = 1; seconds <= 120; seconds += 1) {
    add({
      name: `slowmode-${seconds}`,
      description: `Set slowmode to ${seconds} second${seconds === 1 ? '' : 's'}`,
      usage: '[reason]',
      guildOnly: true,
      userPermissions: [require('discord.js').PermissionsBitField.Flags.ManageChannels],
      botPermissions: [require('discord.js').PermissionsBitField.Flags.ManageChannels],
      options: [REASON_OPTION],
      priority: slowmodePriorities.get(seconds) ?? 500,
      slashEnabled: slowmodePriorities.has(seconds),
      execute: handlers.slowmodeSeconds(seconds),
    });
  }

  // --- Rule / reason catalogs ---------------------------------------------------
  const catalog = [
    { prefix: 'warn', rules: WARN_RULES, handler: handlers.warnRule, startPriority: 60, slash: 20, label: (rule) => `Warn: ${rule.text}` },
    { prefix: 'ban', rules: BAN_REASONS, handler: handlers.banReason, startPriority: 40, slash: 20, label: (rule) => `Ban: ${rule.text}` },
    { prefix: 'kick', rules: KICK_REASONS, handler: handlers.kickReason, startPriority: 80, slash: 5, label: (rule) => `Kick: ${rule.text}` },
    { prefix: 'mute', rules: MUTE_RULES, handler: handlers.muteRule, startPriority: 85, slash: 3, label: (rule) => `Mute 10m: ${rule.text}` },
    { prefix: 'unban', rules: UNBAN_REASONS, handler: handlers.unbanReason, startPriority: 88, slash: 0, label: (rule) => `Unban: ${rule.text}` },
  ];

  for (const family of catalog) {
    family.rules.forEach((rule, index) => {
      const slash = index < family.slash;
      const isUnban = family.prefix === 'unban';
      add({
        name: `${family.prefix}-${rule.slug}`,
        description: family.label(rule).slice(0, 100),
        usage: isUnban ? '<user_id>' : '<user>',
        guildOnly: true,
        userPermissions: [require('discord.js').PermissionsBitField.Flags.ModerateMembers],
        options: isUnban
          ? [{ type: 'string', name: 'user_id', description: 'ID of the banned user', required: true, minLength: 15, maxLength: 20 }]
          : [USER_OPTION],
        priority: slash ? family.startPriority + index : 500 + index,
        slashEnabled: slash,
        execute: family.handler(rule),
      });
    });
  }

  return commands;
}

/** Enforce name limits and uniqueness, then trim to the exact target count. */
function normalise(commands, target) {
  const seen = new Set();
  const clean = [];
  for (const command of commands) {
    if (!/^[a-z0-9-]{1,32}$/.test(command.name)) {
      throw new Error(`Generated name "${command.name}" violates Discord's command-name rules`);
    }
    if (seen.has(command.name)) {
      throw new Error(`Generated name "${command.name}" is duplicated`);
    }
    seen.add(command.name);
    clean.push(command);
  }
  if (clean.length < target) {
    throw new Error(`Only ${clean.length} generated commands were built, ${target} needed`);
  }
  return clean.slice(0, target);
}

/**
 * @param {object} options
 * @param {number} options.curated Number of curated commands already loaded.
 * @param {number} options.total Target for ALL commands (curated + generated).
 */
function buildGeneratedRegistry({ curated = 0, total = TARGET_TOTAL, slashLimit = SLASH_LIMIT } = {}) {
  const generated = normalise(buildGenerated(), Math.max(0, total - curated));

  const slashBudget = Math.max(0, slashLimit - curated);
  const eligible = generated.filter((command) => command.slashEnabled).sort((a, b) => a.priority - b.priority);
  const allowed = new Set(eligible.slice(0, slashBudget).map((command) => command.name));

  const commands = generated.map((command) => ({
    ...command,
    slashEnabled: allowed.has(command.name),
  }));

  const stats = {
    generated: commands.length,
    slash: commands.filter((command) => command.slashEnabled).length,
    prefixOnly: commands.filter((command) => !command.slashEnabled).length,
    slashBudget,
    families: [...new Set(commands.map((command) => command.name.split('-')[0]))],
  };

  return { commands, stats, target: total, slashLimit };
}

module.exports = {
  buildGeneratedRegistry,
  buildGenerated,
  normalise,
  shortAlias,
  TARGET_TOTAL,
  SLASH_LIMIT,
  durationLabel,
};
