'use strict';

/**
 * Two non-preset generated commands: they read the moderation history instead of
 * performing an action.
 */

const db = require('../lib/db');
const { card, warn } = require('../lib/cards');
const { pageRow, slicePage } = require('../lib/pagination');
const { PermissionsBitField } = require('discord.js');

const PER_PAGE = 8;
const CASE_PREFIX = 'caselist';

function renderCases({ guildId, page, userId, requesterId }) {
  const all = db.listActions(guildId, 200).filter((entry) => !userId || entry.user_id === userId);
  const { page: current, items } = slicePage(all, page, PER_PAGE);

  if (!all.length) {
    return card({
      tone: 'info',
      title: 'No cases yet',
      body: userId ? `No recorded actions against <@${userId}>.` : 'No moderation actions recorded in this server yet.',
      footer: `Requested by <@${requesterId}>`,
    });
  }

  const lines = items.map((entry) => {
    const when = `<t:${Math.floor(entry.created_at / 1000)}:d>`;
    return `**#${entry.id}** \`${entry.action}\` • <@${entry.user_id}> • ${when}\n-# by <@${entry.moderator_id}> — ${String(entry.reason || 'no reason').slice(0, 120)}`;
  });

  return card({
    tone: 'mod',
    emojiKey: 'max_case',
    title: 'Recent cases',
    body: lines.join('\n\n'),
    footer: `${all.length} case${all.length === 1 ? '' : 's'} • page ${current}/${Math.ceil(all.length / PER_PAGE)}${userId ? ` • filtered to ${userId}` : ''}`,
    actions: pageRow({
      prefix: CASE_PREFIX,
      page: current,
      total: all.length,
      perPage: PER_PAGE,
      ownerId: requesterId,
      targetId: userId || null,
    }),
  });
}

const caseList = {
  name: 'case-list',
  description: 'Browse the moderation case log (paginated)',
  category: 'moderation',
  aliases: ['cl'],
  usage: '[user]',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.ModerateMembers],
  botPermissions: [],
  options: [{ type: 'user', name: 'user', description: 'Only show this member\'s cases', required: false }],
  slashEnabled: true,
  priority: 1,
  async execute(ctx) {
    const user = await ctx.user(0);
    return ctx.reply(
      renderCases({
        guildId: ctx.guild.id,
        page: ctx.int(1, 1) || 1,
        userId: user?.id || null,
        requesterId: ctx.author.id,
      }),
    );
  },
  async handlePage(ctx, targetUser) {
    return renderCases({
      guildId: ctx.guild.id,
      page: ctx.page,
      userId: targetUser?.id || null,
      requesterId: ctx.author.id,
    });
  },
  renderCases,
  CASE_PREFIX,
  PER_PAGE,
};

function renderStats({ guildId, requesterId, days = 7 }) {
  const since = Date.now() - days * 24 * 60 * 60 * 1000;
  const actions = db.listActions(guildId, 200).filter((entry) => entry.created_at >= since);

  if (!actions.length) {
    return card({
      tone: 'info',
      title: 'No moderation activity',
      body: `Nothing was recorded in the last ${days} day${days === 1 ? '' : 's'}.`,
      footer: `Requested by <@${requesterId}>`,
    });
  }

  const byModerator = new Map();
  const byAction = new Map();
  for (const entry of actions) {
    byModerator.set(entry.moderator_id, (byModerator.get(entry.moderator_id) || 0) + 1);
    byAction.set(entry.action, (byAction.get(entry.action) || 0) + 1);
  }

  const modLines = [...byModerator.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([id, count]) => `<@${id}> — **${count}**`);
  const actionLines = [...byAction.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([action, count]) => `\`${action}\` — **${count}**`);

  return card({
    tone: 'mod',
    title: `Moderation activity (${days}d)`,
    body: `**Actions** ${actions.length}`,
    fields: [
      { name: 'By moderator', value: modLines.join('\n') },
      { name: 'By type', value: actionLines.join('\n') },
    ],
    footer: `Requested by <@${requesterId}> • last 200 cases scanned`,
  });
}

const modstats = {
  name: 'modstats',
  description: 'Moderation activity summary for the last 7 days',
  category: 'moderation',
  aliases: ['ms', 'modstats7'],
  usage: '[days]',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.ModerateMembers],
  botPermissions: [],
  options: [{ type: 'integer', name: 'days', description: 'Window in days (1-30)', required: false, min: 1, max: 30 }],
  slashEnabled: true,
  priority: 2,
  async execute(ctx) {
    const days = Math.min(30, Math.max(1, ctx.int(0, 7) || 7));
    return ctx.reply(renderStats({ guildId: ctx.guild.id, requesterId: ctx.author.id, days }));
  },
  renderStats,
};

module.exports = { caseList, modstats, warn };
