'use strict';

/**
 * Web search for the AI.
 *
 * Providers, first configured one wins:
 *   BRAVE_API_KEY   Brave Web Search (free tier, 2k/month) — recommended
 *   TAVILY_API_KEY  Tavily (AI-oriented)
 *   SEARX_URL       your own SearXNG instance (format=json)
 *
 * Public scrapers (DuckDuckGo HTML, SearXNG demos) answer 202/403 to datacenter IPs,
 * so they are not used: no provider means `{ ok:false, reason:'no-provider' }` and the
 * command says so instead of inventing an answer.
 */

const TIMEOUT_MS = 15000;
const MAX_QUERY = 300;

function provider(env = process.env) {
  if (env.BRAVE_API_KEY) return 'brave';
  if (env.TAVILY_API_KEY) return 'tavily';
  if (env.SEARX_URL) return 'searx';
  return null;
}

function clean(text) {
  return String(text || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

async function callBrave(query, key, limit) {
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`;
  const res = await fetch(url, {
    headers: { 'X-Subscription-Token': key, accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return { ok: false, reason: `http-${res.status}` };
  const body = await res.json();
  const results = (body?.web?.results || []).slice(0, limit).map((entry) => ({
    title: clean(entry.title),
    url: entry.url,
    snippet: clean(entry.description),
  }));
  return { ok: true, provider: 'brave', results };
}

async function callTavily(query, key, limit) {
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ api_key: key, query, max_results: limit, search_depth: 'basic' }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return { ok: false, reason: `http-${res.status}` };
  const body = await res.json();
  const results = (body?.results || []).slice(0, limit).map((entry) => ({
    title: clean(entry.title),
    url: entry.url,
    snippet: clean(entry.content),
  }));
  return { ok: true, provider: 'tavily', results };
}

async function callSearx(query, base, limit) {
  const root = String(base).replace(/\/+$/, '');
  const res = await fetch(`${root}/search?q=${encodeURIComponent(query)}&format=json&language=en`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return { ok: false, reason: `http-${res.status}` };
  const body = await res.json().catch(() => null);
  if (!body?.results) return { ok: false, reason: 'searx-json-disabled' };
  const results = body.results.slice(0, limit).map((entry) => ({
    title: clean(entry.title),
    url: entry.url,
    snippet: clean(entry.content),
  }));
  return { ok: true, provider: 'searx', results };
}

async function search(query, { limit = 5, env = process.env } = {}) {
  const q = String(query || '').slice(0, MAX_QUERY).trim();
  if (!q) return { ok: false, reason: 'empty-query' };
  const which = provider(env);
  if (!which) return { ok: false, reason: 'no-provider' };

  try {
    if (which === 'brave') return await callBrave(q, env.BRAVE_API_KEY, limit);
    if (which === 'tavily') return await callTavily(q, env.TAVILY_API_KEY, limit);
    return await callSearx(q, env.SEARX_URL, limit);
  } catch (error) {
    const timeout = /timeout/i.test(String(error?.message));
    return { ok: false, reason: timeout ? 'timeout' : 'network', detail: String(error?.message || error).slice(0, 200) };
  }
}

/** Plain-text context for the model, with numbered sources. */
function asContext(result) {
  if (!result?.ok || !result.results.length) return '';
  return result.results
    .map((entry, index) => `[${index + 1}] ${entry.title}\n${entry.snippet}\n${entry.url}`)
    .join('\n\n');
}

function explain(result) {
  switch (result.reason) {
    case 'no-provider':
      return 'Web search is off: add `BRAVE_API_KEY` (free 2k/month) or `TAVILY_API_KEY` — or point `SEARX_URL` at your own SearXNG.';
    case 'timeout':
      return 'The search provider timed out.';
    case 'network':
      return 'Could not reach the search provider.';
    case 'empty-query':
      return 'Nothing to search for.';
    case 'searx-json-disabled':
      return 'That SearXNG instance has JSON output disabled — enable `search.formats: [json]`.';
    default:
      if (String(result.reason).startsWith('http-401') || String(result.reason).startsWith('http-403')) {
        return 'The search provider rejected the key (401/403).';
      }
      if (String(result.reason).startsWith('http-429')) return 'Search quota exhausted for now.';
      return `Search failed (${result.reason}).`;
  }
}

module.exports = { search, provider, asContext, explain, clean, MAX_QUERY };
