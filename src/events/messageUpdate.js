'use strict';

const { info } = require('../lib/cards');
const { logTo } = require('../lib/modlog');
const automod = require('../handlers/automod');

module.exports = {
  name: 'messageUpdate',
  async execute(client, oldMessage, newMessage) {
    const message = newMessage?.partial ? await newMessage.fetch().catch(() => null) : newMessage;
    if (!message?.guild || message.author?.bot) return;
    if (oldMessage?.content === message.content) return;

    // Edited messages are re-checked: this is the classic automod bypass.
    await automod.handleMessage(client, message).catch((error) => {
      console.error(`[automod:edit] ${error.stack || error}`);
    });

    if (!oldMessage?.content) return;

    await logTo(
      message.guild,
      'messagelog',
      info('Message edited', `**Author** ${message.author.tag} \`${message.author.id}\`\n**Channel** <#${message.channel.id}>`, {
        fields: [
          { name: 'Before', value: oldMessage.content.slice(0, 800) },
          { name: 'After', value: (message.content || '—').slice(0, 800) },
        ],
        footer: `Jump: ${message.url || '—'}`,
      }),
    );
  },
};
