'use strict';

const { PermissionsBitField } = require('discord.js');
const db = require('../../lib/db');
const { err, card } = require('../../lib/cards');
const { pageRow, slicePage, pageCount } = require('../../lib/pagination');

const PER_PAGE = 5;
const PREFIX = 'warnings';

/** Build one page of a member's warning history. Used by the command and by buttons. */
function renderView({ guildId, user, page = 1, requesterId }) {
  const all = db.listWarnings(guildId, user.id);
  const { page: current, items } = slicePage(all, page, PER_PAGE);
  const total = pageCount(all.length, PER_PAGE);

  if (!all.length) {
    return card({
      tone: 'info',
      title: 'No warnings',
      body: `**${user.tag}** \`${user.id}\` has a clean record.`,
      footer: `Requested by <@${requesterId}>`,
    });
  }

  const lines = items.map((warning) => {
    const when = `<t:${Math.floor(warning.created_at / 1000)}:d>`;
    return `**#${warning.id}** ${when} • <@${warning.moderator_id}>\n${warning.reason}`;
  });

  return card({
    tone: 'warn',
    title: `Warnings for ${user.tag}`,
    body: lines.join('\n\n'),
    emojiKey: 'max_rules',
    footer: `${all.length} warning${all.length === 1 ? '' : 's'} • page ${current}/${total} • ${user.id}`,
    actions: pageRow({
      prefix: PREFIX,
      page: current,
      total: all.length,
      perPage: PER_PAGE,
      ownerId: requesterId,
      targetId: user.id,
    }),
  });
}

module.exports = {
  name: 'warnings',
  description: "Show a member's warning history",
  category: 'moderation',
  aliases: ['ws', 'warns', 'history', 'hist'],
  usage: '<user>',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.ModerateMembers],
  botPermissions: [],
  options: [{ type: 'user', name: 'user', description: 'Member to inspect', required: true }],

  async execute(ctx) {
    const user = await ctx.user(0);
    if (!user) return ctx.reply(err('No member found', 'Mention a member or give their ID.'));
    return ctx.reply(renderView({ guildId: ctx.guild.id, user, page: 1, requesterId: ctx.author.id }));
  },

  /** Button handler: `warnings:<ownerId>:<page>`. */
  async handlePage(ctx, targetUser) {
    return renderView({
      guildId: ctx.guild.id,
      user: targetUser,
      page: ctx.page,
      requesterId: ctx.author.id,
    });
  },

  renderView,
  PER_PAGE,
  PREFIX,
};
