'use strict';

const { warn } = require('../lib/cards');
const { logTo } = require('../lib/modlog');
const { formatDuration } = require('../lib/duration');

module.exports = {
  name: 'guildMemberRemove',
  async execute(client, member) {
    if (!member?.guild) return;

    const stayed = member.joinedTimestamp ? Date.now() - member.joinedTimestamp : null;
    await logTo(
      member.guild,
      'leavelog',
      warn('Member left', `**${member.user?.tag || 'unknown'}** \`${member.id}\``, {
        fields: [
          ...(stayed !== null ? [{ name: 'Stayed', value: formatDuration(stayed) }] : []),
          { name: 'Members', value: String(member.guild.memberCount) },
        ],
        thumbnail: member.user?.displayAvatarURL?.({ size: 128 }) || null,
        footer: `Left ${new Date().toISOString()}`,
      }),
    );
  },
};
