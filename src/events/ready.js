'use strict';

const { ActivityType } = require('discord.js');
const db = require('../lib/db');

module.exports = {
  name: 'ready',
  once: true,
  async execute(client) {
    db.init();
    console.log(
      `[ready] ${client.user.tag} online — ${client.guilds.cache.size} guild(s), ${client.commands.size} command(s), storage=${db.kind}`,
    );

    client.user.setPresence({
      status: 'online',
      activities: [{ name: '/help • keeping the server clean', type: ActivityType.Watching }],
    });
  },
};
