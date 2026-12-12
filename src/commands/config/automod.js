'use strict';

const { PermissionsBitField } = require('discord.js');
const db = require('../../lib/db');
const { ok, err, info } = require('../../lib/cards');
const { MODULES, DEFAULT_SETTINGS, getSettings } = require('../../handlers/automod');

const ACTIONS = [
  { name: 'delete the message', value: 'delete' },
  { name: 'delete and time the member out', value: 'timeout' },
  { name: 'log only', value: 'log' },
];

module.exports = {
  name: 'automod',
  description: 'Configure the automod modules, or show their status',
  category: 'config',
  aliases: ['am'],
  usage: '[module] [enabled] [threshold] [action]',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.ManageGuild],
  botPermissions: [],
  options: [
    {
      type: 'string',
      name: 'module',
      description: 'Which module (omit to see the status)',
      required: false,
      choices: MODULES.map((module) => ({ name: module, value: module })),
    },
    { type: 'boolean', name: 'enabled', description: 'Turn the module on or off', required: false },
    { type: 'integer', name: 'threshold', description: 'Module-specific threshold', required: false, min: 0, max: 100 },
    { type: 'string', name: 'action', description: 'What to do on a hit', required: false, choices: ACTIONS },
    { type: 'integer', name: 'timeout_minutes', description: 'Timeout length for action=timeout', required: false, min: 1, max: 40320 },
  ],

  async execute(ctx) {
    const module = (ctx.string(0) || '').toLowerCase() || null;

    if (!module) {
      const settings = getSettings(ctx.guild.id);
      const lines = MODULES.map((name) => {
        const config = settings[name];
        return `**${name}** — ${config.enabled ? 'enabled' : 'off'} • action \`${config.action}\` • threshold \`${config.threshold}\``;
      });
      const warnThreshold = Number(db.getConfig(ctx.guild.id, 'automod.warnThreshold', 0)) || 0;
      return ctx.reply(
        info('Automod status', lines.join('\n'), {
          fields: [
            { name: 'Warning escalation', value: warnThreshold > 0 ? `timeout after ${warnThreshold} warnings` : 'off' },
          ],
          emojiKey: 'max_automod',
          footer: 'Change with /automod module:<name> enabled:<true|false> threshold:<n> action:<delete|timeout|log>',
        }),
      );
    }

    if (!MODULES.includes(module)) {
      return ctx.reply(err('Unknown module', `Valid modules: ${MODULES.join(', ')}.`));
    }

    // Module alone means "show me this module" — generated `automod-<module>-status`
    // commands depend on this, and it is the sane reading of a single-argument call.
    if (ctx.arg(1) === undefined && ctx.arg(2) === undefined && ctx.arg(3) === undefined && ctx.arg(4) === undefined) {
      const only = getSettings(ctx.guild.id)[module];
      return ctx.reply(
        info(`Automod — ${module}`, `${only.enabled ? 'Enabled' : 'Off'}`, {
          fields: [
            { name: 'Action', value: only.action },
            { name: 'Threshold', value: String(only.threshold) },
            ...(only.action === 'timeout' ? [{ name: 'Timeout', value: `${only.timeoutMinutes} min` }] : []),
          ],
          footer: `Change with /automod module:${module} enabled:<true|false>`,
        }),
      );
    }

    const current = getSettings(ctx.guild.id)[module];
    const enabled = ctx.arg(1) === undefined || ctx.arg(1) === null ? current.enabled : ctx.bool(1, current.enabled);
    const threshold = ctx.int(2, current.threshold);
    const action = (ctx.string(3) || current.action).toLowerCase();
    const timeoutMinutes = ctx.int(4, current.timeoutMinutes);

    if (!['delete', 'timeout', 'log'].includes(action)) {
      return ctx.reply(err('Invalid action', 'Use `delete`, `timeout` or `log`.'));
    }
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) {
      return ctx.reply(err('Invalid threshold', 'Give a threshold between 0 and 100.'));
    }

    const next = { ...current, enabled, threshold, action, timeoutMinutes };
    db.setConfig(ctx.guild.id, `automod.${module}`, next);

    return ctx.reply(
      ok('Automod updated', `**${module}** — ${enabled ? 'enabled' : 'off'}`, {
        fields: [
          { name: 'Action', value: action },
          { name: 'Threshold', value: String(threshold) },
          ...(action === 'timeout' ? [{ name: 'Timeout', value: `${timeoutMinutes} min` }] : []),
        ],
        footer: `Updated by ${ctx.author.tag} • defaults: ${JSON.stringify(DEFAULT_SETTINGS[module])}`,
      }),
    );
  },
};
