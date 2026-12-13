'use strict';

const netTools = require('./tools');

const MAX_TARGET = 500;
const MAX_EXPECTED = 200;

function evaluateHttp({ type, status, contentType = '', text = '', expectedText = '', expectedStatus = null, elapsedMs = 0, url = '' }) {
  const checks = [];
  const statusPass = Number.isInteger(status) && status >= 200 && status < 300 &&
    (expectedStatus === null || status === expectedStatus);
  checks.push({ name: 'HTTP status', status: statusPass ? 'PASS' : 'FAIL', evidence: expectedStatus === null ? `HTTP ${status}` : `Expected ${expectedStatus}, received ${status}` });

  if (expectedText) {
    const found = String(text).toLowerCase().includes(String(expectedText).toLowerCase());
    checks.push({ name: 'Expected content', status: found ? 'PASS' : 'FAIL', evidence: found ? 'Expected text found' : 'Expected text not found' });
  }

  if (type === 'api') {
    const isJson = /(?:application\/json|\+json)/i.test(contentType);
    let parsed = false;
    if (isJson) {
      try { JSON.parse(text); parsed = true; } catch { parsed = false; }
    }
    checks.push({ name: 'JSON response', status: parsed ? 'PASS' : 'FAIL', evidence: isJson ? (parsed ? 'Valid JSON' : 'Invalid JSON') : `Content-Type: ${contentType || 'missing'}` });
  }

  const passed = checks.every((item) => item.status === 'PASS');
  return {
    ok: passed,
    status: passed ? 'PASS' : 'FAIL',
    type,
    target: url,
    elapsedMs,
    checks,
    evidence: checks.map((item) => `${item.name}: ${item.evidence}`).join('; '),
    note: 'This is an availability/response check, not a security audit.',
  };
}

async function verifyTarget({ type = 'website', target, expectedText = '', expectedStatus = null } = {}) {
  const kind = String(type || 'website').toLowerCase();
  const value = String(target || '').trim().slice(0, MAX_TARGET);
  const expected = String(expectedText || '').trim().slice(0, MAX_EXPECTED);
  const wantedStatus = expectedStatus === null || expectedStatus === undefined || expectedStatus === ''
    ? null
    : Number(expectedStatus);

  if (!['website', 'api', 'github', 'dns'].includes(kind)) {
    return { ok: false, status: 'UNVERIFIED', type: kind, error: 'Unsupported verification type.' };
  }
  if (!value) return { ok: false, status: 'UNVERIFIED', type: kind, error: 'A target is required.' };
  if (wantedStatus !== null && (!Number.isInteger(wantedStatus) || wantedStatus < 100 || wantedStatus > 599)) {
    return { ok: false, status: 'UNVERIFIED', type: kind, error: 'Expected HTTP status must be between 100 and 599.' };
  }

  if (kind === 'dns') {
    const result = await netTools.dnsLookup(value);
    if (!result.ok) return { ok: false, status: 'FAIL', type: kind, target: value, error: result.reason };
    const safe = result.addresses.filter((address) => !netTools.isPrivateAddress(address));
    if (safe.length !== result.addresses.length || !safe.length) {
      return { ok: false, status: 'FAIL', type: kind, target: value, error: 'Private or special-use DNS result blocked.' };
    }
    return { ok: true, status: 'PASS', type: kind, target: value, checks: [{ name: 'DNS resolution', status: 'PASS', evidence: safe.join(', ') }] };
  }

  if (kind === 'github') {
    const result = await netTools.githubRepo(value);
    if (!result.ok) return { ok: false, status: 'FAIL', type: kind, target: value, error: result.reason };
    return {
      ok: true, status: 'PASS', type: kind, target: result.url,
      checks: [
        { name: 'Repository exists', status: 'PASS', evidence: result.repo },
        { name: 'Default branch', status: result.branch ? 'PASS' : 'FAIL', evidence: result.branch || 'Not reported' },
      ],
      evidence: `Public repository ${result.repo}; branch ${result.branch}; language ${result.language || 'not reported'}; stars ${result.stars}`,
    };
  }

  const started = Date.now();
  const result = await netTools.httpGet(value, { maxBytes: 64 * 1024 });
  const elapsedMs = Date.now() - started;
  if (!result.ok) {
    return {
      ok: false, status: 'FAIL', type: kind, target: value, elapsedMs,
      checks: [{ name: 'HTTP request', status: 'FAIL', evidence: result.reason || 'Request failed' }],
      error: result.reason || 'HTTP request failed',
    };
  }
  return evaluateHttp({
    type: kind,
    status: result.status,
    contentType: result.contentType,
    text: result.text,
    expectedText: expected,
    expectedStatus: wantedStatus,
    elapsedMs,
    url: result.url,
  });
}

module.exports = { verifyTarget, evaluateHttp, MAX_TARGET, MAX_EXPECTED };
