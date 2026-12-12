'use strict';

const { PermissionsBitField } = require('discord.js');
const db = require('../../lib/db');
const { ok, err, info } = require('../../lib/cards');
const { actionCard, logModAction } = require('../../lib/modlog');

const MAX_PURGE = 100;
const CONFIRM_ABOVE = 50;

module.exports = {
  name: 'purge',
  description: `Delete up to ${MAX_PURGE} recent messages (needs confirmation above ${CONFIRM_ABOVE})`,
  category: 'moderation',
  aliases: ['p', 'clear', 'prune', 'c', 'del'],
  usage: '<amount> [user] [confirm]',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.ManageMessages],
  botPermissions: [PermissionsBitField.Flags.ManageMessages, PermissionsBitField.Flags.ReadMessageHistory],
  options: [
    { type: 'integer', name: 'amount', description: `How many messages (1-${MAX_PURGE})`, required: true, min: 1, max: MAX_PURGE },
    { type: 'user', name: 'user', description: 'Only delete this member\'s messages', required: false },
    { type: 'string', name: 'reason', description: 'Why', required: false, maxLength: 300 },
    { type: 'boolean', name: 'confirm', description: `Required when amount is above ${CONFIRM_ABOVE}`, required: false },
  ],

  async execute(ctx) {
    const amount = ctx.int(0, 0);
    if (!Number.isInteger(amount) || amount < 1 || amount > MAX_PURGE) {
      return ctx.reply(err('Invalid amount', `Give a whole number between 1 and ${MAX_PURGE}.`));
    }

    const filterUser = await ctx.user(1);
    const reason = ctx.string(2) || 'No reason provided';
    const confirmed = ctx.bool(3, false);

    if (amount > CONFIRM_ABOVE && !confirmed) {
      return ctx.reply(
        info(
          'Confirmation needed',
          `Deleting **${amount}** messages is a mass purge. Re-run with \`confirm: true\`.`,
          {
            fields: [{ name: 'Filter', value: filterUser ? `Only ${filterUser.tag}` : 'Everyone' }],
            footer: 'Nothing was deleted.',
          },
        ),
      );
    }

    if (!ctx.channel?.isTextBased?.()) return ctx.reply(err('Wrong channel', 'This channel is not text based.'));

    await ctx.defer(true);

    // Fetch a wider window when filtering, so we still reach the requested count.
    const fetchLimit = filterUser ? Math.min(100, amount * 5) : amount;
    const fetched = await ctx.channel.messages.fetch({ limit: fetchLimit }).catch(() => null);
    if (!fetched) return ctx.reply(err('Fetch failed', 'I could not read this channel\'s history.'));

    let candidates = [...fetched.values()];
    if (filterUser) candidates = candidates.filter((m) => m.author.id === filterUser.id);
    candidates = candidates.slice(0, amount);

    if (!candidates.length) {
      return ctx.reply(err('Nothing to delete', 'No messages matched those filters in the last 100 messages.'));
    }

    const { deleted, skipped } = await ctx.channel.bulkDelete(candidates, true).then(
      (result) => ({ deleted: result.size, skipped: candidates.length - result.size }),
      (error) => ({ deleted: 0, skipped: candidates.length, error }),
    );

    if (!deleted && skipped) {
      return ctx.reply(
        err(
          'Nothing deleted',
          'Messages older than 14 days cannot be bulk deleted, and I need Manage Messages here.',
        ),
      );
    }

    db.recordAction({
      guildId: ctx.guild.id,
      userId: filterUser?.id || 'channel',
      moderatorId: ctx.author.id,
      action: 'purge',
      reason: `${deleted} messages — ${reason}`,
    });

    await logModAction(
      ctx.guild,
      actionCard({
        action: 'Messages purged',
        target: { tag: filterUser?.tag || ctx.channel.name, id: filterUser?.id || ctx.channel.id },
        moderator: ctx.author,
        reason,
        extra: [`**Channel** <#${ctx.channel.id}>`, `**Deleted** ${deleted} (skipped ${skipped})`],
      }),
    );

    return ctx.reply(
      ok('Purge complete', `Deleted **${deleted}** message${deleted === 1 ? '' : 's'}.`, {
        fields: [
          { name: 'Channel', value: `<#${ctx.channel.id}>` },
          { name: 'Filter', value: filterUser ? filterUser.tag : 'Everyone' },
          ...(skipped ? [{ name: 'Skipped', value: `${skipped} (older than 14 days or pinned)` }] : []),
          { name: 'Reason', value: reason },
        ],
        emojiKey: 'max_case',
        footer: `Purged by ${ctx.author.tag}`,
      }),
    );
  },
  MAX_PURGE,
  CONFIRM_ABOVE,
};
