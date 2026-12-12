'use strict';

/**
 * Deployment doctor — answers "why do I only see 16 slash commands?".
 *
 *   node --env-file=.env scripts/doctor.js
 *
 * It compares what Discord actually has (global + guild scope) with what this code
 * would register, and points at the usual causes: stale deploy, guild/global duplicates,
 * or a deploy that ran before the current code was on disk.
 */

const { REST, Routes } = require('discord.js');
const { loadAllCommands } = require('../src/lib/commands');
const { buildAll } = require('../src/lib/slash');

function names(list) {
  return (list || []).map((command) => command.name).sort();
}

function diff(expected, actual) {
  const missing = expected.filter((name) => !actual.includes(name));
  const extra = actual.filter((name) => !expected.includes(name));
  return { missing, extra };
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

  const rest = new REST({ version: '10' }).setToken(token);
  const { commands, stats } = loadAllCommands();
  const expected = buildAll(commands).map((command) => command.name).sort();

  console.log('MAX deployment doctor');
  console.log('=====================');
  console.log(`Code: ${stats.total} commands — ${stats.slash} slash-enabled, ${stats.prefixOnly} prefix-only`);
  console.log(`Expected slash commands on Discord: ${expected.length}`);

  let me = null;
  try {
    me = await rest.get(Routes.user());
    console.log(`Bot: ${me.username}#${me.discriminator} (${me.id})`);
  } catch (error) {
    console.log(`Bot identity: could not read (${error.message})`);
  }

  let global = [];
  try {
    global = await rest.get(Routes.applicationCommands(clientId));
  } catch (error) {
    console.log(`Global commands: could not read (${error.message})`);
  }

  let guild = [];
  if (guildId) {
    try {
      guild = await rest.get(Routes.applicationGuildCommands(clientId, guildId));
    } catch (error) {
      console.log(`Guild commands: could not read (${error.message})`);
    }
  }

  console.log('');
  console.log(`Discord global: ${global.length}`);
  console.log(`Discord guild (${guildId || 'GUILD_ID unset'}): ${guild.length}`);

  const globalNames = names(global);
  const guildNames = names(guild);
  const both = globalNames.filter((name) => guildNames.includes(name));

  if (both.length) {
    console.log('');
    console.log(`⚠ ${both.length} commands are registered BOTH globally and in the guild -> duplicates in Discord.`);
    console.log('  Fix: keep one scope. Use GUILD_ID for dev, or delete the guild copies.');
  }

  const scope = guildId ? guildNames : globalNames;
  const { missing, extra } = diff(expected, scope);

  if (!scope.length) {
    console.log('');
    console.log('✗ That scope has no commands at all. Run `npm run deploy` (and wait up to 1h for global).');
  } else if (missing.length) {
    console.log('');
    console.log(`✗ ${missing.length} slash commands are missing from Discord, e.g.:`);
    console.log(`  ${missing.slice(0, 12).join(', ')}${missing.length > 12 ? ', …' : ''}`);
    console.log('  Cause: the deploy ran before this code existed, or it failed part-way.');
    console.log('  Fix: `npm run deploy:force` (clears the scope first, then registers all).');
  } else {
    console.log('');
    console.log('✓ Discord has every slash command this code expects.');
  }

  if (extra.length) {
    console.log('');
    console.log(`⚠ ${extra.length} commands exist on Discord but not in this code (stale):`);
    console.log(`  ${extra.slice(0, 12).join(', ')}${extra.length > 12 ? ', …' : ''}`);
    console.log('  Fix: `npm run deploy:force` to prune them.');
  }

  console.log('');
  console.log('Reminders: global commands can take up to 1 hour to appear; guild commands are instant.');
  console.log('If the bot is offline, run `npm run deploy` from the same code the bot runs.');
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error?.stack || error);
    process.exit(1);
  });
}

module.exports = { main, diff, names };
