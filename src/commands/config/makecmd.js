'use strict';

const { PermissionsBitField } = require('discord.js');
const custom = require('../../lib/custom-commands');
const aiLib = require('../../lib/ai');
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
  'You turn a moderator request into ONE safe Discord custom command.',
  `Allowed actions: ${Object.keys(custom.SAFE_ACTIONS).join(', ')}.`,
  'Never allow bans, kicks, purges, role/permission edits, lockdowns, eval, shell or webhook creation.',
  'Reply with ONLY JSON: {"name":"slug","action":"...","template":"...","description":"..."}',
  'If the request needs anything destructive or unsupported, reply {"refuse":true,"reason":"..."}.',
  'name: lowercase a-z0-9_- max 20 chars. template: the message/query the command should use (4-500 chars).',
].join('\n');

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
            { name: 'Slots', value: `${items.length}/${custom.MAX_PER_GUILD}` },
          ],
          footer: 'Destructive actions kabhi generate nahi hote',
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
