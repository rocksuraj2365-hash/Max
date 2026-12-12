'use strict';

const { PermissionsBitField } = require('discord.js');
const db = require('../../lib/db');
const { ok, err, warn } = require('../../lib/cards');
const { hierarchyError } = require('../../lib/permissions');
const { parseDuration, formatDuration } = require('../../lib/duration');
const { actionCard, logModAction } = require('../../lib/modlog');

module.exports = {
  name: 'warn',
  description: 'Warn a member and keep a permanent record',
  category: 'moderation',
  aliases: ['w', 'wa'],
  usage: '<user> <reason> [dm]',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.ModerateMembers],
  botPermissions: [],
  options: [
    { type: 'user', name: 'user', description: 'Member to warn', required: true },
    { type: 'string', name: 'reason', description: 'What they did', required: true, maxLength: 400 },
    { type: 'boolean', name: 'dm', description: 'DM the member the warning (default: yes)', required: false },
  ],

  async execute(ctx) {
    const user = await ctx.user(0);
    if (!user) return ctx.reply(err('No member found', 'Mention a member or give their ID.'));

    const reason = ctx.string(1) || ctx.rest(1);
    if (!reason) return ctx.reply(err('Reason required', 'Warnings need a reason so the history is useful later.'));
    const dm = ctx.bool(2, true);

    const member = await ctx.memberFor(0);
    if (member) {
      const blocked = hierarchyError({
        actor: ctx.member,
        target: member,
        bot: ctx.guild.members.me,
        guild: ctx.guild,
        action: 'warn',
        requireHigherBotRole: false,
      });
      if (blocked) return ctx.reply(err('Cannot warn that member', blocked));
    }

    const id = db.addWarning({
      guildId: ctx.guild.id,
      userId: user.id,
      moderatorId: ctx.author.id,
      reason,
    });
    const total = db.listWarnings(ctx.guild.id, user.id).length;

    const dmSent = !dm ? false : await user
      .send(
        warn(
          `You were warned in ${ctx.guild.name}`,
          `**Reason** ${reason}\n**Warning** #${id} (${total} total)\n\nPlease re-read the server rules.`,
        ),
      )
      .then(() => true)
      .catch(() => false);

    // Escalation: auto-timeout once the configured threshold is reached.
    const threshold = Number(db.getConfig(ctx.guild.id, 'automod.warnThreshold', 0)) || 0;
    const escalationMs = parseDuration(db.getConfig(ctx.guild.id, 'automod.warnTimeout', '1h'));
    let escalated = null;
    if (threshold > 0 && escalationMs && total >= threshold && member?.moderatable) {
      try {
        await member.timeout(escalationMs, `Auto-escalation: ${total} warnings`);
        escalated = formatDuration(escalationMs);
      } catch (error) {
        console.warn(`[warn] auto-timeout failed: ${error.message}`);
      }
    }

    await logModAction(
      ctx.guild,
      actionCard({
        action: 'Member warned',
        target: user,
        moderator: ctx.author,
        reason,
        extra: [
          `**Warning** #${id} — ${total} total`,
          escalated ? `**Auto-timeout** ${escalated}` : null,
        ].filter(Boolean),
        tone: 'warn',
      }),
    );

    return ctx.reply(
      warn(
        'Warning recorded',
        `**${user.tag}** \`${user.id}\``,
        {
          fields: [
            { name: 'Reason', value: reason },
            { name: 'Warning', value: `#${id} — ${total} total` },
            ...(escalated ? [{ name: 'Auto-timeout', value: escalated }] : []),
            { name: 'DM', value: dm ? (dmSent ? 'Delivered' : 'Could not deliver') : 'Disabled' },
          ],
          footer: `Issued by ${ctx.author.tag}`,
        },
      ),
    );
  },
};
