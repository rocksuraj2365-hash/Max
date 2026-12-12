'use strict';

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const tools = require('./tools');

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(process.env.CLI_WORKSPACE || path.join(process.cwd(), 'data', 'cli-workspace'));
const MAX_OUTPUT = 3500;
const TIMEOUT_MS = 12000;
const COMMANDS = ['help', 'sysinfo', 'curl', 'git', 'python', 'node', 'nmap'];

function clip(value) {
  return String(value || '').slice(0, MAX_OUTPUT);
}

function safeName(value) {
  return /^[a-zA-Z0-9_.-]{1,80}$/.test(value) && value !== '.' && value !== '..';
}

function workspace() {
  fs.mkdirSync(ROOT, { recursive: true });
  return ROOT;
}

function allowedNmapTarget(target) {
  const entries = String(process.env.CLI_ALLOWED_NMAP_HOSTS || '')
    .split(/[\s,;]+/)
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  return entries.includes(String(target || '').toLowerCase());
}

async function runGit(args) {
  const action = (args[0] || 'status').toLowerCase();
  const allowed = new Set(['status', 'log', 'diff', 'branch', 'clone']);
  if (!allowed.has(action)) return { ok: false, message: 'Allowed git actions: status, log, diff, branch, clone.' };

  if (action === 'clone') {
    const slug = String(args[1] || '').replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/$/, '');
    const parts = slug.split('/');
    if (parts.length !== 2 || !parts.every((part) => /^[A-Za-z0-9_.-]{1,100}$/.test(part))) {
      return { ok: false, message: 'Use: git clone owner/repository (public GitHub repositories only).' };
    }
    const destination = path.join(workspace(), parts[1]);
    if (fs.existsSync(destination)) return { ok: false, message: 'That repository folder already exists in the CLI workspace.' };
    try {
      const result = await execFileAsync('git', ['clone', '--depth=1', '--', `https://github.com/${parts[0]}/${parts[1]}.git`, destination], {
        cwd: workspace(), timeout: 60000, maxBuffer: 1024 * 1024,
        env: { PATH: process.env.PATH || '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' },
      });
      return { ok: true, output: clip(result.stdout + result.stderr) || 'Clone complete.' };
    } catch (error) {
      return { ok: false, message: clip(error.stderr || error.message) };
    }
  }

  const repoName = args[1];
  let cwd = workspace();
  if (repoName) {
    if (!safeName(repoName)) return { ok: false, message: 'Invalid workspace repository name.' };
    cwd = path.resolve(workspace(), repoName);
    if (!cwd.startsWith(ROOT + path.sep) || !fs.existsSync(path.join(cwd, '.git'))) {
      return { ok: false, message: 'Repository not found. Clone it first with git clone owner/repository.' };
    }
  } else if (!fs.existsSync(path.join(cwd, '.git'))) {
    return { ok: false, message: 'No repository in workspace. Use: git clone owner/repository.' };
  }

  const gitArgs = action === 'status' ? ['status', '--short', '--branch']
    : action === 'log' ? ['log', '-5', '--oneline', '--decorate']
      : action === 'diff' ? ['diff', '--', '.']
        : ['branch', '--list'];
  try {
    const result = await execFileAsync('git', gitArgs, {
      cwd, timeout: TIMEOUT_MS, maxBuffer: 512 * 1024,
      env: { PATH: process.env.PATH || '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' },
    });
    return { ok: true, output: clip(result.stdout || '(no output)') };
  } catch (error) {
    return { ok: false, message: clip(error.stderr || error.message) };
  }
}

async function runCode(runtime, source) {
  if (!source.trim()) return { ok: false, message: `Usage: ${runtime} <code>. Execution requires Docker and a preloaded runtime image.` };
  if (source.length > 4000) return { ok: false, message: 'Code limit is 4,000 characters.' };
  if (process.env.CLI_DOCKER_ENABLED !== '1') {
    return { ok: false, message: 'Isolated code execution is disabled. Set CLI_DOCKER_ENABLED=1 only on a host with Docker, then preload the runtime images.' };
  }

  const image = runtime === 'python'
    ? (process.env.CLI_PYTHON_IMAGE || 'python:3.12-alpine')
    : (process.env.CLI_NODE_IMAGE || 'node:22-alpine');
  const executable = runtime === 'python' ? 'python3' : 'node';
  const scriptArgs = runtime === 'python' ? ['-I', '-c', source] : ['-e', source];
  const dockerArgs = [
    'run', '--rm', '--pull=never', '--network=none', '--read-only',
    '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--pids-limit=32', '--memory=128m', '--cpus=0.5',
    '--user=65534:65534', '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m',
    '--entrypoint', executable, image, ...scriptArgs,
  ];
  try {
    const result = await execFileAsync('docker', dockerArgs, {
      cwd: workspace(), timeout: 10000, maxBuffer: 64 * 1024,
      env: { PATH: process.env.PATH || '/usr/bin:/bin' },
    });
    return { ok: true, output: clip(result.stdout || '(completed with no output)') };
  } catch (error) {
    return { ok: false, message: clip(error.stderr || error.message || 'Sandbox execution failed.') };
  }
}

async function run(input, { isOwner = false, isManager = false } = {}) {
  const raw = String(input || '').trim();
  const [commandRaw, ...rest] = raw.split(/\s+/);
  const command = String(commandRaw || 'help').toLowerCase();

  if (!COMMANDS.includes(command)) {
    return { ok: false, message: `Unknown CLI command. Allowed: ${COMMANDS.join(', ')}.` };
  }
  if (command === 'help') {
    return { ok: true, output: [
      'MAX CLI (restricted toolkit)',
      'sysinfo',
      'curl https://public-site.example',
      'git clone owner/repository | git status [folder] | git log [folder] | git diff [folder] | git branch [folder]',
      'python <code>  |  node <code>  (isolated Docker; disabled until configured)',
      'nmap <exact-allowlisted-host> (host discovery only)',
      'No host shell, arbitrary flags, private-network fetches, or secret access.',
    ].join('\n') };
  }

  if (command === 'sysinfo') {
    const os = require('node:os');
    const mem = process.memoryUsage();
    return { ok: true, output: [
      `Node: ${process.version}`,
      `Platform: ${process.platform}/${process.arch}`,
      `Uptime: ${Math.round(process.uptime())}s`,
      `Process RSS: ${Math.round(mem.rss / 1048576)} MB`,
      `System free: ${Math.round(os.freemem() / 1048576)} MB`,
      `System total: ${Math.round(os.totalmem() / 1048576)} MB`,
    ].join('\n') };
  }

  if (command === 'curl') {
    if (!isOwner && !isManager) return { ok: false, message: 'curl requires bot owner or Manage Server.' };
    const url = rest[0];
    if (!url || rest.length !== 1) return { ok: false, message: 'Usage: curl https://public-site.example' };
    const result = await tools.httpGet(url);
    if (!result.ok) return { ok: false, message: `Request refused or failed: ${result.reason}` };
    return { ok: true, output: clip(`HTTP ${result.status} ${result.url}\n${result.text}`) };
  }

  if (command === 'git') {
    if (!isOwner && !isManager) return { ok: false, message: 'Git workspace requires bot owner or Manage Server.' };
    return runGit(rest);
  }

  if (command === 'python' || command === 'node') {
    if (!isOwner) return { ok: false, message: 'Python/Node code execution is owner-only and requires the isolated Docker sandbox.' };
    const source = raw.slice(commandRaw.length).trim();
    return runCode(command, source);
  }

  if (command === 'nmap') {
    if (!isOwner) return { ok: false, message: 'Nmap requires bot owner access.' };
    const target = String(rest[0] || '').toLowerCase();
    if (!target || rest.length !== 1 || target.includes('/') || target.includes(':') || !/^[a-z0-9.-]{1,253}$/.test(target)) {
      return { ok: false, message: 'Usage: nmap <single-host>. CIDR ranges and custom flags are not accepted.' };
    }
    if (!allowedNmapTarget(target)) {
      return { ok: false, message: 'Target is not allowlisted. Add the exact host to CLI_ALLOWED_NMAP_HOSTS after confirming authorization.' };
    }
    if (!net.isIP(target) && !/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(target)) {
      return { ok: false, message: 'Invalid host.' };
    }
    try {
      const result = await execFileAsync('nmap', ['-sn', '-n', '-T2', '--max-retries', '1', '--host-timeout', '15s', target], {
        cwd: workspace(), timeout: 20000, maxBuffer: 64 * 1024,
        env: { PATH: process.env.PATH || '/usr/bin:/bin', LANG: 'C' },
      });
      return { ok: true, output: clip(result.stdout || result.stderr) };
    } catch (error) {
      return { ok: false, message: clip(error.stderr || error.message || 'Nmap unavailable or scan failed.') };
    }
  }
  return { ok: false, message: 'Unsupported command.' };
}

module.exports = { run, COMMANDS, ROOT };
