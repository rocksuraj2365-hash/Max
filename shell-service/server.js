'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const PORT = Number(process.env.PORT) || 10000;
const TOKEN = process.env.SHELL_API_TOKEN || '';
const ROOT = path.resolve(process.env.WORKSPACE_ROOT || '/workspace/users');
const MAX_BODY = 2 * 1024 * 1024;
const MAX_FILE = 256 * 1024;
const MAX_WORKSPACE = 5 * 1024 * 1024;
const MAX_FILES = 100;
const MAX_DIRECTORIES = 100;
const MAX_ARCHIVE_BYTES = 5 * 1024 * 1024;
const ZIP_SCRIPT = `import os,sys,zipfile\nroot=os.path.realpath(sys.argv[1])\ndest=os.path.realpath(sys.argv[2])\nwith zipfile.ZipFile(dest, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:\n for rel in sys.argv[3:]:\n  full=os.path.realpath(os.path.join(root, rel))\n  if not full.startswith(root + os.sep) or os.path.islink(full) or not os.path.isfile(full):\n   raise ValueError('invalid archive entry')\n  archive.write(full, rel)\n`;
const RATE_WINDOW = 60000;
const RATE_LIMIT = 60;
const PYTHON_PACKAGES = Object.freeze({
  requests: 'requests==2.32.3',
  colorama: 'colorama==0.4.6',
  httpx: 'httpx==0.27.2',
  beautifulsoup4: 'beautifulsoup4==4.12.3',
  'python-dateutil': 'python-dateutil==2.9.0.post0',
});
const rates = new Map();

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

function equalSecret(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

function authorized(req) {
  const header = String(req.headers.authorization || '');
  return Boolean(TOKEN) && header.startsWith('Bearer ') && equalSecret(header.slice(7), TOKEN);
}

function rateAllowed(key) {
  const now = Date.now();
  if (rates.size > 1000) {
    for (const [storedKey, stored] of rates) {
      if (now - stored.start > RATE_WINDOW * 2) rates.delete(storedKey);
      if (rates.size <= 1000) break;
    }
  }
  const entry = rates.get(key) || { start: now, count: 0 };
  if (now - entry.start >= RATE_WINDOW) { entry.start = now; entry.count = 0; }
  entry.count += 1;
  rates.set(key, entry);
  return entry.count <= RATE_LIMIT;
}

async function bodyJson(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += value.length;
    if (bytes > MAX_BODY) throw new Error('request-too-large');
    chunks.push(value);
  }
  return bytes ? JSON.parse(Buffer.concat(chunks, bytes).toString('utf8')) : {};
}

function validUserId(value) { return /^\d{17,20}$/.test(String(value || '')); }

function safeRelative(value) {
  const raw = String(value || '').replace(/\\/g, '/');
  if (!raw || raw.startsWith('/') || raw.includes('\0')) throw new Error('invalid-path');
  const parts = raw.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || !/^[\p{L}\p{N}._ -]{1,80}$/u.test(part))) {
    throw new Error('invalid-path');
  }
  return parts;
}

async function userRoot(userId) {
  if (!validUserId(userId)) throw new Error('invalid-user-id');
  const root = path.join(ROOT, userId);
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  return root;
}

async function resolveSafe(root, relative, createParents = false) {
  const parts = safeRelative(relative);
  let current = root;
  for (let i = 0; i < parts.length; i += 1) {
    current = path.join(current, parts[i]);
    if (i < parts.length - 1 && createParents) await fs.mkdir(current, { recursive: true, mode: 0o700 });
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) throw new Error('symlink-blocked');
      if (i < parts.length - 1 && !stat.isDirectory()) throw new Error('not-a-directory');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const resolved = path.resolve(current);
  if (!resolved.startsWith(root + path.sep)) throw new Error('path-escape-blocked');
  return current;
}

async function workspaceStats(root) {
  let bytes = 0;
  let files = 0;
  let directories = 0;
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const stat = await fs.lstat(full);
      if (stat.isSymbolicLink()) throw new Error('symlink-blocked');
      if (stat.isDirectory()) { directories += 1; await walk(full); }
      else if (stat.isFile()) { files += 1; bytes += stat.size; }
    }
  }
  await walk(root);
  return { bytes, files, directories };
}

async function listDirectory(root, relative) {
  const dir = relative === '.' ? root : await resolveSafe(root, relative);
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('not-a-directory');
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries.slice(0, 200).map((entry) => ({
    name: entry.name,
    type: entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'unsupported',
  }));
}

function runFixed(file, args, cwd, timeout = 5000) {
  return new Promise((resolve) => {
    execFile(file, args, {
      cwd,
      timeout,
      maxBuffer: 16384,
      env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: cwd, LANG: 'C.UTF-8' },
      windowsHide: true,
    }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        exitCode: Number.isInteger(error && error.code) ? error.code : error ? 1 : 0,
        output: String(stdout || stderr || (error ? error.message : 'OK')).slice(0, 4000),
      });
    });
  });
}

async function runPython(userId, input) {
  const root = await userRoot(userId);
  const relative = String(input.file || '');
  if (!relative || !relative.toLowerCase().endsWith('.py')) return { ok: false, error: 'python-file-required' };
  const file = await resolveSafe(root, relative);
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) return { ok: false, error: 'invalid-python-file' };
  const runner = path.join(__dirname, 'python-runner.py');
  return new Promise((resolve) => {
    execFile('prlimit', [
      '--as=134217728', '--cpu=3', '--nproc=1', '--nofile=32', '--',
      'python3', '-I', '-S', runner, file,
    ], {
      cwd: root,
      timeout: 6000,
      maxBuffer: 16 * 1024,
      env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: root, LANG: 'C.UTF-8' },
      windowsHide: true,
    }, (error, stdout, stderr) => {
      const output = String(stdout || stderr || (error ? error.message : 'Script completed.')).slice(0, 12000);
      resolve({
        ok: !error,
        file: relative,
        exitCode: Number.isInteger(error && error.code) ? error.code : error ? 1 : 0,
        output,
        ...(error?.killed ? { error: 'execution-time-limit' } : {}),
        sandbox: 'restricted-python-no-network-no-filesystem',
      });
    });
  });
}

async function collectWorkspaceFiles(root, relative) {
  const target = relative === '.' ? root : await resolveSafe(root, relative);
  const stat = await fs.lstat(target);
  if (stat.isSymbolicLink()) throw new Error('symlink-blocked');
  if (stat.isFile()) return [relative];
  if (!stat.isDirectory()) throw new Error('unsupported-file-type');
  const collected = [];
  async function walk(dir, prefix) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (prefix === '.' && entry.name === '.exports') continue;
      const childRel = prefix === '.' ? entry.name : prefix + '/' + entry.name;
      const child = path.join(dir, entry.name);
      const childStat = await fs.lstat(child);
      if (childStat.isSymbolicLink()) throw new Error('symlink-blocked');
      if (childStat.isDirectory()) await walk(child, childRel);
      else if (childStat.isFile()) collected.push(childRel);
      if (collected.length > MAX_FILES) throw new Error('archive-file-limit');
    }
  }
  await walk(target, relative);
  return collected;
}

async function createWorkspaceZip(userId, input) {
  const root = await userRoot(userId);
  const requested = Array.isArray(input.paths) ? input.paths.slice(0, 20).map((value) => String(value || '').slice(0, 300)) : [];
  let files = [];
  if (!requested.length) {
    files = await collectWorkspaceFiles(root, '.');
  } else {
    for (const item of requested) {
      if (!item || item === '.exports' || item.startsWith('.exports/')) throw new Error('invalid-archive-path');
      files.push(...await collectWorkspaceFiles(root, item));
    }
  }
  files = [...new Set(files)].filter((item) => item !== '.exports' && !item.startsWith('.exports/'));
  if (!files.length) return { ok: false, error: 'no-files-to-archive' };
  const baseName = String(input.name || 'workspace.zip').split(/[\\/]/).pop().replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  const archiveName = (baseName || 'workspace.zip').toLowerCase().endsWith('.zip') ? baseName : baseName + '.zip';
  const archiveRel = '.exports/' + archiveName;
  const archivePath = await resolveSafe(root, archiveRel, true);
  await fs.mkdir(path.dirname(archivePath), { recursive: true, mode: 0o700 });
  await fs.rm(archivePath, { force: true });
  await new Promise((resolve, reject) => {
    execFile('python3', ['-I', '-S', '-c', ZIP_SCRIPT, root, archivePath, ...files], {
      cwd: root, timeout: 20000, maxBuffer: 8192,
      env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: root, LANG: 'C.UTF-8' },
    }, (error, stdout, stderr) => error ? reject(new Error(String(stderr || error.message).slice(0, 180))) : resolve(stdout));
  });
  const stat = await fs.stat(archivePath);
  if (stat.size > MAX_ARCHIVE_BYTES) {
    await fs.rm(archivePath, { force: true });
    return { ok: false, error: 'archive-too-large' };
  }
  const usage = await workspaceStats(root);
  if (usage.bytes > MAX_WORKSPACE || usage.files > MAX_FILES || usage.directories > MAX_DIRECTORIES) {
    await fs.rm(archivePath, { force: true });
    return { ok: false, error: 'workspace-quota' };
  }
  return { ok: true, path: archiveRel, bytes: stat.size, files: files.length };
}

async function command(userId, input) {
  const root = await userRoot(userId);
  const cmd = String(input.command || '').toLowerCase();
  const relative = String(input.path || '.');
  const cwd = relative === '.' ? root : await resolveSafe(root, relative);
  const allowed = ['help', 'pwd', 'ls', 'python-version', 'node-version', 'npm-version', 'pip-version', 'git-version', 'curl-version', 'bash-version', 'git-init', 'git-status', 'syntax-check', 'install-python-package', 'run-python'];
  if (!allowed.includes(cmd)) return { ok: false, error: 'command-not-allowed', allowed };
  if (cmd === 'help') return { ok: true, output: allowed.join(', '), note: 'Restricted workspace utility API; Python execution is limited to a no-network, no-filesystem runner.' };
  if (cmd === 'run-python') return runPython(userId, input);
  if (cmd === 'pwd') return { ok: true, output: relative === '.' ? '/workspace' : '/workspace/' + relative };
  if (cmd === 'ls') return { ok: true, entries: await listDirectory(root, relative) };
  const versions = {
    'python-version': ['python3', ['--version']],
    'node-version': ['node', ['--version']],
    'npm-version': ['npm', ['--version']],
    'pip-version': ['python3', ['-m', 'pip', '--version']],
    'git-version': ['git', ['--version']],
    'curl-version': ['curl', ['--version']],
    'bash-version': ['bash', ['--version']],
  };
  if (versions[cmd]) return runFixed(versions[cmd][0], versions[cmd][1], root);
  if (cmd === 'install-python-package') {
    return { ok: false, error: 'package-install-disabled', note: 'The restricted Python runner intentionally exposes only audited standard-library modules. Third-party packages are not made importable because they can access network or filesystem APIs.' };
  }
  if (false && cmd === 'install-python-package') {
    const packageName = String(input.package || '').trim().toLowerCase();
    const spec = PYTHON_PACKAGES[packageName];
    if (!spec) {
      return { ok: false, error: 'package-not-allowed', allowed: Object.keys(PYTHON_PACKAGES) };
    }
    const target = path.join(root, '.python-packages');
    await fs.mkdir(target, { recursive: true, mode: 0o700 });
    const result = await runFixed('python3', [
      '-m', 'pip', 'install', '--no-input', '--no-cache-dir',
      '--disable-pip-version-check', '--only-binary=:all:', '--no-compile',
      '--target', target, spec,
    ], root, 60000);
    if (!result.ok) return { ...result, package: packageName };
    const stats = await workspaceStats(root);
    if (stats.bytes > MAX_WORKSPACE || stats.files > MAX_FILES) {
      await fs.rm(target, { recursive: true, force: true });
      return { ok: false, error: 'workspace-quota', note: 'Package removed because the workspace quota would be exceeded.' };
    }
    return {
      ok: true,
      package: packageName,
      installed: spec,
      path: '.python-packages',
      output: result.output,
      note: 'Wheel-only install into this user workspace. The restricted script runner currently exposes only its standard-library allowlist.',
    };
  }
  if (cmd === 'git-init') return runFixed('git', ['init'], root);
  if (cmd === 'git-status') return runFixed('git', ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.hooksPath=/dev/null', 'status', '--short', '--branch'], cwd);
  if (cmd === 'syntax-check') {
    const lang = String(input.language || '').toLowerCase();
    const file = await resolveSafe(root, String(input.file || ''));
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > MAX_FILE) throw new Error('invalid-file');
    if (lang === 'python' && file.endsWith('.py')) return runFixed('python3', ['-m', 'py_compile', file], root);
    if (lang === 'javascript' && /\.(c?js|mjs)$/.test(file)) return runFixed('node', ['--check', file], root);
    return { ok: false, error: 'language-extension-mismatch' };
  }
  return { ok: false, error: 'not-implemented' };
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/health') {
    return send(res, 200, { ok: true, service: 'MAX Workspace API', version: '0.1.0', features: ['per-user-files', 'safe-commands', 'restricted-python-execution', 'zip-export', 'file-download', 'python-node-syntax-check', 'git-status'], persistence: 'ephemeral-render-free', arbitraryExecution: false, pythonPackageInstall: Object.keys(PYTHON_PACKAGES) });
  }
  if (!TOKEN) return send(res, 503, { ok: false, error: 'service-not-configured' });
  if (!authorized(req)) return send(res, 401, { ok: false, error: 'unauthorized' });

  let input = {};
  if (req.method === 'POST') {
    try { input = await bodyJson(req); }
    catch (error) { return send(res, 400, { ok: false, error: error.message === 'request-too-large' ? 'request-too-large' : 'invalid-json' }); }
  }
  const userId = String(input.userId || url.searchParams.get('userId') || '');
  if (!validUserId(userId)) return send(res, 400, { ok: false, error: 'invalid-user-id' });
  if (!rateAllowed(userId)) return send(res, 429, { ok: false, error: 'rate-limit' });

  try {
    if (req.method === 'POST' && url.pathname === '/v1/command') return send(res, 200, await command(userId, input));
    if (req.method === 'POST' && url.pathname === '/v1/files/write') {
      const root = await userRoot(userId);
      const content = String(input.content === undefined ? '' : input.content);
      if (Buffer.byteLength(content) > MAX_FILE) return send(res, 413, { ok: false, error: 'file-too-large' });
      const target = await resolveSafe(root, String(input.path || ''), true);
      try { if ((await fs.lstat(target)).isSymbolicLink()) throw new Error('symlink-blocked'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      const stats = await workspaceStats(root);
      const previous = await fs.stat(target).catch(() => null);
      if (!previous && stats.files >= MAX_FILES) return send(res, 413, { ok: false, error: 'file-count-limit' });
      if (stats.directories > MAX_DIRECTORIES) return send(res, 413, { ok: false, error: 'directory-count-limit' });
      if (stats.bytes - (previous ? previous.size : 0) + Buffer.byteLength(content) > MAX_WORKSPACE) return send(res, 413, { ok: false, error: 'workspace-quota' });
      await fs.writeFile(target, content, { encoding: 'utf8', mode: 0o600 });
      return send(res, 200, { ok: true, path: String(input.path), bytes: Buffer.byteLength(content) });
    }
    if (req.method === 'GET' && url.pathname === '/v1/files/read') {
      const root = await userRoot(userId);
      const target = await resolveSafe(root, url.searchParams.get('path') || '');
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE) return send(res, 400, { ok: false, error: 'invalid-file' });
      return send(res, 200, { ok: true, path: url.searchParams.get('path'), content: await fs.readFile(target, 'utf8') });
    }
    if (req.method === 'GET' && url.pathname === '/v1/files/list') {
      const root = await userRoot(userId);
      const relative = url.searchParams.get('path') || '.';
      return send(res, 200, { ok: true, path: relative, entries: await listDirectory(root, relative) });
    }
    if (req.method === 'POST' && url.pathname === '/v1/files/zip') {
      const result = await createWorkspaceZip(userId, input);
      return send(res, result.ok ? 200 : 400, result);
    }
    if (req.method === 'GET' && url.pathname === '/v1/files/download') {
      const root = await userRoot(userId);
      const relative = url.searchParams.get('path') || '';
      const target = await resolveSafe(root, relative);
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_ARCHIVE_BYTES) return send(res, 400, { ok: false, error: 'invalid-download-file' });
      const content = await fs.readFile(target);
      return send(res, 200, { ok: true, path: relative, name: path.basename(target), bytes: stat.size, contentBase64: content.toString('base64') });
    }
    if (req.method === 'POST' && url.pathname === '/v1/files/mkdir') {
      const root = await userRoot(userId);
      const relative = String(input.path || '');
      const parts = safeRelative(relative);
      const usage = await workspaceStats(root);
      let cursor = root;
      let missing = 0;
      for (const part of parts) {
        cursor = path.join(cursor, part);
        try {
          const stat = await fs.lstat(cursor);
          if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('invalid-directory-path');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          missing += 1;
        }
      }
      if (usage.directories + missing > MAX_DIRECTORIES) return send(res, 413, { ok: false, error: 'directory-count-limit' });
      const target = await resolveSafe(root, relative, true);
      await fs.mkdir(target, { recursive: true, mode: 0o700 });
      return send(res, 200, { ok: true, path: relative });
    }
    if (req.method === 'POST' && url.pathname === '/v1/files/delete') {
      const root = await userRoot(userId);
      const target = await resolveSafe(root, String(input.path || ''));
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.isSymbolicLink()) return send(res, 400, { ok: false, error: 'only-regular-files-can-be-deleted' });
      await fs.unlink(target);
      return send(res, 200, { ok: true, deleted: String(input.path) });
    }
    return send(res, 404, { ok: false, error: 'not-found' });
  } catch (error) {
    return send(res, 400, { ok: false, error: String(error && error.message || 'request-failed').slice(0, 160) });
  }
}

async function main() {
  await fs.mkdir(ROOT, { recursive: true, mode: 0o700 });
  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => send(res, 500, { ok: false, error: 'internal-error' }));
  });
  server.listen(PORT, '0.0.0.0', () => console.log('[max-workspace] listening on ' + PORT));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });
module.exports = { handle, command, runPython, createWorkspaceZip, safeRelative, validUserId, allowedPythonPackages: Object.keys(PYTHON_PACKAGES) };
