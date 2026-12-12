'use strict';

const {
  resolveUser,
  resolveMember,
  resolveChannel,
  resolveRole,
  parseArgs,
  extractId,
} = require('./args');

/**
 * One context object for both slash and prefix invocations, so every command has a
 * single code path. Positional `args` keep option order; typed accessors resolve the
 * Discord objects lazily.
 */
function createContext({ client, interaction = null, message = null, command = null, args = [] }) {
  const isSlash = Boolean(interaction);
  const guild = interaction?.guild || message?.guild || null;
  const channel = interaction?.channel || message?.channel || null;
  const member = interaction?.member || message?.member || null;
  const author = interaction?.user || message?.author || null;

  const ctx = {
    client,
    command,
    interaction,
    message,
    isSlash,
    guild,
    channel,
    member,
    // interaction.member may be a raw APIInteractionGuildMember on slash commands.
    // memberPermissions is the normalized PermissionsBitField for both entry points.
    memberPermissions: interaction?.memberPermissions || interaction?.member?.permissions || message?.member?.permissions || null,
    author,
    args,
    opts: interaction?.options || null,
    get guildId() {
      return guild?.id || null;
    },
  };

  ctx.arg = (index) => (index >= 0 && index < args.length ? args[index] : undefined);

  ctx.string = (index, fallback = null) => {
    const value = ctx.arg(index);
    if (value === undefined || value === null || value === '') return fallback;
    return String(value);
  };

  ctx.int = (index, fallback = null) => {
    const raw = ctx.arg(index);
    if (raw === undefined || raw === null || raw === '') return fallback;
    const value = Number.parseInt(String(raw), 10);
    return Number.isFinite(value) ? value : fallback;
  };

  ctx.bool = (index, fallback = false) => {
    const raw = ctx.arg(index);
    if (raw === undefined || raw === null || raw === '') return fallback;
    if (typeof raw === 'boolean') return raw;
    const value = String(raw).toLowerCase();
    if (['true', 'yes', 'on', '1', 'enable', 'enabled'].includes(value)) return true;
    if (['false', 'no', 'off', '0', 'disable', 'disabled'].includes(value)) return false;
    return fallback;
  };

  ctx.user = async (index) => {
    const raw = ctx.arg(index);
    if (!raw) return null;
    if (typeof raw === 'object') {
      if (raw.user) return raw.user;
      if (raw.id && raw.username) return raw;
      if (raw.id) return client.users.cache.get(raw.id) || (await client.users.fetch(raw.id).catch(() => null));
      return null;
    }
    return resolveUser(client, guild, raw);
  };

  ctx.memberFor = async (index) => {
    const raw = ctx.arg(index);
    if (!raw) return null;
    if (typeof raw === 'object' && raw.roles && raw.permissions) return raw;
    if (typeof raw === 'object' && raw.user) return resolveMember(guild, raw.user.id);
    if (typeof raw === 'object' && raw.id) return resolveMember(guild, raw.id);
    const id = extractId(String(raw));
    return id ? resolveMember(guild, id) : null;
  };

  ctx.channelArg = async (index) => {
    const raw = ctx.arg(index);
    if (!raw) return null;
    if (typeof raw === 'object') {
      if (raw.isTextBased) return raw;
      if (raw.id) return guild?.channels?.cache?.get(raw.id) || (await guild.channels.fetch(raw.id).catch(() => null));
      return null;
    }
    return resolveChannel(guild, raw);
  };

  ctx.roleArg = async (index) => {
    const raw = ctx.arg(index);
    if (!raw) return null;
    if (typeof raw === 'object' && raw.id && raw.name !== undefined) return raw;
    if (typeof raw === 'object' && raw.id) return guild?.roles?.cache?.get(raw.id) || null;
    return resolveRole(guild, raw);
  };

  /** Everything after `from` joined back together — used as the free-text reason. */
  ctx.rest = (from = 1) => args.slice(from).map(String).filter(Boolean).join(' ').trim();

  ctx.reply = async (payload, options = {}) => {
    if (isSlash) {
      if (interaction.deferred && !interaction.replied) {
        return interaction.editReply(payload);
      }
      if (interaction.replied) {
        return interaction.followUp({ ...payload, ...options });
      }
      return interaction.reply({ ...payload, ...options });
    }
    return message.reply(payload);
  };

  ctx.defer = async (ephemeral = false) => {
    if (!isSlash) return;
    if (interaction.deferred || interaction.replied) return;
    await interaction.deferReply({ ephemeral: Boolean(ephemeral) });
  };

  return ctx;
}

module.exports = { createContext, parseArgs };
