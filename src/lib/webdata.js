'use strict';

/**
 * MAX live data: read-only lookups against a FIXED allowlist of free public APIs.
 * No user-supplied URL ever reaches fetch(); user text is only inserted as an encoded query value.
 * Every request: https only, allowlisted host (also after redirects), 8s timeout, 1 MB cap.
 */

const HOSTS = new Set([
  'geocoding-api.open-meteo.com',
  'api.open-meteo.com',
  'en.wikipedia.org',
  'api.frankfurter.dev',
  'hacker-news.firebaseio.com',
  'export.arxiv.org',
  'nominatim.openstreetmap.org',
]);

const USER_AGENT = 'MAX-Discord-Bot/1.0 (+https://github.com/rocksuraj2365-hash/Max)';
const TIMEOUT_MS = 8000;
const MAX_BYTES = 1000000;
const MAX_REDIRECTS = 3;
const CACHE_TTL_MS = 5 * 60 * 1000;
const LIMIT_PER_MINUTE = 12;
const MAX_QUERY = 200;
const MAX_TEXT = 1700;

class LiveError extends Error {}
const fail = (message) => { throw new LiveError(message); };

const cache = new Map();
const hits = new Map();
let nextNominatimSlot = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Third-party text must never be able to ping: break @everyone/@here and <@id> mentions.
const defang = (text) => text.replace(/@(everyone|here)/gi, '@\u200b$1').replace(/<@/g, '<\u200b@');
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function enabled(env = process.env) {
  return String(env.LIVE_DATA || 'on').toLowerCase() !== 'off';
}

function allowed(userId) {
  const key = String(userId || 'anonymous');
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((at) => now - at < 60000);
  if (recent.length >= LIMIT_PER_MINUTE) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

async function httpGet(rawUrl, accept = 'application/json') {
  let url = new URL(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (url.protocol !== 'https:' || !HOSTS.has(url.hostname)) fail('Blocked: host is not on the allowlist.');
    if (url.hostname === 'nominatim.openstreetmap.org') {
      const wait = Math.max(0, nextNominatimSlot - Date.now());
      nextNominatimSlot = Math.max(Date.now(), nextNominatimSlot) + 1100;
      if (wait) await sleep(wait);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(url, { redirect: 'manual', signal: controller.signal, headers: { 'User-Agent': USER_AGENT, Accept: accept } });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if (!location) fail('Source sent a bad redirect.');
        url = new URL(location, url);
        continue;
      }
      if (!response.ok) fail(`Source returned HTTP ${response.status}.`);
      if (Number(response.headers.get('content-length') || 0) > MAX_BYTES) fail('Source reply is too large.');
      const text = await response.text();
      if (text.length > MAX_BYTES) fail('Source reply is too large.');
      return text;
    } catch (error) {
      if (error instanceof LiveError) throw error;
      return fail('Source did not answer in time.');
    } finally {
      clearTimeout(timer);
    }
  }
  return fail('Too many redirects.');
}

async function getJson(url) {
  try { return JSON.parse(await httpGet(url)); } catch (error) {
    if (error instanceof LiveError) throw error;
    return fail('Source sent an unreadable reply.');
  }
}

const q = encodeURIComponent;
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
const round = (value, digits = 1) => (num(value) === null ? '?' : String(Number(Number(value).toFixed(digits))));

const WMO = { 0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Rime fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Light showers', 81: 'Showers', 82: 'Violent showers', 85: 'Snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with heavy hail' };

async function openMeteoPlace(place) {
  const attempts = [place, place.split(',')[0].trim()].filter((value, index, list) => value && list.indexOf(value) === index);
  for (const name of attempts) {
    const data = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${q(name)}&count=1&language=en&format=json`);
    const hit = Array.isArray(data.results) ? data.results[0] : null;
    if (hit && num(hit.latitude) !== null && num(hit.longitude) !== null) return hit;
  }
  return fail(`"${place}" naam ki jagah nahi mili.`);
}

// ---------- sources ----------
async function weather(place) {
  const spot = await openMeteoPlace(place);
  const data = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${Number(spot.latitude).toFixed(4)}&longitude=${Number(spot.longitude).toFixed(4)}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3`);
  const now = data.current || {};
  const daily = data.daily || {};
  const where = [spot.name, spot.admin1, spot.country].filter(Boolean).join(', ');
  const lines = [
    `Weather: ${where}`,
    `Now: ${round(now.temperature_2m)}°C (feels ${round(now.apparent_temperature)}°C), ${WMO[now.weather_code] || 'unknown'}, humidity ${round(now.relative_humidity_2m, 0)}%, wind ${round(now.wind_speed_10m)} km/h, rain ${round(now.precipitation)} mm`,
  ];
  (daily.time || []).slice(0, 3).forEach((day, index) => {
    lines.push(`${day}: ${round(daily.temperature_2m_min?.[index])}–${round(daily.temperature_2m_max?.[index])}°C, rain chance ${round(daily.precipitation_probability_max?.[index], 0)}%`);
  });
  lines.push('Data: Open-Meteo');
  return lines.join('\n');
}

async function wikipedia(topic) {
  const found = await getJson(`https://en.wikipedia.org/w/api.php?action=opensearch&search=${q(topic)}&limit=1&format=json`);
  const title = Array.isArray(found) && Array.isArray(found[1]) ? found[1][0] : null;
  if (!title) fail(`Wikipedia par "${topic}" nahi mila.`);
  const page = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${q(title.replace(/ /g, '_'))}`);
  const extract = String(page.extract || '').trim();
  if (!extract) fail('Is page ka summary available nahi hai.');
  const link = page.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${q(title.replace(/ /g, '_'))}`;
  return `${page.title || title}${page.description ? ` — ${page.description}` : ''}\n${clip(extract, 900)}\n${link}`;
}

async function currency(input) {
  const match = /^(?:(\d+(?:\.\d+)?)\s+)?([a-z]{3})\s+(?:to\s+|in\s+)?([a-z]{3})$/i.exec(input.trim());
  if (!match) fail('Use: currency 100 usd inr');
  const amount = match[1] ? Number(match[1]) : 1;
  const from = match[2].toUpperCase();
  const to = match[3].toUpperCase();
  if (!(amount > 0) || amount > 1e12) fail('Amount 0 se bada aur 1e12 se chhota hona chahiye.');
  if (from === to) return `${amount} ${from} = ${amount} ${to}`;
  const data = await getJson(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`);
  const rate = num(data.rates?.[to]);
  if (rate === null) fail(`${from} ya ${to} currency nahi mili.`);
  return `${amount} ${from} = ${round(amount * rate, 4)} ${to}\nRate: 1 ${from} = ${round(rate, 6)} ${to} (${data.date || 'latest'})\nData: Frankfurter (ECB rates)`;
}

async function hackerNews(input) {
  const match = /^(top|new|best)?\s*(\d{1,2})?$/i.exec(input.trim());
  if (!match) fail('Use: hacker_news top 5');
  const kind = (match[1] || 'top').toLowerCase();
  const count = Math.min(10, Math.max(1, Number(match[2] || 5)));
  const ids = await getJson(`https://hacker-news.firebaseio.com/v0/${kind}stories.json`);
  if (!Array.isArray(ids)) fail('Hacker News ne list nahi di.');
  const items = await Promise.all(ids.slice(0, count).filter((id) => Number.isInteger(id)).map((id) => getJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`)));
  return `Hacker News ${kind}\n${items.filter(Boolean).map((item, index) => `${index + 1}. ${clip(String(item.title || ''), 120)} (${round(item.score, 0)} pts, ${String(item.by || '?').slice(0, 30)}) ${item.url || `https://news.ycombinator.com/item?id=${item.id}`}`).join('\n')}`;
}

const decodeXml = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const xmlTag = (chunk, name) => decodeXml(((new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(chunk) || [])[1] || '')).replace(/\s+/g, ' ').trim();

async function arxiv(query) {
  const words = query.replace(/[^\p{L}\p{N}\s.-]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 12);
  if (!words.length) fail('Search words do.');
  const xml = await httpGet(`https://export.arxiv.org/api/query?search_query=all:${words.map(q).join('+')}&start=0&max_results=5`, 'application/atom+xml');
  const entries = xml.split('<entry>').slice(1).map((chunk) => ({ title: xmlTag(chunk, 'title'), id: xmlTag(chunk, 'id'), published: xmlTag(chunk, 'published').slice(0, 10), summary: xmlTag(chunk, 'summary') }));
  if (!entries.length) fail('arXiv par koi paper nahi mila.');
  return `arXiv: ${words.join(' ')}\n${entries.map((paper, index) => `${index + 1}. ${clip(paper.title, 130)} (${paper.published})\n   ${clip(paper.summary, 200)}\n   ${paper.id}`).join('\n')}`;
}

async function geocode(place) {
  const data = await getJson(`https://nominatim.openstreetmap.org/search?q=${q(place)}&format=jsonv2&limit=1`);
  const hit = Array.isArray(data) ? data[0] : null;
  if (!hit || num(hit.lat) === null || num(hit.lon) === null) fail(`"${place}" ka address/coordinates nahi mile.`);
  return `${hit.display_name}\nLatitude: ${round(hit.lat, 5)}  Longitude: ${round(hit.lon, 5)}\nType: ${hit.category || '?'}/${hit.type || '?'}\nData: © OpenStreetMap contributors (Nominatim)`;
}

const SOURCES = {
  weather: { usage: 'weather <place>', description: 'Current weather + 3-day forecast (Open-Meteo)', run: weather },
  wikipedia: { usage: 'wikipedia <topic>', description: 'Short Wikipedia summary with link', run: wikipedia },
  currency: { usage: 'currency [amount] <from> <to>', description: 'Live exchange rate, e.g. 100 usd inr (Frankfurter)', run: currency },
  hacker_news: { usage: 'hacker_news [top|new|best] [1-10]', description: 'Latest Hacker News stories', run: hackerNews },
  arxiv: { usage: 'arxiv <search words>', description: 'Search research papers on arXiv', run: arxiv },
  geocode: { usage: 'geocode <address or place>', description: 'Address to latitude/longitude (OpenStreetMap Nominatim)', run: geocode },
};
const SOURCE_NAMES = Object.keys(SOURCES);

/** Never throws. Returns { ok, source, text } or { ok:false, error }. */
async function lookup(source, query, { userId = null, env = process.env } = {}) {
  const key = String(source || '').toLowerCase().replace(/-/g, '_').replace(/^wiki$/, 'wikipedia').replace(/^hn$/, 'hacker_news');
  const entry = Object.prototype.hasOwnProperty.call(SOURCES, key) ? SOURCES[key] : null;
  if (!entry) return { ok: false, error: `Unknown source "${String(source).slice(0, 30)}". Sources: ${SOURCE_NAMES.join(', ')}` };
  if (!enabled(env)) return { ok: false, error: 'Live data band hai (LIVE_DATA=off).' };
  const text = String(query ?? '').trim();
  if (!text && key !== 'hacker_news') return { ok: false, error: `Query do. Use: ${entry.usage}` };
  if (text.length > MAX_QUERY) return { ok: false, error: `Query ${MAX_QUERY} characters se chhoti rakho.` };
  const cacheKey = `${key}:${text.toLowerCase()}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { ok: true, source: key, text: hit.text, cached: true };
  if (!allowed(userId)) return { ok: false, error: `Bahut zyada live lookups (max ${LIMIT_PER_MINUTE}/minute). Thodi der baad try karo.` };
  try {
    const out = defang(clip(await entry.run(text), MAX_TEXT));
    cache.set(cacheKey, { at: Date.now(), text: out });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return { ok: true, source: key, text: out };
  } catch (error) {
    return { ok: false, error: error instanceof LiveError ? error.message : 'Live lookup safely fail ho gaya.', usage: entry.usage };
  }
}

function resetForTests() {
  cache.clear();
  hits.clear();
  nextNominatimSlot = 0;
}

module.exports = { lookup, httpGet, enabled, resetForTests, SOURCES, SOURCE_NAMES, HOSTS, LIMIT_PER_MINUTE, MAX_QUERY };
