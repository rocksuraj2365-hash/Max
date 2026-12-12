'use strict';

const { ok } = require('../lib/cards');
const { logTo } = require('../lib/modlog');
const { formatDuration } = require('../lib/duration');

module.exports = {
  name: 'guildMemberAdd',
  async execute(client, member) {
    if (!member?.guild) return;

    const accountAge = Date.now() - member.user.createdTimestamp;
    const young = accountAge < 7 * 24 * 60 * 60 * 1000;

    await logTo(
      member.guild,
      'joinlog',
      ok('Member joined', `**${member.user.tag}** \`${member.id}\``, {
        emojiKey: 'welcome',
        fields: [
          { name: 'Account age', value: formatDuration(accountAge) },
          { name: 'Members', value: String(member.guild.memberCount) },
          ...(young ? [{ name: 'Watch', value: 'Account is under 7 days old' }] : []),
        ],
        thumbnail: member.user.displayAvatarURL?.({ size: 128 }) || null,
        footer: `Joined ${new Date().toISOString()}`,
      }),
    );
  },
};
