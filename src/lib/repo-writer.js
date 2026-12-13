'use strict';

const db = require('./db');

/**
 * Owner-only GitHub access. Reads are limited to ordinary repository files.
 * Writes are limited to source/docs/sandbox paths; owner authentication and CI
 * policy files are deliberately protected from model-generated edits.
 */
const ALLOWED_PREFIXES = ['sandbox/', 'docs/', 'notes/', 'snippets/', 'src/'];
const BLOCKED_PATHS = new Set(['src/lib/owners.js', 'src/lib/owner-mode.js']);
const BLOCKED_PREFIXES = ['.github/', 'node_modules/', '.git/'];
const MAX_BYTES = 200 * 1024;
const TIMEOUT_MS = 15000;

function config(env = process.env) {
  return {
    token: env.GITHUB_TOKEN || '',
    repo: env.GITHUB_REPO || 'rocksuraj2365-hash/Max',
    branch: env.GITHUB_BRANCH || 'main',
  };
}

function configured(env = process.env) {
  return Boolean(config(env).token);
}

function safePath(raw, { write = false } = {}) {
  const value = String(raw || '').replace(/^\/+/, '').replace(/\\/g, '/');
  if (!value || value.includes('..') || !/^[\w./-]{3,160}$/.test(value)) return null;
  if (BLOCKED_PREFIXES.some((prefix) => value.startsWith(prefix))) return null;
  if (BLOCKED_PATHS.has(value)) return null;
  if (write && !ALLOWED_PREFIXES.some((prefix) => value.startsWith(prefix))) return null;
  if (/^(?:\.env|secrets?\b|.*(?:token|secret|credential|private-key).*)/i.test(value)) return null;
  return value;
}

function headers(token) {
  return {
    accept: 'application/vnd.github+json',
    authorization: 'Bearer ' + token,
    'content-type': 'application/json',
    'user-agent': 'MAX-Bot/1.0',
  };
}

async function readFile({ path: filePath, env = process.env } = {}) {
  const safe = safePath(filePath);
  if (!safe) return { ok: false, reason: 'path-not-allowed', message: 'This repository path is protected or invalid.' };
  const { token, repo, branch } = config(env);
  if (!token) return { ok: false, reason: 'no-token', message: '`GITHUB_TOKEN` is not configured.' };
  try {
    const url = `https://api.github.com/repos/${repo}/contents/${encodeURI(safe)}?ref=${encodeURIComponent(branch)}`;
    const response = await fetch(url, { headers: headers(token), signal: AbortSignal.timeout(TIMEOUT_MS) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, reason: 'http-' + response.status, message: payload.message || 'GitHub read failed.' };
    if (payload.type !== 'file' || typeof payload.content !== 'string') return { ok: false, reason: 'not-a-text-file', message: 'Only individual text files are supported.' };
    const content = Buffer.from(payload.content.replace(/\s/g, ''), 'base64').toString('utf8');
    return { ok: true, path: safe, content: content.slice(0, MAX_BYTES), truncated: content.length > MAX_BYTES, sha: payload.sha, url: payload.html_url };
  } catch (error) {
    return { ok: false, reason: 'network', message: String(error?.message || error).slice(0, 180) };
  }
}

async function writeFile({ path: filePath, content, message, env = process.env } = {}) {
  const safe = safePath(filePath, { write: true });
  if (!safe) return { ok: false, reason: 'path-not-allowed', message: 'Writes are limited to approved source/docs/sandbox paths. Owner auth and CI policy files are protected.' };
  const body = String(content ?? '');
  if (!body.length) return { ok: false, reason: 'empty-content', message: 'Content is empty.' };
  if (Buffer.byteLength(body) > MAX_BYTES) return { ok: false, reason: 'too-large', message: 'File exceeds 200KB.' };
  if (/(DISCORD_TOKEN|AI_API_KEY|GITHUB_TOKEN)\s*=/.test(body)) return { ok: false, reason: 'secret-in-content', message: 'Secret-like content was blocked.' };

  const { token, repo, branch } = config(env);
  if (!token) return { ok: false, reason: 'no-token', message: '`GITHUB_TOKEN` is not configured (fine-grained Contents read/write).' };
  const api = `https://api.github.com/repos/${repo}/contents/${encodeURI(safe)}`;
  const requestHeaders = headers(token);
  let sha;
  try {
    const head = await fetch(`${api}?ref=${encodeURIComponent(branch)}`, { headers: requestHeaders, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (head.ok) sha = (await head.json()).sha;
  } catch { /* a new file is possible */ }

  try {
    const response = await fetch(api, {
      method: 'PUT',
      headers: requestHeaders,
      body: JSON.stringify({
        message: String(message || `chore: update ${safe} (via MAX AI)`).slice(0, 200),
        content: Buffer.from(body, 'utf8').toString('base64'),
        branch,
        ...(sha ? { sha } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, reason: 'http-' + response.status, message: payload.message || 'GitHub refused the write.' };
    db.recordAction({ guildId: 'app', userId: repo, moderatorId: 'ai', action: 'repo:write', reason: safe });
    return { ok: true, path: safe, commit: payload.commit?.sha?.slice(0, 7), url: payload.content?.html_url };
  } catch (error) {
    return { ok: false, reason: 'network', message: String(error?.message || error).slice(0, 180) };
  }
}

module.exports = { readFile, writeFile, safePath, configured, config, ALLOWED_PREFIXES, MAX_BYTES };
