'use strict';

/**
 * Web search for the AI.
 *
 * Providers, first configured one wins (all free tiers below need NO credit card):
 *   TAVILY_API_KEY    Tavily — 1,000 credits/month, 100 req/min
 *   SERPER_API_KEY    Serper — 2,500 one-time Google queries
 *   FIRECRAWL_API_KEY Firecrawl — 1,000 credits/month (search + scrape)
 *   EXA_API_KEY       Exa — $10 of credits every month
 *   SEARX_URL         your own SearXNG — unlimited, no key at all
 *   BRAVE_API_KEY     Brave — kept last: since Feb 2026 it requires a card
 *
 * With no key at all, Firecrawl's **keyless** endpoint is used (no account, no card,
 * capped per IP) — so web search works out of the box.
 *
 * Public scrapers (DuckDuckGo HTML, SearXNG demos) answer 202/403 to datacenter IPs,
 * so they are not used: no provider means `{ ok:false, reason:'no-provider' }` and the
 * command says so instead of inventing an answer.
 */

const TIMEOUT_MS = 15000;
const MAX_QUERY = 300;

const ORDER = ['tavily', 'serper', 'firecrawl', 'exa', 'searx', 'brave', 'keyless'];

const ENV_KEY = {
  tavily: 'TAVILY_API_KEY',
  serper: 'SERPER_API_KEY',
  firecrawl: 'FIRECRAWL_API_KEY',
  exa: 'EXA_API_KEY',
  searx: 'SEARX_URL',
  brave: 'BRAVE_API_KEY',
};

/** Tavily keys look like `tvly-…`; a wrong paste is the most common setup mistake. */
function keyLooksValid(name, value) {
  if (!value) return false;
  if (name === 'tavily') return /^tvly-/i.test(String(value)) || String(value).length >= 20;
  if (name === 'serper') return String(value).length >= 20;
  if (name === 'firecrawl') return /^fc-/i.test(String(value)) || String(value).length >= 20;
  if (name === 'exa') return String(value).length >= 20;
  if (name === 'searx') return /^https?:\/\//i.test(String(value));
  if (name === 'brave') return String(value).length >= 20;
  return false;
}

function provider(env = process.env) {
  return ORDER.find((name) => name === 'keyless' || Boolean(env[ENV_KEY[name]])) || null;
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
  // Current API: Authorization: Bearer tvly-…  Legacy keys still accept api_key in the body.
  const attempt = async (useBody) => {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(useBody ? {} : { authorization: `Bearer ${key}` }),
      },
      body: JSON.stringify({
        ...(useBody ? { api_key: key } : {}),
        query,
        max_results: limit,
        search_depth: 'basic',
        include_answer: false,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res;
  };

  let res = await attempt(false);
  if (res.status === 401 || res.status === 403) res = await attempt(true);
  if (!res.ok) return { ok: false, reason: `http-${res.status}` };
  const body = await res.json();
  const results = (body?.results || []).slice(0, limit).map((entry) => ({
    title: clean(entry.title),
    url: entry.url,
    snippet: clean(entry.content),
  }));
  return { ok: true, provider: 'tavily', results };
}

async function callSerper(query, key, limit) {
  const res = await fetch('https://google.serper.dev/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-API-KEY': key },
    body: JSON.stringify({ q: query, num: Math.min(10, limit) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return { ok: false, reason: `http-${res.status}` };
  const body = await res.json();
  const results = (body.organic || []).slice(0, limit).map((entry) => ({
    title: clean(entry.title),
    url: entry.link,
    snippet: clean(entry.snippet),
  }));
  return { ok: true, provider: 'serper', results };
}

/** Firecrawl v2 search — with a key, or keyless (no account, capped per IP). */
async function callFirecrawl(query, key, limit) {
  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;
  const res = await fetch('https://api.firecrawl.dev/v2/search', {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, limit: Math.min(10, limit) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return { ok: false, reason: `http-${res.status}`, detail: key ? '' : 'keyless limit' };
  const body = await res.json();
  const rows = body?.data?.web || body?.data || [];
  const results = (Array.isArray(rows) ? rows : []).slice(0, limit).map((entry) => ({
    title: clean(entry.title || entry.metadata?.title),
    url: entry.url || entry.metadata?.sourceURL,
    snippet: clean(entry.description || entry.markdown?.slice(0, 300) || ''),
  }));
  if (!results.length) return { ok: false, reason: 'no-results' };
  return { ok: true, provider: key ? 'firecrawl' : 'keyless', results };
}

async function callExa(query, key, limit) {
  const res = await fetch('https://api.exa.ai/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key },
    body: JSON.stringify({ query, numResults: Math.min(10, limit), contents: { text: { maxCharacters: 600 } } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return { ok: false, reason: `http-${res.status}` };
  const body = await res.json();
  const results = (body.results || []).slice(0, limit).map((entry) => ({
    title: clean(entry.title),
    url: entry.url,
    snippet: clean(entry.text || entry.summary || ''),
  }));
  return { ok: true, provider: 'exa', results };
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

  try {
    if (which === 'keyless') return await callFirecrawl(q, '', limit);
    if (which === 'tavily') return await callTavily(q, env.TAVILY_API_KEY, limit);
    if (which === 'serper') return await callSerper(q, env.SERPER_API_KEY, limit);
    if (which === 'firecrawl') return await callFirecrawl(q, env.FIRECRAWL_API_KEY, limit);
    if (which === 'exa') return await callExa(q, env.EXA_API_KEY, limit);
    if (which === 'searx') return await callSearx(q, env.SEARX_URL, limit);
    return await callBrave(q, env.BRAVE_API_KEY, limit);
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
      return 'Web search unavailable. Keyless Firecrawl limit khatam hai — `SERPER_API_KEY` (2,500 free, no card), `EXA_API_KEY` ($10/month) ya apna `SEARX_URL` daalo.';
    case 'timeout':
      return 'The search provider timed out.';
    case 'network':
      return 'Could not reach the search provider.';
    case 'empty-query':
      return 'Nothing to search for.';
    case 'no-results':
      return 'Search me kuch nahi mila — query badal ke dekho.';
    case 'searx-json-disabled':
      return 'That SearXNG instance has JSON output disabled — enable `search.formats: [json]`.';
    default:
      if (String(result.reason).startsWith('http-401') || String(result.reason).startsWith('http-403')) {
        return 'The search provider rejected the key (401/403).';
      }
      if (String(result.reason).startsWith('http-429')) return 'Search quota exhausted (free tier) — thodi der baad ya key daal ke try karo.';
      return `Search failed (${result.reason}).`;
  }
}

module.exports = { search, provider, asContext, explain, clean, MAX_QUERY, ORDER, ENV_KEY, keyLooksValid };
