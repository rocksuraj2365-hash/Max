'use strict';

const db = require('../../lib/db');
const { card, err, warn, cut, bar } = require('../../lib/cards');
const aiLib = require('../../lib/ai');
const searchLib = require('../../lib/search');
const threads = require('../../lib/ai-threads');
const ops = require('../../lib/ops');
const builder = require('../../lib/command-builder');
const tools = require('../../lib/tools');
const owners = require('../../lib/owners');

const DEFAULT_DAILY_LIMIT = 40;
const history = new Map();

function today() {
  return new Date().toISOString().slice(0, 10);
}

function dailyLimit(guildId) {
  const override = Number(db.getConfig(guildId || 'dm', 'ai.limit', 0));
  if (Number.isFinite(override) && override > 0) return Math.min(1000, override);
  const fromEnv = Number(process.env.AI_DAILY_LIMIT);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? Math.min(1000, fromEnv) : DEFAULT_DAILY_LIMIT;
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

function wantsLimit(text) {
  return /^limit\b/i.test(String(text).trim());
}

/** Fast path: obvious build/list/delete requests skip the classifier round-trip. */
function quickIntent(text) {
  const t = String(text || '').toLowerCase();
  if (/^list\b|kitni command|commands? (list|dikhao)|custom commands? dikhao/.test(t)) return { intent: 'list' };
  if (/delete.*command|command.*delete|hata do.*command/.test(t)) return { intent: 'delete' };
  if (/(command|cmd)\b.{0,25}\b(banao|bana|bana do|create|make|likho)|^banao\b|aisa command|ek command (jo|banao)|code likh/.test(t)) return { intent: 'build' };
  return null;
}

const CLASSIFIER = [
  'Classify a Discord message for a moderation bot.',
  'Reply with ONLY JSON: {"intent":"chat|build|list|delete","name":"optional-command-name"}',
  'build = the user wants a new custom command created (e.g. "make a command that posts rules").',
  'list = wants to see existing custom commands. delete = wants one removed. chat = everything else.',
].join(' ');

const DELETE_VERB = /\b(delete|remove|hatao?|mita|band karo)\b/i;
const STOPWORDS = new Set(['bana', 'banao', 'banaao', 'bana', 'do', 'de', 'dedo', 'karo', 'karde', 'command', 'cmd', 'new', 'create', 'make', 'kar', 'de', 'dena']);

/** Let the model decide what the user means; fall back to rules when it is unavailable. */
async function classify(text) {
  const quick = quickIntent(text);
  if (quick) return quick;
  if (!aiLib.configured()) return { intent: 'chat' };
  const result = await aiLib.ask({ system: CLASSIFIER, prompt: String(text).slice(0, 800), temperature: 0, maxTokens: 120 });
  if (result.ok) {
    const match = result.text.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]);
        if (['chat', 'build', 'list', 'delete'].includes(parsed.intent)) return parsed;
      } catch {
        /* fall through */
      }
    }
  }
  return { intent: 'chat' };
}

/** "make me a command" / "code likho" → actually build it, don't dump code. */
function wantsCommand(text) {
  const t = String(text || '').toLowerCase();
  return /(command|cmd)\b.{0,20}\b(banao|bana|bana do|create|make|likho)|^banao\b|aisa command|ek command (jo|banao)|code likh/.test(t);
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

    if (wantsLimit(prompt)) {
      const wanted = Number(String(prompt).match(/(\d{1,4})/)?.[1]);
      const canManage = ctx.member?.permissions?.has?.('ManageGuild') || ctx.isOwner || require('../../lib/owners').isOwner(ctx.author.id);
      if (!wanted) return ctx.reply(card({ tone: 'info', emojiKey: 'max_chart', title: 'Daily limit', body: `${dailyLimit(ctx.guildId)} answers/user/day`, footer: 'Badalne ke liye: !ai limit 200 (Manage Server)' }));
      if (!canManage) return ctx.reply(err('Permission needed', '`Manage Server` chahiye limit badalne ke liye.'));
      const capped = Math.min(1000, Math.max(5, wanted));
      db.setConfig(ctx.guildId || 'dm', 'ai.limit', capped);
      return ctx.reply(card({ tone: 'ok', emojiKey: 'max_chart', title: 'Daily limit updated', body: `${capped} answers/user/day`, footer: 'Env default: AI_DAILY_LIMIT' }));
    }

    // The model decides what the message means: chat, build a command, list, or delete.
    const intent = await classify(prompt);
    if (intent.intent !== 'chat') {
      if (!ctx.guild) return ctx.reply(err('Server only', 'Custom commands sirf server me ban sakte hain.'));
      const allowed = ctx.member?.permissions?.has?.('ManageGuild') || owners.isOwner(ctx.author.id);
      if (intent.intent === 'list') return ctx.reply(await builder.listCommands(ctx));
      if (intent.intent === 'delete') {
        if (!allowed) return ctx.reply(err('Permission needed', '`Manage Server` chahiye.'));
        // Never delete on a guess: the text must actually ask for a removal.
        if (!DELETE_VERB.test(prompt)) {
          const fallback = quickIntent(prompt);
          if (fallback?.intent === 'build') {
            return ctx.reply(await builder.build(ctx, { request: prompt, name: null }));
          }
          return ctx.reply(card({
            tone: 'info',
            emojiKey: 'max_star',
            title: 'Kya karna hai?',
            body: 'Delete karna hai toh "command delete karo <name>" likho, banana hai toh "ek command banao jo ..."',
            footer: 'Galat guess pe main kuch delete nahi karta',
          }));
        }
        const raw = (intent.name || prompt.split(/\s+/).pop() || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
        return ctx.reply(await builder.deleteCommand(ctx, raw));
      }
      if (!allowed) {
        return ctx.reply(err('Permission needed', 'Command banane ke liye `Manage Server` chahiye.', {
          fields: [{ name: 'Tumhare paas', value: 'sirf `!ai` ke sawaal, search aur diagnostics' }],
        }));
      }
      // Build it for real: stored command + "type this" line. Never source code.
      return ctx.reply(await builder.build(ctx, { request: prompt, name: intent.name || null }));
    }

    if (wantsReset(prompt)) {
      history.delete(`${ctx.guildId}:${ctx.author.id}`);
      return ctx.reply(card({ tone: 'ok', emojiKey: 'max_ok', title: 'Memory clear', body: 'Nayi baat shuru karo.' }));
    }

    if (wantsStatus(prompt)) {
      const used = getUsage(ctx.guildId, ctx.author.id);
      const which = searchLib.provider();
      const keyOk = which ? searchLib.keyLooksValid(which, process.env[searchLib.ENV_KEY[which]]) : false;
      let live = null;
      if (which && keyOk && (ctx.isOwner || require('../../lib/owners').isOwner(ctx.author.id))) {
        const startedAt = Date.now();
        const probe = await searchLib.search('discord', { limit: 1 });
        live = probe.ok
          ? `ok — ${Date.now() - startedAt}ms, "${cut(probe.results[0]?.title || '', 40)}"`
          : `failed — ${searchLib.explain(probe)}`;
      }

      return ctx.reply(
        card({
          tone: aiLib.configured() ? 'ok' : 'warn',
          emojiKey: 'max_ai',
          title: 'AI status',
          body: aiLib.configured() ? `Ready — ${aiLib.config().provider} • \`${aiLib.config().model}\`` : 'Not configured — `AI_API_KEY` missing.',
          fields: [
            {
              name: 'Web search',
              value: which === 'keyless'
                ? 'keyless (no key needed, IP-capped)'
                : which
                  ? `${which} ${keyOk ? 'key set' : 'key looks wrong'}${live ? ` • live test: ${live}` : ''}`
                  : 'off',
            },
            { name: 'Your usage today', value: `${used}/${dailyLimit(ctx.guildId)} — ${bar((used / dailyLimit(ctx.guildId)) * 100)}` },
            { name: 'Threads', value: `${threads.count()} reply threads live` },
          ],
          footer: 'Max AI • Developed By @notmaxxz',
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

    const limit = dailyLimit(ctx.guildId);
    const used = getUsage(ctx.guildId, ctx.author.id);
    if (used >= limit) {
      return ctx.reply(warn('Daily limit', `${limit} answers ho gaye aaj. Kal try karo (ya \`!ai limit <n>\`).`));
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

    // External read-only tools (safe curl / dns / github). Owner or managers only.
    const ext = ops.detectTool(prompt);
    if (['http_get', 'dns', 'github'].includes(ext)) {
      const operator = ctx.isOwner || owners.isOwner(ctx.author.id) || ctx.member?.permissions?.has?.('ManageGuild');
      if (!operator) {
        return ctx.reply(err('Tool access', 'Ye tools sirf owner/managers ke liye hain.', {
          fields: [{ name: 'Available to you', value: '`!ai` questions, search, aur bot diagnostics' }],
        }));
      }
      const arg = ops.extractArg(prompt);
      if (!arg) return ctx.reply(err('Kya fetch karun?', 'URL, host ya owner/repo likho — jaise `!ai fetch https://discord.js.org`'));

      const out = ext === 'http_get'
        ? await tools.httpGet(arg)
        : ext === 'dns'
          ? await tools.dnsLookup(arg)
          : await tools.githubRepo(arg);

      if (!out.ok) {
        const reasons = {
          'private-address': 'Private/internal address blocked (SSRF guard).',
          'https-only': 'Sirf https:// URLs allowed.',
          'blocked-host': 'Ye host blocked hai.',
          'dns-failed': 'DNS resolve nahi hua.',
          timeout: 'Timeout ho gaya.',
          'invalid-url': 'URL valid nahi hai.',
          'invalid-repo': 'Repo `owner/name` format me likho.',
        };
        return ctx.reply(err('Tool failed', reasons[out.reason] || `Failed (${out.reason})`));
      }

      if (ext === 'http_get') {
        const body = String(out.text || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        question = [`Sawaal: ${prompt}`, `URL: ${out.url}`, 'Neeche page ka text hai. Isi ka use karke short jawab do.', body.slice(0, 2500)].join('\n\n');
      } else if (ext === 'dns') {
        question = [`Sawaal: ${prompt}`, `DNS: ${out.host} -> ${out.addresses.join(', ')}`, 'Isi data se jawab do.'].join('\n');
      } else {
        question = [`Sawaal: ${prompt}`, `GitHub: ${JSON.stringify(out)}`, 'Isi data se jawab do.'].join('\n');
      }
    }

    // Read-only ops: the model gets the bot's real state when the question asks for it.
    const tool = ['http_get', 'dns', 'github'].includes(ext) ? null : ext;
    if (tool) {
      const data = ops.run(tool, { client: ctx.client, guild: ctx.guild, memberId: ctx.author.id });
      if (data) {
        question = [
          `Sawaal: ${prompt}`,
          'Neeche bot ki asli state hai (read-only). Isi ke hisaab se jawab do, short rakho.',
          '```json',
          String(data).slice(0, 2500),
          '```',
        ].join('\n');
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
      body: cut(result.text, 3000),
      fields: sources.length
        ? [{ name: 'Sources', value: sources.slice(0, 5).map((entry, index) => `[${index + 1}] ${cut(entry.title, 60)} — ${entry.url}`).join('\n') }]
        : [],
      footer: 'Max AI • Developed By @notmaxxz • reply karke aage baat karo',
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

  DEFAULT_DAILY_LIMIT,
  dailyLimit,
  wantsCommand,
  quickIntent,
  classify,
  wantsLimit,
  wantsWeb,
  wantsStatus,
  wantsReset,
  history,
};
