'use strict';

const { PermissionsBitField } = require('discord.js');
const db = require('../../lib/db');
const { ok, err, warn, cut } = require('../../lib/cards');
const { hierarchyError } = require('../../lib/permissions');
const { actionCard, logModAction } = require('../../lib/modlog');

module.exports = {
  name: 'ban',
  description: 'Ban a member and record the case',
  category: 'moderation',
  aliases: ['b', 'bn', 'hammer'],
  usage: '<user> [reason] [dm] [delete_days]',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.BanMembers],
  botPermissions: [PermissionsBitField.Flags.BanMembers],
  options: [
    { type: 'user', name: 'user', description: 'Member to ban', required: true },
    { type: 'string', name: 'reason', description: 'Why they are being banned', required: false, maxLength: 400 },
    { type: 'boolean', name: 'dm', description: 'DM the member the reason before banning (default: yes)', required: false },
    { type: 'integer', name: 'delete_days', description: 'Days of messages to delete (0-7)', required: false, min: 0, max: 7 },
  ],

  async execute(ctx) {
    const user = await ctx.user(0);
    if (!user) return ctx.reply(err('No member found', 'Mention a member, give their ID, or use their exact username.'));

    const reason = cut(ctx.string(1) || ctx.rest(1) || 'No reason provided', 400);
    // Prefix compatibility: `!ban @user reason 3` (a bare number in slot 3) still means
    // delete_days, so dm defaults to yes and the number is read as the message window.
    const third = ctx.arg(2);
    const numericThird = third !== undefined && /^\d+$/.test(String(third));
    const dm = numericThird ? true : ctx.bool(2, true);
    const deleteDays = Math.min(7, Math.max(0, (numericThird ? ctx.int(2, 0) : ctx.int(3, 0)) ?? 0));

    const member = await ctx.memberFor(0);
    const blocked = hierarchyError({
      actor: ctx.member,
      target: member,
      bot: ctx.guild.members.me,
      guild: ctx.guild,
      action: 'ban',
    });
    if (blocked) return ctx.reply(err('Cannot ban that member', blocked));

    if (user.bot && user.id === ctx.client.user.id) {
      return ctx.reply(err('Cannot ban that member', 'That is me.'));
    }

    await ctx.defer(true);

    // DM first: once banned, the shared guild is gone and the DM may fail.
    const dmSent = !dm
      ? false
      : await user
          .send(
            warn(
              `You were banned from ${ctx.guild.name}`,
              `**Reason** ${reason}\n\nIf you believe this is a mistake, contact the server staff.`,
            ),
          )
          .then(() => true)
          .catch(() => false);

    try {
      await ctx.guild.bans.create(user.id, {
        reason: `${ctx.author.tag}: ${reason}`,
        deleteMessageSeconds: deleteDays * 24 * 60 * 60,
      });
    } catch (error) {
      if (error?.code === 50013) {
        return ctx.reply(err('Ban failed', 'Discord refused the ban — check my role position and the Ban Members permission.'));
      }
      throw error;
    }

    const caseId = db.recordAction({
      guildId: ctx.guild.id,
      userId: user.id,
      moderatorId: ctx.author.id,
      action: 'ban',
      reason,
    });

    await logModAction(
      ctx.guild,
      actionCard({
        action: 'Member banned',
        target: user,
        moderator: ctx.author,
        reason,
        extra: [
          `**Case** #${caseId}`,
          `**Messages deleted** ${deleteDays}d`,
          `**DM** ${dm ? (dmSent ? 'delivered' : 'failed') : 'disabled'}`,
        ],
      }),
    );

    return ctx.reply(
      ok('Member banned', `**${user.tag}** \`${user.id}\``, {
        fields: [
          { name: 'Reason', value: reason },
          { name: 'Case', value: `#${caseId}` },
          { name: 'DM', value: dm ? (dmSent ? 'Delivered' : 'Could not deliver (DMs closed)') : 'Disabled' },
        ],
        thumbnail: user.displayAvatarURL?.({ size: 256 }) || null,
        footer: `Banned by ${ctx.author.tag}`,
      }),
    );
  },
};
