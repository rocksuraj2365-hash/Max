'use strict';

const aiLib = require('./ai');
const threads = require('./ai-threads');
const { card, cut, err } = require('./cards');

/**
 * Continue an AI conversation when someone replies to an AI answer.
 * Returns true when the message was handled (so normal command parsing is skipped).
 */
async function handle(client, message) {
  const ref = message?.reference?.messageId;
  if (!ref || message.author?.bot || !message.content) return false;

  const thread = threads.get(ref);
  if (!thread) return false;
  if (!aiLib.configured()) return false;

  const sameUser = thread.userId === statsUser(message);
  const history = sameUser ? thread.history || [] : [];

  const result = await aiLib.ask({ prompt: message.content, history });
  if (!result.ok) {
    await message.reply(err('AI could not answer', aiLib.explain(result))).catch(() => {});
    return true;
  }

  const turns = [...history, { role: 'user', content: message.content }, { role: 'assistant', content: result.text }].slice(-8);
  const sent = await message
    .reply(
      card({
        tone: 'info',
        emojiKey: 'max_ai',
        size: 'large',
        title: 'MAX AI',
        body: cut(result.text, 3200),
        footer: 'Max AI • Developed By @notmaxxz • reply karke aage baat karo',
      }),
    )
    .catch(() => null);

  if (sent?.id) {
    threads.remember(sent.id, {
      userId: message.author.id,
      history: turns,
      model: result.model,
      guildId: message.guild?.id,
      channelId: message.channel?.id,
    });
  }
  return true;
}

function statsUser(message) {
  return message.author?.id;
}

module.exports = { handle };
