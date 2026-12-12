'use strict';

/**
 * Upload the emoji pack as Discord *application emojis* and cache their IDs.
 *
 *   node --env-file=.env scripts/upload-emojis.js <zip|folder>
 *
 * Application emojis belong to the bot itself (no server boost needed) and are usable in
 * every guild. IDs are written to data/emojis.json, which the runtime reads automatically,
 * so no .env editing is required.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { REST, Routes } = require('discord.js');
const { nameForFile, KEY_BY_FILE } = require('../src/config/emoji-pack');

const IMAGE_MIME = { '.png': 'image/png', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const CACHE = path.join(process.cwd(), 'data', 'emojis.json');

function expand(input) {
  const target = path.resolve(input);
  if (!fs.existsSync(target)) throw new Error(`No such path: ${target}`);
  if (fs.statSync(target).isDirectory()) {
    return fs.readdirSync(target).map((name) => path.join(target, name)).filter((file) => IMAGE_MIME[path.extname(file).toLowerCase()]);
  }
  if (path.extname(target).toLowerCase() !== '.zip') return [target];

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'max-emoji-'));
  execFileSync('unzip', ['-oq', target, '-d', dir], { stdio: 'ignore' });
  const out = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (IMAGE_MIME[path.extname(entry.name).toLowerCase()]) out.push(full);
    }
  };
  walk(dir);
  return out;
}

function readCache() {
  try {
    const parsed = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function main() {
  const input = process.argv[2];
  const token = process.env.DISCORD_TOKEN;
  const clientId = process.env.CLIENT_ID;
  const dry = process.argv.includes('--dry');

  if (!input) {
    console.error('Usage: node --env-file=.env scripts/upload-emojis.js <zip|folder> [--dry]');
    process.exitCode = 1;
    return;
  }

  const files = expand(input);
  if (!files.length) {
    console.error('No PNG/GIF files found.');
    process.exitCode = 1;
    return;
  }

  console.log(`Found ${files.length} image(s).`);

  if (dry) {
    for (const file of files) {
      console.log(`  ${path.basename(file)} -> ${nameForFile(path.basename(file))}`);
    }
    return;
  }

  if (!token || !clientId) {
    console.error('DISCORD_TOKEN and CLIENT_ID are required (bot must be in no guild to upload app emojis).');
    process.exitCode = 1;
    return;
  }

  const rest = new REST({ version: '10' }).setToken(token);
  const cache = readCache();
  let uploaded = 0;
  let skipped = 0;
  const failed = [];

  for (const file of files) {
    const base = path.basename(file);
    const name = nameForFile(base);
    const ext = path.extname(file).toLowerCase();
    const animated = ext === '.gif';

    if (cache[name]?.id) {
      skipped += 1;
      console.log(`skip ${base} — ${name} already uploaded (${cache[name].id})`);
      continue;
    }

    const image = `data:${IMAGE_MIME[ext]};base64,${fs.readFileSync(file).toString('base64')}`;
    try {
      const result = await rest.post(Routes.applicationEmojis(clientId), { body: { name, image } });
      cache[name] = { id: result.id, animated: Boolean(result.animated ?? animated), source: base };
      uploaded += 1;
      console.log(`ok ${base} -> ${name} (${result.id})`);
    } catch (error) {
      const reason = error?.rawError?.message || error?.message || 'unknown error';
      failed.push({ base, name, reason });
      console.log(`FAIL ${base} -> ${name}: ${reason}`);
    }
  }

  fs.mkdirSync(path.dirname(CACHE), { recursive: true });
  fs.writeFileSync(CACHE, JSON.stringify(cache, null, 2));

  console.log('');
  console.log(`Uploaded ${uploaded}, skipped ${skipped}, failed ${failed.length}.`);
  console.log(`IDs cached in ${path.relative(process.cwd(), CACHE)} — restart the bot and run /emojis.`);
  console.log(`Pack files recognised: ${Object.keys(KEY_BY_FILE).length}`);
  if (failed.length) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error?.stack || error);
    process.exit(1);
  });
}

module.exports = { expand, main };
