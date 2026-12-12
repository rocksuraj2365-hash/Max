'use strict';

const { PermissionsBitField } = require('discord.js');
const { ok, err, info } = require('../../lib/cards');
const { formatDuration } = require('../../lib/duration');

const MAX_SECONDS = 21600; // Discord's 6h ceiling

module.exports = {
  name: 'slowmode',
  description: 'Set the channel slowmode interval',
  category: 'moderation',
  aliases: ['sm', 'slow'],
  usage: '<seconds|off> [reason]',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.ManageChannels],
  botPermissions: [PermissionsBitField.Flags.ManageChannels],
  options: [
    { type: 'integer', name: 'seconds', description: `Seconds between messages (0-${MAX_SECONDS})`, required: true, min: 0, max: MAX_SECONDS },
    { type: 'string', name: 'reason', description: 'Why', required: false, maxLength: 300 },
  ],

  async execute(ctx) {
    const raw = ctx.arg(0);
    const seconds = /^(off|none|0)$/i.test(String(raw ?? '')) ? 0 : ctx.int(0, null);

    if (seconds === null || !Number.isFinite(seconds) || seconds < 0 || seconds > MAX_SECONDS) {
      return ctx.reply(err('Invalid interval', `Give seconds between 0 and ${MAX_SECONDS}, or \`off\`.`));
    }

    const channel = ctx.channel;
    if (!channel?.isTextBased?.() || typeof channel.setRateLimitPerUser !== 'function') {
      return ctx.reply(err('Wrong channel', 'Slowmode only works in text channels, threads and forums.'));
    }

    const reason = ctx.string(1) || 'No reason provided';
    try {
      await channel.setRateLimitPerUser(seconds, `${ctx.author.tag}: ${reason}`);
    } catch (error) {
      if (error?.code === 50013) {
        return ctx.reply(err('Slowmode failed', 'I need Manage Channels in this channel.'));
      }
      throw error;
    }

    return ctx.reply(
      seconds === 0
        ? ok('Slowmode off', `Removed the rate limit in <#${channel.id}>.`, {
            footer: `Changed by ${ctx.author.tag}`,
          })
        : info('Slowmode set', `Members can post every **${formatDuration(seconds * 1000)}** in <#${channel.id}>.`, {
            fields: [{ name: 'Reason', value: reason }],
            footer: `Changed by ${ctx.author.tag}`,
          }),
    );
  },
  MAX_SECONDS,
};
