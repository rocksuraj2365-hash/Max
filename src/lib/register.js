'use strict';

const { REST, Routes } = require('discord.js');
const { buildAll } = require('./slash');

/**
 * Keep slash commands in sync on boot.
 *
 * Discord caps an app at 100 chat-input commands, so only `slashEnabled` ones are sent.
 * Registration is skipped when Discord already has exactly that set — a restart should
 * not burn the daily command-update budget. Set AUTO_DEPLOY=false to disable.
 */

function scopeRoute(client) {
  const guildId = process.env.GUILD_ID;
  return guildId
    ? Routes.applicationGuildCommands(client.user.id, guildId)
    : Routes.applicationCommands(client.user.id);
}

function sameSet(a, b) {
  if (a.length !== b.length) return false;
  const left = [...a].sort().join('\u0000');
  const right = [...b].sort().join('\u0000');
  return left === right;
}

async function ensureRegistered(client, { rest = null, force = false } = {}) {
  const body = buildAll(client.commands);
  const clientRest = rest || new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  const route = scopeRoute(client);
  const scope = process.env.GUILD_ID ? `guild ${process.env.GUILD_ID}` : 'global';

  const existing = await clientRest.get(route).catch(() => null);
  const current = Array.isArray(existing) ? existing.map((command) => command.name) : [];
  const wanted = body.map((command) => command.name);

  if (!force && existing && sameSet(current, wanted)) {
    return { changed: false, count: body.length, scope, current: current.length };
  }

  await clientRest.put(route, { body });
  return { changed: true, count: body.length, scope, before: current.length };
}

module.exports = { ensureRegistered, scopeRoute, sameSet };
