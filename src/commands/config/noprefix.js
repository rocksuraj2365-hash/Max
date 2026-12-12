'use strict';

const { PermissionsBitField } = require('discord.js');
const noprefix = require('../../lib/noprefix');
const { isOwner } = require('../../lib/owners');
const { ok, err, info, card } = require('../../lib/cards');

function prefix() {
  return process.env.PREFIX || '!';
}

module.exports = {
  name: 'np',
  description: 'No-prefix access: let a member run commands without the prefix',
  category: 'config',
  aliases: ['noprefix', 'n', 'nf'],
  usage: '<on|off|list|status> [user]',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.ManageGuild],
  botPermissions: [],
  options: [
    {
      type: 'string',
      name: 'action',
      description: 'on / off / list / status / clear',
      required: true,
      choices: [
        { name: 'on — grant no-prefix', value: 'on' },
        { name: 'off — revoke no-prefix', value: 'off' },
        { name: 'list — who has it', value: 'list' },
        { name: 'status — check one member', value: 'status' },
        { name: 'clear — revoke everyone', value: 'clear' },
      ],
    },
    { type: 'user', name: 'user', description: 'Member to grant/revoke (defaults to you)', required: false },
  ],

  async execute(ctx) {
    const action = (ctx.string(0) || '').toLowerCase();
    const target = (await ctx.user(1)) || ctx.author;
    const owner = isOwner(ctx.author.id);

    if (action === 'list') {
      const users = noprefix.list(ctx.guild.id);
      return ctx.reply(
        card({
          tone: 'info',
          title: 'No-prefix access',
          body: users.length
            ? users.map((id) => `• <@${id}> \`${id}\``).join('\n')
            : 'Nobody has no-prefix access yet.',
          fields: [
            { name: 'Slots', value: `${users.length}/${noprefix.MAX_USERS}` },
            { name: 'Prefix', value: `\`${prefix()}\`` },
            { name: 'How to use', value: `Granted members can type commands like \`help\` or \`warn-spam @user\` without the prefix.` },
          ],
          emojiKey: 'max_staff',
          footer: 'Configured by server managers • owner always has access',
        }),
      );
    }

    if (action === 'status') {
      const can = noprefix.canUse(ctx.guild.id, target.id);
      return ctx.reply(
        card({
          tone: can ? 'ok' : 'neutral',
          title: `No-prefix — ${target.tag}`,
          body: can
            ? `**${target.tag}** can run commands without \`${prefix()}\`.`
            : `**${target.tag}** must use \`${prefix()}\` (or a slash command).`,
          fields: [
            { name: 'Owner', value: isOwner(target.id) ? 'yes — bypasses permission checks' : 'no' },
            { name: 'Explicit grant', value: noprefix.has(ctx.guild.id, target.id) ? 'yes' : 'no' },
          ],
        }),
      );
    }

    if (action === 'clear') {
      noprefix.clear(ctx.guild.id);
      return ctx.reply(ok('No-prefix cleared', 'Everyone except the owner must use the prefix again.'));
    }

    if (action !== 'on' && action !== 'off') {
      return ctx.reply(err('Unknown action', 'Use `on`, `off`, `list`, `status` or `clear`.'));
    }

    // Only the owner may grant no-prefix to *other* people; managers can manage
    // themselves. This stops a manager from handing the server's commands to alts.
    if (target.id !== ctx.author.id && !owner) {
      return ctx.reply(
        err('Owner only', 'Only the bot owner can grant no-prefix access to another member.'),
      );
    }

    if (action === 'on') {
      const result = noprefix.add(ctx.guild.id, target.id);
      if (!result.ok) return ctx.reply(info('No change', result.reason));
      return ctx.reply(
        ok('No-prefix granted', `**${target.tag}** can now run commands without \`${prefix()}\`.`, {
          fields: [
            { name: 'Try it', value: '`help` or `warn-spam @user` — no prefix needed' },
            { name: 'Slots', value: `${result.users.length}/${noprefix.MAX_USERS}` },
          ],
          footer: `Granted by ${ctx.author.tag}`,
        }),
      );
    }

    const result = noprefix.remove(ctx.guild.id, target.id);
    if (!result.ok) return ctx.reply(info('No change', result.reason));
    return ctx.reply(
      warnRevoked(target, result.users.length),
    );
  },
};

function warnRevoked(target, count) {
  const { warn } = require('../../lib/cards');
  return warn('No-prefix revoked', `**${target.tag}** must use \`${prefix()}\` again.`, {
    footer: `${count}/${noprefix.MAX_USERS} slots in use`,
  });
}
