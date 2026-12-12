'use strict';

/**
 * Custom-command builder used by `!ai` — there is no separate `makecmd` command any more.
 * The AI decides what the user wants; this module turns a request into a real stored command
 * (or a reward automation) and replies with the exact syntax to type. It never prints source code.
 */

const custom = require('./custom-commands');
const aiLib = require('./ai');
const automations = require('./automations');
const { isOwner } = require('./owners');
const { card, ok, err, warn, cut } = require('./cards');

/** Deterministic planner, used when the model is unavailable or returns junk. */
function heuristic(request) {
  const text = String(request).toLowerCase();
  if (/server\s*(info|stats)|server ki jankari/.test(text)) return { action: 'serverinfo' };
  if (/user\s*info|whois|user\s*id|id dekho|profile/.test(text)) return { action: 'userinfo' };
  if (/avatar|pfp|profile pic/.test(text)) return { action: 'avatar' };
  if (/search|web|google|khoj/.test(text)) return { action: 'search', template: request };
  if (/poll|vote|haan nahi/.test(text)) return { action: 'poll' };
  if (/ping|latency/.test(text)) return { action: 'ping' };
  if (/ai|answer|jawab|question/.test(text)) return { action: 'ai', template: request };
  if (/say|announce|message|bolo|likho|bheje/.test(text)) return { action: 'say', template: request };
  return null;
}

const SYSTEM = [
  'You turn a moderator request into ONE custom Discord command.',
  `Actions: ${Object.entries(custom.ACTIONS).map(([key, spec]) => `${key} (needs ${spec.permissions.join('+') || 'nothing'})`).join(', ')}.`,
  'Pick an action the requester actually has permission for. Destructive actions (ban/kick/purge/timeout/warn/slowmode) only when permitted.',
  'Reply with ONLY JSON: {"name":"slug","action":"...","template":"...","description":"..."}',
  'If a detail is missing (role, channel, number, target text), reply {"ask":["question"]} instead.',
  'If it cannot be done with the allowed actions, reply {"refuse":true,"reason":"..."}.',
  'name: lowercase a-z0-9_- max 20. template: the message/query/reason the command uses (4-500 chars).',
  'Long, detailed requests are normal: extract the essential behaviour into name/action/template/description.',
].join('\n');

/** "when someone renames a role, give a prize" is an automation, not a command. */
function isRewardAutomation(request) {
  const text = String(request).toLowerCase();
  return /role/.test(text) && /rename|badl/.test(text) && /prize|reward|inam|gift/.test(text);
}

function parsePlan(raw) {
  if (!raw) return null;
  const match = String(raw).match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

function safeName(plan, wantedName, request) {
  if (wantedName) return wantedName;
  if (plan?.name) return plan.name;
  const words = String(request).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((word) => word.length > 2);
  return (words.slice(0, 2).join('-') || 'custom').slice(0, 20);
}

/** Ask the model to plan the command; returns { plan } | { ask } | { refuse } | null. */
async function plan(request, wantedName) {
  if (!aiLib.configured()) return null;
  const result = await aiLib.ask({
    system: SYSTEM,
    prompt: `${request}${wantedName ? ` (name: ${wantedName})` : ''}`,
    temperature: 0.2,
    maxTokens: 400,
  });
  if (!result.ok) return null;
  return parsePlan(result.text);
}

async function build(ctx, { request: requestIn = null, name: nameIn = null } = {}) {
  const request = String(requestIn || ctx.string(0) || '').slice(0, 1500).trim();
  const wantedName = (nameIn || ctx.string(1) || '').slice(0, 20) || null;
  if (!request) return err('Kuch batao', '`!ai ek command banao jo server info de`');

  const maker = { isOwner: isOwner(ctx.author.id), permissions: ctx.member?.permissions };
  const prizeRole = await ctx.roleArg(4);
  const channel = await ctx.channelArg(5);

  // --- automation: role rename -> prize ---------------------------------------
  if (isRewardAutomation(request)) {
    if (!maker.isOwner && !ctx.member?.permissions?.has?.('ManageRoles')) {
      return err('Permission needed', 'Role rename reward banane ke liye `ManageRoles` chahiye.');
    }
    if (!prizeRole || !channel) {
      return card({
        tone: 'warn',
        emojiKey: 'max_crown',
        title: 'Do sawaal — phir bana dunga',
        body: 'Role rename hone pe prize dena hai. Batao:',
        fields: [
          { name: '1) Prize role', value: '`prize_role:@role`' },
          { name: '2) Announce channel', value: '`channel:#channel`' },
        ],
        footer: `Dobara: !ai ${cut(request, 100)} prize_role:@role channel:#channel`,
      });
    }
    const created = automations.create({
      guildId: ctx.guild.id,
      type: 'role-rename-reward',
      prizeRoleId: prizeRole.id,
      channelId: channel.id,
      createdBy: ctx.author.id,
    });
    if (!created.ok) return err('Could not create it', created.reason);
    return ok('Automation live', 'Jab koi role rename karega, usse prize milega.', {
      emojiKey: 'max_crown',
      fields: [
        { name: 'Trigger', value: 'Role renamed (audit log)' },
        { name: 'Prize', value: `${prizeRole}` },
        { name: 'Announce in', value: `${channel}` },
      ],
      footer: `${ctx.author.tag} • ManageRoles verified`,
    });
  }

  const blocked = custom.blockedReason(request);
  if (blocked) return err('Refused — destructive', blocked, { fields: [{ name: 'Allowed', value: Object.keys(custom.ACTIONS).join(', ') }] });

  let planned = await plan(request, wantedName);
  let source = planned ? 'ai' : 'heuristic';

  if (planned?.refuse) return err('Refused by the planner', cut(planned.reason || 'Not a safe custom command.', 300));
  if (Array.isArray(planned?.ask) && planned.ask.length && !planned.action) {
    return card({
      tone: 'warn',
      emojiKey: 'max_star',
      title: 'Ek detail chahiye',
      body: planned.ask.slice(0, 3).map((question, index) => `**${index + 1})** ${cut(question, 120)}`).join('\n'),
      footer: `Jawab ke saath dobara: !ai ${cut(request, 90)} <detail>`,
    });
  }

  if (!planned || !planned.action) {
    const guessed = heuristic(request);
    if (!guessed) {
      return warn('Samajh nahi aaya', 'Thoda clear likho — jaise "ek command banao jo rules channel me rules bheje".', {
        fields: [{ name: 'Allowed actions', value: Object.keys(custom.ACTIONS).join(', ') }],
      });
    }
    planned = {
      name: safeName(null, wantedName, request),
      action: guessed.action,
      template: guessed.template || request,
      description: request.slice(0, 100),
    };
    source = 'heuristic';
  }

  const checked = custom.validate({
    guildId: ctx.guild.id,
    name: safeName(planned, wantedName, request),
    action: planned.action,
    template: planned.template || planned.description || request,
    description: planned.description || request,
    commands: ctx.client.commands,
    maker,
  });
  if (!checked.ok) return err('Could not create it', checked.reason);

  const entry = custom.create({ guildId: ctx.guild.id, spec: checked.spec, authorId: ctx.author.id });

  return ok('Command ban gaya', `Type karo: \`!${entry.name}\``, {
    emojiKey: 'max_spark',
    fields: [
      { name: 'Command', value: `\`!${entry.name}\`` },
      { name: 'Karta hai', value: `${entry.action} — ${custom.ACTIONS[entry.action].label}` },
      { name: 'Template', value: cut(entry.template, 250) },
      { name: 'Planned by', value: source === 'ai' ? 'AI' : 'rules' },
    ],
    footer: `${ctx.author.tag} • destructive actions blocked by design`,
  });
}

/** list / delete wrappers so `!ai` can handle them too. */
async function listCommands(ctx) {
  const items = custom.list(ctx.guild.id);
  const autos = automations.list(ctx.guild.id);
  return card({
    tone: 'info',
    emojiKey: 'max_case',
    title: 'Custom commands',
    body: items.length
      ? items.map((entry) => `\`!${entry.name}\` → ${entry.action} — ${entry.description || 'no description'}`).join('\n')
      : 'Koi custom command nahi. `!ai ek command banao jo ...` likho.',
    fields: [
      { name: 'Automations', value: autos.length ? autos.map((entry) => `\`${entry.type}\``).join('\n') : 'none' },
      { name: 'Slots', value: `${items.length}/${custom.MAX_PER_GUILD}` },
    ],
    footer: 'Destructive actions permission ke bina nahi bante',
  });
}

const NOUN_STOPWORDS = new Set(['bana', 'banao', 'do', 'de', 'karo', 'command', 'cmd', 'new', 'create', 'make', 'delete', 'remove', 'hatao']);

async function deleteCommand(ctx, name) {
  const clean = String(name || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!clean || NOUN_STOPWORDS.has(clean) || clean.length < 2) {
    return err('Kaunsi command?', 'Naam likho — jaise `!ai command delete karo rulesay`');
  }
  const name2 = clean;
  const removed = custom.remove(ctx.guild.id, name2);
  return removed ? ok('Removed', `\`${name2}\` hata diya.`) : err('Not found', `\`${name2}\` naam ki koi custom command nahi hai.`);
}

module.exports = {
  heuristic,
  parsePlan,
  isRewardAutomation,
  plan,
  safeName,
  build,
  listCommands,
  deleteCommand,
  SYSTEM,
};
