'use strict';

const antinuke = require('../handlers/antinuke');
const automations = require('../lib/automations');

module.exports = {
  name: 'guildAuditLogEntryCreate',
  async execute(client, entry, guild) {
    await antinuke.handleAuditEntry(client, entry, guild).catch((error) => {
      console.error(`[antinuke] ${error.stack || error}`);
    });
    await automations.handleAudit(client, entry, guild).catch((error) => {
      console.error(`[automation] ${error.stack || error}`);
    });
  },
};
