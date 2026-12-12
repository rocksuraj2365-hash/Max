'use strict';

const { ActivityType } = require('discord.js');
const db = require('../lib/db');
const { ensureRegistered } = require('../lib/register');

module.exports = {
  name: 'ready',
  once: true,
  async execute(client) {
    db.init();
    console.log(
      `[ready] ${client.user.tag} online — ${client.guilds.cache.size} guild(s), ${client.commands.size} command(s), storage=${db.kind}`,
    );

    if (process.env.AUTO_DEPLOY !== 'false') {
      try {
        const result = await ensureRegistered(client);
        console.log(
          result.changed
            ? `[commands] registered ${result.count} slash commands (${result.scope}) — was ${result.before ?? 0}`
            : `[commands] ${result.count} slash commands already in sync (${result.scope})`,
        );
      } catch (error) {
        console.error(`[commands] registration failed: ${error?.message || error}`);
        console.error('[commands] run `npm run deploy:force` once from the host.');
      }
    }

    client.user.setPresence({
      status: 'online',
      activities: [{ name: '/help • keeping the server clean', type: ActivityType.Watching }],
    });
  },
};
