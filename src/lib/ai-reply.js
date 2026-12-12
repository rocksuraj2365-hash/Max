'use strict';

const db = require('./db');
const aiLib = require('./ai');
const threads = require('./ai-threads');
const { card, cut, err } = require('./cards');

// Channel-wide conversation state is deliberately bounded and in-memory.
const channelHistory = new Map();
const channelLastReply = new Map();
const userLastReply = new Map();
const CHANNEL_COOLDOWN_MS = 6000;
const USER_COOLDOWN_MS = 12000;
const MAX_CHANNELS = 100;
const MAX_TURNS = 12;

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
  const first = content.split(/\\s+/, 1)[0].toLowerCase();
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
    const history = thread.userId === message.author.id ? thread.history || [] : [];
    const result = await aiLib.ask({ prompt: message.content, history });
    if (!result.ok) {
      await message.reply(err('AI could not answer', aiLib.explain(result))).catch(() => {});
      return true;
    }
    const turns = [...history, { role: 'user', content: message.content }, { role: 'assistant', content: result.text }].slice(-8);
    const sent = await message.reply(card({
      tone: 'info',
      emojiKey: 'max_ai',
      title: 'MAX AI',
      body: cut(result.text, 3200),
      footer: 'Max AI • Developed By @notmaxxz • reply karke aage baat karo',
    })).catch(() => null);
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
  const userTurn = { role: 'user', content: String(message.author.username || 'Member') + ': ' + String(message.content).slice(0, 1200) };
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
  const result = await aiLib.ask({
    prompt: `In #${message.channel.name || 'this-channel'}, ${message.author.username || message.author.tag} said: ${message.content.slice(0, 1600)}`,
    history: prior,
    system: `${aiLib.DEFAULT_SYSTEM} You are participating in an opt-in public Discord channel conversation. Follow the ongoing conversation, be welcoming to different members, do not expose private data, do not act as a moderator unless explicitly asked through a supported command, and keep replies concise.`,
    maxTokens: 450,
  });
  if (!result.ok) {
    channelLastReply.delete(channelId);
    return false;
  }

  const turns = [...prior, userTurn, { role: 'assistant', content: result.text }].slice(-MAX_TURNS);
  channelHistory.set(channelId, turns);
  trimMap(channelHistory);

  const sent = await message.reply(card({
    tone: 'info',
    emojiKey: 'max_ai',
    title: 'MAX',
    body: cut(result.text, 1800),
    footer: 'Max AI • Developed By @notmaxxz • channel chat',
  })).catch(() => null);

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

module.exports = { handle };
