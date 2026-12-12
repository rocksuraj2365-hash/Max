'use strict';

/**
 * Register slash commands.
 *   node --env-file=.env scripts/deploy-commands.js
 *
 * Discord allows 100 chat-input commands per scope, so only `slashEnabled` commands are
 * registered. The other 900 commands are prefix-only by design and need no registration.
 * GUILD_ID set -> instant guild-scoped registration (dev).
 * GUILD_ID unset -> global registration (can take up to an hour to appear).
 */

const { REST, Routes } = require('discord.js');
const { loadAllCommands } = require('../src/lib/commands');
const { buildAll } = require('../src/lib/slash');

const DISCORD_SLASH_LIMIT = 100;

/** `--force` clears the scope first, which removes stale commands from older deploys. */
function wantsForce() {
  return process.argv.includes('--force');
}

async function main() {
  const token = process.env.DISCORD_TOKEN;
  const clientId = process.env.CLIENT_ID;
  const guildId = process.env.GUILD_ID;

  if (!token || !clientId) {
    console.error('DISCORD_TOKEN and CLIENT_ID are required.');
    process.exitCode = 1;
    return;
  }

  const { commands, stats } = loadAllCommands();
  const body = buildAll(commands);

  if (body.length > DISCORD_SLASH_LIMIT) {
    console.error(`Refusing to register ${body.length} commands — Discord's limit is ${DISCORD_SLASH_LIMIT}.`);
    process.exitCode = 1;
    return;
  }

  const rest = new REST({ version: '10' }).setToken(token);
  const route = guildId
    ? Routes.applicationGuildCommands(clientId, guildId)
    : Routes.applicationCommands(clientId);

  if (wantsForce()) {
    console.log(`--force: clearing existing commands ${guildId ? `in guild ${guildId}` : 'globally'}…`);
    await rest.put(route, { body: [] });
  }

  const result = await rest.put(route, { body });
  console.log(`Registered ${result.length} slash command(s) ${guildId ? `in guild ${guildId}` : 'globally'}.`);
  console.log(`Prefix-only commands (no registration needed): ${stats.prefixOnly}`);
  console.log(`Total usable commands: ${stats.total}`);
  if (!guildId) {
    console.log('Note: global commands can take up to 1 hour to appear. Set GUILD_ID for instant registration.');
  }
  console.log('Run `npm run deploy:check` to compare what Discord has against this code.');
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error?.stack || error);
    process.exit(1);
  });
}

module.exports = { main, DISCORD_SLASH_LIMIT };
