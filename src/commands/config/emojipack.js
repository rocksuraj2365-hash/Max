'use strict';

const { card, ok, err, bar } = require('../../lib/cards');
const { uploadPack, status } = require('../../lib/emoji-uploader');

/**
 * Owner-only: upload the bundled emoji pack to Discord from inside Discord.
 * No shell on the host needed — this is why it exists.
 */
module.exports = {
  name: 'emojipack',
  description: 'Upload the bundled animated emoji pack as application emojis (owner)',
  category: 'config',
  aliases: ['ep', 'emojiupload'],
  usage: '<upload|status> [force]',
  guildOnly: false,
  ownerOnly: true,
  userPermissions: [],
  botPermissions: [],
  options: [
    {
      type: 'string',
      name: 'action',
      description: 'upload the pack, or check its status',
      required: true,
      choices: [
        { name: 'upload', value: 'upload' },
        { name: 'status', value: 'status' },
      ],
    },
    { type: 'boolean', name: 'force', description: 'Re-upload every emoji, even cached ones', required: false },
  ],

  async execute(ctx) {
    const action = (ctx.string(0) || 'status').toLowerCase();
    const force = ctx.bool(1, false);
    const clientId = process.env.CLIENT_ID || ctx.client.user?.id;

    if (action === 'status') {
      const info = status();
      const done = info.count - info.missing.length;
      return ctx.reply(
        card({
          tone: info.missing.length ? 'warn' : 'ok',
          title: 'Emoji pack',
          body: `${done}/${info.count} uploaded — ${bar(info.count ? (done / info.count) * 100 : 0)}`,
          fields: [
            { name: 'Missing', value: info.missing.length ? info.missing.slice(0, 20).join(', ') : 'none' },
            { name: 'Next', value: info.missing.length ? 'Run `emojipack upload`' : 'Everything is live — check `/emojis`' },
          ],
          emojiKey: 'max_spark',
          footer: 'Application emojis need no server boost',
        }),
      );
    }

    if (action !== 'upload') return ctx.reply(err('Unknown action', 'Use `upload` or `status`.'));

    await ctx.defer(true);
    if (!clientId) return ctx.reply(err('Missing CLIENT_ID', 'Set CLIENT_ID in the host environment variables.'));

    const result = await uploadPack({ clientId, force });
    const succeeded = result.total - result.failed.length;

    return ctx.reply(
      result.failed.length
        ? card({
            tone: 'warn',
            title: 'Emoji upload finished with errors',
            body: `${succeeded}/${result.total} available — ${bar((succeeded / result.total) * 100)}`,
            fields: [
              { name: 'Uploaded', value: String(result.uploaded) },
              { name: 'Skipped', value: String(result.skipped) },
              { name: 'Failed', value: result.failed.slice(0, 8).map((f) => `${f.name}: ${f.reason}`).join('\n') },
            ],
            footer: 'Animated emoji may be rejected on plans/bots without the animated emoji capability',
          })
        : ok('Emoji pack uploaded', `${result.uploaded} new, ${result.skipped} already there.`, {
            fields: [
              { name: 'Total', value: `${succeeded}/${result.total}` },
              { name: 'Next', value: 'Restart is not needed — run `/emojis` to see them live' },
            ],
          }),
    );
  },
};
