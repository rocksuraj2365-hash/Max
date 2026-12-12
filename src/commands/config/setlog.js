'use strict';

const { PermissionsBitField } = require('discord.js');
const db = require('../../lib/db');
const { ok, err } = require('../../lib/cards');
const { LOG_KEYS } = require('../../lib/modlog');

const LABELS = {
  modlog: 'Moderation log',
  joinlog: 'Join log',
  leavelog: 'Leave log',
  messagelog: 'Message edit/delete log',
  automodlog: 'Automod log',
};

module.exports = {
  name: 'setlog',
  description: 'Choose which channel receives each kind of log',
  category: 'config',
  aliases: ['logs', 'setlogs', 'lg'],
  usage: '<type> <channel|clear>',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.ManageGuild],
  botPermissions: [],
  options: [
    {
      type: 'string',
      name: 'type',
      description: 'Which log to configure',
      required: true,
      choices: LOG_KEYS.map((key) => ({ name: LABELS[key], value: key })),
    },
    { type: 'channel', name: 'channel', description: 'Destination channel', required: true },
    { type: 'boolean', name: 'clear', description: 'Remove the destination instead', required: false },
  ],

  async execute(ctx) {
    const type = (ctx.string(0) || '').toLowerCase();
    if (!LOG_KEYS.includes(type)) {
      return ctx.reply(err('Unknown log type', `Valid types: ${LOG_KEYS.join(', ')}.`));
    }

    const clear = ctx.bool(2, false);
    if (clear) {
      db.setConfig(ctx.guild.id, `log.${type}`, null);
      return ctx.reply(ok('Log cleared', `${LABELS[type]} will no longer be posted.`));
    }

    const channel = await ctx.channelArg(1);
    if (!channel?.isTextBased?.()) return ctx.reply(err('Invalid channel', 'Pick a text channel.'));

    const me = ctx.guild.members.me;
    const perms = channel.permissionsFor(me);
    if (!perms?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages])) {
      return ctx.reply(err('I cannot post there', `I need View Channel and Send Messages in <#${channel.id}>.`));
    }

    db.setConfig(ctx.guild.id, `log.${type}`, channel.id);
    return ctx.reply(
      ok('Log configured', `${LABELS[type]} → <#${channel.id}>`, {
        emojiKey: 'max_webhook',
        footer: `Set by ${ctx.author.tag}`,
      }),
    );
  },
  LABELS,
};
