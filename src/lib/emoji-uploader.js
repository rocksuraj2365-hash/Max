'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { REST, Routes } = require('discord.js');
const { resetAppEmojiCache } = require('../config/emojis');

/**
 * Upload the bundled emoji pack as Discord *application emojis*.
 *
 * The pack ships in the repo as `assets/emojis/<name>.b64`, so this works with no shell:
 * an owner runs `!emojipack upload` in Discord and the bot uploads its own emojis.
 * Application emojis need no server boost and are usable in every guild.
 */

const ASSETS = path.join(__dirname, '..', '..', 'assets', 'emojis');
const CACHE = path.join(process.cwd(), 'data', 'emojis.json');

function manifest() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ASSETS, 'manifest.json'), 'utf8'));
  } catch {
    return { count: 0, emojis: {} };
  }
}

function readCache() {
  try {
    const parsed = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeCache(cache) {
  fs.mkdirSync(path.dirname(CACHE), { recursive: true });
  fs.writeFileSync(CACHE, JSON.stringify(cache, null, 2));
  resetAppEmojiCache();
}

/**
 * @param {object} options
 * @param {string} options.clientId
 * @param {string} [options.token]
 * @param {boolean} [options.force] re-upload even if cached
 * @param {(line: string) => void} [options.onProgress]
 */
async function uploadPack({ clientId, token = process.env.DISCORD_TOKEN, force = false, onProgress = () => {} } = {}) {
  const { emojis } = manifest();
  const names = Object.keys(emojis);
  if (!names.length) return { uploaded: 0, skipped: 0, failed: [{ name: '*', reason: 'pack manifest missing' }], total: 0 };

  const rest = new REST({ version: '10' }).setToken(token);
  const cache = readCache();
  const failed = [];
  let uploaded = 0;
  let skipped = 0;

  for (const name of names) {
    const entry = emojis[name];
    if (!force && cache[name]?.id) {
      skipped += 1;
      continue;
    }
    let image;
    try {
      const b64 = fs.readFileSync(path.join(ASSETS, `${name}.b64`), 'utf8').trim();
      image = `data:${entry.animated ? 'image/gif' : 'image/png'};base64,${b64}`;
    } catch {
      failed.push({ name, reason: 'asset missing' });
      continue;
    }

    try {
      const result = await rest.post(Routes.applicationEmojis(clientId), { body: { name, image } });
      cache[name] = { id: result.id, animated: Boolean(result.animated ?? entry.animated), file: entry.file };
      uploaded += 1;
      onProgress(`ok ${name} → ${result.id}`);
    } catch (error) {
      const reason = error?.rawError?.message || error?.message || 'unknown error';
      // "already exists" is fine on a re-run: keep going.
      if (/already exists|max.*emoji/i.test(reason)) {
        skipped += 1;
      } else {
        failed.push({ name, reason });
        onProgress(`fail ${name}: ${reason}`);
      }
    }
  }

  writeCache(cache);
  return { uploaded, skipped, failed, total: names.length, cache: Object.keys(cache).length };
}

function status() {
  const { count, emojis } = manifest();
  const cache = readCache();
  const missing = Object.keys(emojis).filter((name) => !cache[name]?.id);
  return { count, cached: Object.keys(cache).length, missing };
}

module.exports = { uploadPack, status, manifest, ASSETS, CACHE };
