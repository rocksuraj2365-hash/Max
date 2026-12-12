'use strict';

const path = require('node:path');
const { loadCommands } = require('./loaders');
const { buildGeneratedRegistry, TARGET_TOTAL, SLASH_LIMIT } = require('../generated/registry');

const COMMAND_DIR = path.join(__dirname, '..', 'commands');

/**
 * Load the curated commands from disk and merge the generated registry on top.
 *
 * Returns `{ commands, aliases, stats }` where every command carries `slashEnabled`.
 * Curated commands always keep their slash registration; generated ones compete for
 * the remaining budget because Discord caps an app at 100 chat-input commands.
 */
function loadAllCommands({ dir = COMMAND_DIR, total = TARGET_TOTAL, slashLimit = SLASH_LIMIT } = {}) {
  const { commands, aliases } = loadCommands(dir);

  const curated = [...commands.values()].map((command) => ({
    ...command,
    slashEnabled: command.slashEnabled !== false,
  }));
  for (const command of curated) commands.set(command.name, command);

  const curatedSlash = curated.filter((command) => command.slashEnabled).length;
  const { commands: generated, stats } = buildGeneratedRegistry({
    curated: curated.length,
    total,
    slashLimit,
  });

  for (const command of generated) {
    if (commands.has(command.name)) {
      throw new Error(`Generated command "/${command.name}" collides with a curated command`);
    }
    commands.set(command.name, command);
    for (const alias of command.aliases || []) {
      if (aliases.has(alias)) throw new Error(`Generated alias "${alias}" collides`);
      aliases.set(alias, command.name);
    }
  }

  return {
    commands,
    aliases,
    stats: {
      ...stats,
      curated: curated.length,
      curatedSlash,
      total: commands.size,
      slash: curatedSlash + stats.slash,
      prefixOnly: stats.prefixOnly + curated.filter((command) => !command.slashEnabled).length,
    },
  };
}

module.exports = { loadAllCommands, COMMAND_DIR };
