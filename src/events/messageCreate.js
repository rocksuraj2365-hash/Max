'use strict';

const { runCommand } = require('../lib/runner');
const automod = require('../handlers/automod');
const noprefix = require('../lib/noprefix');
const customCommands = require('../lib/custom-commands');
const aiReply = require('../lib/ai-reply');
const { createContext } = require('../lib/context');
const { parseArgs } = require('../lib/args');

function prefixFor() {
  return process.env.PREFIX || '!';
}

/** Strip the prefix (or a bot mention) and return { name, rest } or null. */
function parseCommand(content, client, prefix) {
  const text = String(content || '').trim();
  if (!text) return null;

  const mention = new RegExp(`^<@!?${client.user.id}>\\s*`);
  if (mention.test(text)) {
    const rest = text.replace(mention, '').trim();
    const [name, ...tail] = rest.split(/\s+/);
    return name ? { name: name.toLowerCase(), rest: tail.join(' ') } : null;
  }

  if (!prefix || !text.startsWith(prefix)) return null;
  const rest = text.slice(prefix.length).trim();
  if (!rest) return null;
  const [name, ...tail] = rest.split(/\s+/);
  return { name: name.toLowerCase(), rest: tail.join(' ') };
}

module.exports = {
  name: 'messageCreate',
  async execute(client, message) {
    if (!message?.guild || message.author?.bot || message.system) return;

    // Automod runs on every message, including the ones that are not commands.
    await automod.handleMessage(client, message).catch((error) => {
      console.error(`[automod] ${error.stack || error}`);
    });

    // A reply to an AI answer continues that conversation.
    if (await aiReply.handle(client, message)) return;

    const prefix = prefixFor();
    let parsed = parseCommand(message.content, client, prefix);

    // No-prefix access: the first word is the command name, nothing before it.
    if (!parsed && noprefix.canUse(message.guild.id, message.author.id)) {
      const [first, ...tail] = String(message.content || '').trim().split(/\s+/);
      const candidate = (first || '').toLowerCase();
      const known = client.commands.has(candidate) || client.aliases.has(candidate);
      if (known) parsed = { name: candidate, rest: tail.join(' ') };
    }

    if (!parsed) return aiReply.mention(client, message);

    const command = client.commands.get(parsed.name) || client.commands.get(client.aliases.get(parsed.name));
    if (!command) {
      // AI-generated custom commands (safe action allowlist only).
      const spec = customCommands.find(message.guild.id, parsed.name);
      if (!spec) return aiReply.mention(client, message);
      const ctx = createContext({ client, message, args: parseArgs(parsed.rest), command: null });
      try {
        const payload = await customCommands.execute(spec, ctx);
        return message.reply(payload).catch((error) => console.error(`[custom:${spec.name}] ${error.message}`));
      } catch (error) {
        console.error(`[custom:${spec.name}] ${error.stack || error}`);
        return message.reply({ content: 'That custom command failed — the owner has the stack in the console.' }).catch(() => {});
      }
    }

    // Slash-first commands still work by prefix unless explicitly opted out.
    if (command.prefixEnabled === false) return;

    await runCommand(command, { client, message, args: parseArgs(parsed.rest) });
  },
  parseCommand,
};
