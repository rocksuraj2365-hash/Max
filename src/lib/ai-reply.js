'use strict';

const db = require('./db');
const aiLib = require('./ai');
const threads = require('./ai-threads');
const live = require('./live-ai');
const { card, cut, err } = require('./cards');

// Reuse the exact tool registry and guarded executor used by !ai. Loaded lazily to
// avoid coupling the message listener to command initialization order.
function aiTools() {
  return require('../commands/util/ai');
}

function toolContext(client, message) {
  return {
    client,
    guild: message.guild,
    guildId: message.guild?.id || null,
    channel: message.channel,
    member: message.member || null,
    memberPermissions: message.member?.permissions || null,
    author: message.author,
    isSlash: false,
    channelArg: async () => message.channel,
  };
}

// Channel-wide conversation state is deliberately bounded and in-memory.
const channelHistory = new Map();
const channelLastReply = new Map();
const userLastReply = new Map();
const CHANNEL_COOLDOWN_MS = 6000;
const USER_COOLDOWN_MS = 12000;
const MAX_CHANNELS = 100;
const MAX_TURNS = 16;

function trimMap(map, max = MAX_CHANNELS) {
  if (map.size <= max) return;
  const first = map.keys().next().value;
  map.delete(first);
}

function isCommand(message, client) {
  const content = String(message.content || '').trim();
  const prefix = process.env.PREFIX || '!';
  if (!content) return false;
  if (content.startsWith(prefix) || new RegExp(`^<@!?\\d+>\\s*`).test(content)) return true;
  const first = content.split(/\s+/, 1)[0].toLowerCase();
  return Boolean(client?.commands?.has?.(first) || client?.aliases?.has?.(first));
}

function channelChatEnabled(message) {
  if (!message.guild?.id || !message.channel?.id) return false;
  return Boolean(db.getConfig(message.guild.id, `ai.channelChat.${message.channel.id}`, false));
}

/** Continue an AI reply thread, or answer ordinary messages in an opted-in channel. */
async function handle(client, message) {
  if (!message?.guild || message.author?.bot || message.system || !message.content?.trim()) return false;
  if (!aiLib.configured()) return false;

  // Explicit replies to a MAX answer always take priority over channel auto-chat.
  const ref = message.reference?.messageId;
  const thread = ref ? threads.get(ref) : null;
  if (thread) {
    // A saved reply thread belongs to its creator and original channel/server.
    // Do not let another member attach to it or carry context across channels.
    if (String(thread.userId || '') !== String(message.author.id || '')) return false;
    if (thread.guildId && String(thread.guildId) !== String(message.guild.id)) return false;
    if (thread.channelId && String(thread.channelId) !== String(message.channel.id)) return false;
    const history = thread.history || [];
    const commandTools = aiTools();
    const toolCtx = { ...toolContext(client, message), userPrompt: message.content };
    const requiresDiscordAction = /(?:create|make|banao|bana\s*do).{0,35}\b(channel|role)\b|\b(channel|role)\b.{0,35}(?:create|make|banao|bana\s*do)|\bslowmode\b|\b(send|post|bhej|bhejo)\b.{0,50}\b(channel|message)\b/i.test(message.content);
    const result = await live.respond(message, {
      prompt: message.content,
      history,
      system: `${aiLib.DEFAULT_SYSTEM} This is a continuation of a Discord conversation. You have the same safe tools as a normal MAX AI request. Use them whenever the user asks for current server data, web information or an allowed Discord action. Never claim an action happened without a successful tool result.`,
      tools: commandTools.AI_FUNCTION_TOOLS,
      executeTool: (name, args) => commandTools.runAiTool(name, args, toolCtx),
      maxToolCalls: 4,
      toolChoice: requiresDiscordAction ? { type: 'function', function: { name: 'discord_action' } } : 'auto',
    });
    if (!result.ok) {
      await result.send(err('AI could not answer', aiLib.explain(result)));
      return true;
    }
    const turns = [...history, { role: 'user', content: message.content }, { role: 'assistant', content: result.text }].slice(-16);
    const sent = await result.send(card({
      tone: 'info',
      emojiKey: 'max_ai',
      title: 'MAX AI',
      body: cut(result.text, 3200),
      footer: 'Max AI • Developed By @notmaxxz • reply karke aage baat karo',
    }));
    if (sent?.id) {
      threads.remember(sent.id, { userId: message.author.id, history: turns, model: result.model, guildId: message.guild.id, channelId: message.channel.id });
    }
    return true;
  }

  if (!channelChatEnabled(message) || isCommand(message, client)) return false;

  const now = Date.now();
  const channelId = String(message.channel.id);
  const userKey = channelId + ':' + message.author.id;
  const prior = channelHistory.get(channelId) || [];
  const userTurn = { role: 'user', content: String(message.author.username || 'Member') + ': ' + String(message.content).slice(0, 8000) };
  const channelCooling = now - (channelLastReply.get(channelId) || 0) < CHANNEL_COOLDOWN_MS;
  const userCooling = now - (userLastReply.get(userKey) || 0) < USER_COOLDOWN_MS;
  if (channelCooling || userCooling) {
    channelHistory.set(channelId, [...prior, userTurn].slice(-MAX_TURNS));
    trimMap(channelHistory);
    return false;
  }

  channelLastReply.set(channelId, now);
  userLastReply.set(userKey, now);
  trimMap(channelLastReply);
  trimMap(userLastReply);
  const commandTools = aiTools();
  const toolCtx = { ...toolContext(client, message), userPrompt: message.content };
  const requiresDiscordAction = /(?:create|make|banao|bana\s*do).{0,35}\b(channel|role)\b|\b(channel|role)\b.{0,35}(?:create|make|banao|bana\s*do)|\bslowmode\b|\b(send|post|bhej|bhejo)\b.{0,50}\b(channel|message)\b/i.test(message.content);
  const result = await live.respond(message, {
    prompt: `In #${message.channel.name || 'this-channel'}, ${message.author.username || message.author.tag} said: ${message.content.slice(0, 10000)}. If this is an explicit request to perform a supported Discord action, call the matching function tool and wait for its real result. Do not merely describe or simulate the action.`,
    history: prior,
    system: `${aiLib.DEFAULT_SYSTEM} You are participating in an opt-in public Discord channel conversation. You can use the supplied read-only and Discord action tools. For a clear request such as creating a channel, creating a role, setting slowmode or sending a message, use the discord_action tool. The backend checks both the member's and MAX's permissions. If denied, explain the exact permission failure. Never say you lack tools when tools are supplied. Follow the ongoing conversation, be welcoming to different members, do not expose private data, and keep replies concise.`,
    maxTokens: 450,
    tools: commandTools.AI_FUNCTION_TOOLS,
    executeTool: (name, args) => commandTools.runAiTool(name, args, toolCtx),
    maxToolCalls: 4,
    toolChoice: requiresDiscordAction
      ? { type: 'function', function: { name: 'discord_action' } }
      : 'auto',
  });
  if (!result.ok) {
    channelLastReply.delete(channelId);
    await result.discard();
    return false;
  }

  const turns = [...prior, userTurn, { role: 'assistant', content: result.text }].slice(-MAX_TURNS);
  channelHistory.set(channelId, turns);
  trimMap(channelHistory);

  const sent = await result.send(card({
    tone: 'info',
    emojiKey: 'max_ai',
    title: 'MAX',
    body: cut(result.text, 1800),
    footer: `Max AI • Developed By @notmaxxz • channel chat${result.toolsUsed ? ` • ${result.toolsUsed} tool(s) used` : ''}`,
  }));

  if (sent?.id) {
    threads.remember(sent.id, {
      userId: message.author.id,
      history: turns,
      model: result.model,
      guildId: message.guild.id,
      channelId: message.channel.id,
    });
  }
  return true;
}

/** "@MAX <sawaal>" starts a live chat when the text is not a command. */
async function mention(client, message) {
  const match = new RegExp(`^<@!?${client.user.id}>\\s*`);
  const content = String(message.content || '').trim();
  if (!match.test(content) || !aiLib.configured()) return false;
  const userKey = 'mention:' + message.author.id;
  if (Date.now() - (userLastReply.get(userKey) || 0) < USER_COOLDOWN_MS) return false;
  userLastReply.set(userKey, Date.now());
  trimMap(userLastReply);
  const prompt = content.replace(match, '').trim() || 'Hello!';
  const commandTools = aiTools();
  const toolCtx = { ...toolContext(client, message), userPrompt: prompt };
  const result = await live.respond(message, {
    prompt,
    tools: commandTools.AI_FUNCTION_TOOLS,
    executeTool: (name, args) => commandTools.runAiTool(name, args, toolCtx),
    maxToolCalls: 4,
  });
  if (!result.ok) {
    await result.send(err('AI could not answer', aiLib.explain(result)));
    return true;
  }
  const sent = await result.send(card({ tone: 'info', emojiKey: 'max_ai', title: 'MAX AI', body: cut(result.text, 3200), footer: 'Max AI • reply karke aage baat karo' }));
  if (sent?.id) {
    threads.remember(sent.id, { userId: message.author.id, history: [{ role: 'user', content: prompt }, { role: 'assistant', content: result.text }], model: result.model, guildId: message.guild.id, channelId: message.channel.id });
  }
  return true;
}

module.exports = { handle, mention };
