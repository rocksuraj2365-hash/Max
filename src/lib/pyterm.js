'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

/**
 * Sandboxed terminal for the AI.
 *
 * The Python file (`sandbox/terminal.py`) only exposes pure functions — no os, no subprocess,
 * no eval, no network, no files. Node runs it with execFile (never a shell), a 2 s timeout and
 * an output cap, and falls back to JS if python3 is missing on the host.
 */

const SCRIPT = path.join(__dirname, '..', '..', 'sandbox', 'terminal.py');
const TIMEOUT_MS = 2000;
const MAX_OUT = 2000;
const COMMANDS = ['help', 'calc', 'hash', 'b64', 'json', 'uuid', 'rand', 'stats'];

function jsFallback(cmd, args) {
  const text = args.join(' ');
  switch (cmd) {
    case 'help':
      return `commands: ${COMMANDS.join(', ')}`;
    case 'hash':
      return `sha256:${crypto.createHash('sha256').update(text).digest('hex').slice(0, 32)}`;
    case 'b64':
      return Buffer.from(text, 'utf8').toString('base64');
    case 'uuid':
      return crypto.randomUUID();
    case 'rand': {
      const low = Number(args[0]) || 1;
      const high = Number(args[1]) || 100;
      const min = Math.min(low, high);
      const max = Math.max(low, high);
      return String(min + Math.floor(Math.random() * (max - min + 1)));
    }
    case 'stats':
      return `chars=${text.length} words=${(text.match(/\S+/g) || []).length} lines=${text.split('\n').length}`;
    case 'calc': {
      if (!/^[\d\s+\-*/().%]+$/.test(text)) return null;
      // eslint-disable-next-line no-new-func
      const value = Function(`"use strict";return (${text})`)();
      return Number.isFinite(value) ? String(value) : null;
    }
    case 'json':
      try {
        return JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        return null;
      }
    default:
      return null;
  }
}

/** Run one sandboxed command. Never throws; returns { ok, output } or { ok:false, reason }. */
function run(raw) {
  const parts = String(raw || '').trim().split(/\s+/);
  const cmd = (parts.shift() || 'help').toLowerCase();
  if (!COMMANDS.includes(cmd)) {
    return { ok: false, reason: `unknown-command`, message: `Allowed: ${COMMANDS.join(', ')}` };
  }
  // A shell would let `; rm -rf` through — we never use one, and we refuse such strings anyway.
  const args = parts.map((part) => part.replace(/[;&|`$<>]/g, '')).slice(0, 6);
  if (!args.length && cmd !== 'help' && cmd !== 'uuid') {
    return { ok: false, reason: 'missing-args', message: `usage: ${cmd} <value>` };
  }

  return new Promise((resolve) => {
    execFile('python3', [SCRIPT, cmd, ...args], { timeout: TIMEOUT_MS, maxBuffer: MAX_OUT * 4 }, (error, stdout) => {
      if (typeof stdout === 'string' && stdout.trim()) {
        // Python exited non-zero but explained why (e.g. refused an expression).
        return resolve({ ok: !error, output: stdout.trim().slice(0, MAX_OUT), via: 'python', ...(error ? { reason: 'refused' } : {}) });
      }
      const fallback = jsFallback(cmd, args);
      if (fallback !== null) return resolve({ ok: true, output: String(fallback).slice(0, MAX_OUT), via: 'js' });
      return resolve({
        ok: false,
        reason: 'failed',
        message: String(error?.message || 'python3 not available and JS fallback could not run this').slice(0, 200),
      });
    });
  });
}

module.exports = { run, COMMANDS, SCRIPT, jsFallback, MAX_OUT };
