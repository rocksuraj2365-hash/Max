'use strict';

const { PermissionsBitField } = require('discord.js');
const { createContext } = require('./context');
const { handleCommandError, UserError } = require('./errors');
const { err } = require('./cards');
const { isOwner } = require('./owners');

const PERMISSION_NAMES = Object.entries(PermissionsBitField.Flags)
  .filter(([, value]) => typeof value === 'bigint')
  .reduce((acc, [name, value]) => {
    acc[value.toString()] = name;
    return acc;
  }, {});

function permissionLabel(flag) {
  const key = String(flag);
  const name = PERMISSION_NAMES[key] || 'a required permission';
  return name.replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** Checks that apply to every command, both entry points. */
async function guard(command, ctx) {
  if (command.ownerOnly && !isOwner(ctx.author?.id)) {
    return err('Owner only', 'That command is reserved for the bot owner.');
  }
  if (command.guildOnly && !ctx.guild) {
    return err('Server only', 'That command only works inside a server.');
  }
  if (command.dmOnly && ctx.guild) {
    return err('Direct message only', 'That command only works in my DMs.');
  }

  const needed = [...(command.userPermissions || [])];
  // The bot owner bypasses *user* permission checks. Discord's own permissions on
  // the bot are still enforced below, so an owner cannot make the bot do the impossible.
  if (needed.length && !isOwner(ctx.author?.id)) {
    const missing = needed.filter((flag) => !ctx.member?.permissions?.has(flag));
    if (missing.length) {
      return err(
        'Missing permission',
        `You need ${missing.map(permissionLabel).join(', ')} to use \`/${command.name}\`.`,
      );
    }
  }

  const botNeeded = [...(command.botPermissions || [])];
  if (botNeeded.length && ctx.guild?.members?.me) {
    const missing = botNeeded.filter((flag) => !ctx.guild.members.me.permissions.has(flag));
    if (missing.length) {
      return err(
        'I am missing a permission',
        `I need ${missing.map(permissionLabel).join(', ')} for that. Fix my role, then retry.`,
      );
    }
  }
  return null;
}

/** Run one command with guards, timing and the single error path. */
async function runCommand(command, { client, interaction = null, message = null, args = [] }) {
  const ctx = createContext({ client, interaction, message, command, args });
  const started = Date.now();

  try {
    const blocked = await guard(command, ctx);
    if (blocked) return ctx.reply(blocked);

    const result = await command.execute(ctx);
    if (process.env.COMMAND_DEBUG === '1') {
      console.log(`[cmd] /${command.name} ${Date.now() - started}ms`);
    }
    return result;
  } catch (error) {
    return handleCommandError(ctx, error, { where: `/${command.name}` });
  }
}

module.exports = { runCommand, guard, permissionLabel, UserError };
