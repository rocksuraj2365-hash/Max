'use strict';

const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { card, cut } = require('./cards');
const { pageRow } = require('./pagination');
const { emoji } = require('../config/emojis');

/**
 * The `/help` views.
 *
 * One home page with category buttons (Home / Moderation / Setup / Utility), then one
 * paginated list per category. Every heading, row and button carries the same emoji set,
 * so the surface never falls back to "default Discord" looks.
 */

const VIEWS = [
  { value: 'home', label: 'Home', icon: 'home', category: null },
  { value: 'moderation', label: 'Moderation', icon: 'harmod', category: 'moderation' },
  { value: 'config', label: 'Setup', icon: 'helpconfig', category: 'config' },
  { value: 'util', label: 'Utility', icon: 'helputil', category: 'util' },
];

const CATEGORY_LABELS = {
  moderation: 'Moderation',
  config: 'Setup',
  util: 'Utility',
};

const PER_PAGE = 8;

/** Category buttons. `prefix` is `help_<view>` so page ids stay stateless. */
function navRow(ownerId, active = 'home') {
  const row = new ActionRowBuilder();
  for (const view of VIEWS) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`help_nav_${view.value}:${ownerId}:1`)
        .setLabel(view.label)
        .setEmoji(buttonEmoji(view.icon))
        .setStyle(view.value === active ? ButtonStyle.Primary : ButtonStyle.Secondary),
    );
  }
  return row;
}

/** Buttons need a real emoji or nothing at all — never a text tag inside setEmoji. */
function buttonEmoji(key) {
  const value = emoji(key);
  // Custom tags are accepted by discord.js; Unicode is accepted too. Anything else is dropped.
  return value && (value.startsWith('<') || value.length <= 16) ? value : undefined;
}

/** A secure-looking separator between sections. */
function rule() {
  return '─────────────';
}

/**
 * Home page: what MAX is, the three categories with live counts and a few examples.
 * Nothing here paginates, so the only buttons are the category buttons.
 */
function renderHome({ commands, ownerId }) {
  const all = [...commands.values()];
  const slash = all.filter((command) => command.slashEnabled !== false).length;

  const sections = VIEWS.filter((view) => view.category).map((view) => {
    const list = all.filter((command) => (command.category || 'util') === view.category);
    const examples = list
      .filter((command) => command.slashEnabled !== false)
      .slice(0, 3)
      .map((command) => `\`/${command.name}\``)
      .join(' ');
    return [
      `### ${emoji(view.icon)} ${CATEGORY_LABELS[view.category]}`,
      `${list.length} commands${examples ? ` · ${examples}` : ''}`,
    ].join('\n');
  });

  return card({
    tone: 'info',
    toneIcon: false,
    title: `${emoji('home')} MAX Command Center`,
    body: [
      `${emoji('spark')} **${all.length} commands** · ${slash} slash · ${all.length - slash} prefix-only`,
      '',
      sections.join(`\n${rule()}\n`),
      '',
      `${emoji('search')} \`/help <name>\` — look up one command, or \`/help purge\` to search.`,
    ].join('\n'),
    footer: `Pick a category below · ${process.env.PREFIX || '!'} prefix works everywhere`,
    actions: [navRow(ownerId, 'home')],
  });
}

/** One paginated list page (all commands, a category, or a search result). */
function renderList({ commands, page = 1, category = null, query = null, ownerId, prefix = '!', active = null }) {
  const { slicePage, pageCount } = require('./pagination');

  let list = [...commands.values()];
  if (category) list = list.filter((command) => (command.category || 'util') === category);
  if (query) {
    const needle = query.toLowerCase();
    list = list.filter(
      (command) =>
        command.name.includes(needle) ||
        (command.description || '').toLowerCase().includes(needle) ||
        (command.aliases || []).some((alias) => alias.includes(needle)),
    );
  }
  list.sort((a, b) => a.name.localeCompare(b.name));

  const matched = VIEWS.find((view) => (active && view.value === active) || (category && view.category === category));
  const icon = emoji(matched ? matched.icon : 'search');

  if (!list.length) {
    return card({
      tone: 'error',
      toneIcon: false,
      title: `${emoji('search')} Nothing found`,
      body: query ? `No command matches \`${cut(query, 40)}\`.` : 'No commands in that category.',
      footer: `Try ${process.env.PREFIX || '!'}help without filters`,
      actions: [navRow(ownerId, active || 'home')],
    });
  }

  const { page: current, items } = slicePage(list, page, PER_PAGE);
  const total = pageCount(list.length, PER_PAGE);

  const lines = items.map((command) => {
    const mark = command.slashEnabled === false ? `\`${prefix}${command.name}\`` : `\`/${command.name}\``;
    const tag = command.slashEnabled === false ? ' `prefix-only`' : '';
    return `${emoji(command.slashEnabled === false ? 'dot' : 'arrow')} ${mark}${tag} — ${cut(command.description || '', 90)}`;
  });

  const all = commands.size;
  const slashCount = [...commands.values()].filter((command) => command.slashEnabled !== false).length;
  const title = category ? `${icon} ${CATEGORY_LABELS[category] || category}` : query ? `${icon} Search — ${cut(query, 30)}` : `${icon} All commands`;

  const rows = [navRow(ownerId, active || 'home')];
  const pager = pageRow({
    // Nav buttons and pager buttons must never share an id, so the pager gets its own prefix.
    prefix: `help_page_${category || 'all'}`,
    page: current,
    total: list.length,
    perPage: PER_PAGE,
    ownerId,
  });
  if (pager) rows.push(pager);

  return card({
    tone: 'info',
    toneIcon: false,
    title,
    body: lines.join('\n'),
    footer: `page ${current}/${total} · ${list.length} match${list.length === 1 ? '' : 'es'} · ${all} commands (${slashCount} slash, ${all - slashCount} prefix-only)`,
    actions: rows,
  });
}

module.exports = { VIEWS, CATEGORY_LABELS, PER_PAGE, navRow, renderHome, renderList, rule };
