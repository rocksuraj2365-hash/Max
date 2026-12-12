'use strict';

const { auditEmojiSet, EMOJIS, resetAppEmojiCache, emoji } = require('../../config/emojis');
const emojiCache = require('../../lib/emoji-cache');
const { PACK } = require('../../config/emoji-pack');
const { card, bar } = require('../../lib/cards');

const TONES = ['ok', 'error', 'warn', 'info', 'mod', 'premium', 'boost'];

module.exports = {
  name: 'emojis',
  description: 'Show uploaded emoji, preview them, and spot broken IDs',
  category: 'util',
  aliases: ['em', 'emoji', 'emoji-check'],
  usage: '[filter]',
  guildOnly: false,
  userPermissions: [],
  botPermissions: [],
  options: [
    { type: 'string', name: 'filter', description: 'Only show keys containing this text (e.g. max_ban, sword)', required: false, maxLength: 32 },
  ],

  async execute(ctx) {
    const filter = (ctx.string(0) || '').toLowerCase().trim();
    resetAppEmojiCache();
    const cache = emojiCache.all();
    const cached = Object.keys(cache).length;
    const audit = auditEmojiSet();

    const keys = Object.keys(PACK).filter((key) => !filter || key.includes(filter));
    const rows = keys.slice(0, 40).map((key) => {
      const tag = emoji(key);
      const state = cached[key] ? 'uploaded' : audit.unicode.includes(key) ? 'unicode' : 'custom';
      return `${tag || '•'} \`${key}\` — ${state}`;
    });

    const preview = TONES.map((tone) => `${emoji(tone)} \`${tone}\``).join('   ');
    const percent = Math.round((cached / Math.max(1, Object.keys(PACK).length)) * 100);

    return ctx.reply(
      card({
        tone: cached ? 'ok' : 'warn',
        title: 'Emoji health',
        body: rows.length ? rows.join('\n') : 'No key matches that filter.',
        fields: [
          { name: 'Uploaded', value: `${cached}/${Object.keys(PACK).length} — ${bar(percent)}` },
          { name: 'Tone preview', value: preview || 'none' },
          { name: 'Source', value: cached ? 'database (`app.emojis`)' : 'nothing yet' },
          ...(cached
            ? []
            : [{ name: 'Fix', value: 'Run `!emojipack upload` (needs `CLIENT_ID`). If it fails, `/ai`-style card will say why.' }]),
        ],
        footer: filter
          ? `Filter: ${filter} • ${keys.length} match${keys.length === 1 ? '' : 'es'}`
          : `Showing ${Math.min(keys.length, 40)}/${keys.length} pack emoji • restart not needed after upload`,
      }),
    );
  },
};
