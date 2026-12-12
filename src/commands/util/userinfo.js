'use strict';

const { PermissionsBitField } = require('discord.js');
const { card, cut } = require('../../lib/cards');

module.exports = {
  name: 'userinfo',
  description: 'Look up a member: user ID, account age, join date, roles',
  category: 'util',
  aliases: ['whois', 'ui', 'uid'],
  usage: '[user]',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.ModerateMembers],
  botPermissions: [],
  options: [{ type: 'user', name: 'user', description: 'Member to inspect (defaults to you)', required: false }],

  async execute(ctx) {
    const user = (await ctx.user(0)) || ctx.author;
    const member = (await ctx.memberFor(0)) || (await ctx.guild.members.fetch(user.id).catch(() => null));

    const roles = member
      ? member.roles.cache.filter((role) => role.id !== ctx.guild.id).sort((a, b) => b.position - a.position)
      : null;
    const roleText = roles?.size
      ? [...roles.values()].slice(0, 6).map((role) => `${role}`).join(' ')
      : 'none';

    return ctx.reply(
      card({
        tone: 'info',
        emojiKey: 'max_staff',
        title: user.tag,
        body: `ID \`${user.id}\` — copy karke moderation me use karo`,
        thumbnail: user.displayAvatarURL?.({ size: 256 }) || null,
        fields: [
          { name: 'User ID', value: `\`${user.id}\`` },
          { name: 'Account created', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:F> (<t:${Math.floor(user.createdTimestamp / 1000)}:R>)` },
          ...(member?.joinedTimestamp
            ? [{ name: 'Joined server', value: `<t:${Math.floor(member.joinedTimestamp / 1000)}:F> (<t:${Math.floor(member.joinedTimestamp / 1000)}:R>)` }]
            : []),
          { name: 'Nickname', value: member?.nickname ? cut(member.nickname, 60) : '—' },
          { name: 'Roles', value: cut(roleText, 400) },
          { name: 'Bot', value: user.bot ? 'yes' : 'no' },
          ...(member ? [{ name: 'Moderatable', value: member.moderatable ? 'yes' : 'no (role higher)' }] : [{ name: 'In server', value: 'no' }]),
        ],
        footer: `Requested by ${ctx.author.tag} — ${member ? `top role #${roles?.size || 0}` : 'not a member'}`,
      }),
    );
  },
};
