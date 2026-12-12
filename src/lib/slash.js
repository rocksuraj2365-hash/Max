'use strict';

const { SlashCommandBuilder } = require('discord.js');

/**
 * Declarative option specs -> discord.js builder.
 * Types: user, member, string, integer, boolean, channel, role, number.
 */
function applyOption(builder, spec) {
  const describe = (option) => {
    option.setName(spec.name).setDescription(spec.description || spec.name);
    if (spec.required) option.setRequired(true);
    if (spec.choices) option.addChoices(...spec.choices);
    return option;
  };

  switch (spec.type) {
    case 'user':
      return builder.addUserOption((o) => describe(o));
    case 'member':
      return builder.addUserOption((o) => describe(o));
    case 'string':
      return builder.addStringOption((o) => {
        describe(o);
        if (spec.minLength) o.setMinLength(spec.minLength);
        if (spec.maxLength) o.setMaxLength(spec.maxLength);
        return o;
      });
    case 'integer':
      return builder.addIntegerOption((o) => {
        describe(o);
        if (Number.isFinite(spec.min)) o.setMinValue(spec.min);
        if (Number.isFinite(spec.max)) o.setMaxValue(spec.max);
        return o;
      });
    case 'number':
      return builder.addNumberOption((o) => describe(o));
    case 'boolean':
      return builder.addBooleanOption((o) => describe(o));
    case 'channel':
      return builder.addChannelOption((o) => {
        describe(o);
        if (spec.channelTypes?.length) o.addChannelTypes(...spec.channelTypes);
        return o;
      });
    case 'role':
      return builder.addRoleOption((o) => describe(o));
    default:
      throw new Error(`Unknown option type "${spec.type}" on /${spec.name}`);
  }
}

/** Build the ApplicationCommand payload for one command module. */
function buildSlashData(command) {
  if (!command?.name) throw new Error('Command is missing a name');
  const builder = new SlashCommandBuilder()
    .setName(command.name)
    .setDescription(command.description || command.name)
    .setDMPermission(command.guildOnly === false);

  for (const spec of command.options || []) applyOption(builder, spec);
  return builder;
}

/** Every slash-enabled command's payload, validated by the builder. */
function buildAll(commands) {
  return [...commands.values()]
    .filter((command) => command.slashEnabled !== false)
    .map((command) => buildSlashData(command).toJSON());
}

module.exports = { buildSlashData, buildAll, applyOption };
