'use strict';

const TIMEOUT_MS = 75000;
const MAX_TEXT = 256 * 1024;

function config(env = process.env) {
  const base = String(env.MAX_SHELL_URL || '').trim().replace(/\/+$/, '');
  const token = String(env.MAX_SHELL_TOKEN || '');
  if (!base || !token) return { ok: false, reason: 'not-configured' };
  let url;
  try { url = new URL(base); } catch { return { ok: false, reason: 'invalid-url' }; }
  if (url.protocol !== 'https:') return { ok: false, reason: 'https-required' };
  return { ok: true, base: url.toString().replace(/\/+$/, ''), token };
}

async function request(method, route, userId, data) {
  const cfg = config();
  if (!cfg.ok) return { ok: false, error: 'MAX workspace service is not configured on the bot host.' };
  if (!/^\d{17,20}$/.test(String(userId || ''))) return { ok: false, error: 'Invalid Discord user ID.' };
  const url = new URL(cfg.base + route);
  if (method === 'GET') url.searchParams.set('userId', String(userId));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        authorization: 'Bearer ' + cfg.token,
        accept: 'application/json',
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify({ userId: String(userId), ...(data || {}) }) } : {}),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: String(payload.error || ('HTTP ' + response.status)).slice(0, 200) };
    return payload;
  } catch (error) {
    return { ok: false, error: error.name === 'AbortError' ? 'Workspace service timed out.' : 'Workspace service is unreachable.' };
  } finally {
    clearTimeout(timer);
  }
}

function command(userId, command, options = {}) {
  const allowed = ['help', 'pwd', 'ls', 'python-version', 'node-version', 'npm-version', 'pip-version', 'git-version', 'curl-version', 'bash-version', 'git-init', 'git-status', 'syntax-check', 'install-python-package'];
  if (!allowed.includes(command)) return Promise.resolve({ ok: false, error: 'Command is not allowed.' });
  return request('POST', '/v1/command', userId, {
    command,
    path: String(options.path || '.').slice(0, 300),
    language: String(options.language || '').slice(0, 20),
    file: String(options.file || '').slice(0, 300),
    package: String(options.package || '').slice(0, 80),
  });
}

function list(userId, path = '.') {
  const url = '/v1/files/list?path=' + encodeURIComponent(String(path).slice(0, 300));
  return request('GET', url, userId);
}

function read(userId, path) {
  const url = '/v1/files/read?path=' + encodeURIComponent(String(path || '').slice(0, 300));
  return request('GET', url, userId);
}

function write(userId, path, content) {
  const value = String(content ?? '');
  if (Buffer.byteLength(value) > MAX_TEXT) return Promise.resolve({ ok: false, error: 'File content is too large.' });
  return request('POST', '/v1/files/write', userId, { path: String(path || '').slice(0, 300), content: value });
}

function mkdir(userId, path) {
  return request('POST', '/v1/files/mkdir', userId, { path: String(path || '').slice(0, 300) });
}

module.exports = { config, request, command, list, read, write, mkdir, MAX_TEXT };
