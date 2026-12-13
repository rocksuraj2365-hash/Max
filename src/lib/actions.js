'use strict';

const { ChannelType, PermissionsBitField } = require('discord.js');
const db = require('./db');

/**
 * Discord actions the AI may actually perform.
 *
 * Every action: (1) declares the permission the *caller* must hold, (2) is bounded and
 * audited, (3) is refused when it would outrank the bot. There is no shell and no eval —
 * "run any command" is exactly the RCE a token-bearing bot must never expose.
 */

const P = PermissionsBitField.Flags;

const ACTIONS = Object.freeze({
  channel_create: {
    label: 'Create a channel',
    permissions: ['ManageChannels'],
    params: ['name', 'type?'],
    destructive: false,
  },
  channel_delete: {
    label: 'Delete a channel',
    permissions: ['ManageChannels'],
    params: ['name'],
    destructive: true,
    confirm: true,
  },
  role_create: {
    label: 'Create a role',
    permissions: ['ManageRoles'],
    params: ['name', 'color?'],
    destructive: false,
  },
  role_rename: {
    label: 'Rename a role',
    permissions: ['ManageRoles'],
    params: ['role', 'name'],
    destructive: false,
  },
  role_add: {
    label: 'Give a role to a member',
    permissions: ['ManageRoles'],
    params: ['user', 'role'],
    destructive: false,
  },
  role_remove: {
    label: 'Remove a role from a member',
    permissions: ['ManageRoles'],
    params: ['user', 'role'],
    destructive: true,
    confirm: true,
  },
  slowmode: {
    label: 'Set slowmode in a channel',
    permissions: ['ManageChannels'],
    params: ['seconds', 'channel?'],
    destructive: false,
  },
  say: {
    label: 'Send a message in a channel',
    permissions: ['SendMessages'],
    params: ['text', 'channel?'],
    destructive: false,
  },
  nickname: {
    label: 'Change a member nickname',
    permissions: ['ManageNicknames'],
    params: ['user', 'name'],
    destructive: false,
  },
});

const FLAG = {
  ManageChannels: P.ManageChannels,
  ManageRoles: P.ManageRoles,
  ManageMessages: P.ManageMessages,
  SendMessages: P.SendMessages,
  ManageNicknames: P.ManageNicknames,
};

function allowed(action, member, { isOwner = false } = {}) {
  const spec = ACTIONS[action];
  if (!spec) return { ok: false, reason: `Action \`${action}\` allowlist me nahi hai.` };
  if (isOwner) return { ok: true, spec };
  // Accept either a GuildMember or a PermissionsBitField. Slash interactions expose
  // memberPermissions reliably even when interaction.member is only the raw API shape.
  const permissions = member?.permissions?.has ? member.permissions : member;
  const missing = spec.permissions.filter((name) => !permissions?.has?.(FLAG[name]));
  if (missing.length) return { ok: false, reason: `Tumhare paas ${missing.join(', ')} nahi hai.` };
  return { ok: true, spec };
}

function cleanName(value, max = 60) {
  return String(value || '').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().slice(0, max);
}


function snowflake(value, kind = 'user') {
  if (value && typeof value === 'object' && value.id) return String(value.id);
  const raw = String(value || '').trim();
  const mention = kind === 'role' ? /^<@&(\d{17,20})>$/.exec(raw) : /^<@!?(\d{17,20})>$/.exec(raw);
  if (mention) return mention[1];
  return /^\d{17,20}$/.test(raw) ? raw : null;
}

async function resolveActionMember(guild, ctx, value, index = 0) {
  const raw = value ?? ctx.arg?.(index);
  if (!raw) return null;
  const id = snowflake(raw, 'user');
  if (id) return guild.members.fetch(id).catch(() => null);
  const query = String(raw).trim().replace(/^@/, '').toLowerCase();
  if (!query) return null;
  const found = await guild.members.fetch({ query, limit: 10 }).catch(() => null);
  if (!found?.size) return null;
  const matches = [...found.values()].filter((member) =>
    String(member.user?.username || '').toLowerCase() === query ||
    String(member.displayName || '').toLowerCase() === query
  );
  return matches.length === 1 ? matches[0] : null;
}

async function resolveActionRole(guild, ctx, value, index = 0) {
  const raw = value ?? ctx.arg?.(index);
  if (!raw) return null;
  const id = snowflake(raw, 'role');
  if (id) return guild.roles.fetch(id).catch(() => null);
  const query = String(raw).trim().replace(/^@/, '').toLowerCase();
  if (!query) return null;
  return guild.roles.cache.find((role) => role.name.toLowerCase() === query) || null;
}

async function resolveActionChannel(guild, ctx, value) {
  const raw = value ?? ctx.channel;
  if (!raw) return null;
  if (typeof raw === 'object' && raw.id) return String(raw.guildId || raw.guild?.id || guild.id) === String(guild.id) ? raw : null;
  const text = String(raw).trim();
  const mention = /^<#(\d{17,20})>$/.exec(text);
  const id = mention ? mention[1] : /^\d{17,20}$/.test(text) ? text : null;
  if (id) return guild.channels.cache.get(id) || guild.channels.fetch(id).catch(() => null);
  const name = text.replace(/^#/, '').toLowerCase();
  return guild.channels.cache.find((channel) => channel.name?.toLowerCase() === name) || null;
}

function checkChannelPermissions(channel, actor, bot, required) {
  if (!channel?.permissionsFor) return { ok: false, message: 'Could not verify permissions in the target channel.' };
  for (const pair of [[actor, 'You'], [bot, 'MAX']]) {
    const permissions = pair[0] && channel.permissionsFor(pair[0]);
    const missing = required.filter((flag) => !permissions?.has?.(flag));
    if (missing.length) return { ok: false, message: pair[1] + ' lacks ' + missing.join(', ') + ' in #' + (channel.name || channel.id) + '.' };
  }
  return { ok: true };
}
/** Execute one action. Returns { ok, message } — never throws to the caller. */
async function run(action, params, ctx, { isOwner = false } = {}) {
  const gate = allowed(action, ctx.memberPermissions || ctx.member, { isOwner });
  if (!gate.ok) return { ok: false, message: `Actor permission check failed: ${gate.reason}` };

  const guild = ctx.guild;
  if (!guild) return { ok: false, message: 'This action only works inside a Discord server.' };
  // The bot member cache can briefly be empty; fetch it instead of falsely reporting
  // that MAX lacks every required permission.
  const me = guild.members.me || await guild.members.fetchMe().catch(() => null);
  if (!me) return { ok: false, message: 'Could not load MAX bot member from this server. Check the bot connection and retry.' };
  const p = params || {};

  const botMissing = gate.spec.permissions.filter((name) => !me.permissions?.has?.(FLAG[name]));
  if (botMissing.length) return { ok: false, message: `MAX bot role is missing: ${botMissing.join(', ')}.` };

  try {
    switch (action) {
      case 'channel_create': {
        const name = cleanName(p.name, 90).replace(/\s+/g, '-').toLowerCase();
        if (!name) return { ok: false, message: 'Channel ka naam batao.' };
        const type = /voice|vc/i.test(String(p.type || '')) ? ChannelType.GuildVoice : ChannelType.GuildText;
        const channel = await guild.channels.create({ name, type, reason: `AI action by ${ctx.author.tag}` });
        db.recordAction({ guildId: guild.id, userId: channel.id, moderatorId: ctx.author.id, action: 'ai:channel_create', reason: name });
        return { ok: true, message: `Channel ban gaya: ${channel}`, ref: channel.id };
      }
      case 'channel_delete': {
        const query = cleanName(p.name || p.channel, 90).replace(/^#/, '').toLowerCase().replace(/\s+/g, '-');
        const channel = await resolveActionChannel(guild, ctx, p.channel || query);
        if (!channel) return { ok: false, message: `\`${query}\` naam ka channel nahi mila.` };
        if (ctx.explicitConfirmation !== true) return { ok: false, message: 'Confirmation required: the original request must include the word confirm before this deletion.' };
        await channel.delete(`AI action by ${ctx.author.tag}`);
        db.recordAction({ guildId: guild.id, userId: channel.id, moderatorId: ctx.author.id, action: 'ai:channel_delete', reason: query });
        return { ok: true, message: `Channel delete ho gaya: #${query}` };
      }
      case 'role_create': {
        const name = cleanName(p.name, 90);
        if (!name) return { ok: false, message: 'Role ka naam batao.' };
        const role = await guild.roles.create({ name, reason: `AI action by ${ctx.author.tag}` });
        db.recordAction({ guildId: guild.id, userId: role.id, moderatorId: ctx.author.id, action: 'ai:role_create', reason: name });
        return { ok: true, message: `Role ban gaya: ${role}`, ref: role.id };
      }
      case 'role_rename': {
        const target = await resolveActionRole(guild, ctx, p.role, 0);
        const name = cleanName(p.name || p.newName, 90);
        if (!target || !name) return { ok: false, message: 'Role aur naya naam batao.' };
        if (target.id === guild.id || target.position >= (me?.roles?.highest?.position ?? 0)) return { ok: false, message: 'MAX cannot manage that role because of its position.' };
        if (!isOwner) {
          const actor = guild.members.cache.get(ctx.author.id) || await guild.members.fetch(ctx.author.id).catch(() => null);
          if (actor?.roles?.highest && target.position >= actor.roles.highest.position) return { ok: false, message: 'Your highest role must be above the role you want to rename.' };
        }
        await target.setName(name, `AI action by ${ctx.author.tag}`);
        db.recordAction({ guildId: guild.id, userId: target.id, moderatorId: ctx.author.id, action: 'ai:role_rename', reason: name });
        return { ok: true, message: `Role rename ho gaya: **${name}**` };
      }
      case 'role_add':
      case 'role_remove': {
        if (action === 'role_remove' && ctx.explicitConfirmation !== true) {
          return { ok: false, message: 'Confirmation required: the original request must include the word confirm before removing a role.' };
        }
        const member = await resolveActionMember(guild, ctx, p.user, 0);
        const role = await resolveActionRole(guild, ctx, p.role, 1);
        if (!member || !role) return { ok: false, message: 'Member aur role dono batao.' };
        if (member.id === guild.ownerId || role.id === guild.id || role.position >= (me?.roles?.highest?.position ?? 0) || member.manageable === false) return { ok: false, message: 'MAX cannot manage that member or role because of Discord role hierarchy.' };
        if (!isOwner) {
          const actor = guild.members.cache.get(ctx.author.id) || await guild.members.fetch(ctx.author.id).catch(() => null);
          if (actor?.roles?.highest && (member.roles.highest.position >= actor.roles.highest.position || role.position >= actor.roles.highest.position)) return { ok: false, message: 'Your highest role must be above both the target member and the role.' };
        }
        if (action === 'role_add') await member.roles.add(role, `AI action by ${ctx.author.tag}`);
        else await member.roles.remove(role, `AI action by ${ctx.author.tag}`);
        db.recordAction({ guildId: guild.id, userId: member.id, moderatorId: ctx.author.id, action: `ai:${action}`, reason: role.name });
        return { ok: true, message: `${action === 'role_add' ? 'Role diya' : 'Role hataya'}: ${role} → ${member.user.tag}` };
      }
      case 'slowmode': {
        const seconds = Math.max(0, Math.min(21600, Number(p.seconds) || 0));
        const channel = await resolveActionChannel(guild, ctx, p.channel);
        if (!channel?.setRateLimitPerUser) return { ok: false, message: 'Target text channel nahi mila.' };
        const actor = guild.members.cache.get(ctx.author.id) || await guild.members.fetch(ctx.author.id).catch(() => null);
        const channelGate = checkChannelPermissions(channel, actor, me, ['ManageChannels']);
        if (!channelGate.ok) return { ok: false, message: channelGate.message };
        await channel.setRateLimitPerUser(seconds, `AI action by ${ctx.author.tag}`);
        db.recordAction({ guildId: guild.id, userId: channel.id, moderatorId: ctx.author.id, action: 'ai:slowmode', reason: `${seconds}s` });
        return { ok: true, message: `Slowmode ${seconds}s set: ${channel}` };
      }
      case 'say': {
        const channel = await resolveActionChannel(guild, ctx, p.channel);
        const text = String(p.text || '').slice(0, 2000);
        if (!channel?.isTextBased?.() || !text) return { ok: false, message: 'Target text channel aur message batao.' };
        const actor = guild.members.cache.get(ctx.author.id) || await guild.members.fetch(ctx.author.id).catch(() => null);
        const channelGate = checkChannelPermissions(channel, actor, me, ['ViewChannel', 'SendMessages']);
        if (!channelGate.ok) return { ok: false, message: channelGate.message };
        await channel.send({ content: text, allowedMentions: { parse: [] } });
        db.recordAction({ guildId: guild.id, userId: channel.id, moderatorId: ctx.author.id, action: 'ai:say', reason: text.slice(0, 120) });
        return { ok: true, message: `Message bhej diya: ${channel}` };
      }
      case 'nickname': {
        const member = await resolveActionMember(guild, ctx, p.user, 0);
        const name = cleanName(p.name, 32);
        if (!member || !name) return { ok: false, message: 'Member aur nickname batao.' };
        if (member.id === guild.ownerId || member.manageable === false) return { ok: false, message: 'MAX cannot change that member nickname because of Discord role hierarchy.' };
        if (!isOwner) {
          const actor = guild.members.cache.get(ctx.author.id) || await guild.members.fetch(ctx.author.id).catch(() => null);
          if (actor?.roles?.highest && member.roles.highest.position >= actor.roles.highest.position) return { ok: false, message: 'Your highest role must be above the target member.' };
        }
        await member.setNickname(name, `AI action by ${ctx.author.tag}`);
        db.recordAction({ guildId: guild.id, userId: member.id, moderatorId: ctx.author.id, action: 'ai:nickname', reason: name });
        return { ok: true, message: `Nickname set: ${member.user.tag} → ${name}` };
      }
      default:
        return { ok: false, message: `Action \`${action}\` support nahi hai.` };
    }
  } catch (error) {
    return { ok: false, message: `Discord ne refuse kiya: ${error?.message || error}` };
  }
}

module.exports = { ACTIONS, FLAG, allowed, run, cleanName, snowflake, resolveActionMember, resolveActionRole, resolveActionChannel, checkChannelPermissions };
