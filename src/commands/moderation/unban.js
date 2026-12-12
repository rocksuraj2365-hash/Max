'use strict';

const { PermissionsBitField } = require('discord.js');
const db = require('../../lib/db');
const { ok, err } = require('../../lib/cards');
const { actionCard, logModAction } = require('../../lib/modlog');

module.exports = {
  name: 'unban',
  description: 'Lift a ban using the user ID',
  category: 'moderation',
  aliases: ['ub', 'unb', 'pardon'],
  usage: '<userId> [reason]',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.BanMembers],
  botPermissions: [PermissionsBitField.Flags.BanMembers],
  options: [
    { type: 'string', name: 'user_id', description: 'ID of the banned user', required: true, minLength: 15, maxLength: 20 },
    { type: 'string', name: 'reason', description: 'Why the ban is lifted', required: false, maxLength: 400 },
  ],

  async execute(ctx) {
    const rawId = (ctx.string(0) || '').replace(/[^0-9]/g, '');
    if (!/^\d{15,20}$/.test(rawId)) {
      return ctx.reply(err('Invalid user ID', 'Banned users are no longer members, so give their numeric ID.'));
    }
    const reason = ctx.string(1) || ctx.rest(1) || 'No reason provided';

    await ctx.defer(true);

    const existing = await ctx.guild.bans.fetch(rawId).catch(() => null);
    if (!existing) return ctx.reply(err('Not banned', `\`${rawId}\` is not on the ban list.`));

    try {
      await ctx.guild.bans.remove(rawId, `${ctx.author.tag}: ${reason}`);
    } catch (error) {
      if (error?.code === 50013) {
        return ctx.reply(err('Unban failed', 'Discord refused — check my Ban Members permission and role position.'));
      }
      throw error;
    }

    const caseId = db.recordAction({
      guildId: ctx.guild.id,
      userId: rawId,
      moderatorId: ctx.author.id,
      action: 'unban',
      reason,
    });

    await logModAction(
      ctx.guild,
      actionCard({
        action: 'Ban lifted',
        target: existing.user,
        moderator: ctx.author,
        reason,
        extra: [`**Case** #${caseId}`],
        tone: 'ok',
      }),
    );

    return ctx.reply(
      ok('Ban lifted', `**${existing.user.tag}** \`${rawId}\``, {
        fields: [
          { name: 'Reason', value: reason },
          { name: 'Case', value: `#${caseId}` },
        ],
        emojiKey: 'max_ok',
        footer: `Lifted by ${ctx.author.tag}`,
      }),
    );
  },
};
