'use strict';

const { PermissionsBitField } = require('discord.js');
const db = require('../../lib/db');
const { ok, err, warn } = require('../../lib/cards');
const { hierarchyError } = require('../../lib/permissions');
const { actionCard, logModAction } = require('../../lib/modlog');

module.exports = {
  name: 'kick',
  description: 'Remove a member from the server',
  category: 'moderation',
  aliases: ['k', 'kk', 'boot'],
  usage: '<user> [reason] [dm]',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.KickMembers],
  botPermissions: [PermissionsBitField.Flags.KickMembers],
  options: [
    { type: 'user', name: 'user', description: 'Member to kick', required: true },
    { type: 'string', name: 'reason', description: 'Why they are being kicked', required: false, maxLength: 400 },
    { type: 'boolean', name: 'dm', description: 'DM the member the reason before kicking (default: yes)', required: false },
  ],

  async execute(ctx) {
    const user = await ctx.user(0);
    const member = await ctx.memberFor(0);
    if (!user) return ctx.reply(err('No member found', 'Mention a member, give their ID, or use their exact username.'));
    if (!member) return ctx.reply(err('Not a member', `**${user.tag}** is not in this server.`));

    const reason = ctx.string(1) || ctx.rest(1) || 'No reason provided';
    const dm = ctx.bool(2, true);
    const blocked = hierarchyError({
      actor: ctx.member,
      target: member,
      bot: ctx.guild.members.me,
      guild: ctx.guild,
      action: 'kick',
    });
    if (blocked) return ctx.reply(err('Cannot kick that member', blocked));

    const dmSent = !dm
      ? false
      : await user
          .send(warn(`You were kicked from ${ctx.guild.name}`, `**Reason** ${reason}`))
          .then(() => true)
          .catch(() => false);

    try {
      await member.kick(`${ctx.author.tag}: ${reason}`);
    } catch (error) {
      if (error?.code === 50013) {
        return ctx.reply(err('Kick failed', 'Discord refused — check my role position and the Kick Members permission.'));
      }
      throw error;
    }

    const caseId = db.recordAction({
      guildId: ctx.guild.id,
      userId: user.id,
      moderatorId: ctx.author.id,
      action: 'kick',
      reason,
    });

    await logModAction(
      ctx.guild,
      actionCard({
        action: 'Member kicked',
        target: user,
        moderator: ctx.author,
        reason,
        extra: [`**Case** #${caseId}`, `**DM** ${dm ? (dmSent ? 'delivered' : 'failed') : 'disabled'}`],
      }),
    );

    return ctx.reply(
      ok('Member kicked', `**${user.tag}** \`${user.id}\``, {
        fields: [
          { name: 'Reason', value: reason },
          { name: 'Case', value: `#${caseId}` },
        ],
        footer: `Kicked by ${ctx.author.tag}`,
      }),
    );
  },
};
