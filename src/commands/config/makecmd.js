'use strict';

const { PermissionsBitField } = require('discord.js');
const custom = require('../../lib/custom-commands');
const aiLib = require('../../lib/ai');
const automations = require('../../lib/automations');
const { isOwner } = require('../../lib/owners');
const { card, ok, err, warn, cut } = require('../../lib/cards');

/** Deterministic planner so this works even without an AI key. */
function heuristic(request) {
  const text = String(request).toLowerCase();
  if (/server\s*(info|stats)|server ki jankari/.test(text)) return { action: 'serverinfo' };
  if (/user\s*info|whois|user\s*id|id dekho|profile/.test(text)) return { action: 'userinfo' };
  if (/avatar|pfp|profile pic/.test(text)) return { action: 'avatar' };
  if (/search|web|google|khoj/.test(text)) return { action: 'search', template: request };
  if (/poll|vote|haan nahi/.test(text)) return { action: 'poll' };
  if (/ping|latency/.test(text)) return { action: 'ping' };
  if (/ai|answer|jawab|question/.test(text)) return { action: 'ai', template: request };
  if (/say|announce|message|bolo|likho/.test(text)) return { action: 'say', template: request };
  return null;
}

const SYSTEM = [
  'You turn a moderator request into ONE custom Discord command.',
  `Actions: ${Object.entries(custom.ACTIONS).map(([key, spec]) => `${key} (needs ${spec.permissions.join('+') || 'nothing'})`).join(', ')}.`,
  'Pick an action the requester actually has permission for. Destructive actions (ban/kick/purge/timeout/warn/slowmode) are only allowed when listed as permitted.',
  'Reply with ONLY JSON: {"name":"slug","action":"...","template":"...","description":"..."}',
  'If something is missing (a role, a channel, a number), reply {"ask":["question 1","question 2"]} instead.',
  'If it cannot be done with the allowed actions, reply {"refuse":true,"reason":"..."}.',
  'name: lowercase a-z0-9_- max 20 chars. template: the message/query/reason the command should use (4-500 chars).',
].join('\n');

/** "when someone renames a role, give a prize" needs an automation, not a command. */
function isRewardAutomation(request) {
  const text = String(request).toLowerCase();
  return /role/.test(text) && /rename|badl/.test(text) && /prize|reward|inam|gift/.test(text);
}

function parsePlan(raw) {
  if (!raw) return null;
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

module.exports = {
  heuristic,
  isRewardAutomation,
  parsePlan,
  name: 'makecmd',
  description: 'Create a safe custom command from a plain-language request',
  category: 'config',
  aliases: ['mk', 'mkcmd', 'newcmd'],
  usage: '<request> | list | delete <name>',
  guildOnly: true,
  userPermissions: [PermissionsBitField.Flags.ManageGuild],
  botPermissions: [],
  options: [
    { type: 'string', name: 'request', description: 'What the command should do (plain language)', required: false, maxLength: 500 },
    { type: 'string', name: 'name', description: 'Command name (optional — AI picks one)', required: false, maxLength: 20 },
    { type: 'string', name: 'delete', description: 'Remove an existing custom command', required: false, maxLength: 20 },
    { type: 'boolean', name: 'list', description: 'List this server\'s custom commands', required: false },
    { type: 'role', name: 'prize_role', description: 'Reward automations: which role is the prize', required: false },
    { type: 'channel', name: 'channel', description: 'Reward automations: where to announce', required: false },
  ],

  async execute(ctx) {
    const request = ctx.string(0);
    const wantedName = ctx.string(1);
    const toDelete = ctx.string(2);
    const showList = ctx.bool(3, false);

    if (toDelete) {
      const removed = custom.remove(ctx.guild.id, toDelete);
      return ctx.reply(removed ? ok('Custom command removed', `\`${toDelete}\``) : err('Not found', `\`${toDelete}\` exists nahi karta.`));
    }

    if (showList || (!request && !toDelete)) {
      const items = custom.list(ctx.guild.id);
      const autos = automations.list(ctx.guild.id);
      return ctx.reply(
        card({
          tone: 'info',
          emojiKey: 'max_case',
          title: 'Custom commands',
          body: items.length
            ? items.map((entry) => `\`!${entry.name}\` → **${entry.action}** — ${entry.description || 'no description'}`).join('\n')
            : 'Koi custom command nahi hai. `!mkcmd <request>` se banao.',
          fields: [
            { name: 'Allowed actions', value: Object.keys(custom.SAFE_ACTIONS).join(', ') },
            { name: 'Automations', value: autos.length ? autos.map((entry) => `\`${entry.type}\` — prize <@&${entry.prizeRoleId}>`).join('\n') : 'none' },
            { name: 'Slots', value: `${items.length}/${custom.MAX_PER_GUILD}` },
          ],
          footer: 'Destructive actions kabhi generate nahi hote',
        }),
      );
    }

    const maker = { isOwner: isOwner(ctx.author.id), permissions: ctx.member?.permissions };
    const prizeRole = await ctx.roleArg(4);
    const channel = await ctx.channelArg(5);

    // --- event automation: role rename -> prize ---------------------------------
    if (isRewardAutomation(request)) {
      if (!maker.isOwner) {
        const missing = custom.missingPermissions('slowmode', maker).filter((perm) => perm !== 'ManageChannels');
        if (!ctx.member?.permissions?.has('ManageRoles')) {
          return ctx.reply(err('Permission needed', 'Role rename reward banane ke liye `ManageRoles` chahiye.'));
        }
        void missing;
      }
      if (!prizeRole || !channel) {
        return ctx.reply(
          card({
            tone: 'warn',
            emojiKey: 'max_crown',
            title: 'Do sawaal — phir bana dunga',
            body: 'Role rename hone pe prize dena hai. Batao:',
            fields: [
              { name: '1) Prize kaunsa role?', value: '`prize_role:@role`' },
              { name: '2) Kahan announce karein?', value: '`channel:#channel`' },
            ],
            footer: `Dobara likho: !mkcmd ${cut(request, 120)} prize_role:@role channel:#channel`,
          }),
        );
      }
      const created = automations.create({
        guildId: ctx.guild.id,
        type: 'role-rename-reward',
        prizeRoleId: prizeRole.id,
        channelId: channel.id,
        createdBy: ctx.author.id,
      });
      if (!created.ok) return ctx.reply(err('Could not create it', created.reason));
      return ctx.reply(
        ok('Automation live', 'Jab koi role rename karega, usse prize milega.', {
          emojiKey: 'max_crown',
          fields: [
            { name: 'Trigger', value: 'Role renamed (audit log)' },
            { name: 'Prize', value: `${prizeRole}` },
            { name: 'Announce in', value: `${channel}` },
            { name: 'Safety', value: 'Prize role bot ke top role se neeche hona chahiye • har run mod-action me log hota hai' },
          ],
          footer: `${ctx.author.tag} • permissions checked (ManageRoles)`,
        }),
      );
    }

    const blocked = custom.blockedReason(`${request} ${wantedName || ''}`);
    if (blocked) {
      return ctx.reply(
        err('Refused — destructive', blocked, {
          fields: [{ name: 'Allowed', value: Object.keys(custom.SAFE_ACTIONS).join(', ') }],
        }),
      );
    }

    let plan = null;
    let source = 'heuristic';
    if (aiLib.configured()) {
      const result = await aiLib.ask({ system: SYSTEM, prompt: `${request}${wantedName ? ` (name: ${wantedName})` : ''}`, temperature: 0.2, maxTokens: 300 });
      if (result.ok) {
        const parsed = parsePlan(result.text);
        if (parsed?.refuse) {
          return ctx.reply(err('Refused by the planner', cut(parsed.reason || 'Not a safe custom command.', 300)));
        }
        if (Array.isArray(parsed?.ask) && parsed.ask.length) {
          return ctx.reply(
            card({
              tone: 'warn',
              emojiKey: 'max_star',
              title: 'Do sawaal pehle',
              body: parsed.ask.slice(0, 4).map((question, index) => `**${index + 1})** ${cut(question, 120)}`).join('\n'),
              footer: `Jawab ke saath dobara: !mkcmd ${cut(request, 90)} <details>`,
            }),
          );
        }
        if (parsed) {
          plan = parsed;
          source = `ai (${result.model})`;
        }
      }
    }
    if (!plan) {
      const guessed = heuristic(request);
      if (!guessed) {
        return ctx.reply(
          warn('Samajh nahi aaya', 'Thoda clear likho, ya action explicitly batao.', {
            fields: [{ name: 'Allowed actions', value: Object.keys(custom.SAFE_ACTIONS).join(', ') }],
          }),
        );
      }
      plan = {
        name: wantedName || guessed.action.replace(/_/g, '-'),
        action: guessed.action,
        template: guessed.template || request,
        description: request.slice(0, 100),
      };
    }

    if (wantedName) plan.name = wantedName;
    const checked = custom.validate({
      guildId: ctx.guild.id,
      name: plan.name,
      action: plan.action,
      template: plan.template || plan.description || request,
      description: plan.description || request,
      commands: ctx.client.commands,
      maker,
    });
    if (!checked.ok) return ctx.reply(err('Could not create it', checked.reason));

    const entry = custom.create({ guildId: ctx.guild.id, spec: checked.spec, authorId: ctx.author.id });

    return ctx.reply(
      ok('Custom command ready', `\`!${entry.name}\` — ${entry.description || SAFE_LABEL(entry.action)}`, {
        emojiKey: 'max_spark',
        fields: [
          { name: 'Action', value: `${entry.action} — ${custom.SAFE_ACTIONS[entry.action]}` },
          { name: 'Template', value: cut(entry.template, 300) },
          { name: 'Planned by', value: source },
          { name: 'Try it', value: `\`!${entry.name}\`` },
        ],
        footer: `${ctx.author.tag} • destructive actions blocked by design`,
      }),
    );
  },
};

function SAFE_LABEL(action) {
  return custom.SAFE_ACTIONS[action] || action;
}
