'use strict';

const { PermissionsBitField } = require('discord.js');
const db = require('../../lib/db');
const { ok, err, warn } = require('../../lib/cards');
const { hierarchyError } = require('../../lib/permissions');
const { parseDuration, formatDuration, fromNow, MAX_DURATION } = require('../../lib/duration');
const { actionCard, logModAction } = require('../../lib/modlog');

module.exports = {
  name: 'timeout',
  description: 'Timeout a member for a duration (max 28 days)',
  category: 'moderation',
  aliases: ['m', 'mute', 'tm', 'to'],
  usage: '<user> <duration> [reason] [dm]',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.ModerateMembers],
  botPermissions: [PermissionsBitField.Flags.ModerateMembers],
  options: [
    { type: 'user', name: 'user', description: 'Member to timeout', required: true },
    { type: 'string', name: 'duration', description: 'e.g. 10m, 2h, 1d, 1w (max 28d)', required: true, maxLength: 12 },
    { type: 'string', name: 'reason', description: 'Why', required: false, maxLength: 400 },
    { type: 'boolean', name: 'dm', description: 'DM the member the reason (default: yes)', required: false },
  ],

  async execute(ctx) {
    const user = await ctx.user(0);
    const member = await ctx.memberFor(0);
    if (!user) return ctx.reply(err('No member found', 'Mention a member or give their ID.'));
    if (!member) return ctx.reply(err('Not a member', `**${user.tag}** is not in this server, so they cannot be timed out.`));

    const raw = ctx.string(1);
    const ms = parseDuration(raw, { max: MAX_DURATION });
    if (!ms) {
      return ctx.reply(
        err(
          'Invalid duration',
          `\`${raw || '—'}\` is not a valid duration. Use \`30s\`, \`10m\`, \`2h\`, \`1d\` or \`1w\` (max 28 days).`,
        ),
      );
    }

    const reason = ctx.string(2) || ctx.rest(2) || 'No reason provided';
    const dm = ctx.bool(3, true);
    const blocked = hierarchyError({
      actor: ctx.member,
      target: member,
      bot: ctx.guild.members.me,
      guild: ctx.guild,
      action: 'time out',
    });
    if (blocked) return ctx.reply(err('Cannot time out that member', blocked));

    const dmSent = !dm ? false : await user
      .send(
        warn(
          `You were timed out in ${ctx.guild.name}`,
          `**Duration** ${formatDuration(ms)}\n**Reason** ${reason}`,
        ),
      )
      .then(() => true)
      .catch(() => false);

    try {
      await member.timeout(ms, `${ctx.author.tag}: ${reason}`);
    } catch (error) {
      if (error?.code === 50013) {
        return ctx.reply(err('Timeout failed', 'Discord refused — check my role position and the Moderate Members permission.'));
      }
      throw error;
    }

    const caseId = db.recordAction({
      guildId: ctx.guild.id,
      userId: user.id,
      moderatorId: ctx.author.id,
      action: 'timeout',
      reason,
    });

    await logModAction(
      ctx.guild,
      actionCard({
        action: 'Member timed out',
        target: user,
        moderator: ctx.author,
        reason,
        extra: [
          `**Duration** ${formatDuration(ms)} (${fromNow(ms)})`,
          `**Case** #${caseId}`,
          `**DM** ${dm ? (dmSent ? 'delivered' : 'failed') : 'disabled'}`,
        ],
      }),
    );

    return ctx.reply(
      ok('Member timed out', `**${user.tag}** \`${user.id}\``, {
        fields: [
          { name: 'Duration', value: `${formatDuration(ms)} — ends ${fromNow(ms)}` },
          { name: 'Reason', value: reason },
          { name: 'Case', value: `#${caseId}` },
        ],
        footer: `Applied by ${ctx.author.tag}`,
      }),
    );
  },
};
