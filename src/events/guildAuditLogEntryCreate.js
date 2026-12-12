'use strict';

const antinuke = require('../handlers/antinuke');

module.exports = {
  name: 'guildAuditLogEntryCreate',
  async execute(client, entry, guild) {
    await antinuke.handleAuditEntry(client, entry, guild).catch((error) => {
      console.error(`[antinuke] ${error.stack || error}`);
    });
  },
};
