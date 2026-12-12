'use strict';

const { card, cut } = require('../../lib/cards');
const { formatDuration } = require('../../lib/duration');
const { emoji } = require('../../config/emojis');
const { VIEWS, CATEGORY_LABELS, PER_PAGE, navRow, renderHome, renderList } = require('../../lib/help-view');

const PREFIX = 'help';

const CATEGORIES = [
  { name: 'Moderation', value: 'moderation' },
  { name: 'Setup', value: 'config' },
  { name: 'Utility', value: 'util' },
];

/** All commands, filtered by category and/or a search query. */
function collect(commands, { category = null, query = null } = {}) {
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
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

/** The paginated list view (also used by the page buttons). */
function renderPage({ commands, page = 1, category = null, query = null, ownerId, prefix = process.env.PREFIX || '!' }) {
  return renderList({ commands, page, category, query, ownerId, prefix });
}

/** One command in detail, with the same icon language as the rest of MAX. */
function renderCommand({ command, client, prefix }) {
  const aliases = (command.aliases || []).map((alias) => `\`${alias}\``).join(', ') || 'none';
  const isSlash = command.slashEnabled !== false;
  return card({
    tone: 'info',
    toneIcon: false,
    title: `${emoji(command.category === 'moderation' ? 'harmod' : command.category === 'config' ? 'helpconfig' : 'helputil')} ${isSlash ? '/' : prefix}${command.name}`,
    body: command.description || 'No description',
    fields: [
      { name: `${emoji('arrow')} Usage`, value: `\`${isSlash ? '/' : prefix}${command.name}${command.usage ? ` ${command.usage}` : ''}\`` },
      { name: `${emoji('note')} Aliases`, value: aliases },
      { name: `${emoji('case')} Category`, value: CATEGORY_LABELS[command.category] || command.category || 'util' },
      { name: `${emoji('shield')} Server only`, value: command.guildOnly ? 'yes' : 'no' },
      { name: `${emoji('spark')} Slash command`, value: isSlash ? 'yes' : 'no — prefix only' },
    ],
    footer: `${client.commands.size} commands loaded · uptime ${formatDuration(client.uptime || 0)}`,
  });
}

module.exports = {
  name: 'help',
  description: 'Browse all commands (paginated) or look one up',
  category: 'util',
  aliases: ['h', 'cmds', 'commands'],
  usage: '[command|category] [page]',
  guildOnly: false,
  userPermissions: [],
  botPermissions: [],
  options: [
    { type: 'string', name: 'command', description: 'Show one command in detail (or search text)', required: false, maxLength: 32 },
    { type: 'string', name: 'category', description: 'Filter by category', required: false, choices: CATEGORIES },
    { type: 'integer', name: 'page', description: 'Page number', required: false, min: 1, max: 500 },
  ],

  async execute(ctx) {
    const wanted = (ctx.string(0) || '').toLowerCase().replace(/^[!/]/, '');
    const category = (ctx.string(1) || '').toLowerCase() || null;
    const page = ctx.int(2, 1) || 1;
    const prefix = process.env.PREFIX || '!';

    // A category name as the first argument (`/help setup`, `/help utility`) opens that list.
    const asCategory = VIEWS.find(
      (view) =>
        view.value === wanted ||
        view.category === wanted ||
        String(CATEGORY_LABELS[view.category] || '').toLowerCase() === wanted,
    );
    if (asCategory && asCategory.value !== 'home') {
      return ctx.reply(
        renderPage({ commands: ctx.client.commands, page, category: asCategory.category, ownerId: ctx.author.id, prefix }),
      );
    }

    if (wanted) {
      const command = ctx.client.commands.get(wanted) || ctx.client.commands.get(ctx.client.aliases.get(wanted));
      if (command) return ctx.reply(renderCommand({ command, client: ctx.client, prefix }));
      // Not an exact command: treat it as a search.
      return ctx.reply(renderPage({ commands: ctx.client.commands, page: 1, query: wanted, ownerId: ctx.author.id, prefix }));
    }

    // Category named directly in the second argument (`/help 1 moderation`).
    const named = VIEWS.find((view) => view.value === category || view.category === category);
    if (named) {
      if (named.value === 'home') return ctx.reply(renderHome({ commands: ctx.client.commands, ownerId: ctx.author.id }));
      return ctx.reply(
        renderPage({ commands: ctx.client.commands, page, category: named.category, ownerId: ctx.author.id, prefix }),
      );
    }

    // A page number on its own (`/help 3`) still browses the full list.
    if (page > 1) {
      return ctx.reply(renderPage({ commands: ctx.client.commands, page, ownerId: ctx.author.id, prefix }));
    }

    return ctx.reply(renderHome({ commands: ctx.client.commands, ownerId: ctx.author.id }));
  },

  /**
   * Button handler. `help_nav_<view>:<owner>:<page>` = category buttons (Home opens the
   * dashboard, a category opens its list), `help_page_<category|all>:<owner>:<page>` = pager,
   * and a bare `help:` keeps browsing the full list.
   */
  async handlePage(ctx, targetUser, meta = {}) {
    const prefix = meta.prefix || PREFIX;
    const name = (/^help_(?:nav|page)_([a-z]+)$/.exec(prefix) || [])[1] || null;

    if (name === 'home') {
      return renderHome({ commands: ctx.client.commands, ownerId: ctx.author.id });
    }

    const view = VIEWS.find((entry) => entry.value === name || entry.category === name);
    return renderPage({
      commands: ctx.client.commands,
      page: ctx.page,
      category: view?.category || null,
      ownerId: ctx.author.id,
      prefix: process.env.PREFIX || '!',
    });
  },

  renderPage,
  renderHome,
  renderCommand,
  collect,
  PER_PAGE,
  PREFIX,
  CATEGORIES,
};
