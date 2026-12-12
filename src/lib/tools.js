'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');

/**
 * Safe, read-only "curl / git / dns" tools for the AI.
 *
 * Deliberately NOT nmap and NOT a shell:
 *  - httpGet only allows https, blocks private/loopback/link-local/metadata addresses (SSRF),
 *    follows at most 3 redirects, caps the body at 200 KB and never forwards auth headers.
 *  - dnsLookup resolves A/AAAA only — no port scanning, no banner grabbing.
 *  - githubRepo reads the public GitHub API (metadata + README), read-only.
 */

const MAX_BYTES = 200 * 1024;
const TIMEOUT_MS = 12000;
const MAX_REDIRECTS = 3;

const BLOCKED_HOSTS = new Set(['localhost', 'metadata.google.internal', 'metadata', 'instance-data']);

function isPrivateAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true; // link-local + cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  const value = String(address).toLowerCase();
  return value === '::1' || value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80');
}

async function assertPublicUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'invalid-url' };
  }
  if (url.protocol !== 'https:') return { ok: false, reason: 'https-only' };
  if (url.username || url.password) return { ok: false, reason: 'no-credentials-in-url' };
  if (BLOCKED_HOSTS.has(url.hostname.toLowerCase())) return { ok: false, reason: 'blocked-host' };
  if (net.isIP(url.hostname) && isPrivateAddress(url.hostname)) return { ok: false, reason: 'private-address' };
  if (!net.isIP(url.hostname)) {
    try {
      const records = await dns.lookup(url.hostname, { all: true, verbatim: true });
      if (records.some((record) => isPrivateAddress(record.address))) return { ok: false, reason: 'private-address' };
    } catch {
      return { ok: false, reason: 'dns-failed' };
    }
  }
  return { ok: true, url };
}

async function httpGet(rawUrl, { maxBytes = MAX_BYTES } = {}) {
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const check = await assertPublicUrl(current);
    if (!check.ok) return check;

    let res;
    try {
      res = await fetch(check.url.toString(), {
        redirect: 'manual',
        headers: { accept: 'text/html,application/json,text/plain', 'user-agent': 'MAX-Bot/1.0 (+read-only fetch)' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      return { ok: false, reason: /timeout/i.test(String(error?.message)) ? 'timeout' : 'network' };
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return { ok: false, reason: `http-${res.status}` };
      current = new URL(location, check.url).toString();
      continue;
    }
    if (!res.ok) return { ok: false, reason: `http-${res.status}` };

    const reader = res.body?.getReader?.();
    if (!reader) {
      const text = (await res.text()).slice(0, 4000);
      return { ok: true, status: res.status, url: check.url.toString(), contentType: res.headers.get('content-type') || '', text };
    }

    let received = 0;
    const chunks = [];
    while (received < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      chunks.push(value);
    }
    reader.cancel().catch(() => {});
    const body = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).slice(0, maxBytes).toString('utf8');
    return {
      ok: true,
      status: res.status,
      url: check.url.toString(),
      contentType: res.headers.get('content-type') || '',
      truncated: received >= maxBytes,
      text: body,
    };
  }
  return { ok: false, reason: 'too-many-redirects' };
}

async function dnsLookup(host) {
  const value = String(host || '').trim().toLowerCase();
  if (!/^[a-z0-9.-]{3,253}$/.test(value)) return { ok: false, reason: 'invalid-host' };
  if (BLOCKED_HOSTS.has(value)) return { ok: false, reason: 'blocked-host' };
  try {
    const records = await dns.lookup(value, { all: true, verbatim: true });
    return { ok: true, host: value, addresses: records.slice(0, 6).map((record) => record.address) };
  } catch {
    return { ok: false, reason: 'dns-failed' };
  }
}

async function githubRepo(slug) {
  const value = String(slug || '').replace(/^https?:\/\/github\.com\//, '').replace(/\/+$/, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(value)) return { ok: false, reason: 'invalid-repo' };
  try {
    const res = await fetch(`https://api.github.com/repos/${value}`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'MAX-Bot/1.0' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, reason: `http-${res.status}` };
    const repo = await res.json();
    return {
      ok: true,
      repo: repo.full_name,
      description: repo.description,
      stars: repo.stargazers_count,
      forks: repo.forks_count,
      language: repo.language,
      branch: repo.default_branch,
      openIssues: repo.open_issues_count,
      updated: repo.updated_at,
      url: repo.html_url,
    };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

module.exports = { httpGet, dnsLookup, githubRepo, isPrivateAddress, assertPublicUrl, MAX_BYTES };
