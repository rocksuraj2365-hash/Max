'use strict';

const { warn } = require('../lib/cards');
const { logTo } = require('../lib/modlog');

module.exports = {
  name: 'messageDelete',
  async execute(client, message) {
    if (!message?.guild || message.author?.bot) return;
    if (!message.content && !message.attachments?.size) return;

    await logTo(
      message.guild,
      'messagelog',
      warn('Message deleted', `**Author** ${message.author?.tag || 'unknown'} \`${message.author?.id || '—'}\`\n**Channel** <#${message.channel.id}>`, {
        fields: [
          { name: 'Content', value: (message.content || '—').slice(0, 900) },
          ...(message.attachments?.size
            ? [{ name: 'Attachments', value: [...message.attachments.values()].map((a) => a.name).join(', ').slice(0, 500) }]
            : []),
        ],
      }),
    );
  },
};
