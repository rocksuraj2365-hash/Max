'use strict';

/**
 * AI provider client.
 *
 * Any OpenAI-compatible endpoint works (OpenAI, Groq, OpenRouter, Together, local vLLM):
 *   AI_API_KEY   required — the secret is read from the environment, never logged
 *   AI_PROVIDER  `groq` (auto-detected for `gsk_` keys) or leave empty for OpenAI-compatible
 *   AI_BASE_URL  default https://api.openai.com/v1 (https://api.groq.com/openai/v1 for Groq)
 *   AI_MODEL     default gpt-4o-mini (llama-3.3-70b-versatile on Groq)
 *
 * Returns { ok: true, text, model } or { ok: false, reason } — never throws for an
 * expected failure, so the command can show a friendly card instead of a stack trace.
 */

const DEFAULT_BASE = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';
const GROQ_BASE = 'https://api.groq.com/openai/v1';
const GROQ_MODEL = 'llama-3.3-70b-versatile';
const MAX_PROMPT = 2000;
const TIMEOUT_MS = 25000;

/**
 * Work out the endpoint. A Groq key (`gsk_…`) or `AI_PROVIDER=groq` switches to Groq's
 * OpenAI-compatible API automatically, so nothing else has To be configured.
 */
function config(env = process.env) {
  const key = env.AI_API_KEY || '';
  const provider = (env.AI_PROVIDER || '').toLowerCase();
  const groq = provider === 'groq' || (!provider && key.startsWith('gsk_'));
  const base = env.AI_BASE_URL || (groq ? GROQ_BASE : DEFAULT_BASE);
  const model = env.AI_MODEL || (groq ? GROQ_MODEL : DEFAULT_MODEL);
  return {
    key,
    base: base.replace(/\/+$/, ''),
    model,
    provider: groq ? 'groq' : provider || 'openai-compatible',
  };
}

function configured() {
  return Boolean(process.env.AI_API_KEY);
}

function clampPrompt(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_PROMPT);
}

async function ask({ prompt, system = 'You are MAX, a concise Discord moderation assistant. Answer in the user\'s language, short and practical.', history = [], temperature = 0.6, maxTokens = 700 } = {}) {
  const { key, base, model } = config();
  if (!key) return { ok: false, reason: 'missing-key' };
  const clean = clampPrompt(prompt);
  if (!clean) return { ok: false, reason: 'empty-prompt' };

  const messages = [
    { role: 'system', content: system },
    ...history.slice(-6).map((entry) => ({ role: entry.role, content: clampPrompt(entry.content) })),
    { role: 'user', content: clean },
  ];

  let res;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || /timeout/i.test(String(error?.message));
    return { ok: false, reason: timedOut ? 'timeout' : 'network', detail: String(error?.message || error).slice(0, 300) };
  }

  if (!res.ok) {
    let detail = '';
    try {
      const body = await res.json();
      detail = body?.error?.message || JSON.stringify(body).slice(0, 300);
    } catch {
      detail = (await res.text().catch(() => '')).slice(0, 300);
    }
    return { ok: false, reason: `http-${res.status}`, detail };
  }

  let payload;
  try {
    payload = await res.json();
  } catch {
    return { ok: false, reason: 'bad-json' };
  }

  const text = payload?.choices?.[0]?.message?.content;
  if (!text || typeof text !== 'string') return { ok: false, reason: 'empty-answer' };
  return { ok: true, text: text.trim(), model: payload.model || model };
}

/** Human message for each failure reason. */
function explain(result) {
  switch (result.reason) {
    case 'missing-key':
      return '`AI_API_KEY` is not set on the host. Add it to the panel environment variables, then restart.';
    case 'empty-prompt':
      return 'Ask something — the prompt was empty.';
    case 'timeout':
      return 'The AI provider took too long (25s). Try a shorter question.';
    case 'network':
      return 'Could not reach the AI provider. Check `AI_BASE_URL` and outbound network.';
    case 'empty-answer':
      return 'The provider returned an empty answer. Try rephrasing.';
    case 'bad-json':
      return 'The provider returned something that is not JSON — check `AI_BASE_URL` points at an OpenAI-compatible API.';
    default:
      if (String(result.reason).startsWith('http-401') || String(result.reason).startsWith('http-403')) {
        return 'The provider rejected the key (401/403). Re-check `AI_API_KEY`.';
      }
      if (String(result.reason).startsWith('http-429')) return 'Rate limited by the provider. Wait a moment and retry.';
      if (String(result.reason).startsWith('http-404')) return 'Model or endpoint not found — check `AI_MODEL` and `AI_BASE_URL`.';
      if (String(result.reason).startsWith('http-')) return `Provider error (${String(result.reason).slice(5)}): ${result.detail || 'no detail'}`;
      return 'The AI request failed for an unknown reason.';
  }
}

module.exports = {
  ask,
  explain,
  configured,
  config,
  clampPrompt,
  MAX_PROMPT,
  DEFAULT_BASE,
  DEFAULT_MODEL,
  GROQ_BASE,
  GROQ_MODEL,
};
