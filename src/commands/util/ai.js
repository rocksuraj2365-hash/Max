'use strict';

const db = require('../../lib/db');
const { card, ok, err, warn, cut, bar } = require('../../lib/cards');
const aiLib = require('../../lib/ai');

const DAILY_LIMIT = 20;
const history = new Map();

function today() {
  return new Date().toISOString().slice(0, 10);
}

function usageKey(guildId) {
  return `ai.usage.${today()}`;
}

function getUsage(guildId, userId) {
  const bucket = db.getConfig(guildId || 'dm', usageKey(guildId), {}) || {};
  return Number(bucket[userId]) || 0;
}

function bumpUsage(guildId, userId) {
  const key = usageKey(guildId);
  const bucket = { ...(db.getConfig(guildId || 'dm', key, {}) || {}) };
  bucket[userId] = (Number(bucket[userId]) || 0) + 1;
  db.setConfig(guildId || 'dm', key, bucket);
  return bucket[userId];
}

module.exports = {
  name: 'ai',
  description: 'Ask MAX anything — moderation help, rules, wording, ideas',
  category: 'util',
  aliases: ['ask', 'chat'],
  usage: '[ask|status|reset] [question]',
  guildOnly: false,
  userPermissions: [],
  botPermissions: [],
  options: [
    {
      type: 'string',
      name: 'action',
      description: 'ask a question, show status, or reset your chat memory',
      required: false,
      choices: [
        { name: 'ask', value: 'ask' },
        { name: 'status', value: 'status' },
        { name: 'reset', value: 'reset' },
        { name: 'models', value: 'models' },
      ],
    },
    { type: 'string', name: 'prompt', description: 'Your question', required: false, maxLength: 2000 },
    { type: 'boolean', name: 'web', description: 'Search the web first and cite sources', required: false },
  ],

  async execute(ctx) {
    const first = (ctx.string(0) || '').toLowerCase();
    const action = ['ask', 'status', 'reset', 'models'].includes(first) ? first : 'ask';
    const prompt = action === 'ask' ? (action === first ? ctx.rest(1) : ctx.rest(0)) : '';

    if (action === 'status') {
      const used = getUsage(ctx.guildId, ctx.author.id);
      return ctx.reply(
        card({
          tone: aiLib.configured() ? 'ok' : 'warn',
          title: 'AI status',
          body: aiLib.configured()
            ? `Ready — ${aiLib.config().provider} • model \`${aiLib.config().model}\``
            : 'Not configured — `AI_API_KEY` missing on the host.',
          fields: [
            { name: 'Endpoint', value: cut(aiLib.config().base, 120) },
            { name: 'Your usage today', value: `${used}/${DAILY_LIMIT} — ${bar((used / DAILY_LIMIT) * 100)}` },
            { name: 'Chat memory', value: `${(history.get(`${ctx.guildId}:${ctx.author.id}`) || []).length} turns` },
          ],
          footer: 'Groq keys (gsk_…) are detected automatically; any OpenAI-compatible endpoint works',
        }),
      );
    }

    if (action === 'models') {
      await ctx.defer(true);
      const list = await aiLib.listModels();
      if (!list.ok) return ctx.reply(err('Could not list models', aiLib.explain({ reason: list.reason })));
      const usable = list.ids.filter((id) => !/whisper|tts|orpheus|guard|allam/i.test(id));
      return ctx.reply(
        card({
          tone: 'info',
          title: 'Models your key can use',
          body: usable.length ? usable.map((id) => `\`${id}\``).join('\n') : 'None — check the key.',
          fields: [
            { name: 'Trying in order', value: aiLib.config().models.map((id) => `\`${id}\``).join(' → ') },
            { name: 'Audio / other', value: list.ids.filter((id) => !usable.includes(id)).join(', ') || 'none' },
          ],
          footer: 'Set AI_MODEL to force one',
        }),
      );
    }

    if (action === 'reset') {
      history.delete(`${ctx.guildId}:${ctx.author.id}`);
      return ctx.reply(ok('Memory cleared', 'Your next question starts fresh.'));
    }

    if (!prompt.trim()) {
      return ctx.reply(err('Nothing asked', 'Use `/ai prompt:<your question>` or `!ai how do I stop raid spam?`'));
    }
    if (!aiLib.configured()) {
      return ctx.reply(
        warn('AI not enabled', 'The host is missing `AI_API_KEY`. Add it in the panel environment variables and restart — the command will work immediately after.', {
          fields: [{ name: 'Env', value: '`AI_API_KEY` (required), `AI_MODEL`, `AI_BASE_URL` (optional)' }],
        }),
      );
    }

    const used = getUsage(ctx.guildId, ctx.author.id);
    if (used >= DAILY_LIMIT) {
      return ctx.reply(warn('Daily limit reached', `You have used ${DAILY_LIMIT} AI answers today. Try again tomorrow.`));
    }

    const wantWeb = ctx.bool(2, false);
    let sources = [];
    let grounded = prompt;

    if (wantWeb) {
      const searchLib = require('../../lib/search');
      await ctx.defer(false);
      const found = await searchLib.search(prompt, { limit: 5 });
      if (!found.ok) {
        return ctx.reply(warn('Web search off', searchLib.explain(found), {
          fields: [{ name: 'Setup', value: '`BRAVE_API_KEY` (free 2k/month), `TAVILY_API_KEY`, or your own `SEARX_URL`' }],
        }));
      }
      sources = found.results;
      grounded = [
        `Question: ${prompt}`,
        'Use these search results. Cite them as [1], [2]… Keep the answer short.',
        searchLib.asContext(found),
      ].join('\n\n');
    } else {
      await ctx.defer(false);
    }

    const key = `${ctx.guildId}:${ctx.author.id}`;
    const result = await aiLib.ask({ prompt: grounded, history: wantWeb ? [] : history.get(key) || [] });

    if (!result.ok) {
      return ctx.reply(
        err('AI could not answer', aiLib.explain(result), {
          fields: result.detail ? [{ name: 'Provider said', value: cut(result.detail, 500) }] : [],
        }),
      );
    }

    const turns = history.get(key) || [];
    turns.push({ role: 'user', content: prompt }, { role: 'assistant', content: result.text });
    history.set(key, turns.slice(-8));
    const count = bumpUsage(ctx.guildId, ctx.author.id);

    return ctx.reply(
      card({
        tone: 'info',
        title: 'MAX AI',
        body: cut(result.text, 3200),
        emojiKey: 'max_ai',
        fields: sources.length
          ? [{ name: 'Sources', value: sources.slice(0, 5).map((entry, index) => `[${index + 1}] ${cut(entry.title, 60)} — ${entry.url}`).join('\n') }]
          : [],
        footer: `${result.model} • ${count}/${DAILY_LIMIT} today${sources.length ? ' • web grounded' : ''} • asked by ${ctx.author.tag}`,
      }),
    );
  },
  DAILY_LIMIT,
};
