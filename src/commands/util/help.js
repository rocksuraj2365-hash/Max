'use strict';

const { card, cut } = require('../../lib/cards');
const { formatDuration } = require('../../lib/duration');
const { pageRow, slicePage, pageCount } = require('../../lib/pagination');

const PER_PAGE = 8;
const PREFIX = 'help';

const CATEGORIES = [
  { name: 'Moderation', value: 'moderation' },
  { name: 'Configuration', value: 'config' },
  { name: 'Utilities', value: 'util' },
];

const CATEGORY_LABELS = {
  moderation: 'Moderation',
  config: 'Configuration',
  util: 'Utilities',
};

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

/** One page of the command list, with buttons. */
function renderPage({ commands, page = 1, category = null, query = null, ownerId, prefix = '/' }) {
  const list = collect(commands, { category, query });
  const { page: current, items } = slicePage(list, page, PER_PAGE);
  const total = pageCount(list.length, PER_PAGE);

  if (!list.length) {
    return card({
      tone: 'error',
      title: 'Nothing found',
      body: query ? `No command matches \`${cut(query, 40)}\`.` : 'No commands in that category.',
      footer: 'Try /help without filters.',
    });
  }

  const lines = items.map((command) => {
    const slash = command.slashEnabled !== false ? `\`${prefix}${command.name}\`` : `\`${prefix}${command.name}\`  *prefix-only*`;
    return `${slash} — ${command.description}`;
  });

  const stats = commands.size;
  const slash = [...commands.values()].filter((command) => command.slashEnabled !== false).length;
  const title = category ? `Commands — ${CATEGORY_LABELS[category] || category}` : query ? `Search — ${cut(query, 30)}` : 'MAX commands';

  return card({
    tone: 'info',
    title,
    body: lines.join('\n'),
    emojiKey: 'max_case',
    footer: `${list.length} match${list.length === 1 ? '' : 'es'} • page ${current}/${total} • ${stats} commands (${slash} slash, ${stats - slash} prefix-only)`,
    // The category rides in the button prefix so no server-side state is needed.
    actions: pageRow({
      prefix: category ? `${PREFIX}_${category}` : PREFIX,
      page: current,
      total: list.length,
      perPage: PER_PAGE,
      ownerId,
    }),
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

    if (wanted) {
      const command = ctx.client.commands.get(wanted) || ctx.client.commands.get(ctx.client.aliases.get(wanted));
      if (command) {
        const aliases = (command.aliases || []).map((alias) => `\`${alias}\``).join(', ') || 'none';
        return ctx.reply(
          card({
            tone: 'info',
            title: `/${command.name}`,
            body: command.description || 'No description',
            fields: [
              { name: 'Usage', value: `\`${command.slashEnabled === false ? (process.env.PREFIX || '!') : '/'}${command.name}${command.usage ? ` ${command.usage}` : ''}\`` },
              { name: 'Aliases', value: aliases },
              { name: 'Category', value: CATEGORY_LABELS[command.category] || command.category || 'util' },
              { name: 'Server only', value: command.guildOnly ? 'yes' : 'no' },
              { name: 'Slash command', value: command.slashEnabled === false ? 'no — prefix only (Discord allows 100 slash commands)' : 'yes' },
            ],
            footer: `${ctx.client.commands.size} commands loaded • uptime ${formatDuration(ctx.client.uptime || 0)}`,
          }),
        );
      }
      // Not an exact command: treat it as a search.
      return ctx.reply(renderPage({ commands: ctx.client.commands, page: 1, query: wanted, ownerId: ctx.author.id }));
    }

    return ctx.reply(
      renderPage({
        commands: ctx.client.commands,
        page,
        category: CATEGORIES.some((entry) => entry.value === category) ? category : null,
        ownerId: ctx.author.id,
      }),
    );
  },

  /** Button handler: `help:<owner>:<page>` or `help_<category>:<owner>:<page>`. */
  async handlePage(ctx, targetUser, meta = {}) {
    const prefix = meta.prefix || PREFIX;
    const category = prefix.startsWith(`${PREFIX}_`) ? prefix.slice(PREFIX.length + 1) : null;
    return renderPage({
      commands: ctx.client.commands,
      page: ctx.page,
      category: CATEGORIES.some((entry) => entry.value === category) ? category : null,
      ownerId: ctx.author.id,
    });
  },

  renderPage,
  collect,
  PER_PAGE,
  PREFIX,
  CATEGORIES,
};
