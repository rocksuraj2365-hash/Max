'use strict';

const { auditEmojiSet, EMOJIS } = require('../../config/emojis');
const { card, bar } = require('../../lib/cards');

module.exports = {
  name: 'emojis',
  description: 'Show which custom/animated emoji are active (and which fell back)',
  category: 'util',
  aliases: ['em', 'emoji', 'emoji-check'],
  usage: '',
  guildOnly: false,
  userPermissions: [],
  botPermissions: [],
  options: [],

  async execute(ctx) {
    const audit = auditEmojiSet();
    const lines = Object.keys(EMOJIS).map((key) => {
      const envKey = `EMOJI_${key.toUpperCase()}`;
      const value = audit.resolved[key];
      const state = audit.animated.includes(key)
        ? 'animated'
        : audit.unicode.includes(key)
          ? 'unicode fallback'
          : 'static custom';
      return `${value} **${key}** — \`${envKey}\` • ${state}`;
    });

    const animated = audit.animated.length;
    const unicode = audit.unicode.length;
    const percent = Math.round(((animated + (audit.total - animated - unicode)) / audit.total) * 100);

    return ctx.reply(
      card({
        tone: animated > 0 ? 'ok' : 'warn',
        title: 'Emoji health',
        body: lines.join('\n'),
        fields: [
          { name: 'Custom + animated', value: `${animated + (audit.total - animated - unicode)}/${audit.total} — ${bar(percent)}` },
          { name: 'Banner GIF', value: process.env.BANNER_GIF_URL ? 'configured' : 'not set (`BANNER_GIF_URL`)' },
        ],
        footer: unicode
          ? `${unicode} emoji fall back to Unicode — add IDs in .env to brand them`
          : 'Every emoji is a custom tag',
      }),
    );
  },
};
