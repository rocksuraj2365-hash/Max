'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');
const https = require('node:https');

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
  const value = String(address || '').toLowerCase().split('%')[0];
  const family = net.isIP(value);
  if (family === 4) {
    const [a, b, c] = value.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0 || a >= 224) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if ((a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19 || b === 51)) || (a === 203 && b === 0) || (a === 192 && b === 88 && c === 99)) return true;
    return false;
  }
  if (family === 6) {
    // Permit only global-unicast 2000::/3, excluding transition and documentation ranges.
    // This also rejects IPv4-mapped, unspecified, loopback, ULA, link-local and multicast.
    const words = value.split(':');
    const first = Number.parseInt(words[0] || '0', 16);
    const second = Number.parseInt(words[1] || '0', 16);
    // Only global-unicast 2000::/3 is considered. Reject IANA special-purpose,
    // documentation, benchmarking, ORCHID, 6to4 and documentation-only ranges.
    if (first < 0x2000 || first > 0x3fff) return true;
    if (first === 0x2001 && (second <= 0x01ff || [0x0002, 0x0010, 0x0020, 0x0db8].includes(second))) return true;
    if (first === 0x2002 || first === 0x3fff) return true;
    return false;
  }
  return true;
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
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (BLOCKED_HOSTS.has(hostname)) return { ok: false, reason: 'blocked-host' };
  if (net.isIP(hostname) && isPrivateAddress(hostname)) return { ok: false, reason: 'private-address' };
  if (!net.isIP(hostname)) {
    try {
      const records = await dns.lookup(hostname, { all: true, verbatim: true });
      if (records.some((record) => isPrivateAddress(record.address))) return { ok: false, reason: 'private-address' };
    } catch {
      return { ok: false, reason: 'dns-failed' };
    }
  }
  return { ok: true, url };
}

async function requestPinnedHttps(url, maxBytes) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (value) => { if (!settled) { settled = true; resolve(value); } };
    const request = https.request(url, {
      method: 'GET',
      headers: { accept: 'text/html,application/json,text/plain', 'user-agent': 'MAX-Bot/1.0 (+read-only fetch)' },
      timeout: TIMEOUT_MS,
      servername: net.isIP(url.hostname.replace(/^\[|\]$/g, '')) ? undefined : url.hostname.replace(/^\[|\]$/g, ''),
      // Resolve and validate at connection time, then pin the socket to that exact IP.
      // This closes the DNS-rebinding gap between validation and the HTTP connection.
      lookup(hostname, _options, callback) {
        dns.lookup(hostname, { all: true, verbatim: true }).then((records) => {
          if (!records.length || records.some((record) => isPrivateAddress(record.address))) {
            callback(new Error('private-address'));
            return;
          }
          const selected = records[0];
          callback(null, selected.address, selected.family);
        }).catch(callback);
      },
    }, (response) => {
      const status = Number(response.statusCode || 0);
      const location = response.headers.location || null;
      if (status >= 300 && status < 400) {
        response.resume();
        finish({ status, location, contentType: response.headers['content-type'] || '', text: '' });
        return;
      }
      const chunks = [];
      let bytes = 0;
      let truncated = false;
      response.on('data', (chunk) => {
        const remaining = Math.max(0, maxBytes - bytes);
        if (remaining) {
          const part = chunk.subarray(0, remaining);
          chunks.push(part);
          bytes += part.length;
        }
        if (chunk.length > remaining || bytes >= maxBytes) {
          truncated = true;
          response.destroy();
        }
      });
      response.on('end', () => finish({
        status,
        contentType: response.headers['content-type'] || '',
        truncated,
        text: Buffer.concat(chunks).toString('utf8'),
      }));
      response.on('close', () => {
        if (!settled && truncated) finish({
          status,
          contentType: response.headers['content-type'] || '',
          truncated: true,
          text: Buffer.concat(chunks).toString('utf8'),
        });
      });
      response.on('error', (error) => {
        if (!settled) reject(error);
      });
    });
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', (error) => {
      if (error.message === 'private-address') reject(error);
      else reject(error);
    });
    request.end();
  });
}

async function httpGet(rawUrl, { maxBytes = MAX_BYTES } = {}) {
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const check = await assertPublicUrl(current);
    if (!check.ok) return check;

    let response;
    try {
      response = await requestPinnedHttps(check.url, maxBytes);
    } catch (error) {
      const message = String(error?.message || error);
      if (/private-address/.test(message)) return { ok: false, reason: 'private-address' };
      return { ok: false, reason: /timeout/i.test(message) ? 'timeout' : 'network' };
    }

    if (response.status >= 300 && response.status < 400) {
      if (!response.location) return { ok: false, reason: `http-${response.status}` };
      current = new URL(response.location, check.url).toString();
      continue;
    }
    if (response.status < 200 || response.status >= 300) return { ok: false, reason: `http-${response.status}` };
    return {
      ok: true,
      status: response.status,
      url: check.url.toString(),
      contentType: response.contentType || '',
      truncated: Boolean(response.truncated),
      text: String(response.text || '').slice(0, maxBytes),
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
    if (records.some((record) => isPrivateAddress(record.address))) return { ok: false, reason: 'private-address' };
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
