'use strict';

const path = require('node:path');
const { Client, GatewayIntentBits, Partials } = require('discord.js');

const db = require('./src/lib/db');
const { loadEvents } = require('./src/lib/loaders');
const { loadAllCommands } = require('./src/lib/commands');
const { buildAll } = require('./src/lib/slash');

const ROOT = __dirname;

/**
 * Intents: MessageContent is required for prefix commands and automod.
 * GuildMembers is required for join/leave logs and hierarchy checks.
 * GuildModeration is required for the anti-nuke audit-log monitor.
 */
function createClient() {
  return new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildModeration,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.Channel, Partials.GuildMember, Partials.Message],
    allowedMentions: { parse: ['users'], repliedUser: false },
  });
}

function attachEvents(client) {
  const events = loadEvents(path.join(ROOT, 'src', 'events'));
  for (const event of events) {
    const handler = (...args) => {
      Promise.resolve(event.execute(client, ...args)).catch((error) => {
        console.error(`[event:${event.name}] ${error?.stack || error}`);
      });
    };
    if (event.once) client.once(event.name, handler);
    else client.on(event.name, handler);
  }
  return events;
}

async function bootstrap() {
  const token = process.env.DISCORD_TOKEN;
  if (!token) {
    console.error('[boot] DISCORD_TOKEN is missing. Copy .env.example to .env and fill it in, then run `node --env-file=.env index.js`.');
    process.exitCode = 1;
    return null;
  }

  db.init();
  const client = createClient();

  const { commands, aliases, stats } = loadAllCommands();
  client.commands = commands;
  client.aliases = aliases;
  client.commandStats = stats;
  client.slashData = buildAll(commands);
  console.log(
    `[boot] ${stats.total} commands loaded — ${stats.slash} slash (Discord's cap), ${stats.prefixOnly} prefix-only`,
  );

  attachEvents(client);

  client.on('error', (error) => console.error(`[client] ${error?.stack || error}`));
  client.on('warn', (message) => console.warn(`[client] ${message}`));

  process.on('unhandledRejection', (reason) => console.error('[unhandledRejection]', reason));
  process.on('uncaughtException', (error) => console.error('[uncaughtException]', error));

  const shutdown = async (signal) => {
    console.log(`[boot] ${signal} received — shutting down.`);
    await client.destroy().catch(() => {});
    db.close();
    process.exit(0);
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  await client.login(token);
  return client;
}

if (require.main === module) {
  bootstrap().catch((error) => {
    console.error(`[boot] failed: ${error?.stack || error}`);
    process.exit(1);
  });
}

module.exports = { createClient, attachEvents, bootstrap };
