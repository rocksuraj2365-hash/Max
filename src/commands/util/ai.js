'use strict';

const db = require('../../lib/db');
const { card, err, warn, cut, bar } = require('../../lib/cards');
const aiLib = require('../../lib/ai');
const searchLib = require('../../lib/search');
const threads = require('../../lib/ai-threads');

const DAILY_LIMIT = 40;
const history = new Map();

function today() {
  return new Date().toISOString().slice(0, 10);
}

function getUsage(guildId, userId) {
  const bucket = db.getConfig(guildId || 'dm', `ai.usage.${today()}`, {}) || {};
  return Number(bucket[userId]) || 0;
}

function bumpUsage(guildId, userId) {
  const bucket = { ...(db.getConfig(guildId || 'dm', `ai.usage.${today()}`, {}) || {}) };
  bucket[userId] = (Number(bucket[userId]) || 0) + 1;
  db.setConfig(guildId || 'dm', `ai.usage.${today()}`, bucket);
  return bucket[userId];
}

/** One entry point: `!ai <anything>`. Behaviour is inferred from the text. */
function wantsWeb(text) {
  return /^(search|google|web)\b|search karo|google karo|latest|aaj ka|news|kitna (hai|chal)|price/i.test(String(text));
}

function wantsStatus(text) {
  return /^(status|health|kaise ho)$/i.test(String(text).trim());
}

function wantsReset(text) {
  return /^(reset|clear|bhool jao)$/i.test(String(text).trim());
}

module.exports = {
  name: 'ai',
  description: 'Ask MAX anything — !ai <question> (reply to continue)',
  category: 'util',
  aliases: ['ask', 'chat'],
  usage: '<question>',
  guildOnly: false,
  userPermissions: [],
  botPermissions: [],
  options: [
    { type: 'string', name: 'prompt', description: 'Kuch bhi pucho — baat karo, search karo, help lo', required: true, maxLength: 2000 },
  ],

  async execute(ctx) {
    const prompt = (ctx.string(0) || ctx.rest(0) || '').trim();

    if (!prompt) {
      return ctx.reply(err('Kuch pucho', '`!ai kya haal hai` — bas ek hi command, sab kuch isi se.'));
    }

    if (wantsReset(prompt)) {
      history.delete(`${ctx.guildId}:${ctx.author.id}`);
      return ctx.reply(card({ tone: 'ok', emojiKey: 'max_ok', title: 'Memory clear', body: 'Nayi baat shuru karo.' }));
    }

    if (wantsStatus(prompt)) {
      const used = getUsage(ctx.guildId, ctx.author.id);
      return ctx.reply(
        card({
          tone: aiLib.configured() ? 'ok' : 'warn',
          emojiKey: 'max_ai',
          title: 'AI status',
          body: aiLib.configured() ? `Ready — ${aiLib.config().provider} • \`${aiLib.config().model}\`` : 'Not configured — `AI_API_KEY` missing.',
          fields: [
            { name: 'Web search', value: searchLib.provider() ? `${searchLib.provider()} ready` : 'off (add BRAVE_API_KEY)' },
            { name: 'Your usage today', value: `${used}/${DAILY_LIMIT} — ${bar((used / DAILY_LIMIT) * 100)}` },
            { name: 'Threads', value: `${threads.count()} reply threads live` },
          ],
          footer: 'Reply to any AI answer to continue that conversation',
        }),
      );
    }

    if (!aiLib.configured()) {
      return ctx.reply(
        warn('AI not enabled', 'Host me `AI_API_KEY` nahi hai. Panel env me daalo aur restart karo.', {
          fields: [{ name: 'Env', value: '`AI_API_KEY` (Groq `gsk_…` auto-detect), `AI_MODEL` optional' }],
        }),
      );
    }

    const used = getUsage(ctx.guildId, ctx.author.id);
    if (used >= DAILY_LIMIT) {
      return ctx.reply(warn('Daily limit', `${DAILY_LIMIT} answers ho gaye aaj. Kal try karo.`));
    }

    const key = `${ctx.guildId}:${ctx.author.id}`;
    const prior = history.get(key) || [];
    let question = prompt;
    let sources = [];

    await ctx.defer(false);

    if (wantsWeb(prompt) && searchLib.provider()) {
      const found = await searchLib.search(prompt, { limit: 5 });
      if (found.ok) {
        sources = found.results;
        question = [`Sawaal: ${prompt}`, 'In results ko use karo, [1] [2] se cite karo, short rakho.', searchLib.asContext(found)].join('\n\n');
      }
    }

    const result = await aiLib.ask({ prompt: question, history: prior });
    if (!result.ok) return ctx.reply(err('AI could not answer', aiLib.explain(result)));

    const turns = [...prior, { role: 'user', content: prompt }, { role: 'assistant', content: result.text }].slice(-8);
    history.set(key, turns);
    const count = bumpUsage(ctx.guildId, ctx.author.id);

    const payload = card({
      tone: 'info',
      emojiKey: 'max_ai',
      title: 'MAX AI',
      body: cut(result.text, 3200),
      fields: sources.length
        ? [{ name: 'Sources', value: sources.slice(0, 5).map((entry, index) => `[${index + 1}] ${cut(entry.title, 60)} — ${entry.url}`).join('\n') }]
        : [],
      footer: `${result.model} • ${count}/${DAILY_LIMIT} • is message ko reply karke aage baat karo`,
    });

    const sent = await ctx.reply(payload);
    const messageId = sent?.id || (ctx.isSlash ? (await ctx.interaction.fetchReply().catch(() => null))?.id : null);
    if (messageId) {
      threads.remember(messageId, {
        userId: ctx.author.id,
        history: turns,
        model: result.model,
        guildId: ctx.guildId,
        channelId: ctx.channel?.id,
      });
    }
    return sent;
  },

  DAILY_LIMIT,
  wantsWeb,
  wantsStatus,
  wantsReset,
  history,
};
