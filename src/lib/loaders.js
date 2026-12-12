'use strict';

const fs = require('node:fs');
const path = require('node:path');

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

/**
 * Load commands from disk. Rejects duplicates loudly — alias/name collisions are
 * the most common source of "command does nothing" bugs.
 */
function loadCommands(dir) {
  const commands = new Map();
  const aliases = new Map();
  const problems = [];

  for (const file of walk(dir)) {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const command = require(file);
    const label = path.relative(process.cwd(), file);
    // A file marked `__removed` is a tombstone for a command that was merged elsewhere.
    if (command && command.__removed) continue;
    if (!command || typeof command !== 'object') {
      problems.push(`${label}: does not export a command object`);
      continue;
    }
    if (typeof command.name !== 'string' || !command.name.trim()) {
      problems.push(`${label}: missing command name`);
      continue;
    }
    if (typeof command.execute !== 'function') {
      problems.push(`${label}: missing execute()`);
      continue;
    }
    if (commands.has(command.name)) {
      problems.push(`${label}: duplicate command name /${command.name}`);
      continue;
    }
    commands.set(command.name, { ...command, file });

    for (const alias of command.aliases || []) {
      if (aliases.has(alias) || commands.has(alias)) {
        problems.push(`${label}: alias "${alias}" is already taken`);
        continue;
      }
      aliases.set(alias, command.name);
    }
  }

  if (problems.length) {
    const error = new Error(`Command loading problems:\n- ${problems.join('\n- ')}`);
    error.problems = problems;
    throw error;
  }
  return { commands, aliases };
}

function loadEvents(dir) {
  const events = [];
  for (const file of walk(dir)) {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const event = require(file);
    if (!event?.name || typeof event.execute !== 'function') {
      throw new Error(`${path.relative(process.cwd(), file)}: events need { name, execute }`);
    }
    events.push(event);
  }
  return events;
}

module.exports = { loadCommands, loadEvents, walk };
