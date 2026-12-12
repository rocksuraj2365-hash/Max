'use strict';

const db = require('./db');

/**
 * Scoped GitHub writes for the AI.
 *
 * Needs `GITHUB_TOKEN` (fine-grained PAT, Contents: read+write on one repo) and optionally
 * `GITHUB_REPO=owner/name`. Only these prefixes can be written, so a bad prompt cannot touch
 * the bot's own source, workflows or settings:
 *   sandbox/  docs/  notes/  snippets/
 */

const ALLOWED_PREFIXES = ['sandbox/', 'docs/', 'notes/', 'snippets/'];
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

function safePath(raw) {
  const value = String(raw || '').replace(/^\/+/, '').replace(/\\/g, '/');
  if (!value || value.includes('..')) return null;
  if (!ALLOWED_PREFIXES.some((prefix) => value.startsWith(prefix))) return null;
  if (!/^[\w./-]{3,120}$/.test(value)) return null;
  return value;
}

/** Create or update one file. Returns { ok, path, commit } or a refusal reason. */
async function writeFile({ path: filePath, content, message, env = process.env } = {}) {
  const safe = safePath(filePath);
  if (!safe) {
    return { ok: false, reason: 'path-not-allowed', message: `Sirf ${ALLOWED_PREFIXES.join(', ')} me likh sakta hu.` };
  }
  const body = String(content ?? '');
  if (body.length < 1) return { ok: false, reason: 'empty-content', message: 'Content khali hai.' };
  if (Buffer.byteLength(body) > MAX_BYTES) return { ok: false, reason: 'too-large', message: 'File 200KB se badi hai.' };
  if (/(DISCORD_TOKEN|AI_API_KEY|GITHUB_TOKEN)\s*=/.test(body)) {
    return { ok: false, reason: 'secret-in-content', message: 'Content me token/secret jaisa pattern hai — refuse.' };
  }

  const { token, repo, branch } = config(env);
  if (!token) {
    return { ok: false, reason: 'no-token', message: '`GITHUB_TOKEN` set nahi hai (Contents: read+write).' };
  }

  const api = `https://api.github.com/repos/${repo}/contents/${encodeURI(safe)}`;
  const headers = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    'user-agent': 'MAX-Bot/1.0',
  };

  let sha;
  try {
    const head = await fetch(`${api}?ref=${encodeURIComponent(branch)}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (head.ok) {
      const existing = await head.json();
      sha = existing.sha;
    }
  } catch {
    /* new file */
  }

  try {
    const res = await fetch(api, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        message: String(message || `chore: update ${safe} (via MAX AI)`).slice(0, 200),
        content: Buffer.from(body, 'utf8').toString('base64'),
        branch,
        ...(sha ? { sha } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({}));
      return { ok: false, reason: `http-${res.status}`, message: error.message || 'GitHub refused the write.' };
    }
    const json = await res.json();
    db.recordAction({ guildId: 'app', userId: repo, moderatorId: 'ai', action: 'repo:write', reason: safe });
    return { ok: true, path: safe, commit: json.commit?.sha?.slice(0, 7), url: json.content?.html_url };
  } catch (error) {
    return { ok: false, reason: 'network', message: String(error?.message || error).slice(0, 200) };
  }
}

module.exports = { writeFile, safePath, configured, config, ALLOWED_PREFIXES, MAX_BYTES };
