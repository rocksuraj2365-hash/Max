'use strict';

/** Live (streaming) AI answers: one Components V2 card that updates while the model writes. */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const aiLib = require('./ai');
const { card, cut } = require('./cards');

const EDIT_MS = 1400; // stays under Discord's message-edit rate limit
const MAX_MS = 60000;
const STOP_PREFIX = 'liveai_stop:';
const active = new Map(); // source message id -> { userId, controller }

const clean = (text) => String(text || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();

function liveCard(id, text) {
  const stop = new ButtonBuilder().setCustomId(STOP_PREFIX + id).setLabel('Roko').setStyle(ButtonStyle.Secondary);
  return card({
    tone: 'info',
    emojiKey: 'loading',
    title: text ? 'MAX likh raha hai' : 'MAX soch raha hai',
    body: text ? `${cut(text, 3000)} ▌` : 'Ek second…',
    actions: new ActionRowBuilder().addComponents(stop),
  });
}

/** Read an OpenAI-compatible SSE stream. Returns null when the normal (tool-capable) path should run. */
async function stream(options, signal, onText) {
  const { key, base, models } = aiLib.config();
  const prompt = String(options.prompt || '').trim();
  if (process.env.AI_STREAM === '0' || !key || !prompt || prompt.length > 10000) return null;
  if (options.toolChoice && options.toolChoice !== 'auto') return null;
  let text = '';
  try {
    const body = {
      model: models[0],
      stream: true,
      temperature: 0.7,
      max_tokens: options.maxTokens || 800,
      messages: [
        { role: 'system', content: options.system || aiLib.DEFAULT_SYSTEM },
        ...(options.history || []).slice(-12).map((t) => ({ role: t.role, content: String(t.content).slice(0, 1500) })),
        { role: 'user', content: prompt },
      ],
    };
    if (options.tools?.length) Object.assign(body, { tools: options.tools, tool_choice: 'auto' });
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok || !res.body || !/event-stream/i.test(res.headers?.get?.('content-type') || '')) return null;
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const data = line.startsWith('data:') ? line.slice(5).trim() : '';
        if (!data) continue;
        if (data === '[DONE]') { finished = true; continue; }
        const choice = JSON.parse(data).choices?.[0];
        // Tools only ever run on the guarded non-streaming path.
        if (choice?.delta?.tool_calls) return null;
        if (choice?.finish_reason) finished = true;
        if (choice?.delta?.content) {
          text += choice.delta.content;
          onText(clean(text));
        }
      }
    }
    const answer = clean(text);
    if (!answer) return null;
    return { ok: true, text: finished ? answer : `${answer}\n-# connection beech mein toot gaya`, model: models[0], toolsUsed: 0 };
  } catch {
    if (signal.aborted && clean(text)) return { ok: true, text: `${clean(text)}\n-# jawab beech mein roka gaya`, model: models[0], toolsUsed: 0 };
    return null;
  }
}

/** Same options as aiLib.ask, plus result.send(payload) and result.discard(). */
async function respond(message, options) {
  const id = String(message.id || Date.now());
  const controller = new AbortController();
  const sent = await message.reply(liveCard(id, '')).catch(() => null);
  const editable = typeof sent?.edit === 'function';
  let latest = '';
  let shown = '';
  let pending = Promise.resolve();
  active.set(id, { userId: String(message.author?.id || ''), controller });
  const timer = editable
    ? setInterval(() => {
        if (latest === shown || controller.signal.aborted) return;
        shown = latest;
        pending = sent.edit(liveCard(id, shown)).catch(() => {});
      }, EDIT_MS)
    : null;
  const timeout = setTimeout(() => controller.abort(), MAX_MS);

  let result;
  try {
    result = await stream(options, controller.signal, (t) => { latest = t; });
    if (!result && controller.signal.aborted) result = { ok: true, text: 'Jawab rok diya.', stopped: true };
    if (!result) {
      clearInterval(timer);
      await pending;
      // No Stop button here: a running Discord action cannot be cancelled safely.
      if (editable) await sent.edit(card({ tone: 'info', emojiKey: 'loading', title: 'MAX kaam kar raha hai', body: 'Tools aur jawab taiyaar ho rahe hain…' })).catch(() => {});
      result = await aiLib.ask(options);
    }
  } finally {
    clearInterval(timer);
    clearTimeout(timeout);
    active.delete(id);
    await pending;
  }

  result.send = async (payload) => {
    if (editable) {
      const edited = await sent.edit(payload).then(() => true, () => false);
      if (edited) return sent;
    }
    return message.reply(payload).catch(() => null);
  };
  result.discard = async () => { await sent?.delete?.().catch(() => {}); };
  return result;
}

async function handleStop(interaction) {
  const run = active.get(interaction.customId.slice(STOP_PREFIX.length));
  const say = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
  if (!run) return say('Yeh jawab pehle hi poora ho chuka hai.');
  if (run.userId !== String(interaction.user.id)) return say('Sirf sawaal poochne wala ise rok sakta hai.');
  run.controller.abort();
  return interaction.deferUpdate().catch(() => {});
}

module.exports = { respond, handleStop, stream, clean, STOP_PREFIX };
