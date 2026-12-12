'use strict';

const { PermissionsBitField } = require('discord.js');
const db = require('../../lib/db');
const { ok, err, info } = require('../../lib/cards');
const { logTo, actionCard } = require('../../lib/modlog');

const STATE_KEY = 'lockdown.state';

function previousSendMessages(channel, everyoneId) {
  const overwrite = channel.permissionOverwrites?.cache?.get(everyoneId);
  if (!overwrite) return null;
  if (overwrite.allow.has(PermissionsBitField.Flags.SendMessages)) return true;
  if (overwrite.deny.has(PermissionsBitField.Flags.SendMessages)) return false;
  return null;
}

module.exports = {
  name: 'lockdown',
  description: 'Freeze a channel or the whole server, and undo it safely',
  category: 'moderation',
  aliases: ['lock', 'freeze', 'lk'],
  usage: '<state> [scope] [reason]',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.ManageChannels],
  botPermissions: [PermissionsBitField.Flags.ManageChannels],
  options: [
    {
      type: 'string',
      name: 'state',
      description: 'Turn the lockdown on or off',
      required: true,
      choices: [
        { name: 'on', value: 'on' },
        { name: 'off', value: 'off' },
      ],
    },
    {
      type: 'string',
      name: 'scope',
      description: 'This channel or every channel',
      required: false,
      choices: [
        { name: 'channel', value: 'channel' },
        { name: 'guild', value: 'guild' },
      ],
    },
    { type: 'string', name: 'reason', description: 'Why', required: false, maxLength: 300 },
    { type: 'boolean', name: 'confirm', description: 'Required for a whole-server lockdown', required: false },
  ],

  async execute(ctx) {
    const state = (ctx.string(0) || '').toLowerCase();
    const scope = (ctx.string(1) || 'channel').toLowerCase();
    const reason = ctx.string(2) || ctx.rest(2) || 'No reason provided';
    const confirmed = ctx.bool(3, false);

    if (!['on', 'off'].includes(state)) return ctx.reply(err('Invalid state', 'Use `on` or `off`.'));
    if (!['channel', 'guild'].includes(scope)) return ctx.reply(err('Invalid scope', 'Use `channel` or `guild`.'));

    const everyone = ctx.guild.roles.everyone;
    const me = ctx.guild.members.me;

    /** @type {{id:string,name:string}[]} */
    let targets;
    if (scope === 'guild') {
      if (state === 'on' && !confirmed) {
        return ctx.reply(
          info('Confirmation needed', 'A whole-server lockdown blocks every channel. Re-run with `confirm: true`.', {
            footer: 'Nothing was changed.',
          }),
        );
      }
      const channels = await ctx.guild.channels.fetch().catch(() => null);
      if (!channels) return ctx.reply(err('Fetch failed', 'I could not list this server\'s channels.'));
      targets = [...channels.values()].filter(
        (c) => c && c.isTextBased?.() && c.viewable && c.permissionsFor(me)?.has(PermissionsBitField.Flags.ManageChannels),
      );
    } else {
      targets = [ctx.channel];
    }

    if (!targets.length) return ctx.reply(err('No channels', 'There is no channel I can manage here.'));

    await ctx.defer(true);

    if (state === 'on') {
      const saved = [];
      for (const channel of targets) {
        saved.push({ id: channel.id, name: channel.name, previous: previousSendMessages(channel, everyone.id) });
        await channel.permissionOverwrites
          .edit(everyone, { SendMessages: false }, { reason: `Lockdown by ${ctx.author.tag}: ${reason}` })
          .catch((error) => console.warn(`[lockdown] ${channel.id}: ${error.message}`));
      }

      const existing = db.getConfig(ctx.guild.id, STATE_KEY, []);
      const merged = [...(Array.isArray(existing) ? existing : []).filter((e) => !saved.some((s) => s.id === e.id)), ...saved];
      db.setConfig(ctx.guild.id, STATE_KEY, merged);

      await logTo(
        ctx.guild,
        'modlog',
        actionCard({
          action: scope === 'guild' ? 'Server lockdown enabled' : 'Channel lockdown enabled',
          target: { tag: scope === 'guild' ? ctx.guild.name : ctx.channel.name, id: scope === 'guild' ? ctx.guild.id : ctx.channel.id },
          moderator: ctx.author,
          reason,
          extra: [`**Channels locked** ${saved.length}`],
          tone: 'warn',
        }),
      );

      return ctx.reply(
        ok('Lockdown on', `Locked **${saved.length}** channel${saved.length === 1 ? '' : 's'}.`, {
          fields: [{ name: 'Scope', value: scope }, { name: 'Reason', value: reason }],
          emojiKey: 'max_lock',
          footer: 'Run `/lockdown state:off` to restore the previous permissions.',
        }),
      );
    }

    // Restore path: only touch channels we recorded, plus the requested scope.
    const saved = db.getConfig(ctx.guild.id, STATE_KEY, []);
    const records = Array.isArray(saved) ? saved : [];
    const byId = new Map(records.map((entry) => [entry.id, entry]));
    const restoreTargets =
      scope === 'guild'
        ? await Promise.all(
            records.map(async (entry) => ctx.guild.channels.cache.get(entry.id) || (await ctx.guild.channels.fetch(entry.id).catch(() => null))),
          )
        : [ctx.channel];

    let restored = 0;
    for (const channel of restoreTargets.filter(Boolean)) {
      const record = byId.get(channel.id);
      const previous = record ? record.previous : previousSendMessages(channel, everyone.id);
      await channel.permissionOverwrites
        .edit(everyone, { SendMessages: previous ?? null }, { reason: `Lockdown lifted by ${ctx.author.tag}: ${reason}` })
        .then(() => {
          restored += 1;
        })
        .catch((error) => console.warn(`[lockdown] restore ${channel.id}: ${error.message}`));
    }

    const remaining = records.filter((entry) => !restoreTargets.some((c) => c && c.id === entry.id));
    if (remaining.length) db.setConfig(ctx.guild.id, STATE_KEY, remaining);
    else db.setConfig(ctx.guild.id, STATE_KEY, []);

    await logTo(
      ctx.guild,
      'modlog',
      actionCard({
        action: 'Lockdown lifted',
        target: { tag: scope === 'guild' ? ctx.guild.name : ctx.channel.name, id: scope === 'guild' ? ctx.guild.id : ctx.channel.id },
        moderator: ctx.author,
        reason,
        extra: [`**Channels restored** ${restored}`],
        tone: 'ok',
      }),
    );

    return ctx.reply(
      ok('Lockdown off', `Restored **${restored}** channel${restored === 1 ? '' : 's'} to their previous permissions.`, {
        fields: [{ name: 'Scope', value: scope }, { name: 'Reason', value: reason }],
      }),
    );
  },
  previousSendMessages,
};
