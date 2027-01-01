'use strict';

const { PermissionsBitField } = require('discord.js');
const { runCommand } = require('../lib/runner');
const { createContext } = require('../lib/context');
const { parsePageId } = require('../lib/pagination');
const { handleCommandError } = require('../lib/errors');
const { err } = require('../lib/cards');

/** Options resolved in declared order, so prefix and slash share one positional contract. */
function positionalArgs(command, interaction) {
  const args = [];
  for (const spec of command.options || []) {
    const option = interaction.options.get(spec.name);
    if (!option) {
      args.push(null);
      continue;
    }
    switch (spec.type) {
      case 'user':
      case 'member':
        args.push(option.member || option.user || null);
        break;
      case 'channel':
        args.push(option.channel || null);
        break;
      case 'role':
        args.push(option.role || null);
        break;
      default:
        args.push(option.value);
    }
  }
  return args;
}

/**
 * Button prefixes are richer than command names: `help_nav_moderation` belongs to `help`.
 * Resolving here keeps every pager/nav id stateless.
 */
function resolveButtonCommand(client, prefix) {
  if (!prefix) return undefined;
  return client.commands.get(prefix) || client.commands.get(String(prefix).split('_')[0]);
}

module.exports = {
  name: 'interactionCreate',
  resolveButtonCommand,
  async execute(client, interaction) {
    if (interaction.isChatInputCommand()) {
      const command = client.commands.get(interaction.commandName);
      if (!command) {
        return interaction
          .reply({
            ...err('Unknown command', 'That command is not loaded. Run `/help` to see what exists.'),
            ephemeral: true,
          })
          .catch(() => {});
      }
      return runCommand(command, {
        client,
        interaction,
        args: positionalArgs(command, interaction),
      });
    }

    if (interaction.isButton()) {
      if (String(interaction.customId).startsWith('liveai_stop:')) {
        return require('../lib/live-ai').handleStop(interaction);
      }
      const parsed = parsePageId(interaction.customId);
      if (!parsed) return undefined;

      const ctx = createContext({ client, interaction, args: [] });
      ctx.page = parsed.page;

      try {
        // `help_moderation` / `help_home` route to the `help` command, which reads the
        // prefix to decide which view to rebuild.
        const command = resolveButtonCommand(client, parsed.prefix);
        if (!command?.handlePage) {
          return interaction.update({}).catch(() => {});
        }

        // Page buttons belong to the person who opened the list.
        if (parsed.ownerId !== interaction.user.id) {
          return interaction
            .reply({
              ...err('Not your list', 'Run the command yourself to browse your own view.'),
              ephemeral: true,
            })
            .catch(() => {});
        }

        const needed = command.userPermissions || [];
        const missing = needed.filter((flag) => !interaction.memberPermissions?.has(flag));
        if (missing.length) {
          return interaction
            .reply({ ...err('Missing permission', 'You cannot browse this history.'), ephemeral: true })
            .catch(() => {});
        }

        // The target is carried in the button id, so no server-side state is needed.
        const targetId = parsed.targetId || parsed.ownerId;
        const targetUser = await client.users.fetch(targetId).catch(() => null);

        if (!targetUser) {
          return interaction.reply({ ...err('Member not found', 'That member is no longer available.'), ephemeral: true }).catch(() => {});
        }

        const payload = await command.handlePage(ctx, targetUser, { prefix: parsed.prefix });
        return interaction.update(payload);
      } catch (error) {
        return handleCommandError(ctx, error, { where: 'button' });
      }
    }

    return undefined;
  },
  positionalArgs,
};
