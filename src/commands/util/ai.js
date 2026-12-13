'use strict';

const db = require('../../lib/db');
const { card, ok, err, warn, cut, bar } = require('../../lib/cards');
const aiLib = require('../../lib/ai');
const searchLib = require('../../lib/search');
const threads = require('../../lib/ai-threads');
const ops = require('../../lib/ops');
const builder = require('../../lib/command-builder');
const actions = require('../../lib/actions');
const pyterm = require('../../lib/pyterm');
const toolbox = require('../../lib/toolbox');
const webdata = require('../../lib/webdata');
const repoWriter = require('../../lib/repo-writer');
const tools = require('../../lib/tools');
const verification = require('../../lib/verification');
const shellClient = require('../../lib/shell-client');
const owners = require('../../lib/owners');
const ownerMode = require('../../lib/owner-mode');

const DEFAULT_DAILY_LIMIT = 40;

function promptFromContext(ctx) {
  // Prefix commands split the free-text prompt into positional args; join all of them.
  // Slash commands provide one string option, which is also handled by rest(0).
  return (ctx.rest(0) || ctx.string(0) || '').trim();
}
const WORKSPACE_INTENTS = {
  runPython: /\b(?:run|execute|chalao?|chala)\s+(?:the\s+)?(?:python\s+script\s+)?([a-zA-Z0-9_./-]+\.py)\b/i,
  zip: /\b(?:zip|archive)\b/i,
  zipTarget: /\b(?:workspace|project|files|folder|code)\b/i,
  download: /\b(?:send|share|download|bhejo|bhej)\b[\s\S]{0,80}?([a-zA-Z0-9_./-]+\.(?:py|js|json|txt|md|html|css|zip|pdf|csv|png|jpg|webp))\b/i,
  explicitFile: /(?:create|make|banao|bana do)\s+(?:a\s+)?file\s+([a-zA-Z0-9_./-]{1,180})\s+(?:with\s+content|content)\s*[:：]\s*([\s\S]+)/i,
  delivery: /\b(send|share|download|bhejo|bhej)\b/i,
};

const history = new Map();
const historyAt = new Map();
const HISTORY_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_HISTORY_USERS = 500;

function getHistory(key) {
  const at = historyAt.get(key) || 0;
  if (!at || Date.now() - at > HISTORY_TTL_MS) {
    history.delete(key);
    historyAt.delete(key);
    return [];
  }
  return history.get(key) || [];
}

function setHistory(key, turns) {
  history.set(key, turns.slice(-12));
  historyAt.set(key, Date.now());
  while (history.size > MAX_HISTORY_USERS) {
    const oldest = history.keys().next().value;
    history.delete(oldest);
    historyAt.delete(oldest);
  }
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function dailyLimit(guildId) {
  const override = Number(db.getConfig(guildId || 'dm', 'ai.limit', 0));
  if (Number.isFinite(override) && override > 0) return Math.min(1000, override);
  const fromEnv = Number(process.env.AI_DAILY_LIMIT);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? Math.min(1000, fromEnv) : DEFAULT_DAILY_LIMIT;
}

function getUsage(guildId, userId) {
  const bucket = db.getConfig(guildId || 'dm', `ai.usage.${today()}`, {}) || {};
  return Number(bucket[userId]) || 0;
}

function bumpUsage(guildId, userId) {
  const bucket = { ...(db.getConfig(guildId || 'dm', `ai.usage.${today()}`, {}) || {}) };
  bucket[userId] = (Number(bucket[userId]) || 0) + 1;
  db.setConfig(guildId || 'dm', `ai.usage.${today()}`, bucket);
  return bucket[userId];
}

/** One entry point: `!ai <anything>`. Behaviour is inferred from the text. */
function wantsWeb(text) {
  return /^(search|google|web)\b|search karo|google karo|latest|aaj ka|news|kitna (hai|chal)|price/i.test(String(text));
}

function wantsStatus(text) {
  return /^(status|health|kaise ho)$/i.test(String(text).trim());
}

function wantsLimit(text) {
  return /^limit\b/i.test(String(text).trim());
}

/** Fast path: obvious build/list/delete requests skip the classifier round-trip. */
function quickIntent(text) {
  const t = String(text || '').toLowerCase();
  const informational = /^(?:how (?:do|can|to)|what (?:is|are|does)|why|explain|tell me how|can you explain)\b/.test(t);
  if (/github|repo/.test(t) && /(file|code|script).*(banao|bana|create|likho|push|likh)|(banao|likho|push).*(file|code|script)/.test(t)) return { intent: 'repo' };
  if (/\b(workspace|cloud files|my workspace|node version|python version|git status|syntax check)\b/.test(t)) return { intent: 'chat' };
  if (/^(calc|hash|b64|json|uuid|rand|stats)\b/.test(t) || /\bterminal\b|run command/.test(t)) return { intent: 'terminal' };
  if (!informational && /channel|role|slowmode|nickname/.test(t) && ACTION_VERBS.test(t)) return { intent: 'act' };
  if (!informational && /(bhej|bhejo|send|post)\b/.test(t) && /channel|me\b/.test(t)) return { intent: 'act' };
  if (/^list\b|kitni command|commands? (list|dikhao)|custom commands? dikhao/.test(t)) return { intent: 'list' };
  if (/delete.*command|command.*delete|hata do.*command/.test(t)) return { intent: 'delete' };
  if (/(command|cmd)\b.{0,25}\b(banao|bana|bana do|create|make|likho)|^banao\b|aisa command|ek command (jo|banao)|code likh/.test(t)) return { intent: 'build' };
  return null;
}

const CLASSIFIER = [
  'Classify a Discord message for a moderation bot.',
  'Reply with ONLY JSON: {"intent":"chat|search|build|list|delete|act|terminal|repo","name":"optional-command-name"}',
  'search = needs fresh/live web info (news, prices, latest versions, anything that may have changed).',
  'terminal = wants a quick calc/hash/base64/json/uuid/random/text-stats result. repo = wants a file written to the GitHub repo.',
  'build = the user wants a new custom command created (e.g. "make a command that posts rules").',
  'act = the user wants a real Discord action now (create/delete a channel, create/rename a role, slowmode, nickname, send a message).',
  'list = wants to see existing custom commands. delete = wants one removed. chat = everything else.',
].join(' ');

/**
 * Every tool MAX AI has — single source of truth for the system prompt AND `!ai tools`.
 * Tools run when the user asks plainly (`!ai <kaam>`); the model only explains them.
 */
const TOOLS = [
  {
    key: 'discord',
    title: 'Discord actions',
    count: Object.keys(actions.ACTIONS).length,
    list: Object.keys(actions.ACTIONS).join(', '),
    who: 'Manage Channels/Roles/Messages/Nicknames (jo action ho) + role position check',
    use: ['`!ai create a channel #rules`', '`!ai role banao Moderator`', '`!ai slowmode 30`', '`!ai channel #temp delete karo confirm`'],
  },
  {
    key: 'channel-chat',
    title: 'Channel conversation',
    count: 1,
    list: 'opt-in live conversation for normal messages in the current channel',
    who: 'Manage Server to enable/disable; replies are rate-limited',
    use: ['`!ai channel chat on`', '`!ai channel chat off`', '`!ai channel chat status`'],
  },
  {
    key: 'builder',
    title: 'Command builder',
    count: 1,
    list: 'build, list, delete (+ role-rename prize automation)',
    who: 'Manage Server; pehle permission check, phir plan, phir ban jaata hai',
    use: ['`!ai ek command banao jo rules channel me rules bheje`', '`!ai custom commands dikhao`', '`!ai command delete karo rulesay`'],
  },
  {
    key: 'search',
    title: 'Web search',
    count: 1,
    list: 'live search, sources [1] [2] ke saath',
    who: 'sab',
    use: ['`!ai search karo discord automod best practices`', '`!ai latest discord.js version kya hai`'],
  },
  {
    key: 'state',
    title: 'Bot state (read-only)',
    count: 7,
    list: 'diagnostics, guild info, roles, channels, cases, emojis, member info',
    who: 'sab (sirf dekh sakta hai)',
    use: ['`!ai bot ka diagnostic do`', '`!ai kitne members hain`', '`!ai last 5 cases batao`'],
  },
  {
    key: 'net',
    title: 'Net tools (read-only)',
    count: 3,
    list: 'https fetch, DNS lookup, GitHub repo info',
    who: 'owner / Manage Server; https only, private addresses blocked',
    use: ['`!ai fetch https://discord.js.org`', '`!ai dns resolve karo discord.com`', '`!ai github repo owner/name`'],
  },
  {
    key: 'verification',
    title: 'Verification tool',
    count: 1,
    list: 'website, API, DNS and public GitHub repository checks with evidence',
    who: 'sab (read-only public checks)',
    use: ['`!ai verify website https://example.com`', '`!ai verify api https://example.com/health`'],
  },
  {
    key: 'workspace',
    title: 'Per-user cloud workspace',
    count: 10,
    list: 'workspace list/read/write/mkdir/delete, restricted Python script execution, ZIP creation, Discord file delivery and syntax checks',
    who: 'sab; har Discord user ka alag workspace',
    use: ['`!ai workspace files dikhao`', '`!ai workspace me src/app.js banao`', '`!ai install python package requests`', '`!ai run workspace/main.py`', '`!ai make a zip of my project and send it`'],
  },
  {
    key: 'live',
    title: 'Live data (free public APIs)',
    count: webdata.SOURCE_NAMES.length,
    list: webdata.SOURCE_NAMES.join(', '),
    who: 'sab; fixed public sources, read-only, no key (LIVE_DATA=off band karta hai)',
    use: ['`!ai Kolkata ka mausam kaisa hai`', '`!ai 100 usd to inr`', '`!ai live wikipedia Birbhum`', '`!ai live hacker_news top 5`', '`!ai live arxiv attention is all you need`'],
  },
  {
    key: 'toolbox',
    title: 'Toolbox',
    count: toolbox.count,
    list: toolbox.CATEGORIES.map((category) => `${category.name} ${category.count}`).join(', '),
    who: 'sab; exact pure utilities, no network/shell',
    use: ['`!ai slugify Hello World Bot`', '`!ai emi_calculator 500000 9 60`', '`!ai snowflake_decode 175928847299117063`', '`!ai timezone_convert 2026-12-13 18:00 Asia/Kolkata UTC`', '`!ai tools toolbox`'],
  },
  {
    key: 'terminal',
    title: 'Sandbox terminal',
    count: pyterm.COMMANDS.length,
    list: pyterm.COMMANDS.join(', '),
    who: 'sab; sirf pure functions, shell nahi',
    use: ['`!ai calc 2+2*10`', '`!ai hash hello`', '`!ai uuid`'],
  },
  {
    key: 'repo',
    title: 'GitHub file write',
    count: 1,
    list: repoWriter.ALLOWED_PREFIXES.join(' '),
    who: 'sirf bot owner; GITHUB_TOKEN chahiye',
    use: ['`!ai github pe file banao sandbox/demo.py jo print(1) kare`'],
  },
];
// Words that are also normal English: only run these as tools when the user says `!ai tool <name> ...`.
const TOOLBOX_PLAIN_WORDS = new Set(['upper', 'lower', 'percentage']);
const TOOL_TOTAL = TOOLS.reduce((sum, tool) => sum + tool.count, 0);

const CAPABILITIES = [
  `Tum MAX ho — ek Discord bot jiske paas ${TOOL_TOTAL} asli tools hain, sirf text nahi.`,
  'Tools ko seedhe natural language ya `!ai <kaam>` se use karne ka tareeqa samjhao. Channel chat ko `!ai channel chat on/off/status` se current channel me configure kiya ja sakta hai.',
  ...TOOLS.map((tool) => `- ${tool.title} (${tool.count}): ${tool.list}. Kaun: ${tool.who}. Example: ${tool.use.join(' | ')}`),
  'Extra: `!ai tools` (ye list), `!ai status`, `!ai reset`, `!ai limit 200`, `!ai channel chat on/off/status`.',
  'Groq function calling is active for diagnostics, server overview, channel/role/case lists, web search, evidence-based website/API/DNS/GitHub verification, the safe sandbox and limited Discord actions. Use a tool when real data or an action is needed, wait for its result, then explain what actually happened.',
  'Live data: use live_data (weather, wikipedia, currency, hacker_news, arxiv, geocode) for current weather/forecast, Wikipedia facts, exchange rates, Hacker News, arXiv papers and address-to-coordinates. These read free public APIs; always name the source, and if a lookup fails say so instead of inventing numbers. Users can also type !ai live weather Kolkata.',
  'Toolbox: ' + toolbox.count + ' exact utility tools (text, encode, math, convert, date, dev, discord, fun) via toolbox_run. Use them for ANY calculation, unit/base/date/timezone conversion, hash/encoding, text transform, password/dice or Discord snowflake/permission/timestamp question instead of working it out in your head. Users can also type them directly (!ai slugify Hello World) and see everything with !ai tools toolbox.',
  'Verification tool: use verify_result for public website/API/DNS/GitHub checks. Report PASS, FAIL or UNVERIFIED with evidence. A passing availability check is not a security audit.',
  'Workspace tools: every request is scoped to the requesting Discord user ID. Use workspace_list/read/write/mkdir/delete, workspace_command, workspace_run_python, workspace_zip and workspace_download. To create and run a Python script, write the .py file first, run it with workspace_run_python, then report the real output and exit code. The runner is deliberately restricted: standard-library allowlist only, no filesystem/network/subprocess/environment access, 5-second wall limit and 128 MB address-space limit. To deliver an artifact, create it in the workspace and call workspace_download; for ZIP requests call workspace_zip then workspace_download. ZIP/file delivery is limited to files in that user workspace and 5 MB. Third-party package installation is disabled in the restricted Python runner; use its audited standard-library modules. Never access outside the requesting user workspace or claim an operation succeeded without its result.',
  'Discord actions include channel/role create, rename, add/remove, slowmode, say and nickname. Caller, bot and target-channel permissions are checked. Destructive actions require the actual user message to contain explicit confirmation; never infer confirmation from tool arguments.',
  'Permission na ho to saaf batao kaunsa chahiye. Kabhi mat bolo ki tool chala diya jab tak uska result message me na ho.',
  'Real Shell/terminal nahi hai — woh security ke liye jaanbujh kar nahi diya (token chori ka khatra). channel create, role, slowmode jaise kaam ke liye upar wale tools hain.',
  '"main text AI hu" kabhi mat bolo.',
].join('\n');

function wantsTools(text) {
  return /^(?:tools?|tools?\s+(?:list|dekh(?:o)?|dikha(?:o)?|check(?:\s+kar(?:na)?)?|show|bata(?:o)?|available)|show\s+available\s+tools|list\s+all\s+tools|my tools|kya kar sakta hai|kya kya kar sakta hai)\??$/i.test(String(text).trim());
}

const ACTION_VERBS = /\b(banao|bana\s*do|bana\s*de|create|make|add|rename|badlo|badal|delete|hatao?|remove|slowmode|nickname|bhej|bhejo|send|post|karo)\b/i;

const DELETE_VERB = /\b(delete|remove|hatao?|mita|band karo)\b/i;
const STOPWORDS = new Set(['bana', 'banao', 'banaao', 'bana', 'do', 'de', 'dedo', 'karo', 'karde', 'command', 'cmd', 'new', 'create', 'make', 'kar', 'de', 'dena']);

/** Let the model decide what the user means; fall back to rules when it is unavailable. */
async function classify(text) {
  const quick = quickIntent(text);
  if (quick) return quick;
  if (!aiLib.configured()) return { intent: 'chat' };
  const result = await aiLib.ask({ system: CLASSIFIER, prompt: String(text).slice(0, aiLib.MAX_PROMPT || 10000), temperature: 0, maxTokens: 120 });
  if (result.ok) {
    const match = result.text.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]);
        if (['chat', 'search', 'build', 'list', 'delete', 'act', 'terminal', 'repo'].includes(parsed.intent)) return parsed;
      } catch {
        /* fall through */
      }
    }
  }
  return { intent: 'chat' };
}

/** Deterministic action parser: works with no AI at all. */
function fallbackAction(text) {
  const raw = String(text || '');
  const t = raw.toLowerCase();
  const quotedValues = [...raw.matchAll(/["'`]#?([\w\s-]{2,40})["'`]/g)].map((match) => match[1].trim());
  const userMention = raw.match(/<@!?(\d{17,20})>/)?.[0] || null;
  const roleMention = raw.match(/<@&(\d{17,20})>/)?.[0] || null;
  const hash = raw.match(/#([\w-]{2,40})/)?.[1];
  const channelName = raw.match(/(?:create|make|banao|bana)\s+(?:a\s+)?channel\s+(?:named\s+)?["']?([\w-]{2,60})/i)?.[1]
    || raw.match(/channel\s+(?:banao|bana|create|make)\s+["']?([\w-]{2,60})/i)?.[1];
  const roleName = raw.match(/(?:create|make|banao|bana)\s+(?:a\s+)?role\s+(?:named\s+)?["']?([\w -]{2,60})/i)?.[1]
    || raw.match(/role\s+(?:banao|bana|create|make)\s+["']?([\w -]{2,60})/i)?.[1];
  const name = (quotedValues[0] || hash || '').trim();

  if (/channel/.test(t)) {
    if (/(delete|hatao|remove)/.test(t)) return { action: 'channel_delete', params: { name, confirm: /confirm/.test(t) } };
    if (/(banao|bana|create|make)/.test(t)) return { action: 'channel_create', params: { name: name || channelName || 'new-channel', type: /voice|vc/.test(t) ? 'voice' : 'text' } };
  }
  if (/role/.test(t)) {
    if (/(rename|naam badl|badlo)/.test(t)) {
      const role = roleMention || (quotedValues.length >= 2 ? quotedValues[0] : null);
      const newName = quotedValues.length >= 2 ? quotedValues[1] : null;
      if (role && newName) return { action: 'role_rename', params: { role, name: newName } };
      return null;
    }
    if (/(banao|bana|create|make)/.test(t)) return { action: 'role_create', params: { name: name || roleName || 'new-role' } };
    if (/(add|de do|de|give)/.test(t) || /(remove|hatao|le lo)/.test(t)) {
      const quotedUser = quotedValues.length >= 2 ? quotedValues[0] : null;
      const quotedRole = quotedValues.length >= 2 ? quotedValues[1] : quotedValues[0] || null;
      const user = userMention || quotedUser || (roleMention ? quotedUser : null);
      const role = roleMention || quotedRole;
      if (!user || !role) return null; // Let the AI planner resolve ambiguous names.
      return { action: /(remove|hatao|le lo)/.test(t) ? 'role_remove' : 'role_add', params: { user, role, confirm: /confirm/.test(t) } };
    }
  }
  if (/slowmode/.test(t)) {
    const seconds = Number((raw.match(/(\d{1,5})\s*(s|sec|secs|second|m|min)?/i) || [])[1]);
    const unit = /m|min/i.test((raw.match(/(\d{1,5})\s*(m|min)/i) || [])[0] || '') ? 60 : 1;
    return { action: 'slowmode', params: { seconds: (seconds || 10) * unit } };
  }
  if (/nickname/.test(t)) {
    const newName = quotedValues.at(-1);
    if (userMention && newName) return { action: 'nickname', params: { user: userMention, name: newName } };
    return null;
  }
  if (/(bhej|bhejo|send|post)/.test(t)) {
    const parts = raw.split(/[:：]/);
    const text2 = (parts.length > 1 ? parts.slice(1).join(':') : raw.replace(/^.*?\b(bhej\w*|send|post)\b\s*/i, '')).trim();
    return { action: 'say', params: { text: text2.slice(0, 500) } };
  }
  return null;
}

const ACTION_SYSTEM = [
  'Turn the request into ONE Discord action.',
  `Allowed actions and params: ${Object.entries(actions.ACTIONS).map(([key, spec]) => `${key}(${spec.params.join(', ')})`).join('; ')}.`,
  'Reply with ONLY JSON: {"action":"channel_create","params":{"name":"rules","type":"text"}}',
  'If the request needs something destructive, include "confirm":true only when the user said confirm.',
  'If it is not an action, reply {"action":null}.',
].join(' ');

async function planAction(text) {
  const quick = fallbackAction(text);
  if (quick) return quick;
  if (!aiLib.configured()) return null;
  const result = await aiLib.ask({ system: ACTION_SYSTEM, prompt: String(text).slice(0, aiLib.MAX_PROMPT || 10000), temperature: 0, maxTokens: 200 });
  if (!result.ok) return null;
  const match = result.text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]);
    return parsed?.action ? { action: parsed.action, params: parsed.params || {} } : null;
  } catch {
    return null;
  }
}

/** "make me a command" / "code likho" → actually build it, don't dump code. */
function wantsCommand(text) {
  const t = String(text || '').toLowerCase();
  return /(command|cmd)\b.{0,20}\b(banao|bana|bana do|create|make|likho)|^banao\b|aisa command|ek command (jo|banao)|code likh/.test(t);
}

function wantsReset(text) {
  return /^(reset|clear|bhool jao)$/i.test(String(text).trim());
}

// These are real callable Groq/OpenAI-compatible function tools. The model proposes;
// this process validates, permission-checks and executes every operation locally.
const AI_FUNCTION_TOOLS = [
  { type: 'function', function: { name: 'get_bot_diagnostics', description: 'Read MAX bot health, runtime and configured feature status. Never returns secret values.', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'get_server_overview', description: 'Read basic information about the current Discord server.', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'list_channels', description: 'List channels in the current Discord server.', parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 25 } }, additionalProperties: false } } },
  { type: 'function', function: { name: 'list_roles', description: 'List roles in the current Discord server.', parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 25 } }, additionalProperties: false } } },
  { type: 'function', function: { name: 'get_recent_mod_cases', description: 'Read recent moderation case records from the current server.', parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } }, additionalProperties: false } } },
  { type: 'function', function: { name: 'read_recent_channel_messages', description: 'Read up to 20 recent messages from the current channel only, so you can understand the public conversation. Never read other channels or private DMs.', parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } }, additionalProperties: false } } },
  { type: 'function', function: { name: 'get_member_info', description: 'Read basic public profile and role information for a member in this server. Use a Discord user ID; omit it to inspect the requesting member.', parameters: { type: 'object', properties: { user_id: { type: 'string', minLength: 17, maxLength: 20 } }, additionalProperties: false } } },
  { type: 'function', function: { name: 'list_server_emojis', description: 'List the server emoji names and MAX uploaded emoji count.', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'fetch_public_url', description: 'Fetch and summarize a public HTTPS webpage. Read-only; private, local and metadata addresses are blocked. Available only to server managers or the bot owner.', parameters: { type: 'object', properties: { url: { type: 'string', minLength: 8, maxLength: 500 } }, required: ['url'], additionalProperties: false } } },
  { type: 'function', function: { name: 'lookup_dns', description: 'Resolve public DNS A/AAAA records for a hostname. Does not scan ports. Available only to server managers or the bot owner.', parameters: { type: 'object', properties: { host: { type: 'string', minLength: 3, maxLength: 253 } }, required: ['host'], additionalProperties: false } } },
  { type: 'function', function: { name: 'github_repo', description: 'Read public GitHub repository metadata such as stars, language and default branch. Read-only. Available only to server managers or the bot owner.', parameters: { type: 'object', properties: { repository: { type: 'string', minLength: 3, maxLength: 200 } }, required: ['repository'], additionalProperties: false } } },
  { type: 'function', function: { name: 'verify_result', description: 'Verify a public website, JSON API, DNS hostname or public GitHub repository. Returns PASS, FAIL or UNVERIFIED with actual evidence. Read-only; never claims a security audit.', parameters: { type: 'object', properties: { type: { type: 'string', enum: ['website', 'api', 'dns', 'github'] }, target: { type: 'string', minLength: 3, maxLength: 500 }, expected_text: { type: 'string', maxLength: 200 }, expected_status: { type: 'integer', minimum: 100, maximum: 599 } }, required: ['type', 'target'], additionalProperties: false } } },
  { type: 'function', function: { name: 'workspace_command', description: 'Run a fixed allowlisted command in the requesting Discord user\'s private workspace. Includes versions, git status, syntax checks, allowlisted package installation, and run-python for a restricted Python script. No unrestricted shell.', parameters: { type: 'object', properties: { command: { type: 'string', enum: ['help', 'pwd', 'ls', 'python-version', 'node-version', 'npm-version', 'pip-version', 'git-version', 'curl-version', 'bash-version', 'git-init', 'git-status', 'syntax-check', 'run-python'] }, path: { type: 'string', maxLength: 300 }, language: { type: 'string', enum: ['python', 'javascript'] }, file: { type: 'string', maxLength: 300 } }, required: ['command'], additionalProperties: false } } },
  { type: 'function', function: { name: 'workspace_list', description: 'List files and folders in the requesting Discord user\'s private workspace.', parameters: { type: 'object', properties: { path: { type: 'string', maxLength: 300 } }, additionalProperties: false } } },
  { type: 'function', function: { name: 'workspace_read', description: 'Read a text file from the requesting Discord user\'s private workspace only.', parameters: { type: 'object', properties: { path: { type: 'string', minLength: 1, maxLength: 300 } }, required: ['path'], additionalProperties: false } } },
  { type: 'function', function: { name: 'workspace_write', description: 'Create or update a text file in the requesting Discord user\'s private workspace only. Never writes outside it.', parameters: { type: 'object', properties: { path: { type: 'string', minLength: 1, maxLength: 300 }, content: { type: 'string', maxLength: 20000 } }, required: ['path', 'content'], additionalProperties: false } } },
  { type: 'function', function: { name: 'workspace_mkdir', description: 'Create a directory inside the requesting Discord user\'s private workspace only.', parameters: { type: 'object', properties: { path: { type: 'string', minLength: 1, maxLength: 300 } }, required: ['path'], additionalProperties: false } } },
  { type: 'function', function: { name: 'workspace_delete', description: 'Delete one regular file from the requesting Discord user private workspace. Requires explicit user confirmation.', parameters: { type: 'object', properties: { path: { type: 'string', minLength: 1, maxLength: 300 }, confirm: { type: 'boolean' } }, required: ['path', 'confirm'], additionalProperties: false } } },
  { type: 'function', function: { name: 'workspace_run_python', description: 'Run a Python script already saved in the requesting user private workspace. Restricted computation sandbox: no filesystem, network, subprocess, environment or unrestricted imports. Use workspace_write first if the script needs to be created.', parameters: { type: 'object', properties: { file: { type: 'string', minLength: 1, maxLength: 300 } }, required: ['file'], additionalProperties: false } } },
  { type: 'function', function: { name: 'workspace_zip', description: 'Create a ZIP archive from selected files/folders in the requesting user private workspace. After creating it, call workspace_download to send the ZIP as a Discord attachment.', parameters: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string', maxLength: 300 }, maxItems: 20 }, name: { type: 'string', maxLength: 100 } }, additionalProperties: false } } },
  { type: 'function', function: { name: 'workspace_download', description: 'Send a file from the requesting user private workspace as a Discord attachment in the current channel. Use this after creating a file or ZIP when the user asks to receive/download it.', parameters: { type: 'object', properties: { path: { type: 'string', minLength: 1, maxLength: 300 } }, required: ['path'], additionalProperties: false } } },
  { type: 'function', function: { name: 'owner_github_read', description: 'OWNER MODE ONLY: read a text file from the configured GitHub repository. Never read secrets, credentials, owner-auth files or CI workflows.', parameters: { type: 'object', properties: { path: { type: 'string', minLength: 1, maxLength: 160 } }, required: ['path'], additionalProperties: false } } },
  { type: 'function', function: { name: 'owner_github_write', description: 'OWNER MODE ONLY: create or update a file in approved sandbox/docs/notes/snippets/src paths in the configured GitHub repository. Owner-auth and CI policy files are protected. Never include secrets.', parameters: { type: 'object', properties: { path: { type: 'string', minLength: 1, maxLength: 160 }, content: { type: 'string', minLength: 1, maxLength: 200000 }, message: { type: 'string', maxLength: 200 } }, required: ['path', 'content'], additionalProperties: false } } },
  { type: 'function', function: { name: 'search_web', description: 'Search the web for current information. Returns real search results when a provider is configured.', parameters: { type: 'object', properties: { query: { type: 'string', minLength: 2, maxLength: 300 } }, required: ['query'], additionalProperties: false } } },
  { type: 'function', function: { name: 'sandbox_command', description: 'Run one of MAX’s safe allowlisted sandbox utilities only: calc, hash, b64, json, uuid, rand, stats or help. This is not a shell.', parameters: { type: 'object', properties: { command: { type: 'string', minLength: 1, maxLength: 300 } }, required: ['command'], additionalProperties: false } } },
  { type: 'function', function: { name: 'discord_action', description: 'Perform one allowlisted Discord action. Caller, bot and target-channel permissions are checked. channel_delete and role_remove require the actual user message to explicitly say confirm; tool arguments alone cannot authorize destructive actions.', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['channel_create', 'channel_delete', 'role_create', 'role_rename', 'role_add', 'role_remove', 'slowmode', 'say', 'nickname'] }, name: { type: 'string', maxLength: 90 }, type: { type: 'string', enum: ['text', 'voice'] }, seconds: { type: 'integer', minimum: 0, maximum: 21600 }, text: { type: 'string', maxLength: 1500 }, channel: { type: 'string', maxLength: 100 }, user: { type: 'string', maxLength: 100 }, role: { type: 'string', maxLength: 100 }, confirm: { type: 'boolean' } }, required: ['action'], additionalProperties: false } } },
  { type: 'function', function: { name: 'toolbox_run', description: `Run one of MAX's ${toolbox.count} exact utility tools (pure functions, no network or shell). Use it instead of guessing for math, unit/base/date/timezone conversion, text transforms, encodings, hashes, Discord IDs/permissions/timestamps, passwords and dice. Pass the tool name and the raw input text. Categories: ${toolbox.CATEGORIES.map((category) => `${category.name}(${category.count})`).join(', ')}. If unsure about a tool's input format, call toolbox_list first.`, parameters: { type: 'object', properties: { name: { type: 'string', enum: toolbox.names() }, input: { type: 'string', maxLength: toolbox.MAX_INPUT } }, required: ['name'], additionalProperties: false } } },
  { type: 'function', function: { name: 'live_data', description: 'Read LIVE public data from fixed free APIs (read-only, no key). source=weather: current weather + 3-day forecast for a place. wikipedia: short summary of a topic. currency: exchange rate/conversion, query like "100 usd inr". hacker_news: top/new/best stories, query like "top 5". arxiv: research paper search. geocode: address/place to latitude+longitude. Use this instead of guessing for anything live; name the source in your answer; if it fails, say so, never invent numbers.', parameters: { type: 'object', properties: { source: { type: 'string', enum: webdata.SOURCE_NAMES }, query: { type: 'string', minLength: 1, maxLength: webdata.MAX_QUERY } }, required: ['source', 'query'], additionalProperties: false } } },
  { type: 'function', function: { name: 'toolbox_list', description: 'List toolbox tools. Without a category: every tool name grouped by category. With a category: each tool with its usage format.', parameters: { type: 'object', properties: { category: { type: 'string', maxLength: 24, description: 'Optional exact category: text, encode, math, convert, date, dev, discord, fun. Omit it to list all categories.' } }, additionalProperties: false } } },
];

function userExplicitlyConfirmed(text) {
  const value = String(text || '').trim();
  if (/\b(?:don['’]?t|dont|do not|without|no)\b.{0,24}\bconfirm\b|\bconfirm\b.{0,24}\b(?:not|isn['’]?t|isnt|is not|unnecessary)\b/i.test(value)) return false;
  return /\bconfirm\b/i.test(value) && /\b(?:delete|remove|erase|revoke)\b/i.test(value);
}

function externalToolsAllowed(ctx) {
  const permissions = ctx.memberPermissions || ctx.member?.permissions;
  return owners.isOwner(ctx.author?.id) || Boolean(permissions?.has?.('ManageGuild'));
}

async function runAiTool(name, args, ctx) {
  const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  switch (name) {
    case 'get_bot_diagnostics':
      return { ok: true, data: ops.diagnostics(ctx.client) };
    case 'get_server_overview':
      return ctx.guild ? { ok: true, data: ops.guildInfo(ctx.guild) } : { ok: false, error: 'This request is not inside a server.' };
    case 'list_channels':
      return ctx.guild ? { ok: true, data: ops.channels(ctx.guild, Math.max(1, Math.min(25, Number(input.limit) || 20))) } : { ok: false, error: 'This request is not inside a server.' };
    case 'list_roles':
      return ctx.guild ? { ok: true, data: ops.roles(ctx.guild, Math.max(1, Math.min(25, Number(input.limit) || 20))) } : { ok: false, error: 'This request is not inside a server.' };
    case 'get_recent_mod_cases':
      if (!ctx.guild) return { ok: false, error: 'This request is not inside a server.' };
      if (!externalToolsAllowed(ctx)) return { ok: false, error: 'Moderation case history is limited to server managers or the bot owner.' };
      return { ok: true, data: ops.cases(ctx.guild, Math.max(1, Math.min(20, Number(input.limit) || 5))) };
    case 'read_recent_channel_messages': {
      if (!ctx.guild) return { ok: false, error: 'Recent message reading is available only in the current server channel, not in DMs.' };
      if (!ctx.channel?.messages?.fetch) return { ok: false, error: 'The current channel cannot provide message history.' };
      const me = ctx.guild?.members?.me || (ctx.guild?.members?.fetchMe ? await ctx.guild.members.fetchMe().catch(() => null) : null);
      const channelPermissions = me ? ctx.channel.permissionsFor?.(me) : null;
      if (channelPermissions && (!channelPermissions.has('ViewChannel') || !channelPermissions.has('ReadMessageHistory'))) {
        return { ok: false, error: 'MAX needs ViewChannel and ReadMessageHistory in this channel.' };
      }
      try {
        const fetched = await ctx.channel.messages.fetch({ limit: Math.max(1, Math.min(20, Number(input.limit) || 10)) });
        const messages = [...fetched.values()].reverse().map((message) => ({
          author: String(message.author?.username || message.author?.tag || 'Member').slice(0, 80),
          content: String(message.content || '').slice(0, 600),
          timestamp: message.createdAt?.toISOString?.() || null,
        }));
        return { ok: true, channel: ctx.channel.name || ctx.channel.id, messages };
      } catch (error) {
        return { ok: false, error: `Could not read channel history: ${String(error?.message || error).slice(0, 180)}` };
      }
    }
    case 'get_member_info': {
      if (!ctx.guild) return { ok: false, error: 'Member lookup requires a server.' };
      const id = String(input.user_id || ctx.author?.id || '').trim();
      if (!/^\d{17,20}$/.test(id)) return { ok: false, error: 'Provide a valid Discord user ID.' };
      const member = await ctx.guild.members.fetch(id).catch(() => null);
      if (!member) return { ok: false, error: 'That member was not found in this server.' };
      return { ok: true, data: ops.memberInfo(ctx.client, ctx.guild, id) };
    }
    case 'list_server_emojis':
      return ctx.guild ? { ok: true, data: ops.run('emojis', { client: ctx.client, guild: ctx.guild }) } : { ok: false, error: 'This request is not inside a server.' };
    case 'fetch_public_url': {
      if (!externalToolsAllowed(ctx)) return { ok: false, error: 'Public URL fetch is limited to server managers or the bot owner.' };
      const result = await tools.httpGet(String(input.url || '').trim());
      return result.ok
        ? { ok: true, status: result.status, url: result.url, contentType: result.contentType, truncated: Boolean(result.truncated), text: String(result.text || '').slice(0, 3500) }
        : { ok: false, error: result.reason || 'Public URL fetch failed.' };
    }
    case 'lookup_dns': {
      if (!externalToolsAllowed(ctx)) return { ok: false, error: 'DNS lookup is limited to server managers or the bot owner.' };
      const result = await tools.dnsLookup(String(input.host || '').trim());
      if (!result.ok) return { ok: false, error: result.reason || 'DNS lookup failed.' };
      if (result.addresses.some((address) => tools.isPrivateAddress(address))) return { ok: false, error: 'Private or special-use DNS results are blocked.' };
      return { ok: true, host: result.host, addresses: result.addresses };
    }
    case 'github_repo': {
      if (!externalToolsAllowed(ctx)) return { ok: false, error: 'GitHub lookup is limited to server managers or the bot owner.' };
      const result = await tools.githubRepo(String(input.repository || '').trim());
      return result.ok ? { ok: true, repository: result } : { ok: false, error: result.reason || 'GitHub lookup failed.' };
    }
    case 'verify_result': {
      const result = await verification.verifyTarget({
        type: input.type,
        target: input.target,
        expectedText: input.expected_text,
        expectedStatus: input.expected_status,
      });
      return result;
    }
    case 'workspace_command':
      return shellClient.command(ctx.author?.id, input.command, input);
    case 'workspace_list':
      return shellClient.list(ctx.author?.id, input.path || '.');
    case 'workspace_read':
      return shellClient.read(ctx.author?.id, input.path);
    case 'workspace_write':
      return shellClient.write(ctx.author?.id, input.path, input.content);
    case 'workspace_mkdir':
      return shellClient.mkdir(ctx.author?.id, input.path);
    case 'workspace_delete':
      if (input.confirm !== true || !userExplicitlyConfirmed(ctx.userPrompt)) return { ok: false, error: 'Confirmation required: the original user request must explicitly confirm deletion of this workspace file.' };
      return shellClient.remove(ctx.author?.id, input.path);
    case 'workspace_run_python':
      return shellClient.command(ctx.author?.id, 'run-python', { file: input.file });
    case 'workspace_zip':
      return shellClient.zip(ctx.author?.id, input.paths || [], input.name || 'workspace.zip');
    case 'workspace_download':
      return deliverWorkspaceFile(ctx, input.path);
    case 'owner_github_read': {
      if (!owners.isOwner(ctx.author?.id) || !ownerMode.isActive(ctx.author?.id)) return { ok: false, error: 'Owner Mode is not active for this account.' };
      return repoWriter.readFile({ path: input.path });
    }
    case 'owner_github_write': {
      if (!owners.isOwner(ctx.author?.id) || !ownerMode.isActive(ctx.author?.id)) return { ok: false, error: 'Owner Mode is not active for this account.' };
      return repoWriter.writeFile({ path: input.path, content: input.content, message: input.message || 'chore: update via MAX Owner Mode' });
    }
    case 'search_web': {
      const query = String(input.query || '').trim().slice(0, 300);
      if (!query) return { ok: false, error: 'A search query is required.' };
      if (!searchLib.provider()) return { ok: false, error: 'Web search is not configured on this host.' };
      const found = await searchLib.search(query, { limit: 5 });
      return found.ok
        ? { ok: true, results: found.results.slice(0, 5).map((item) => ({ title: item.title, url: item.url, snippet: item.snippet })) }
        : { ok: false, error: searchLib.explain(found) };
    }
    case 'live_data': {
      const result = await webdata.lookup(String(input.source || ''), String(input.query || ''), { userId: ctx.author?.id });
      return result.ok ? { ok: true, source: result.source, text: result.text } : { ok: false, error: result.error, usage: result.usage };
    }
    case 'toolbox_run': {
      const result = toolbox.run(String(input.name || ''), String(input.input ?? ''));
      return result.ok ? { ok: true, tool: result.tool, output: result.output } : { ok: false, error: result.error, usage: result.usage };
    }
    case 'toolbox_list': {
      const requested = String(input.category || '').trim().toLowerCase();
      const category = toolbox.isCategory(requested) ? requested : '';
      if (requested && !category) {
        return { ok: true, categories: toolbox.CATEGORIES, note: 'Unknown category was ignored; use one of the exact category names or omit category.', tools: toolbox.describe('toolbox') };
      }
      return category
        ? { ok: true, category, tools: toolbox.list(category).map((tool) => ({ name: tool.name, usage: tool.usage, description: tool.description })) }
        : { ok: true, categories: toolbox.CATEGORIES, tools: toolbox.describe('toolbox') };
    }
    case 'sandbox_command': {
      const command = String(input.command || '').trim().slice(0, 300);
      if (!command) return { ok: false, error: 'A sandbox command is required.' };
      const result = await pyterm.run(command);
      return result.ok ? { ok: true, output: result.output, via: result.via } : { ok: false, error: result.message || result.reason || 'Sandbox refused the command.' };
    }
    case 'discord_action': {
      const action = String(input.action || '');
      if (!Object.prototype.hasOwnProperty.call(actions.ACTIONS, action)) return { ok: false, error: 'That Discord action is not in the action registry.' };
      if (!ctx.guild) return { ok: false, error: 'Discord actions require a server.' };
      const userConfirmed = userExplicitlyConfirmed(ctx.userPrompt);
      const params = {
        name: String(input.name || '').slice(0, 90),
        type: input.type === 'voice' ? 'voice' : 'text',
        seconds: Math.max(0, Math.min(21600, Number(input.seconds) || 0)),
        text: String(input.text || '').slice(0, 1500),
        channel: String(input.channel || '').slice(0, 100),
        user: String(input.user || '').slice(0, 100),
        role: String(input.role || '').slice(0, 100),
      };
      const actionCtx = { ...ctx, explicitConfirmation: input.confirm === true && userConfirmed };
      const result = await actions.run(action, params, actionCtx, { isOwner: owners.isOwner(ctx.author.id) });
      return result.ok ? { ok: true, message: result.message, ref: result.ref || null } : { ok: false, error: result.message };
    }
    default:
      return { ok: false, error: 'Unknown tool. No action was executed.' };
  }
}

async function deliverWorkspaceFile(ctx, relativePath) {
  const file = await shellClient.download(ctx.author?.id, relativePath);
  if (!file.ok) return file;
  if (!ctx.channel?.send) return { ok: false, error: 'Cannot send a file in this channel.' };
  try {
    const sent = await ctx.channel.send({
      content: '📎 ' + String(file.name || relativePath).slice(0, 180),
      files: [{ attachment: file.buffer, name: String(file.name || 'download.bin').slice(0, 100) }],
    });
    return { ok: true, path: file.path, delivered: true, messageId: sent?.id || null };
  } catch (error) {
    return { ok: false, error: 'Discord file upload failed: ' + String(error?.message || error).slice(0, 160) };
  }
}

module.exports = {
  promptFromContext,
  userExplicitlyConfirmed,
  WORKSPACE_INTENTS,
  name: 'ai',
  description: 'Ask MAX anything — !ai <question> (reply to continue)',
  category: 'util',
  aliases: ['ask', 'chat'],
  usage: '<question>',
  guildOnly: false,
  userPermissions: [],
  botPermissions: [],
  options: [
    { type: 'string', name: 'prompt', description: 'Kuch bhi pucho — baat karo, search karo, help lo', required: true, maxLength: 2000 },
  ],

  async execute(ctx) {
    const prompt = promptFromContext(ctx);

    if (!prompt) {
      return ctx.reply(err('Kuch pucho', '`!ai kya haal hai` — bas ek hi command, sab kuch isi se.'));
    }

    // The immutable Discord account ID is the verification factor; usernames are never trusted.
    const ownerControl = /^owner\s+(verify|status|on|off)\s*$/i.exec(prompt);
    if (ownerControl) {
      if (!owners.isOwner(ctx.author?.id)) return ctx.reply(err('Owner verification failed', 'This account is not the configured MAX owner.'));
      const action = ownerControl[1].toLowerCase();
      if (action === 'verify') {
        const verified = ownerMode.verify(ctx.author.id);
        return ctx.reply(verified.ok
          ? card({ tone: 'ok', emojiKey: 'max_ok', title: 'Owner verified', body: 'Your immutable Discord account ID matched the configured owner. Verification is now saved. Run `!ai owner on` to activate Owner Mode.', footer: 'Username/display name are never used for authentication' })
          : err('Owner verification failed', 'The Discord account ID did not match the configured owner.'));
      }
      if (action === 'status') {
        const verified = ownerMode.isVerified(ctx.author.id);
        const active = ownerMode.isActive(ctx.author.id);
        return ctx.reply(card({ tone: active ? 'ok' : 'neutral', emojiKey: 'max_ai', title: 'Owner Mode', body: `Verification: ${verified ? 'complete' : 'not complete'}\nMode: ${active ? 'active' : 'off'}\n${!verified ? 'Run !ai owner verify.' : !active ? 'Run !ai owner on.' : 'Owner-only GitHub tools are enabled.'}`, footer: 'Single immutable Discord account ID' }));
      }
      if (action === 'on' && !ownerMode.isVerified(ctx.author.id)) {
        return ctx.reply(err('Verification required', 'Run `!ai owner verify` first, then `!ai owner on`.'));
      }
      const changed = ownerMode.setActive(ctx.author.id, action === 'on');
      if (!changed.ok) return ctx.reply(err('Owner Mode failed', changed.error === 'owner-not-verified' ? 'Run `!ai owner verify` first.' : 'Could not update Owner Mode.'));
      return ctx.reply(card({ tone: changed.enabled ? 'ok' : 'warn', emojiKey: 'max_ai', title: changed.enabled ? 'Owner Mode enabled' : 'Owner Mode disabled', body: changed.enabled ? 'Owner-only GitHub tools are enabled for this verified Discord account.' : 'Owner-only AI tools are disabled.', footer: 'Workspace boundaries and tool allowlists remain enforced' }));
    }
    const isVerifiedOwnerMode = owners.isOwner(ctx.author?.id) && ownerMode.isActive(ctx.author?.id);

    if (wantsLimit(prompt)) {
      const wanted = Number(String(prompt).match(/(\d{1,4})/)?.[1]);
      const canManage = ctx.member?.permissions?.has?.('ManageGuild') || ctx.isOwner || require('../../lib/owners').isOwner(ctx.author.id);
      if (!wanted) return ctx.reply(card({ tone: 'info', emojiKey: 'max_chart', title: 'Daily limit', body: `${dailyLimit(ctx.guildId)} answers/user/day`, footer: 'Badalne ke liye: !ai limit 200 (Manage Server)' }));
      if (!canManage) return ctx.reply(err('Permission needed', '`Manage Server` chahiye limit badalne ke liye.'));
      const capped = Math.min(1000, Math.max(5, wanted));
      db.setConfig(ctx.guildId || 'dm', 'ai.limit', capped);
      return ctx.reply(card({ tone: 'ok', emojiKey: 'max_chart', title: 'Daily limit updated', body: `${capped} answers/user/day`, footer: 'Env default: AI_DAILY_LIMIT' }));
    }

    // Channel chat is opt-in per channel and requires Manage Server.
    const channelChat = prompt.match(/^channel\s+chat\s+(on|off|status)$/i);
    if (channelChat) {
      if (!ctx.guild || !ctx.channel?.id) return ctx.reply(err('Server channel only', 'Channel chat ko server text channel me configure karo.'));
      const settingKey = `ai.channelChat.${ctx.channel.id}`;
      const enabled = Boolean(db.getConfig(ctx.guildId, settingKey, false));
      if (channelChat[1].toLowerCase() === 'status') {
        return ctx.reply(card({ tone: enabled ? 'ok' : 'neutral', emojiKey: 'max_ai', title: 'MAX channel chat', body: enabled ? 'Is channel me MAX normal messages ka jawab de sakta hai.' : 'Is channel me auto-chat off hai.', footer: 'Enable/disable: !ai channel chat on/off' }));
      }
      const permissionSet = ctx.memberPermissions || ctx.member?.permissions;
      const canManage = Boolean(permissionSet?.has?.('ManageGuild') || owners.isOwner(ctx.author.id));
      if (!canManage) return ctx.reply(err('Permission needed', '`Manage Server` chahiye channel chat enable/disable karne ke liye.'));
      const next = channelChat[1].toLowerCase() === 'on';
      db.setConfig(ctx.guildId, settingKey, next);
      return ctx.reply(card({
        tone: next ? 'ok' : 'warn',
        emojiKey: 'max_ai',
        title: next ? 'MAX is listening here' : 'MAX channel chat off',
        body: next
          ? 'Ab MAX is channel ke naye normal messages padhkar conversation me reply karega. Commands aur bot messages ignore honge; channel cooldown spam ko roke ga.'
          : 'MAX ab is channel ke normal messages ka auto-reply nahi karega.',
        footer: 'Manage Server • per-channel setting • !ai channel chat status',
      }));
    }

    // `!ai live <source> <query>` reads free public APIs directly, no model call.
    const liveMatch = /^live\s+([a-z_-]+)(?:\s+([\s\S]*))?$/i.exec(prompt.trim());
    if (liveMatch) {
      const result = await webdata.lookup(liveMatch[1], liveMatch[2] || '', { userId: ctx.author?.id });
      if (result.ok) {
        return ctx.reply(card({
          tone: 'ok',
          emojiKey: 'max_dev',
          title: `Live — ${result.source}`,
          body: cut(result.text, 3500),
          footer: 'free public API • read-only • fixed sources',
        }));
      }
      return ctx.reply(warn(`Live: ${liveMatch[1]}`, result.error, { fields: [{ name: 'Sources', value: webdata.SOURCE_NAMES.join(', ') }] }));
    }

    // Toolbox is deterministic: `!ai tools <category>` and `!ai <tool_name> <input>` never need the model.
    const toolsCategory = /^tools?\s+([a-z]+)\s*$/i.exec(prompt.trim());
    if (toolsCategory && toolbox.isCategory(toolsCategory[1])) {
      const category = toolsCategory[1].toLowerCase();
      return ctx.reply(card({
        tone: 'info',
        emojiKey: 'max_dev',
        title: `Toolbox — ${category}`,
        body: `\`\`\`\n${cut(toolbox.describe(category), 1700).replace(/```/g, "'''")}\n\`\`\``,
        footer: 'Use: !ai <tool_name> <input> • pure functions, no shell/network',
      }));
    }
    const explicitTool = /^(?:tool|run)\s+/i.test(prompt.trim());
    const directTool = toolbox.parseDirect(prompt.trim().replace(/^(?:tool|run)\s+/i, ''));
    if (directTool && (explicitTool || !TOOLBOX_PLAIN_WORDS.has(directTool.name))) {
      const result = toolbox.run(directTool.name, directTool.input);
      if (result.ok) {
        return ctx.reply(card({
          tone: 'ok',
          emojiKey: 'max_dev',
          title: result.tool,
          body: `\`\`\`\n${result.output.replace(/```/g, "'''")}\n\`\`\``,
          footer: `toolbox • ${result.category} • pure function`,
        }));
      }
      return ctx.reply(warn(`Toolbox: ${directTool.name}`, result.error, { fields: [{ name: 'Use', value: `\`${result.usage}\`` }] }));
    }

    // `!ai tools` — fixed answer, no model call.
    if (wantsTools(prompt)) {
      return ctx.reply(card({
        tone: 'info',
        emojiKey: 'max_ai',
        title: `MAX AI — ${TOOL_TOTAL} tools`,
        body: 'Seedha `!ai <kaam>` likho — baaki main samajh leta hoon. Permission na ho to batata hoon kaunsa chahiye.',
        fields: TOOLS.map((tool) => ({
          name: `${tool.title} (${tool.count})`,
          value: cut(`${tool.list}\n${tool.use[0]}`, 300),
        })),
        footer: 'Max AI • Developed By @notmaxxz • real shell/nmap deliberately nahi',
      }));
    }

    if (/\b(?:pip\s+install|install(?:\s+the)?\s+(?:python\s+)?package)\b/i.test(prompt)) {
      return ctx.reply(err('Package installation disabled', 'MAX uses a restricted standard-library-only Python sandbox. Third-party packages are not installed or imported because they can access network and filesystem APIs.'));
    }

    // Simple workspace operations are routed directly so Groq rate limits cannot block them.
    const workspaceListIntent = /(?:workspace|cloud files|my files).*(?:list|show|dikhao|batao)|^(?:list|show) workspace files$/i.test(prompt);
    if (workspaceListIntent) {
      await ctx.defer(false);
      const listed = await shellClient.list(ctx.author.id, '.');
      return ctx.reply(listed.ok
        ? card({ tone: 'info', emojiKey: 'max_dev', title: 'Your workspace', body: (listed.entries || []).map((entry) => (entry.type === 'directory' ? '📁 ' : '📄 ') + entry.name).join('\n').slice(0, 2800) || 'Workspace is empty.', footer: 'Private per-user workspace' })
        : err('Workspace unavailable', listed.error || 'Could not list workspace files.'));
    }

    const runPythonIntent = prompt.match(WORKSPACE_INTENTS.runPython);
    if (runPythonIntent) {
      await ctx.defer(false);
      const run = await shellClient.command(ctx.author.id, 'run-python', { file: runPythonIntent[1] });
      return ctx.reply(card({
        tone: run.ok ? 'ok' : 'error',
        emojiKey: run.ok ? 'max_ok' : 'max_error',
        title: run.ok ? 'Python script finished' : 'Python execution failed',
        body: cut(run.output || run.error || 'No output.', 2600),
        fields: [{ name: 'File', value: run.file || runPythonIntent[1] }, { name: 'Exit code', value: String(run.exitCode ?? 'not run') }],
        footer: 'Restricted Python sandbox • no network/filesystem access',
      }));
    }

    const zipIntent = WORKSPACE_INTENTS.zip.test(prompt) && WORKSPACE_INTENTS.zipTarget.test(prompt);
    if (zipIntent) {
      await ctx.defer(false);
      const zipped = await shellClient.zip(ctx.author.id, [], 'workspace.zip');
      if (!zipped.ok) return ctx.reply(err('ZIP creation failed', zipped.error || 'Could not create archive.'));
      const delivered = await deliverWorkspaceFile(ctx, zipped.path);
      return ctx.reply(delivered.ok
        ? card({ tone: 'ok', emojiKey: 'max_ok', title: 'ZIP sent', body: `Created ${zipped.path} with ${zipped.files} file(s), then uploaded it here.`, footer: `${zipped.bytes} bytes • private workspace` })
        : err('ZIP created but upload failed', delivered.error || 'Could not send the archive.'));
    }

    const downloadIntent = prompt.match(WORKSPACE_INTENTS.download);
    if (downloadIntent) {
      await ctx.defer(false);
      const delivered = await deliverWorkspaceFile(ctx, downloadIntent[1]);
      return ctx.reply(delivered.ok
        ? card({ tone: 'ok', emojiKey: 'max_ok', title: 'File sent', body: `Uploaded ${delivered.path} as a Discord attachment.`, footer: 'Private workspace download' })
        : err('File upload failed', delivered.error || 'Could not send that file.'));
    }

    const explicitFile = prompt.match(WORKSPACE_INTENTS.explicitFile);
    if (explicitFile) {
      await ctx.defer(false);
      const written = await shellClient.write(ctx.author.id, explicitFile[1], explicitFile[2]);
      if (!written.ok) return ctx.reply(err('File creation failed', written.error || 'Could not write the file.'));
      const wantsDelivery = WORKSPACE_INTENTS.delivery.test(prompt);
      if (wantsDelivery) {
        const delivered = await deliverWorkspaceFile(ctx, explicitFile[1]);
        if (!delivered.ok) return ctx.reply(err('File created but upload failed', delivered.error || 'Could not send the file.'));
      }
      return ctx.reply(card({ tone: 'ok', emojiKey: 'max_ok', title: 'File created', body: `Saved ${written.path} (${written.bytes} bytes).`, footer: wantsDelivery ? 'Uploaded as a Discord attachment' : 'Private per-user workspace' }));
    }

    // Defer slash interactions before the classifier/provider round-trip so slow model
    // responses cannot exceed Discord's initial interaction acknowledgement deadline.
    await ctx.defer(false);

    // Most ordinary questions are already chat: avoid a separate classifier API call.
    // Only ambiguous command/action/repository/tool requests need intent classification.
    const quick = quickIntent(prompt);
    const needsClassification = /\b(command|cmd|channel|role|slowmode|nickname|github|repo|terminal|calc|hash|base64|json|uuid|random|list|delete|remove|build|create|make)\b/i.test(prompt);
    const intent = quick || (wantsWeb(prompt)
      ? { intent: 'search' }
      : needsClassification ? await classify(prompt) : { intent: 'chat' });
    if (!['chat', 'search'].includes(intent.intent)) {
      if (!ctx.guild) return ctx.reply(err('Server only', 'Custom commands sirf server me ban sakte hain.'));
      const allowed = ctx.member?.permissions?.has?.('ManageGuild') || owners.isOwner(ctx.author.id);
      if (intent.intent === 'terminal') {
        const raw = prompt.replace(/^.*?\b(calc|hash|b64|json|uuid|rand|stats|terminal|sandbox|run command)\b\s*/i, '').trim()
          || prompt.replace(/^.*?\b(calc|hash|b64|json|uuid|rand|stats)\b\s*/i, '').trim();
        const cmd = /^.*?\b(calc|hash|b64|json|uuid|rand|stats)\b/i.exec(prompt)?.[1] || (raw.split(/\s+/)[0] || 'help');
        const out = await pyterm.run(`${cmd} ${raw}`.trim());
        return ctx.reply(
          out.ok
            ? card({ tone: 'ok', emojiKey: 'max_dev', title: 'Sandbox', body: `\`\`\`\n${out.output}\n\`\`\``, footer: `${out.via} • allowlist: ${pyterm.COMMANDS.join(', ')}` })
            : card({ tone: 'warn', emojiKey: 'max_dev', title: 'Sandbox refused', body: out.message || out.output || out.reason, footer: `Allowed: ${pyterm.COMMANDS.join(', ')}` }),
        );
      }

      if (intent.intent === 'repo') {
        // GitHub write is the owner's repo: only the bot owner may trigger it.
        if (!owners.isOwner(ctx.author.id)) {
          return ctx.reply(err('Permission needed', 'GitHub me file likhna sirf bot owner ke liye hai.'));
        }
        if (!repoWriter.configured()) {
          return ctx.reply(warn('GitHub write off', 'Panel me `GITHUB_TOKEN` (fine-grained, Contents: read+write) aur `GITHUB_REPO=owner/name` daalo, phir restart.', {
            fields: [{ name: 'Likh sakta hoon', value: repoWriter.ALLOWED_PREFIXES.join(', ') }],
          }));
        }
        const pathMatch = prompt.match(/([\w./-]+\.(py|js|md|json|txt|yml))/i);
        const filePath = pathMatch ? pathMatch[1].replace(/^\/+/, '') : null;
        if (!filePath) {
          return ctx.reply(err('Path batao', 'Jaise: `!ai github pe file banao sandbox/demo.py jo print(1) kare`', {
            fields: [{ name: 'Allowed prefixes', value: repoWriter.ALLOWED_PREFIXES.join(', ') }],
          }));
        }
        const code = await aiLib.ask({
          prompt: `Write ONLY the file body for ${filePath}. Request: ${prompt}`,
          system: 'Return raw file content only — no markdown fences, no explanation.',
          maxTokens: 900,
          temperature: 0.2,
        });
        if (!code.ok) return ctx.reply(err('Code generate nahi hua', aiLib.explain(code)));
        const written = await repoWriter.writeFile({ path: filePath, content: code.text, message: `feat: ${filePath} (MAX AI)` });
        return ctx.reply(
          written.ok
            ? ok('GitHub pe push ho gaya', `\`${written.path}\` → commit ${written.commit}`, { emojiKey: 'max_dev', fields: [{ name: 'File', value: written.url || written.path }] })
            : err('Push fail', written.message || written.reason),
        );
      }

      if (intent.intent === 'act') {
        // Action intents were previously routed to the legacy JSON planner, which
        // never received Groq's function definitions. Give the model the actual
        // callable Discord tools here as well as in normal chat.
        const toolResult = await aiLib.ask({
          prompt: `The user requested a Discord server action: ${prompt}. Use discord_action now if it is one of the allowed actions. Do not merely describe JSON or simulate an action. Wait for the tool result and report its exact outcome.`,
          history: [],
          system: `${aiLib.DEFAULT_SYSTEM} You are handling a real Discord action. You MUST use the discord_action function tool for supported actions. Never claim success without an ok:true tool result.`,
          tools: AI_FUNCTION_TOOLS,
          executeTool: (name, args) => runAiTool(name, args, { ...ctx, userPrompt: prompt }),
          maxToolCalls: 2,
          toolChoice: { type: 'function', function: { name: 'discord_action' } },
          maxTokens: 450,
          temperature: 0.1,
        });
        if (toolResult.ok && toolResult.toolsUsed > 0) {
          return ctx.reply(card({
            tone: 'info',
            emojiKey: 'max_spark',
            title: 'MAX AI • Tool result',
            body: cut(toolResult.text, 1800),
            footer: `Developed By @notmaxxz • ${toolResult.toolsUsed} tool(s) executed`,
          }));
        }
        const plan = await planAction(prompt);
        if (!plan) {
          return ctx.reply(card({
            tone: 'info',
            emojiKey: 'max_automod',
            title: 'Kya karun?',
            body: 'Batao kaunsa kaam — jaise "create a channel #rules", "role banao Moderator", "slowmode 30", "channel me message bhejo: hello".',
            fields: [{ name: 'Actions', value: Object.keys(actions.ACTIONS).join(', ') }],
          }));
        }
        const result = await actions.run(plan.action, plan.params, { ...ctx, explicitConfirmation: userExplicitlyConfirmed(prompt) }, { isOwner: owners.isOwner(ctx.author.id) });
        return ctx.reply(
          result.ok
            ? card({ tone: 'ok', emojiKey: 'max_spark', title: 'Done', body: result.message, footer: `${ctx.author.tag} • action logged` })
            : card({ tone: 'error', emojiKey: 'max_error', title: 'Nahi ho paya', body: result.message, footer: 'Permission ya role position check karo' }),
        );
      }
      if (intent.intent === 'list') return ctx.reply(await builder.listCommands(ctx));
      if (intent.intent === 'delete') {
        if (!allowed) return ctx.reply(err('Permission needed', '`Manage Server` chahiye.'));
        // Never delete on a guess: the text must actually ask for a removal.
        if (!DELETE_VERB.test(prompt)) {
          const fallback = quickIntent(prompt);
          if (fallback?.intent === 'build') {
            return ctx.reply(await builder.build(ctx, { request: prompt, name: null }));
          }
          return ctx.reply(card({
            tone: 'info',
            emojiKey: 'max_star',
            title: 'Kya karna hai?',
            body: 'Delete karna hai toh "command delete karo <name>" likho, banana hai toh "ek command banao jo ..."',
            footer: 'Galat guess pe main kuch delete nahi karta',
          }));
        }
        const raw = (intent.name || prompt.split(/\s+/).pop() || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
        return ctx.reply(await builder.deleteCommand(ctx, raw));
      }
      if (!allowed) {
        return ctx.reply(err('Permission needed', 'Command banane ke liye `Manage Server` chahiye.', {
          fields: [{ name: 'Tumhare paas', value: 'sirf `!ai` ke sawaal, search aur diagnostics' }],
        }));
      }
      // Build it for real: stored command + "type this" line. Never source code.
      return ctx.reply(await builder.build(ctx, { request: prompt, name: intent.name || null }));
    }

    if (wantsReset(prompt)) {
      const historyKey = `${ctx.guildId}:${ctx.author.id}`;
      history.delete(historyKey);
      historyAt.delete(historyKey);
      const removedThreads = threads.forgetUser(ctx.author.id);
      return ctx.reply(card({ tone: 'ok', emojiKey: 'max_ok', title: 'Memory clear', body: `In-memory chat history and ${removedThreads} saved reply thread(s) cleared. Nayi baat shuru karo.` }));
    }

    if (wantsStatus(prompt)) {
      const used = getUsage(ctx.guildId, ctx.author.id);
      const which = searchLib.provider();
      const keyOk = which ? searchLib.keyLooksValid(which, process.env[searchLib.ENV_KEY[which]]) : false;
      let live = null;
      if (which && keyOk && (ctx.isOwner || require('../../lib/owners').isOwner(ctx.author.id))) {
        const startedAt = Date.now();
        const probe = await searchLib.search('discord', { limit: 1 });
        live = probe.ok
          ? `ok — ${Date.now() - startedAt}ms, "${cut(probe.results[0]?.title || '', 40)}"`
          : `failed — ${searchLib.explain(probe)}`;
      }

      return ctx.reply(
        card({
          tone: aiLib.configured() ? 'ok' : 'warn',
          emojiKey: 'max_ai',
          title: 'AI status',
          body: aiLib.configured() ? `Ready — ${aiLib.config().provider} • \`${aiLib.config().model}\`` : 'Not configured — `AI_API_KEY` missing.',
          fields: [
            {
              name: 'Web search',
              value: which === 'keyless'
                ? 'keyless (no key needed, IP-capped)'
                : which
                  ? `${which} ${keyOk ? 'key set' : 'key looks wrong'}${live ? ` • live test: ${live}` : ''}`
                  : 'off',
            },
            { name: 'Your usage today', value: `${used}/${dailyLimit(ctx.guildId)} — ${bar((used / dailyLimit(ctx.guildId)) * 100)}` },
            { name: 'Threads', value: `${threads.count()} reply threads live` },
          ],
          footer: 'Max AI • Developed By @notmaxxz',
        }),
      );
    }

    if (!aiLib.configured()) {
      return ctx.reply(
        warn('AI not enabled', 'Host me `AI_API_KEY` nahi hai. Panel env me daalo aur restart karo.', {
          fields: [{ name: 'Env', value: '`AI_API_KEY` (Groq `gsk_…` auto-detect), `AI_MODEL` optional' }],
        }),
      );
    }

    const limit = dailyLimit(ctx.guildId);
    const used = getUsage(ctx.guildId, ctx.author.id);
    if (used >= limit) {
      return ctx.reply(warn('Daily limit', `${limit} answers ho gaye aaj. Kal try karo (ya \`!ai limit <n>\`).`));
    }

    const key = `${ctx.guildId}:${ctx.author.id}`;
    const prior = getHistory(key);
    let question = prompt;
    let sources = [];

    await ctx.defer(false);

    if (wantsWeb(prompt) || intent.intent === 'search') {
      const found = await searchLib.search(prompt, { limit: 5 });
      if (!found.ok) {
        return ctx.reply(warn('Web search unavailable', searchLib.explain(found)));
      }
      sources = found.results;
      question = [`Sawaal: ${prompt}`, 'In results ko use karo, [1] [2] se cite karo, short rakho.', searchLib.asContext(found)].join('\n\n');
    }

    // External read-only tools (safe curl / dns / github). Owner or managers only.
    const ext = ops.detectTool(prompt);
    let externalResult = null;
    if (['http_get', 'dns', 'github'].includes(ext)) {
      const operator = ctx.isOwner || owners.isOwner(ctx.author.id) || ctx.member?.permissions?.has?.('ManageGuild');
      if (!operator) {
        return ctx.reply(err('Tool access', 'Ye tools sirf owner/managers ke liye hain.', {
          fields: [{ name: 'Available to you', value: '`!ai` questions, search, aur bot diagnostics' }],
        }));
      }
      const arg = ops.extractArg(prompt);
      if (!arg) return ctx.reply(err('Kya fetch karun?', 'URL, host ya owner/repo likho — jaise `!ai fetch https://discord.js.org`'));

      const out = ext === 'http_get'
        ? await tools.httpGet(arg)
        : ext === 'dns'
          ? await tools.dnsLookup(arg)
          : await tools.githubRepo(arg);
      externalResult = out;

      if (!out.ok) {
        const reasons = {
          'private-address': 'Private/internal address blocked (SSRF guard).',
          'https-only': 'Sirf https:// URLs allowed.',
          'blocked-host': 'Ye host blocked hai.',
          'dns-failed': 'DNS resolve nahi hua.',
          timeout: 'Timeout ho gaya.',
          'invalid-url': 'URL valid nahi hai.',
          'invalid-repo': 'Repo `owner/name` format me likho.',
        };
        return ctx.reply(err('Tool failed', reasons[out.reason] || `Failed (${out.reason})`));
      }

      if (ext === 'http_get') {
        const body = String(out.text || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        question = [`Sawaal: ${prompt}`, `URL: ${out.url}`, 'Neeche page ka text hai. Isi ka use karke short jawab do.', body.slice(0, 2500)].join('\n\n');
      } else if (ext === 'dns') {
        question = [`Sawaal: ${prompt}`, `DNS: ${out.host} -> ${out.addresses.join(', ')}`, 'Isi data se jawab do.'].join('\n');
      } else {
        question = [`Sawaal: ${prompt}`, `GitHub: ${JSON.stringify(out)}`, 'Isi data se jawab do.'].join('\n');
      }
    }

    // Read-only ops: the model gets the bot's real state when the question asks for it.
    const tool = ['http_get', 'dns', 'github'].includes(ext) ? null : ext;
    if (tool) {
      if (tool === 'cases' && !externalToolsAllowed(ctx)) {
        return ctx.reply(err('Tool access', 'Moderation case history is limited to server managers or the bot owner.'));
      }
      const data = ops.run(tool, { client: ctx.client, guild: ctx.guild, memberId: ctx.author.id });
      if (data) {
        question = [
          `Sawaal: ${prompt}`,
          'Neeche bot ki asli state hai (read-only). Isi ke hisaab se jawab do, short rakho.',
          '```json',
          String(data).slice(0, 2500),
          '```',
        ].join('\n');
      }
    }

    const ownerSystem = isVerifiedOwnerMode
      ? ' OWNER MODE IS ACTIVE for the authenticated Discord owner. Understand the full request, plan multi-step work, use the available tools, inspect their real results, and continue until the requested task is complete or a real blocker is reached. GitHub read/write tools are available only in this mode and remain path-restricted. Use workspace tools only inside the requesting owner workspace. Never claim a deploy occurred unless a deployment tool reports success. You may suggest a new tool integration, but do not invent or self-authorize a tool; new integrations must be added to the codebase, reviewed against the same policy, tested, and deployed by the owner. Never reveal secrets or bypass any allowlist.'
      : '';
    const result = await aiLib.ask({ prompt: question, history: prior, system: `${aiLib.DEFAULT_SYSTEM} ${CAPABILITIES}${ownerSystem}`, tools: AI_FUNCTION_TOOLS, executeTool: (name, args) => runAiTool(name, args, { ...ctx, userPrompt: prompt }), maxToolCalls: isVerifiedOwnerMode ? 6 : 4 });
    if (!result.ok) {
      // Fetch is useful even when Groq is rate-limited: return the real page text
      // rather than discarding a successful HTTP response behind an AI error.
      if (ext === 'http_get' && externalResult?.ok) {
        const pageText = String(externalResult.text || '').replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        return ctx.reply(card({
          tone: 'info',
          emojiKey: 'max_ai',
          title: 'MAX • Fetched page (summary fallback)',
          body: cut(pageText || 'The page responded, but returned no readable text.', 2800),
          fields: [{ name: 'HTTP', value: String(externalResult.status) }, { name: 'URL', value: externalResult.url }],
          footer: `Groq unavailable: ${aiLib.explain(result)}`,
        }));
      }
      if (sources.length) {
        const rawResults = sources.map((item, index) => `[${index + 1}] ${item.title}\n${item.snippet}\n${item.url}`).join('\n\n');
        return ctx.reply(card({
          tone: 'info',
          emojiKey: 'max_ai',
          title: 'MAX • Search results (AI fallback)',
          body: cut(rawResults, 2800),
          footer: `Search completed; Groq unavailable: ${aiLib.explain(result)}`,
        }));
      }
      return ctx.reply(err('AI could not answer', aiLib.explain(result)));
    }

    const turns = [...prior, { role: 'user', content: prompt }, { role: 'assistant', content: result.text }].slice(-12);
    setHistory(key, turns);
    const count = bumpUsage(ctx.guildId, ctx.author.id);

    const payload = card({
      tone: 'info',
      emojiKey: 'max_ai',
      title: 'MAX AI',
      body: cut(result.text, 3000),
      fields: sources.length
        ? [{ name: 'Sources', value: sources.slice(0, 5).map((entry, index) => `[${index + 1}] ${cut(entry.title, 60)} — ${entry.url}`).join('\n') }]
        : [],
      footer: `Max AI • Developed By @notmaxxz • ${result.toolsUsed ? `${result.toolsUsed} tool(s) used` : 'reply karke aage baat karo'}`,
    });

    const sent = await ctx.reply(payload);
    const messageId = sent?.id || (ctx.isSlash ? (await ctx.interaction.fetchReply().catch(() => null))?.id : null);
    if (messageId) {
      threads.remember(messageId, {
        userId: ctx.author.id,
        history: turns,
        model: result.model,
        guildId: ctx.guildId,
        channelId: ctx.channel?.id,
      });
    }
    return sent;
  },

  DEFAULT_DAILY_LIMIT,
  dailyLimit,
  wantsCommand,
  quickIntent,
  classify,
  fallbackAction,
  planAction,
  terminal: (raw) => pyterm.run(raw),
  CAPABILITIES,
  TOOLS,
  TOOL_TOTAL,
  wantsTools,
  promptFromContext,
  WORKSPACE_INTENTS,
  wantsLimit,
  wantsWeb,
  wantsStatus,
  wantsReset,
  AI_FUNCTION_TOOLS,
  runAiTool,
  externalToolsAllowed,
  history,

};
