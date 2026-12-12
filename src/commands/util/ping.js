'use strict';

const db = require('../../lib/db');
const { card } = require('../../lib/cards');
const { formatDuration } = require('../../lib/duration');

module.exports = {
  name: 'ping',
  description: 'Latency, uptime and storage status',
  category: 'util',
  aliases: ['pg', 'lat'],
  usage: '',
  guildOnly: false,
  userPermissions: [],
  botPermissions: [],
  options: [],

  async execute(ctx) {
    const started = Date.now();
    const sent = await ctx.reply(card({ tone: 'neutral', title: 'Checking…', body: 'One moment.', toneIcon: false }));
    const roundTrip = Date.now() - started;

    return ctx.reply(
      card({
        tone: 'ok',
        title: 'MAX is online',
        fields: [
          { name: 'Gateway', value: `${Math.round(ctx.client.ws.ping)} ms` },
          { name: 'Round trip', value: `${roundTrip} ms` },
          { name: 'Uptime', value: formatDuration(ctx.client.uptime || 0) },
          { name: 'Storage', value: db.kind },
          { name: 'Servers', value: String(ctx.client.guilds.cache.size) },
          { name: 'Commands', value: String(ctx.client.commands.size) },
        ],
        emojiKey: 'max_star',
        footer: `Node ${process.version} • discord.js ${require('discord.js').version}`,
        thumbnail: ctx.client.user?.displayAvatarURL?.({ size: 128 }) || null,
      }),
    ).catch(() => sent);
  },
};
