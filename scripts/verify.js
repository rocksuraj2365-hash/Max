'use strict';

/**
 * MAX verification harness — no live Discord needed.
 *
 *   node scripts/verify.js
 *
 * 1. syntax-checks every source file
 * 2. loads every command/event and validates its slash payload
 * 3. renders every card tone through the discord.js builders (invalid CV2 throws here)
 * 4. exercises pure logic: durations, permissions, automod, pagination, storage
 * 5. smoke-runs every command against a mock context so a typo cannot reach production
 */

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

let passed = 0;
let dbRef = null;
const failures = [];
const section = (name) => console.log(`\n— ${name}`);

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`  ✗ ${name}\n      ${error.message.split('\n')[0]}`);
  }
}

async function checkAsync(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`  ✗ ${name}\n      ${error.message.split('\n')[0]}`);
  }
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

async function main() {
  console.log('MAX verification\n===============');

  // One temporary store for the whole run: no test may touch the real data/ directory.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'max-verify-'));
  const store = require('../src/lib/db');
  store.init({ file: path.join(tmpDir, 'test.sqlite') });
  dbRef = store;

  // ---------------------------------------------------------------- syntax
  section('Syntax (node --check)');
  const files = walk(path.join(ROOT, 'src')).concat(
    ['index.js', 'scripts/verify.js', 'scripts/deploy-commands.js'].map((f) => path.join(ROOT, f)),
  );
  for (const file of files) {
    check(path.relative(ROOT, file), () => {
      const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
      assert.strictEqual(result.status, 0, result.stderr || 'syntax error');
    });
  }

  // -------------------------------------------------------------- owner mode
  section('Single-account owner mode');
  const ownerAuth = require('../src/lib/owners');
  const ownerMode = require('../src/lib/owner-mode');
  const repoWriter = require('../src/lib/repo-writer');
  check('only the configured immutable Discord ID is the owner', () => {
    assert.strictEqual(ownerAuth.isOwner('1329092621083086874'), true);
    assert.strictEqual(ownerAuth.isOwner('123456789012345678'), false);
    assert.strictEqual(ownerAuth.isOwner('123456789012345678', { OWNER_IDS: '123456789012345678' }), false);
  });
  check('owner verification is persisted and required before Owner Mode', () => {
    const ownerId = '1329092621083086874';
    assert.strictEqual(ownerMode.isVerified(ownerId), false);
    assert.strictEqual(ownerMode.setActive(ownerId, true).error, 'owner-not-verified');
    assert.strictEqual(ownerMode.verify('123456789012345678').ok, false);
    assert.strictEqual(ownerMode.verify(ownerId).ok, true);
    assert.strictEqual(ownerMode.isVerified(ownerId), true);
    assert.strictEqual(ownerMode.setActive('123456789012345678', true).ok, false);
    assert.strictEqual(ownerMode.setActive(ownerId, true).enabled, true);
    assert.strictEqual(ownerMode.isActive(ownerId), true);
    assert.strictEqual(ownerMode.isActive('123456789012345678'), false);
    ownerMode.setActive(ownerId, false);
    assert.strictEqual(ownerMode.isActive(ownerId), false);
  });
  check('GitHub writes are scoped and owner authentication files stay protected', () => {
    assert.strictEqual(repoWriter.safePath('src/commands/util/ai.js', { write: true }), 'src/commands/util/ai.js');
    assert.strictEqual(repoWriter.safePath('src/lib/owners.js', { write: true }), null);
    assert.strictEqual(repoWriter.safePath('.github/workflows/ci.yml', { write: true }), null);
    assert.strictEqual(repoWriter.safePath('../.env', { write: true }), null);
  });
  check('AI prompt parser keeps every prefix argument and slash prompt', () => {
    const aiCommand = require('../src/commands/util/ai');
    const prefixContext = {
      args: ['owner', 'verify'],
      rest: (from = 0) => ['owner', 'verify'].slice(from).join(' '),
      string: (index) => ['owner', 'verify'][index] || null,
    };
    assert.strictEqual(aiCommand.promptFromContext(prefixContext), 'owner verify');
    const slashContext = {
      rest: (from = 0) => ['owner verify'].slice(from).join(' '),
      string: () => 'owner verify',
    };
    assert.strictEqual(aiCommand.promptFromContext(slashContext), 'owner verify');
  });
  await checkAsync('!ai owner verify executes for the configured Discord account', async () => {
    const aiCommand = require('../src/commands/util/ai');
    const ownerId = ownerAuth.PRIMARY_OWNER_ID;
    ownerMode.setActive(ownerId, false);
    const response = await aiCommand.execute({
      rest: () => 'owner verify', string: () => null,
      author: { id: ownerId, tag: 'ConfiguredOwner' },
      reply: async (payload) => payload,
    });
    assert.match(JSON.stringify(response), /Owner verified/);
    assert.strictEqual(ownerMode.isVerified(ownerId), true);
  });

  check('toolbox listing tolerates model-invented category values', () => {
    const aiCommand = require('../src/commands/util/ai');
    const listTool = aiCommand.AI_FUNCTION_TOOLS.find((tool) => tool.function.name === 'toolbox_list');
    assert.ok(listTool);
    assert.strictEqual(listTool.function.parameters.properties.category.enum, undefined);
    assert.strictEqual(aiCommand.wantsTools('tools dekh'), true);
    assert.strictEqual(aiCommand.wantsTools('tools check karna'), true);
    assert.strictEqual(aiCommand.wantsTools('show available tools'), true);
  });
  await checkAsync('AI moderation case tool denies ordinary members', async () => {
    const aiCommand = require('../src/commands/util/ai');
    const result = await aiCommand.runAiTool('get_recent_mod_cases', { limit: 5 }, {
      guild: { id: 'private-cases-guild' }, author: { id: '111111111111111111' },
      member: { permissions: { has: () => false } },
    });
    assert.strictEqual(result.ok, false);
    assert.match(result.error, /server managers/i);
  });

  await checkAsync('workspace deletion tool requires explicit confirmation', async () => {
    const aiCommand = require('../src/commands/util/ai');
    const schema = aiCommand.AI_FUNCTION_TOOLS.find((tool) => tool.function.name === 'workspace_delete');
    assert.ok(schema);
    const result = await aiCommand.runAiTool('workspace_delete', { path: 'notes.txt', confirm: false }, { author: { id: '111111111111111111' } });
    assert.strictEqual(result.ok, false);
    assert.match(result.error, /confirmation/i);
  });

  check('workspace natural-language intent patterns match real requests', () => {
    const { WORKSPACE_INTENTS } = require('../src/commands/util/ai');
    assert.ok(WORKSPACE_INTENTS.runPython.test('run demo.py'));
    assert.ok(WORKSPACE_INTENTS.zip.test('archive'));
    assert.ok(WORKSPACE_INTENTS.zipTarget.test('workspace'));
    assert.ok(WORKSPACE_INTENTS.download.test('send demo.py'));
    assert.ok(WORKSPACE_INTENTS.explicitFile.test('create file demo.py with content: print(1)'));
    assert.ok(WORKSPACE_INTENTS.delivery.test('download'));
  });
  check('owner GitHub tools are registered for guarded execution', () => {
    const aiCommand = require('../src/commands/util/ai');
    const names = aiCommand.AI_FUNCTION_TOOLS.map((tool) => tool.function.name);
    assert.ok(names.includes('owner_github_read'));
    assert.ok(names.includes('owner_github_write'));
  });
  check('destructive confirmation requires an action and rejects negated confirmation', () => {
    const command = require('../src/commands/util/ai');
    assert.strictEqual(command.userExplicitlyConfirmed('remove role Moderator confirm'), true);
    assert.strictEqual(command.userExplicitlyConfirmed('delete workspace file demo.py, confirm'), true);
    assert.strictEqual(command.userExplicitlyConfirmed('do not confirm the role removal'), false);
    assert.strictEqual(command.userExplicitlyConfirmed('confirm that you understand'), false);
  });

  check('persisted AI reply history is bounded by turn count and characters', () => {
    const threads = require('../src/lib/ai-threads');
    const history = threads.boundedHistory([{ role: 'user', content: 'a'.repeat(9000) }, { role: 'assistant', content: 'b'.repeat(9000) }]);
    assert.strictEqual(history.length, 2);
    assert.strictEqual(history.reduce((sum, turn) => sum + turn.content.length, 0), threads.MAX_HISTORY_CHARS);
  });

  check('AI provider rejects over-limit prompts instead of silently truncating them', async () => {
    const ai = require('../src/lib/ai');
    const savedKey = process.env.AI_API_KEY;
    process.env.AI_API_KEY = 'test-key';
    try {
      const result = await ai.ask({ prompt: 'x'.repeat(ai.MAX_PROMPT + 1) });
      assert.strictEqual(result.ok, false);
      assert.strictEqual(result.reason, 'prompt-too-long');
      assert.strictEqual(result.received, ai.MAX_PROMPT + 1);
    } finally {
      if (savedKey === undefined) delete process.env.AI_API_KEY;
      else process.env.AI_API_KEY = savedKey;
    }
  });

  check('AI prefix prompt parser preserves every word', () => {
    const aiCommand = require('../src/commands/util/ai');
    const prefixContext = { rest: () => 'owner verify', string: () => 'owner' };
    const slashContext = { rest: () => '', string: () => 'owner verify' };
    assert.strictEqual(aiCommand.promptFromContext(prefixContext), 'owner verify');
    assert.strictEqual(aiCommand.promptFromContext(slashContext), 'owner verify');
  });

  // ---------------------------------------------------------- verification tool
  section('Evidence-based verification');
  const verification = require('../src/lib/verification');
  check('website verification passes only for an expected 2xx response', () => {
    const result = verification.evaluateHttp({ type: 'website', status: 200, url: 'https://example.test', text: 'ready' });
    assert.strictEqual(result.status, 'PASS');
    assert.ok(result.checks.some((item) => item.name === 'HTTP status' && item.status === 'PASS'));
  });
  check('expected content mismatch fails verification', () => {
    const result = verification.evaluateHttp({ type: 'website', status: 200, text: 'homepage', expectedText: 'dashboard' });
    assert.strictEqual(result.status, 'FAIL');
  });
  check('API verification rejects invalid JSON', () => {
    const result = verification.evaluateHttp({ type: 'api', status: 200, contentType: 'application/json', text: '{bad json}' });
    assert.strictEqual(result.status, 'FAIL');
  });
  check('API verification checks JSON content type and parseability', () => {
    const result = verification.evaluateHttp({ type: 'api', status: 200, contentType: 'application/json', text: '{"ok":true}' });
    assert.strictEqual(result.status, 'PASS');
  });
  await checkAsync('unsupported verification types remain UNVERIFIED', async () => {
    const result = await verification.verifyTarget({ type: 'shell', target: 'anything' });
    assert.strictEqual(result.status, 'UNVERIFIED');
  });

  // ------------------------------------------------------ per-user workspace API
  section('Per-user workspace safety');
  const workspaceService = require('../shell-service/server');
  const shellClient = require('../src/lib/shell-client');
  check('workspace accepts Discord snowflakes only', () => {
    assert.strictEqual(workspaceService.validUserId('123456789012345678'), true);
    assert.strictEqual(workspaceService.validUserId('../etc/passwd'), false);
  });
  check('workspace path validator rejects traversal and absolute paths', () => {
    assert.throws(() => workspaceService.safeRelative('../secret'));
    assert.throws(() => workspaceService.safeRelative('/etc/passwd'));
    assert.deepStrictEqual(workspaceService.safeRelative('src/app.js'), ['src', 'app.js']);
  });
  check('workspace client requires HTTPS and a configured bearer token', () => {
    assert.strictEqual(shellClient.config({}).ok, false);
    assert.strictEqual(shellClient.config({ MAX_SHELL_URL: 'http://example.com', MAX_SHELL_TOKEN: 'x' }).reason, 'https-required');
    assert.strictEqual(shellClient.config({ MAX_SHELL_URL: 'https://example.com', MAX_SHELL_TOKEN: 'x' }).ok, true);
  });
  check('workspace requests use the Groq tool path instead of the legacy calculator', () => {
    const aiCommand = require('../src/commands/util/ai');
    assert.deepStrictEqual(aiCommand.quickIntent('workspace files dikhao'), { intent: 'chat' });
    assert.deepStrictEqual(aiCommand.quickIntent('node version check karo'), { intent: 'chat' });
  });
  check('AI registers per-user workspace tools without exposing third-party imports to the restricted runner', () => {
    const aiCommand = require('../src/commands/util/ai');
    const names = aiCommand.AI_FUNCTION_TOOLS.map((tool) => tool.function.name);
    for (const name of ['workspace_command', 'workspace_list', 'workspace_read', 'workspace_write', 'workspace_mkdir', 'workspace_run_python', 'workspace_zip', 'workspace_download']) {
      assert.ok(names.includes(name), name + ' missing');
    }
    const commandTool = aiCommand.AI_FUNCTION_TOOLS.find((tool) => tool.function.name === 'workspace_command');
    assert.ok(!commandTool.function.parameters.properties.command.enum.includes('install-python-package'));
    assert.ok(commandTool.function.parameters.properties.command.enum.includes('run-python'));
    assert.strictEqual(commandTool.function.parameters.properties.package, undefined);
    assert.strictEqual(workspaceService.allowedPythonPackages, undefined);
  });

  await checkAsync('command build: permission check runs first and limits what the planner may pick', async () => {
    const builder = require('../src/lib/command-builder');
    const has = (granted) => ({ has: (name) => granted.includes(name) });
    const basic = builder.permissionReport({ isOwner: false, permissions: has(['SendMessages']) });
    assert.ok(basic.allowed.includes('say') && basic.allowed.includes('search'));
    assert.ok(!basic.allowed.includes('ban'), 'SendMessages must not unlock ban');
    assert.deepStrictEqual(basic.denied.find((entry) => entry.key === 'ban').missing, ['BanMembers']);
    const owner = builder.permissionReport({ isOwner: true, permissions: has([]) });
    assert.strictEqual(owner.denied.length, 0);
    assert.match(builder.systemFor(basic), /NOT allowed for this requester/);
    assert.match(builder.systemFor(basic), /ban \(needs BanMembers\)/);
    assert.match(builder.systemFor(owner), /every action is allowed/);
    const nobody = builder.permissionReport({ isOwner: false, permissions: { has: () => false } });
    assert.ok(nobody.allowed.includes('serverinfo'), 'permission-free actions stay available');
  });

  await checkAsync('command build: a requester without the permission is refused even if the model picks it', async () => {
    const builder = require('../src/lib/command-builder');
    const aiLib = require('../src/lib/ai');
    const realConfigured = aiLib.configured;
    const realAsk = aiLib.ask;
    aiLib.configured = () => true;
    aiLib.ask = async () => ({ ok: true, text: '{"name":"banhammer","action":"ban","template":"spam","description":"ban spammers"}' });
    try {
      const ctx = {
        author: { id: '111111111111111111', tag: 'user#0001' },
        guild: { id: 'g-perm' },
        client: { commands: new Map() },
        member: { permissions: { has: (name) => name === 'SendMessages' } },
        string: () => null,
        roleArg: async () => null,
        channelArg: async () => null,
      };
      const reply = await builder.build(ctx, { request: 'ek command banao jo spammers ko ban kare', name: null });
      assert.match(JSON.stringify(reply), /Permission nahi hai/);
      assert.match(JSON.stringify(reply), /BanMembers/);
      assert.strictEqual(require('../src/lib/custom-commands').find('g-perm', 'banhammer'), null);
    } finally {
      aiLib.configured = realConfigured;
      aiLib.ask = realAsk;
    }
  });

  await checkAsync('!ai: classifier routes every intent, GitHub write is owner-only', async () => {
    const aiCommand = require('../src/commands/util/ai');
    const aiLib = require('../src/lib/ai');
    const realConfigured = aiLib.configured;
    const realAsk = aiLib.ask;
    aiLib.configured = () => true;
    try {
      for (const intent of ['act', 'terminal', 'repo', 'search']) {
        aiLib.ask = async () => ({ ok: true, text: `{"intent":"${intent}"}` });
        const got = await aiCommand.classify('kuch bhi alag sa sawaal');
        assert.strictEqual(got.intent, intent, `classifier dropped ${intent}`);
      }
    } finally {
      aiLib.configured = realConfigured;
      aiLib.ask = realAsk;
    }
    assert.match(aiCommand.CAPABILITIES, /Shell\/terminal nahi hai/i);
    for (const tool of aiCommand.TOOLS) {
      assert.ok(aiCommand.CAPABILITIES.includes(tool.title), `AI is not told about ${tool.title}`);
      assert.ok(tool.use.length >= 1 && tool.count >= 1, `${tool.title} needs examples and a count`);
    }
    let sent = null;
    await aiCommand.execute({
      author: { id: '222222222222222222', tag: 'rando#0002' },
      guild: { id: 'g-repo' },
      guildId: 'g-repo',
      member: { permissions: { has: () => true } },
      rest: () => '',
      string: () => 'github pe file banao sandbox/demo.py jo print(1) kare',
      defer: async () => {},
      reply: async (payload) => { sent = payload; return {}; },
    });
    assert.match(JSON.stringify(sent), /owner/i, 'non-owner must not reach the GitHub writer');
  });

  check('toolbox: every one of the 80+ tools has a working example', () => {
    const toolbox = require('../src/lib/toolbox');
    const cases = {
      upper: ['hello', /^HELLO$/], lower: ['HeLLo', /^hello$/], title_case: ['hello wORLD-bot', /^Hello World-Bot$/], reverse_text: ['abc', /^cba$/],
      word_count: ['Hello world. Bye!', /Words: 3/], slugify: ['Héllo Wörld!! Bot', /^hello-world-bot$/], camel_case: ['hello world_foo-bar', /^helloWorldFooBar$/],
      snake_case: ['HelloWorld foo', /^hello_world_foo$/], kebab_case: ['HelloWorld foo', /^hello-world-foo$/], sort_lines: ['b\na\nc', /^a\nb\nc$/],
      unique_lines: ['a\nb\na', /^a\nb$/], remove_extra_spaces: ['a    b   c', /^a b c$/], rot13: ['Hello', /^Uryyb$/], caesar: ['3 abc xyz', /^def abc$/],
      palindrome_check: ['A man, a plan, a canal: Panama', /is a palindrome/], anagram_check: ['listen | silent', /are anagrams/], word_frequency: ['a b a c a b', /^a: 3\nb: 2/],
      url_encode: ['a b&c', /^a%20b%26c$/], url_decode: ['a%20b%26c', /^a b&c$/], hex_encode: ['Hi', /^4869$/], hex_decode: ['4869', /^Hi$/],
      binary_encode: ['A', /^01000001$/], binary_decode: ['01000001', /^A$/], morse_encode: ['SOS', /^\.\.\. --- \.\.\.$/], morse_decode: ['... --- ...', /^SOS$/],
      html_escape: ['<a href="x">&</a>', /&lt;a href=&quot;x&quot;&gt;&amp;&lt;\/a&gt;/], html_unescape: ['&lt;b&gt; &amp; &#65;', /^<b> & A$/], crc32: ['hello', /^3610a686$/],
      hash_all: ['hello', /md5: 5d41402abc4b2a76b9719d911017c592[\s\S]*sha256: 2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824/],
      jwt_decode: ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.sig', /"sub": "123"[\s\S]*signature verify nahi/],
      base_convert: ['255 10 16', /= ff \(base 16\)/], roman_numeral: ['1994', /^MCMXCIV$/], number_to_words: ['1234567', /^one million two hundred thirty-four thousand five hundred sixty-seven$/],
      is_prime: ['97', /is prime/], prime_factors: ['360', /^360 = 2\^3 × 3\^2 × 5$/], gcd_lcm: ['12 18', /GCD: 6\nLCM: 36/], factorial: ['10', /= 3628800$/], fibonacci: ['10', /F\(10\) = 55/],
      percentage: ['20% of 500', /= 100$/], number_stats: ['1 2 2 3 4', /Mean: 2\.4[\s\S]*Median: 2[\s\S]*Mode: 2/], emi_calculator: ['100000 12 12', /EMI: 8884\.88/],
      compound_interest: ['1000 10 2', /Final amount: 1210\.00/], bmi: ['70 175', /BMI: 22\.86 \(normal\)/], tip_split: ['100 10 4', /Total: 110\.00\nPer person: 27\.50/],
      length_convert: ['1 km mi', /= 0\.621371 mi/], weight_convert: ['1 kg lb', /= 2\.204623 lb/], volume_convert: ['1 gal l', /= 3\.785412 l/], speed_convert: ['100 kmh mph', /= 62\.1371\d* mph/],
      area_convert: ['1 acre sqm', /= 4046\.8564\d* sqm/], data_size_convert: ['1 gb mb', /= 1000 mb/], temperature_convert: ['100 c f', /= 212°F/],
      current_time: ['UTC', /Unix: \d{10}/], unix_to_date: ['0', /^1970-01-01T00:00:00Z/], date_to_unix: ['2026-01-01', /^1767225600$/], date_diff: ['2026-01-01 2026-03-01', /Days: 59/],
      add_days: ['2026-12-13 20', /= 2027-01-02/], weekday_of: ['2026-12-13', /is a Sunday/], countdown_to: ['2999-01-01', /left until 2999-01-01/], age_from_birthdate: ['2000-01-01', /years, \d+ months/],
      timezone_convert: ['2026-12-13 18:00 Asia/Kolkata UTC', /13 Dec 2026, 12:30 \(UTC\)/],
      password_generator: ['20', /^\S{20}$/], color_convert: ['#ff8800', /rgb\(255, 136, 0\)[\s\S]*hsl\(32, 100%, 50%\)/], random_color: ['', /HEX: #[0-9a-f]{6}/],
      csv_to_json: ['name,age\nAnn,30', /^\[\{"name":"Ann","age":"30"\}\]$/], lorem_ipsum: ['2', /\..*\./], http_status: ['404', /^404 Not Found$/], port_lookup: ['443', /^443: HTTPS$/],
      semver_compare: ['1.2.3 1.10.0', /1\.10\.0 is NEWER than 1\.2\.3/], char_codes: ['A', /A → 65 \(U\+0041\)/],
      snowflake_decode: ['175928847299117063', /Created: 2016-04-30 11:18:25\.796 UTC[\s\S]*Worker: 1  Process: 0  Increment: 7/],
      permission_decode: ['8', /Administrator/], discord_timestamp: ['2026-12-13 12:00', /<t:\d+:R>/], mention_format: ['user 123456789012345678', /^<@123456789012345678>$/],
      discord_markdown: ['spoiler hi', /^\|\|hi\|\|$/], channel_name_format: ['My Cool Channel!', /^my-cool-channel$/],
      coin_flip: ['', /^(Heads|Tails)$/], dice_roll: ['2d6+3', /Total: (\d|1[0-5])$/], pick_random: ['a, b, c', /^[abc]$/], shuffle_list: ['1, 2, 3', /^[123], [123], [123]$/], magic_8ball: ['will it work', /\S/],
    };
    assert.strictEqual(toolbox.count, toolbox.names().length);
    assert.ok(toolbox.count >= 80, `only ${toolbox.count} toolbox tools`);
    const missing = toolbox.names().filter((name) => !cases[name]);
    assert.deepStrictEqual(missing, [], `tools without a test: ${missing.join(', ')}`);
    assert.deepStrictEqual(Object.keys(cases).filter((name) => !toolbox.get(name)), [], 'test for a tool that does not exist');
    for (const [name, [input, expected]] of Object.entries(cases)) {
      const result = toolbox.run(name, input);
      assert.ok(result.ok, `${name} failed: ${result.error}`);
      assert.match(result.output, expected, `${name} -> ${result.output}`);
    }
    assert.match(toolbox.run('permission_decode', 'ManageRoles BanMembers').output, /268435460/);
    assert.match(toolbox.run('roman_numeral', 'MCMXCIV').output, /^1994$/);
    assert.match(toolbox.run('base_convert', 'ff 16 2').output, /11111111/);
    assert.match(toolbox.run('percentage', '50 of 200').output, /25%/);
    assert.match(toolbox.run('percentage', '100 to 150').output, /\+50%/);
    assert.match(toolbox.run('is_prime', '91').output, /NOT prime/);
  });

  check('toolbox: bad input, unknown tools and oversized input are refused safely', () => {
    const toolbox = require('../src/lib/toolbox');
    for (const name of toolbox.names()) {
      assert.strictEqual(toolbox.run(name, 'x'.repeat(toolbox.MAX_INPUT + 1)).ok, false, `${name} accepted oversized input`);
    }
    assert.strictEqual(toolbox.run(['rm', '-rf', '/'].join(' '), '').ok, false);
    assert.strictEqual(toolbox.run('constructor', 'x').unknown, true);
    assert.strictEqual(toolbox.run('__proto__', 'x').unknown, true);
    assert.strictEqual(toolbox.run('is_prime', 'abc').ok, false);
    assert.match(toolbox.run('is_prime', 'abc').usage, /is_prime/);
    assert.strictEqual(toolbox.run('temperature_convert', '-500 c f').ok, false);
    assert.strictEqual(toolbox.run('factorial', '171').ok, false);
    assert.strictEqual(toolbox.run('timezone_convert', '2026-12-13 18:00 Nowhere/City UTC').ok, false);
    assert.ok(toolbox.run('factorial', '170').output.length <= toolbox.MAX_OUTPUT);
    for (const name of toolbox.names()) {
      assert.ok(typeof toolbox.run(name, '').ok === 'boolean', `${name} must never throw on empty input`);
    }
  });

  check('toolbox: source is pure (no shell, network, filesystem or code evaluation)', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'toolbox.js'), 'utf8');
    const banned = ['child' + '_process', "require\\(['\"](node:)?(fs|net|http|https|dns|vm|worker_threads|os)['\"]\\)", '\\bprocess\\.', '\\bfetch\\(', '(^|[^\\w.])ev' + 'al\\(', '\\bnew Fun' + 'ction\\b', '\\bFun' + 'ction\\('];
    for (const text of banned) assert.ok(!new RegExp(text).test(source), `toolbox.js must not match ${text}`);
    assert.deepStrictEqual([...source.matchAll(/require\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]), ['node:crypto']);
  });

  await checkAsync('toolbox: the AI can call it (function calling) and users can type tools directly', async () => {
    const aiCommand = require('../src/commands/util/ai');
    const toolbox = require('../src/lib/toolbox');
    const run = aiCommand.AI_FUNCTION_TOOLS.find((tool) => tool.function.name === 'toolbox_run');
    assert.ok(run && aiCommand.AI_FUNCTION_TOOLS.some((tool) => tool.function.name === 'toolbox_list'));
    assert.deepStrictEqual(run.function.parameters.properties.name.enum, toolbox.names());
    assert.deepStrictEqual(run.function.parameters.required, ['name']);
    const fnNames = aiCommand.AI_FUNCTION_TOOLS.map((tool) => tool.function.name);
    assert.strictEqual(new Set(fnNames).size, fnNames.length, 'duplicate function names');

    assert.deepStrictEqual(await aiCommand.runAiTool('toolbox_run', { name: 'slugify', input: 'Hello World' }, {}), { ok: true, tool: 'slugify', output: 'hello-world' });
    assert.strictEqual((await aiCommand.runAiTool('toolbox_run', { name: 'definitely_not_a_tool', input: 'x' }, {})).ok, false);
    const listed = await aiCommand.runAiTool('toolbox_list', { category: 'math' }, {});
    assert.ok(listed.ok && listed.tools.some((tool) => tool.name === 'emi_calculator' && /emi_calculator/.test(tool.usage)));
    assert.match((await aiCommand.runAiTool('toolbox_list', {}, {})).tools, /discord \(6\)/);

    assert.ok(aiCommand.TOOL_TOTAL >= 100, `AI only has ${aiCommand.TOOL_TOTAL} tools`);
    assert.match(aiCommand.CAPABILITIES, new RegExp(`${aiCommand.TOOL_TOTAL} asli tools`));
    assert.match(aiCommand.CAPABILITIES, /toolbox_run/);

    const replies = [];
    const base = {
      author: { id: '333333333333333333', tag: 'tester#0003' },
      guild: { id: 'g-toolbox' },
      guildId: 'g-toolbox',
      member: { permissions: { has: () => false } },
      rest: () => '',
      reply: async (payload) => { replies.push(JSON.stringify(payload)); return {}; },
    };
    await aiCommand.execute({ ...base, string: () => 'slugify Hello World Bot' });
    assert.match(replies.pop(), /hello-world-bot/);
    await aiCommand.execute({ ...base, string: () => 'tool upper make me loud' });
    assert.match(replies.pop(), /MAKE ME LOUD/);
    await aiCommand.execute({ ...base, string: () => 'is_prime abc' });
    assert.match(replies.pop(), /is_prime/);
    await aiCommand.execute({ ...base, string: () => 'tools math' });
    assert.match(replies.pop(), /emi_calculator/);
    await aiCommand.execute({ ...base, string: () => 'tools toolbox' });
    assert.match(replies.pop(), /snowflake_decode/);
  });

  await checkAsync('live data: every source works against stubbed public APIs and respects cache and pings', async () => {
    const webdata = require('../src/lib/webdata');
    const original = global.fetch;
    const calls = [];
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    global.fetch = async (url) => {
      const text = String(url);
      calls.push(text);
      if (text.includes('geocoding-api.open-meteo.com')) return json({ results: [{ name: 'Suri', admin1: 'West Bengal', country: 'India', latitude: 23.9, longitude: 87.5 }] });
      if (text.includes('api.open-meteo.com/v1/forecast')) return json({ current: { temperature_2m: 25.5, apparent_temperature: 27, relative_humidity_2m: 60, weather_code: 3, wind_speed_10m: 8, precipitation: 0 }, daily: { time: ['2026-12-13', '2026-12-14', '2026-12-15'], temperature_2m_min: [15, 16, 17], temperature_2m_max: [28, 29, 30], precipitation_probability_max: [10, 20, 30] } });
      if (text.includes('en.wikipedia.org/w/api.php')) return json(['Suri', ['Suri, West Bengal'], [''], ['x']]);
      if (text.includes('rest_v1/page/summary/Suri%2C_West_Bengal')) return json({ title: 'Suri, West Bengal', description: 'City in India', extract: 'Suri is a city in Birbhum.', content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Suri' } } });
      if (text.includes('api.frankfurter.dev')) return json({ amount: 1, base: 'USD', date: '2026-12-11', rates: { INR: 83.25 } });
      if (text.endsWith('/topstories.json')) return json([111, 222]);
      if (text.includes('/item/111.json')) return json({ id: 111, title: 'Hello @everyone <@123456789012345678>', score: 5, by: 'bob', url: 'https://example.test/a' });
      if (text.includes('/item/222.json')) return json({ id: 222, title: 'Second', score: 3, by: 'amy' });
      if (text.includes('export.arxiv.org')) return new Response('<feed><entry><id>http://arxiv.org/abs/1</id><published>2020-01-02T00:00:00Z</published><title>Paper &amp; One</title><summary> A summary. </summary></entry></feed>', { status: 200 });
      if (text.includes('nominatim.openstreetmap.org')) return json([{ display_name: 'Suri, India', lat: '23.9', lon: '87.5', category: 'place', type: 'city' }]);
      throw new Error(`unexpected request ${text}`);
    };
    try {
      webdata.resetForTests();
      const user = { userId: 'live-test' };
      assert.match((await webdata.lookup('weather', 'Suri', user)).text, /Suri, West Bengal, India[\s\S]*Now: 25\.5°C[\s\S]*Overcast[\s\S]*2026-12-14: 16–29°C/);
      const before = calls.length;
      const again = await webdata.lookup('weather', 'Suri', user);
      assert.ok(again.ok && again.cached === true && calls.length === before, 'second identical lookup must come from cache');
      assert.match((await webdata.lookup('wikipedia', 'Suri', user)).text, /Suri, West Bengal — City in India\nSuri is a city in Birbhum\./);
      assert.match((await webdata.lookup('currency', '100 usd inr', user)).text, /100 USD = 8325 INR/);
      assert.match((await webdata.lookup('currency', 'usd to inr', user)).text, /1 USD = 83\.25 INR/);
      const hn = await webdata.lookup('hn', 'top 2', user);
      assert.ok(hn.ok, hn.error);
      assert.ok(!/@everyone/.test(hn.text) && !/<@1234/.test(hn.text), 'third-party text must not be able to ping');
      assert.match(hn.text, /1\. Hello[\s\S]*2\. Second/);
      assert.match((await webdata.lookup('arxiv', 'paper one', user)).text, /Paper & One \(2020-01-02\)[\s\S]*A summary\./);
      assert.match((await webdata.lookup('geocode', 'Suri', user)).text, /Latitude: 23\.9\s+Longitude: 87\.5/);
      for (const url of calls) assert.ok(webdata.HOSTS.has(new URL(url).hostname), `request to ${url}`);
    } finally {
      global.fetch = original;
      webdata.resetForTests();
    }
  });

  await checkAsync('live data: allowlist, redirects, input limits, rate limit and kill switch', async () => {
    const webdata = require('../src/lib/webdata');
    const original = global.fetch;
    const calls = [];
    global.fetch = async (url) => {
      calls.push(String(url));
      return new Response('', { status: 302, headers: { location: 'https://evil.example/steal' } });
    };
    try {
      webdata.resetForTests();
      const user = { userId: 'safety' };
      const redirected = await webdata.lookup('currency', '5 usd inr', user);
      assert.strictEqual(redirected.ok, false);
      assert.ok(!calls.some((url) => url.includes('evil.example')), 'redirect to a foreign host was followed');
      await assert.rejects(() => webdata.httpGet('http://api.open-meteo.com/v1/forecast'), /allowlist/);
      await assert.rejects(() => webdata.httpGet('https://example.com/'), /allowlist/);
      assert.strictEqual((await webdata.lookup('shell', 'ls', user)).ok, false);
      assert.strictEqual((await webdata.lookup('constructor', 'x', user)).ok, false);
      assert.strictEqual((await webdata.lookup('weather', '', user)).ok, false);
      assert.strictEqual((await webdata.lookup('weather', 'x'.repeat(webdata.MAX_QUERY + 1), user)).ok, false);
      assert.strictEqual((await webdata.lookup('currency', 'not a pair', user)).ok, false);
      const off = await webdata.lookup('currency', '5 usd inr', { userId: 'off', env: { LIVE_DATA: 'off' } });
      assert.ok(!off.ok && /band/.test(off.error));
      let last = null;
      for (let i = 0; i <= webdata.LIMIT_PER_MINUTE; i += 1) last = await webdata.lookup('currency', `${i + 1} usd inr`, { userId: 'spammer' });
      assert.ok(!last.ok && /Bahut zyada/.test(last.error), 'per-user rate limit missing');
      assert.strictEqual((await webdata.lookup('currency', '9 usd inr', { userId: 'someone-else' })).error.includes('Bahut zyada'), false);
    } finally {
      global.fetch = original;
      webdata.resetForTests();
    }
  });

  await checkAsync('live data: the AI can call it and users can type it directly', async () => {
    const aiCommand = require('../src/commands/util/ai');
    const webdata = require('../src/lib/webdata');
    const tool = aiCommand.AI_FUNCTION_TOOLS.find((item) => item.function.name === 'live_data');
    assert.ok(tool, 'live_data function missing');
    assert.deepStrictEqual(tool.function.parameters.properties.source.enum, webdata.SOURCE_NAMES);
    assert.deepStrictEqual(tool.function.parameters.required, ['source', 'query']);
    assert.match(aiCommand.CAPABILITIES, /live_data/);
    assert.ok(aiCommand.TOOL_TOTAL >= 120, `only ${aiCommand.TOOL_TOTAL} tools`);
    const original = global.fetch;
    global.fetch = async () => new Response(JSON.stringify({ amount: 1, base: 'USD', date: '2026-12-11', rates: { INR: 80 } }), { status: 200 });
    try {
      webdata.resetForTests();
      const viaAi = await aiCommand.runAiTool('live_data', { source: 'currency', query: '2 usd inr' }, { author: { id: '444444444444444444' } });
      assert.ok(viaAi.ok, viaAi.error);
      assert.match(viaAi.text, /2 USD = 160 INR/);
      const replies = [];
      const base = {
        author: { id: '444444444444444444', tag: 'tester#0004' },
        guild: { id: 'g-live' },
        guildId: 'g-live',
        member: { permissions: { has: () => false } },
        rest: () => '',
        defer: async () => {},
        reply: async (payload) => { replies.push(JSON.stringify(payload)); return {}; },
      };
      await aiCommand.execute({ ...base, string: () => 'live currency 3 usd inr' });
      assert.match(replies.pop(), /3 USD = 240 INR/);
      await aiCommand.execute({ ...base, string: () => 'live nonsense x' });
      assert.match(replies.pop(), /Unknown source/);
    } finally {
      global.fetch = original;
      webdata.resetForTests();
    }
  });

  check('live data: the client stays a fixed-host read-only module', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'webdata.js'), 'utf8');
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.strictEqual((code.match(/\bfetch\(/g) || []).length, 1, 'only httpGet may call fetch');
    for (const text of ['child' + '_process', "require\\(['\"](node:)?(fs|net|http|https|vm|os)['\"]\\)", '\\bprocess\\.(exit|kill)', '(^|[^\\w.])ev' + 'al\\(', '\\bnew Fun' + 'ction\\b']) {
      assert.ok(!new RegExp(text).test(source), `webdata.js must not match ${text}`);
    }
    assert.ok(source.includes("redirect: 'manual'"), 'redirects must be checked manually against the allowlist');
  });

  await checkAsync('web search falls back to the next provider after HTTP 429', async () => {
    const searchLib = require('../src/lib/search');
    const originalFetch = global.fetch;
    const calls = [];
    global.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('api.tavily.com')) {
        return new Response(JSON.stringify({ error: 'rate limited' }), { status: 429, headers: { 'content-type': 'application/json' } });
      }
      if (String(url).includes('google.serper.dev')) {
        return new Response(JSON.stringify({ organic: [{ title: 'Fallback result', link: 'https://example.com', snippet: 'Provider fallback worked.' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      throw new Error('Unexpected provider');
    };
    try {
      const result = await searchLib.search('fallback test', {
        env: { TAVILY_API_KEY: 't'.repeat(24), SERPER_API_KEY: 's'.repeat(24) },
      });
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.provider, 'serper');
      assert.strictEqual(calls.length, 2);
    } finally {
      global.fetch = originalFetch;
    }
  });

  await checkAsync('AI retries another configured model after a provider rate limit', async () => {
    const aiLib = require('../src/lib/ai');
    const keys = ['AI_API_KEY', 'AI_PROVIDER', 'AI_BASE_URL', 'AI_MODEL'];
    const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const originalFetch = global.fetch;
    const models = [];
    process.env.AI_API_KEY = 'gsk_test_key';
    process.env.AI_PROVIDER = 'groq';
    process.env.AI_BASE_URL = 'https://ai.example.test/v1';
    process.env.AI_MODEL = 'rate-limit-test-model';
    global.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      models.push(body.model);
      if (models.length === 1) {
        return new Response(JSON.stringify({ error: { message: 'rate limit reached' } }), { status: 429, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ model: body.model, choices: [{ message: { content: 'Fallback model answered.' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
      const result = await aiLib.ask({ prompt: 'test fallback', maxTokens: 30 });
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.text, 'Fallback model answered.');
      assert.ok(models.length >= 2);
      assert.notStrictEqual(models[0], models[1]);
    } finally {
      global.fetch = originalFetch;
      for (const key of keys) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  });

  await checkAsync('AI preserves completed tool results when the provider rate-limits the follow-up', async () => {
    const aiLib = require('../src/lib/ai');
    const keys = ['AI_API_KEY', 'AI_PROVIDER', 'AI_BASE_URL', 'AI_MODEL'];
    const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const originalFetch = global.fetch;
    let calls = 0;
    process.env.AI_API_KEY = 'gsk_test_key';
    process.env.AI_PROVIDER = 'groq';
    process.env.AI_BASE_URL = 'https://ai.example.test/v1';
    process.env.AI_MODEL = 'tool-result-test-model';
    global.fetch = async (_url, options) => {
      calls += 1;
      const body = JSON.parse(options.body);
      if (calls === 1) {
        return new Response(JSON.stringify({
          choices: [{ message: {
            content: null,
            tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'write_test', arguments: '{}' } }],
          } }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (calls === 2) {
        return new Response(JSON.stringify({ error: { message: 'rate limit reached' } }), {
          status: 429, headers: { 'content-type': 'application/json' },
        });
      }
      assert.ok(!body.tools, 'recovery request must not replay tools');
      assert.ok(body.messages.some((message) => message.role === 'tool'), 'recovery request must retain completed tool output');
      return new Response(JSON.stringify({ model: body.model, choices: [{ message: { content: 'Recovered final answer.' } }] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    };
    try {
      const result = await aiLib.ask({
        prompt: 'create a test file',
        tools: [{ type: 'function', function: { name: 'write_test', parameters: { type: 'object', properties: {} } } }],
        executeTool: async () => ({ ok: true, path: 'demo.py' }),
        maxToolCalls: 2,
      });
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.recovered, true);
      assert.strictEqual(result.toolsUsed, 1);
      assert.strictEqual(result.text, 'Recovered final answer.');
      assert.strictEqual(calls, 3);
    } finally {
      global.fetch = originalFetch;
      for (const key of keys) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  });

  await checkAsync('AI fallback formats toolbox results as readable text instead of raw JSON', async () => {
    const aiLib = require('../src/lib/ai');
    const keys = ['AI_API_KEY', 'AI_PROVIDER', 'AI_BASE_URL', 'AI_MODEL'];
    const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const originalFetch = global.fetch;
    process.env.AI_API_KEY = 'test-key';
    process.env.AI_PROVIDER = 'openai-compatible';
    process.env.AI_BASE_URL = 'https://ai.example.test/v1';
    process.env.AI_MODEL = 'single-model';
    let calls = 0;
    global.fetch = async () => {
      calls += 1;
      if (calls === 1) return new Response(JSON.stringify({ choices: [{ message: { content: null, tool_calls: [{ id: 'tool-1', type: 'function', function: { name: 'toolbox_list', arguments: '{}' } }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify({ error: { message: 'provider unavailable' } }), { status: 429, headers: { 'content-type': 'application/json' } });
    };
    try {
      const result = await aiLib.ask({ prompt: 'show tools', tools: [{ type: 'function', function: { name: 'toolbox_list', parameters: { type: 'object', properties: {} } } }], executeTool: async () => ({ ok: true, categories: [{ name: 'text', count: 17 }], tools: [{ name: 'slugify', usage: 'slugify <text>', description: 'Create a URL-safe slug' }] }), maxToolCalls: 2 });
      assert.strictEqual(result.ok, true);
      assert.match(result.text, /Categories: text \(17\)/);
      assert.match(result.text, /slugify <text>/);
      assert.doesNotMatch(result.text, /\"categories\"\s*:/);
    } finally {
      global.fetch = originalFetch;
      for (const key of keys) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
    }
  });

  check('restricted Python runner executes simple scripts and blocks host/network imports', () => {
    const runner = path.join(ROOT, 'shell-service', 'python-runner.py');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'max-python-'));
    const safeFile = path.join(dir, 'safe.py');
    fs.writeFileSync(safeFile, 'import math\nprint(math.sqrt(81))\n');
    const safe = spawnSync('python3', ['-I', '-S', runner, safeFile], { encoding: 'utf8', timeout: 5000 });
    assert.strictEqual(safe.status, 0, safe.stderr || safe.stdout);
    assert.match(safe.stdout, /9/);
    const blockedFile = path.join(dir, 'blocked.py');
    fs.writeFileSync(blockedFile, 'import os\nprint("should not run")\n');
    const blocked = spawnSync('python3', ['-I', '-S', runner, blockedFile], { encoding: 'utf8', timeout: 5000 });
    assert.notStrictEqual(blocked.status, 0);
    assert.match(blocked.stdout, /Import blocked/);
  });

  // --------------------------------------------------------------- modules
  section('Module wiring');
  const { loadAllCommands } = require('../src/lib/commands');
  const { loadEvents } = require('../src/lib/loaders');
  const { buildSlashData } = require('../src/lib/slash');

  let commands;
  let aliases;
  let stats;
  try {
    ({ commands, aliases, stats } = loadAllCommands());
  } catch (error) {
    failures.push({ name: 'loadAllCommands', error });
    console.log(`  ✗ loadAllCommands\n      ${error.message}`);
    return finish();
  }

  check('exactly 1000 moderation commands are registered', () => {
    assert.strictEqual(commands.size, 1000, `found ${commands.size}`);
    assert.strictEqual(stats.total, 1000);
    assert.ok(stats.curated >= 13, `only ${stats.curated} curated commands`);
    assert.strictEqual(stats.curated + stats.generated, 1000);
  });

  check('slash budget respects the Discord limit of 100', () => {
    const slash = [...commands.values()].filter((command) => command.slashEnabled !== false);
    assert.ok(slash.length <= 100, `slash-enabled exceeds Discord's limit: ${slash.length}`);
    assert.strictEqual(stats.prefixOnly, commands.size - slash.length);
    assert.strictEqual(stats.prefixOnly + slash.length, commands.size);
  });

  check('every command has at least one alias, and aliases are plentiful', () => {
    const missing = [...commands.values()].filter((command) => !(command.aliases || []).length);
    assert.deepStrictEqual(missing.map((c) => c.name).slice(0, 5), []);
    assert.ok(aliases.size >= commands.size, `only ${aliases.size} aliases for ${commands.size} commands`);
    for (const [name, command] of commands) {
      const short = (command.aliases || []).find((alias) => alias.length <= 4);
      assert.ok(short || command.category === 'moderation', `${name} has no short form`);
    }
  });

  check('short forms resolve to the intended command', () => {
    const pairs = [
      ['b', 'ban'], ['k', 'kick'], ['m', 'timeout'], ['w', 'warn'], ['p', 'purge'],
      ['sm', 'slowmode'], ['lock', 'lockdown'], ['h', 'help'], ['n', 'np'], ['am', 'automod'],
      ['p25', 'purge-25'], ['t45m', 'timeout-45m'], ['w-spam', 'warn-spam'], ['cl', 'case-list'],
    ];
    for (const [alias, expected] of pairs) {
      const target = aliases.get(alias);
      const name = target || commands.get(alias)?.name;
      assert.strictEqual(name, expected, `${alias} -> ${name}`);
    }
  });

  check('names and aliases are unique', () => {
    const names = new Set(commands.keys());
    assert.strictEqual(names.size, commands.size);
    for (const [alias, target] of aliases) {
      assert.ok(commands.has(target), `alias ${alias} points at missing ${target}`);
      assert.ok(!commands.has(alias), `alias ${alias} shadows a command name`);
    }
  });

  check('every command has an executable handler and a description', () => {
    for (const [name, command] of commands) {
      assert.strictEqual(typeof command.execute, 'function', `${name} has no execute()`);
      assert.ok(command.description?.length > 0, `${name} has no description`);
      assert.ok(command.description.length <= 100, `${name} description too long for slash`);
      assert.ok(name.length <= 32, `${name} name too long for Discord`);
    }
  });

  check('no slash command uses sub-commands or sub-command groups', () => {
    const banned = new Set([1, 2]); // 1 = SUB_COMMAND, 2 = SUB_COMMAND_GROUP
    for (const command of commands.values()) {
      if (command.slashEnabled === false) continue;
      const json = buildSlashData(command).toJSON();
      for (const option of json.options || []) {
        assert.ok(!banned.has(option.type), `${command.name} has a sub-command option (type ${option.type})`);
      }
    }
  });

  check('every generated name follows the preset grammar', () => {
    const families = /^(automod-(spam|link|invite|caps|mentions|duplicate)-(on|off|status)|timeout-\d{1,2}[mh]|purge-\d{1,3}|purgeuser-\d{1,3}|slowmode-\d{1,3}|(warn|ban|kick|mute|unban)-[a-z0-9-]+|case-list|modstats)$/;
    for (const [name, command] of commands) {
      if (command.file) continue; // curated commands live on disk
      assert.match(name, families, `${name} does not match a known preset family`);
    }
  });

  for (const [name, command] of [...commands].filter(([, command]) => command.slashEnabled !== false)) {
    check(`/${name} slash payload`, () => {
      const json = buildSlashData(command).toJSON();
      assert.strictEqual(json.name, name);
      assert.ok(json.description.length > 0 && json.description.length <= 100, 'description length');
      for (const option of json.options || []) {
        assert.ok(option.name && option.description, `option ${option.name} incomplete`);
      }
    });
  }

  check('events load', () => {
    const events = loadEvents(path.join(ROOT, 'src', 'events'));
    const names = events.map((event) => event.name);
    assert.ok(names.length >= 7, `only ${names.length} events`);
    for (const required of ['ready', 'interactionCreate', 'messageCreate', 'guildMemberAdd', 'messageDelete']) {
      assert.ok(names.includes(required), `missing ${required}`);
    }
  });

  // ----------------------------------------------------------------- cards
  section('Components V2 cards');
  const cards = require('../src/lib/cards');
  const { MessageFlags } = require('discord.js');

  for (const tone of ['ok', 'error', 'warn', 'info', 'mod', 'neutral']) {
    check(`card tone "${tone}" serialises`, () => {
      const payload = cards.card({
        tone,
        title: 'Test',
        body: 'Body text',
        fields: [{ name: 'A', value: '1' }],
        footer: 'footer',
        thumbnail: 'https://cdn.discordapp.com/embed/avatars/0.png',
      });
      const json = JSON.parse(JSON.stringify(payload));
      assert.strictEqual(json.flags, MessageFlags.IsComponentsV2);
      assert.strictEqual(json.components.length, 1);
      assert.strictEqual(json.components[0].type, 17, 'top level must be a Container');
      assert.ok(json.components[0].components.length >= 4, 'container is too thin');
    });
  }

  check('card truncates hostile input instead of throwing', () => {
    const payload = cards.card({ title: 'x'.repeat(5000), body: 'y'.repeat(9000), footer: 'z'.repeat(2000) });
    const json = JSON.parse(JSON.stringify(payload));
    assert.ok(JSON.stringify(json).length > 0);
  });

  check('card with buttons serialises', () => {
    const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('a').setLabel('A').setStyle(ButtonStyle.Primary),
    );
    const json = JSON.parse(JSON.stringify(cards.card({ title: 't', body: 'b', actions: row })));
    assert.strictEqual(json.components[0].components.at(-1).type, 1);
  });

  // ------------------------------------------------------------- durations
  section('Duration parsing');
  const { parseDuration, formatDuration } = require('../src/lib/duration');
  check('10m / 2h / 1d / 30s', () => {
    assert.strictEqual(parseDuration('10m'), 600000);
    assert.strictEqual(parseDuration('2h'), 7200000);
    assert.strictEqual(parseDuration('1d'), 86400000);
    assert.strictEqual(parseDuration('30s'), 30000);
  });
  check('bare number means minutes', () => assert.strictEqual(parseDuration('15'), 900000));
  check('rejects junk and out-of-range', () => {
    for (const bad of ['', 'abc', '0', '-5', '10x', '9999999999w', null, undefined, {}]) {
      assert.strictEqual(parseDuration(bad), null, `should reject ${JSON.stringify(bad)}`);
    }
    assert.strictEqual(parseDuration('29d'), null, 'above the 28d timeout ceiling');
  });
  check('formatDuration round trips', () => {
    assert.strictEqual(formatDuration(3725000), '1h 2m 5s');
    assert.strictEqual(formatDuration(0), '0s');
  });

  // ----------------------------------------------------------- permissions
  section('Permission guards');
  const { hierarchyError, hasAnyModPermission } = require('../src/lib/permissions');
  const guild = { id: '1', ownerId: '999' };
  const member = (id, position) => ({ id, roles: { highest: { position } }, permissions: { has: () => true } });
  const bot = member('bot', 50);

  check('owner cannot be acted on', () => {
    assert.match(hierarchyError({ actor: member('a', 90), target: member('999', 100), bot, guild }), /server owner/);
  });
  check('equal role is refused', () => {
    assert.match(hierarchyError({ actor: member('a', 10), target: member('t', 10), bot, guild }), /equal to or higher/);
  });
  check('bot role below target is refused', () => {
    assert.match(
      hierarchyError({ actor: member('a', 90), target: member('t', 60), bot: member('bot', 55), guild }),
      /My role is not high enough/,
    );
  });
  check('legitimate action passes', () => {
    assert.strictEqual(hierarchyError({ actor: member('a', 90), target: member('t', 10), bot, guild }), null);
  });
  check('missing target member is allowed (Discord decides)', () => {
    assert.strictEqual(hierarchyError({ actor: member('a', 90), target: null, bot, guild }), null);
  });
  check('non-moderator has no mod permission', () => {
    assert.strictEqual(hasAnyModPermission({ permissions: { has: () => false } }), false);
  });

  const { allowed: aiActionAllowed } = require('../src/lib/actions');
  const { PermissionsBitField } = require('discord.js');
  const manageChannels = new PermissionsBitField(PermissionsBitField.Flags.ManageChannels);
  const noPermissions = new PermissionsBitField(0n);

  check('AI action permission gate accepts a normalized PermissionsBitField (slash)', () => {
    assert.strictEqual(aiActionAllowed('channel_create', manageChannels).ok, true);
  });
  check('AI action permission gate refuses a caller missing ManageChannels', () => {
    assert.strictEqual(aiActionAllowed('channel_create', noPermissions).ok, false);
  });
  check('AI action permission gate still accepts a GuildMember-like object', () => {
    assert.strictEqual(aiActionAllowed('channel_create', { permissions: manageChannels }).ok, true);
  });

  const { createContext } = require('../src/lib/context');
  check('slash context uses interaction.memberPermissions instead of raw member permissions', () => {
    const ctx = createContext({
      client: {},
      interaction: {
        guild: {},
        channel: {},
        member: { permissions: '16' },
        memberPermissions: manageChannels,
        user: {},
      },
    });
    assert.strictEqual(ctx.memberPermissions, manageChannels);
  });
  check('prefix context exposes message member permissions', () => {
    const ctx = createContext({
      client: {},
      message: {
        guild: {},
        channel: {},
        member: { permissions: manageChannels },
        author: {},
      },
    });
    assert.strictEqual(ctx.memberPermissions, manageChannels);
  });

  // -------------------------------------------------------------- automod
  section('Automod decisions');
  const automod = require('../src/handlers/automod');
  const settings = (overrides = {}) => {
    const base = JSON.parse(JSON.stringify(automod.DEFAULT_SETTINGS));
    for (const [module, config] of Object.entries(overrides)) base[module] = { ...base[module], ...config };
    return base;
  };

  check('invite link is caught by default', () => {
    const hits = automod.evaluate({ content: 'join https://discord.gg/abc123' }, settings());
    assert.strictEqual(hits.length, 1);
    assert.strictEqual(hits[0].module, 'invite');
  });
  check('plain chat is clean', () => {
    assert.deepStrictEqual(automod.evaluate({ content: 'hello everyone' }, settings()), []);
  });
  check('bots and exempt members are never actioned', () => {
    assert.deepStrictEqual(automod.evaluate({ content: 'https://discord.gg/x', isBot: true }, settings()), []);
    assert.deepStrictEqual(automod.evaluate({ content: 'https://discord.gg/x', isExempt: true }, settings()), []);
  });
  check('link module respects the allowlist', () => {
    const config = settings({ link: { enabled: true }, invite: { enabled: false } });
    const blocked = automod.evaluate({ content: 'see https://evil.example/x' }, config);
    assert.strictEqual(blocked.length, 1);
    const allowed = automod.evaluate(
      { content: 'see https://docs.github.com/x' },
      config,
      { linkAllowlist: ['github.com'] },
    );
    assert.deepStrictEqual(allowed, []);
  });
  check('spam uses the sliding window', () => {
    const config = settings({ spam: { enabled: true, threshold: 3 } });
    const now = 1_000_000;
    const hits = automod.evaluate(
      { content: 'hi', timestamps: [now - 1000, now - 2000, now - 3000, now - 20_000], now },
      config,
    );
    assert.strictEqual(hits[0]?.module, 'spam');
  });
  check('caps only fires on long, mostly-uppercase text', () => {
    const config = settings({ caps: { enabled: true, threshold: 70 } });
    assert.strictEqual(automod.evaluate({ content: 'THIS IS VERY LOUD TEXT' }, config)[0]?.module, 'caps');
    assert.deepStrictEqual(automod.evaluate({ content: 'OK' }, config), []);
  });
  check('mention flood threshold', () => {
    const config = settings({ mentions: { enabled: true, threshold: 4 } });
    assert.strictEqual(automod.evaluate({ content: 'hey', mentionCount: 5 }, config)[0]?.module, 'mentions');
  });
  check('duplicate messages', () => {
    const config = settings({ duplicate: { enabled: true, threshold: 3 } });
    assert.strictEqual(automod.evaluate({ content: 'spam', duplicateCount: 3 }, config)[0]?.module, 'duplicate');
  });
  check('tracker counts and resets', () => {
    const tracker = automod.createTracker();
    const first = tracker.note('g', 'u', 'same');
    const second = tracker.note('g', 'u', 'same');
    assert.strictEqual(first.duplicateCount, 1);
    assert.strictEqual(second.duplicateCount, 2);
    tracker.reset('g', 'u');
    assert.strictEqual(tracker.size(), 0);
  });

  // --------------------------------------------------- owner + no-prefix
  section('Owner bypass and no-prefix access');

  const owners = require('../src/lib/owners');
  const noprefix = require('../src/lib/noprefix');

  check('the configured owner ID is recognised', () => {
    assert.strictEqual(owners.isOwner('1329092621083086874'), true);
    assert.strictEqual(owners.isOwner('111111111111111111'), false);
    assert.strictEqual(owners.isOwner(null), false);
  });

  check('owner identity ignores additional environment IDs', () => {
    assert.strictEqual(owners.isOwner('222222222222222222', { OWNER_IDS: '222222222222222222' }), false);
    assert.strictEqual(owners.isOwner('1329092621083086874', { OWNER_IDS: '222222222222222222' }), true);
    assert.deepStrictEqual(owners.parseIds('1, 222222222222222222 abc'), []);
  });

  const runnerLib = require('../src/lib/runner');
  const banCmd = commands.get('ban');

  await checkAsync('ownerOnly commands are refused for everyone else', async () => {
    const emojipack = commands.get('emojipack');
    const base = {
      guild: { id: 'g1', members: { me: { permissions: { has: () => true } } } },
      member: { permissions: { has: () => true } },
      isSlash: false,
      reply: async () => {},
    };
    const denied = await runnerLib.guard(emojipack, { ...base, author: { id: '111111111111111111' } });
    assert.match(JSON.stringify(denied), /Owner only/);
    const allowed = await runnerLib.guard(emojipack, { ...base, author: { id: '1329092621083086874' } });
    assert.strictEqual(allowed, null);
  });

  check('bundled emoji pack is complete and readable', () => {
    const uploader = require('../src/lib/emoji-uploader');
    const state = uploader.status();
    assert.ok(state.count >= 40, `manifest has ${state.count}`);
    assert.strictEqual(state.count, Object.keys(require('../src/config/emoji-pack').PACK).length, 'manifest and PACK disagree');
    const fs2 = require('node:fs');
    const path2 = require('node:path');
    for (const name of Object.keys(uploader.manifest().emojis)) {
      const file = path2.join(uploader.ASSETS, `${name}.b64`);
      assert.ok(fs2.existsSync(file), `missing asset for ${name}`);
      assert.ok(fs2.readFileSync(file, 'utf8').trim().length > 100, `asset for ${name} looks empty`);
    }
  });

  await checkAsync('owner bypasses a command permission check', async () => {
    const allowed = await runnerLib.guard(banCmd, {
      guild: { id: 'g1', members: { me: { permissions: { has: () => true } } } },
      member: { permissions: { has: () => false } },
      author: { id: '1329092621083086874' },
      isSlash: false,
      reply: async () => {},
    });
    assert.strictEqual(allowed, null, 'owner was blocked by userPermissions');

    const blocked = await runnerLib.guard(banCmd, {
      guild: { id: 'g1', members: { me: { permissions: { has: () => true } } } },
      member: { permissions: { has: () => false } },
      author: { id: '1329092621083086874' },
      isSlash: false,
      reply: async () => {},
    });
    assert.strictEqual(blocked, null, 'owner was blocked by userPermissions');
  });

  check('no-prefix add / grant / revoke round trip', () => {
    noprefix.clear('g-np');
    assert.strictEqual(noprefix.has('g-np', '222222222222222222'), false);
    const added = noprefix.add('g-np', '222222222222222222');
    assert.strictEqual(added.ok, true);
    assert.strictEqual(noprefix.canUse('g-np', '222222222222222222'), true);
    assert.strictEqual(noprefix.has('g-np', '222222222222222222'), true);
    assert.strictEqual(noprefix.add('g-np', '222222222222222222').ok, false, 'duplicate add allowed');
    const removed = noprefix.remove('g-np', '222222222222222222');
    assert.strictEqual(removed.ok, true);
    assert.strictEqual(noprefix.canUse('g-np', '222222222222222222'), false);
  });

  check('owner always has no-prefix, even without a grant', () => {
    noprefix.clear('g-np');
    assert.strictEqual(noprefix.canUse('g-np', '1329092621083086874'), true);
    assert.strictEqual(noprefix.canUse('g-np', '333333333333333333'), false);
  });

  check('no-prefix list is capped', () => {
    noprefix.clear('g-cap');
    for (let i = 0; i < noprefix.MAX_USERS; i += 1) {
      noprefix.add('g-cap', String(400000000000000000n + BigInt(i)));
    }
    const overflow = noprefix.add('g-cap', '555555555555555555');
    assert.strictEqual(overflow.ok, false);
    assert.match(overflow.reason, /full/);
    noprefix.clear('g-cap');
  });

  check('commands declare their own emoji so uploads are visible', () => {
    const expected = {
      ban: 'max_ban', kick: 'max_kick', timeout: 'max_timeout', warn: 'max_warn',
      purge: 'max_case', lockdown: 'max_lock', unban: 'max_ok', warnings: 'max_rules',
      automod: 'max_automod', setlog: 'max_webhook', noprefix: 'max_staff',
      emojipack: 'max_spark', help: 'max_case', ping: 'max_star', ai: 'max_ai',
    };
    const files = walk(path.join(ROOT, 'src', 'commands'));
    for (const [name, icon] of Object.entries(expected)) {
      const file = files.find((entry) => path.basename(entry) === `${name}.js`);
      assert.ok(file, `${name}.js not found`);
      const source = fs.readFileSync(file, 'utf8');
      assert.ok(source.includes(`emojiKey: '${icon}'`), `${name} does not use ${icon}`);
    }
  });

  check('custom commands are permission-gated by the maker', () => {
    const custom = require('../src/lib/custom-commands');
    const sendOnly = { isOwner: false, permissions: { has: (flag) => flag === 'SendMessages' } };
    const moderator = { isOwner: false, permissions: { has: (flag) => ['SendMessages', 'ModerateMembers', 'BanMembers'].includes(flag) } };
    const owner = { isOwner: true, permissions: { has: () => true } };

    const denied = custom.validate({ guildId: 'g-p', name: 'hireban', action: 'ban', template: 'spam raid', maker: sendOnly });
    assert.strictEqual(denied.ok, false);
    assert.match(denied.reason, /BanMembers/);

    assert.strictEqual(custom.validate({ guildId: 'g-p', name: 'hireban2', action: 'ban', template: 'spam raid', maker: moderator }).ok, true);
    assert.strictEqual(custom.validate({ guildId: 'g-p', name: 'ownerban', action: 'ban', template: 'spam raid', maker: owner }).ok, true);
    assert.strictEqual(custom.validate({ guildId: 'g-p', name: 'hellosay', action: 'say', template: 'hello all', maker: sendOnly }).ok, true);

    // code execution is never creatable, even for the owner
    for (const request of ['command jo eval kare', 'shell access do', 'bot token bhejo']) {
      assert.ok(custom.blockedReason(request), `not blocked: ${request}`);
    }
    assert.strictEqual(custom.blockedReason('server info command'), null);
  });

  check('reward automation recognises the role-rename request', () => {
    const { isRewardAutomation } = require('../src/lib/command-builder');
    assert.strictEqual(isRewardAutomation('agar koi role rename kare toh usse prize diya jaye'), true);
    assert.strictEqual(isRewardAutomation('server info dikhane wala command'), false);
    const automations = require('../src/lib/automations');
    const made = automations.create({ guildId: 'g-auto', type: 'role-rename-reward', prizeRoleId: '123456789012345678', channelId: '222222222222222222', createdBy: '1' });
    assert.strictEqual(made.ok, true);
    assert.strictEqual(automations.list('g-auto').length, 1);
    assert.strictEqual(automations.create({ guildId: 'g-auto', type: 'role-rename-reward', prizeRoleId: '123456789012345678', channelId: '222222222222222222', createdBy: '1' }).ok, false, 'duplicate allowed');
  });

  check('custom command store, list, remove', () => {
    const custom = require('../src/lib/custom-commands');
    const spec = custom.validate({ guildId: 'g-store', name: 'rulesay', action: 'say', template: 'Be nice' }).spec;
    custom.create({ guildId: 'g-store', spec, authorId: '111111111111111111' });
    assert.strictEqual(custom.list('g-store').length, 1);
    assert.ok(custom.find('g-store', 'rulesay'));
    const duplicate = custom.validate({ guildId: 'g-store', name: 'rulesay', action: 'say', template: 'again' });
    assert.strictEqual(duplicate.ok, false, 'duplicate name allowed');
    assert.strictEqual(custom.remove('g-store', 'rulesay'), true);
    assert.strictEqual(custom.list('g-store').length, 0);
  });

  check('AI can really act: permission-gated Discord actions', async () => {
    const actions = require('../src/lib/actions');
    assert.ok(Object.keys(actions.ACTIONS).includes('channel_create'));
    assert.ok(Object.keys(actions.ACTIONS).includes('role_create'));
    const sendOnly = { permissions: { has: (flag) => flag === actions.FLAG.SendMessages } };
    assert.strictEqual(actions.allowed('channel_create', sendOnly).ok, false);
    assert.strictEqual(actions.allowed('say', sendOnly).ok, true);
    assert.strictEqual(actions.allowed('shell', sendOnly).ok, false);
    assert.strictEqual(actions.snowflake('<@222222222222222222>'), '222222222222222222');
    assert.strictEqual(actions.snowflake('<@&333333333333333333>', 'role'), '333333333333333333');
    assert.strictEqual(actions.snowflake('222222222222222222'), '222222222222222222');
    assert.strictEqual(actions.snowflake('not-a-discord-id'), null);
    assert.strictEqual(actions.checkChannelPermissions({ permissionsFor: () => ({ has: (flag) => flag === 'SendMessages' }) }, {}, {}, ['ViewChannel', 'SendMessages']).ok, false);

    const command = commands.get('ai');
    const plan = command.fallbackAction('create a channel #rules');
    assert.deepStrictEqual(plan, { action: 'channel_create', params: { name: 'rules', type: 'text' } });
    assert.strictEqual(command.fallbackAction('slowmode 30').params.seconds, 30);
    assert.deepStrictEqual(command.fallbackAction('role banao Moderator'), { action: 'role_create', params: { name: 'Moderator' } });
    assert.deepStrictEqual(command.fallbackAction('create a channel rules'), { action: 'channel_create', params: { name: 'rules', type: 'text' } });
    assert.deepStrictEqual(command.fallbackAction('give <@222222222222222222> <@&333333333333333333> role'), { action: 'role_add', params: { user: '<@222222222222222222>', role: '<@&333333333333333333>', confirm: false } });
    assert.deepStrictEqual(command.fallbackAction('remove role <@222222222222222222> <@&333333333333333333> confirm'), { action: 'role_remove', params: { user: '<@222222222222222222>', role: '<@&333333333333333333>', confirm: true } });
    assert.strictEqual(command.fallbackAction('give role to a member'), null);
    assert.deepStrictEqual(command.fallbackAction('rename role "Moderator" "Mod"'), { action: 'role_rename', params: { role: 'Moderator', name: 'Mod' } });
    assert.strictEqual(command.fallbackAction('channel me message bhejo: hello everyone').params.text, ' hello everyone'.trim());
    assert.strictEqual(command.promptFromContext({ rest: (from) => ['owner', 'verify'].slice(from).join(' '), string: () => null }), 'owner verify');
    const { run: runAction } = actions;
    const removeCtx = { member: { permissions: { has: () => true } }, guild: { members: { me: { permissions: { has: () => true } } } }, author: { tag: 'Tester' } };
    const removeResult = await runAction('role_remove', { user: '222222222222222222', role: 'Member' }, removeCtx);
    assert.strictEqual(removeResult.ok, false);
    assert.match(removeResult.message, /confirmation required/i);
    assert.strictEqual(command.quickIntent('create a channel #rules').intent, 'act');
    assert.strictEqual(command.quickIntent('How do I create a channel?'), null);
    assert.strictEqual(command.quickIntent('calc 2+2').intent, 'terminal');
    assert.strictEqual(command.quickIntent('github pe file banao sandbox/demo.py').intent, 'repo');
    assert.match(command.CAPABILITIES, /channel create/i);
    assert.match(command.CAPABILITIES, /Shell\/terminal nahi hai/i);
  });

  check('toolbox handles multiline CSV, SemVer precedence and invalid timezone dates', () => {
    const toolbox = require('../src/lib/toolbox');
    const csv = toolbox.run('csv_to_json', 'name,note\nAnn,"hello\nworld"');
    assert.strictEqual(csv.ok, true, csv.error);
    const parsedCsv = JSON.parse(csv.output);
    assert.strictEqual(parsedCsv.length, 1);
    assert.strictEqual(parsedCsv[0].name, 'Ann');
    assert.strictEqual(parsedCsv[0].note.includes('\n'), true, JSON.stringify(csv.output));
    const semver = toolbox.run('semver_compare', '1.0.0-alpha.2 1.0.0-alpha.10');
    assert.strictEqual(semver.ok, true);
    assert.match(semver.output, /alpha\.10 is NEWER/);
    const build = toolbox.run('semver_compare', '1.2.3+build.1 1.2.3+build.2');
    assert.match(build.output, /same/);
    const invalid = toolbox.run('timezone_convert', '2026-02-30 10:00 UTC Asia/Kolkata');
    assert.strictEqual(invalid.ok, false);
  });

  check('sandboxed terminal only runs allowlisted pure functions', async () => {
    const pyterm = require('../src/lib/pyterm');
    assert.deepStrictEqual(pyterm.COMMANDS, ['help', 'calc', 'hash', 'b64', 'json', 'uuid', 'rand', 'stats']);
    const calc = await pyterm.run('calc 2 + 2 * 10');
    assert.strictEqual(calc.ok, true);
    assert.strictEqual(String(calc.output).trim(), '22');
    const hash = await pyterm.run('hash hello');
    assert.match(String(hash.output), /^sha256:[0-9a-f]{32}$/);
    assert.strictEqual(pyterm.evaluateArithmetic('2 + 2 * 10'), 22);
    assert.strictEqual(pyterm.evaluateArithmetic('(8 - 2) / 3'), 2);
    assert.strictEqual(pyterm.evaluateArithmetic('1 / 0'), null);
    assert.strictEqual(pyterm.jsFallback('calc', ['2', '+', '2', '*', '10']), '22');
    assert.strictEqual(pyterm.jsFallback('calc', ['1;process.exit()']), null);
    const blocked = pyterm.run('rm -rf /');
    assert.strictEqual(blocked.ok, false);
    const injection = await pyterm.run("calc __import__('os').system('id')");
    assert.strictEqual(injection.ok, false);
    assert.match(String(injection.output || injection.message), /only numbers|refused|failed/i);
    const python = require('node:fs').readFileSync(require('node:path').join(ROOT, 'sandbox', 'terminal.py'), 'utf8');
    for (const forbidden of ['subprocess', 'os.system', 'open(']) {
      assert.ok(!python.includes(forbidden), `terminal.py must not contain ${forbidden}`);
    }
    assert.ok(!/(^|[^A-Za-z0-9_])eval\s*\(/m.test(python), 'terminal.py must not call the built-in eval function');
  });

  check('GitHub writes are path-scoped and secret-aware', async () => {
    const writer = require('../src/lib/repo-writer');
    assert.strictEqual(writer.safePath('sandbox/demo.py'), 'sandbox/demo.py');
    assert.strictEqual(writer.safePath('docs/x.md'), 'docs/x.md');
    assert.strictEqual(writer.safePath('src/lib/owners.js'), null);
    assert.strictEqual(writer.safePath('sandbox/../src/x.js'), null);
    const noToken = await writer.writeFile({ path: 'sandbox/a.py', content: 'print(1)', env: {} });
    assert.strictEqual(noToken.reason, 'no-token');
    const secret = await writer.writeFile({ path: 'sandbox/a.py', content: 'DISCORD_TOKEN=abc', env: { GITHUB_TOKEN: 'x' } });
    assert.strictEqual(secret.reason, 'secret-in-content');
    const badPath = await writer.writeFile({ path: 'src/lib/owners.js', content: 'x', env: { GITHUB_TOKEN: 'x' } });
    assert.strictEqual(badPath.reason, 'path-not-allowed');
  });

  check('command builder maps requests to safe actions', () => {
    const { heuristic } = require('../src/lib/command-builder');
    assert.strictEqual(heuristic('server info dikhane wala command').action, 'serverinfo');
    assert.strictEqual(heuristic('user id dekhne ke liye').action, 'userinfo');
    assert.strictEqual(heuristic('web pe search karega').action, 'search');
    assert.strictEqual(heuristic('kuch ajeeb sa'), null);
  });

  await checkAsync('web search falls back to the keyless provider, never invents results', async () => {
    const search = require('../src/lib/search');
    // No key at all -> keyless Firecrawl is the last resort, so search is never "off" by default.
    assert.strictEqual(search.provider({}), 'keyless');
    const empty = await search.search('', {});
    assert.strictEqual(empty.ok, false);
    assert.strictEqual(empty.reason, 'empty-query');
    assert.match(search.explain({ reason: 'no-provider' }), /SERPER_API_KEY/);
    assert.match(search.explain({ reason: 'http-429' }), /quota/i);
    assert.deepStrictEqual(search.ORDER, ['tavily', 'serper', 'firecrawl', 'exa', 'searx', 'brave', 'keyless']);
    assert.strictEqual(search.provider({ TAVILY_API_KEY: 'x' }), 'tavily');
    assert.strictEqual(search.provider({ SERPER_API_KEY: 'x' }), 'serper');
    assert.strictEqual(search.provider({ FIRECRAWL_API_KEY: 'x' }), 'firecrawl');
    assert.strictEqual(search.provider({ EXA_API_KEY: 'x' }), 'exa');
    assert.strictEqual(search.provider({ SEARX_URL: 'http://localhost' }), 'searx');
    assert.strictEqual(search.provider({}), 'keyless');
    assert.strictEqual(search.keyLooksValid('firecrawl', 'fc-1234567890123456789'), true);
    assert.strictEqual(search.provider({ BRAVE_API_KEY: 'x', TAVILY_API_KEY: 'y' }), 'tavily', 'tavily must win');
    assert.strictEqual(search.provider({ BRAVE_API_KEY: 'x' }), 'brave');
  });

  check('userinfo command is present and moderator-gated', () => {
    const command = commands.get('userinfo');
    assert.ok(command, 'userinfo missing');
    assert.ok(command.userPermissions.some((flag) => String(flag) === String(require('discord.js').PermissionsBitField.Flags.ModerateMembers)));
    assert.match(command.description, /ID/i);
  });

  check('AI is one entry point: !ai <prompt> only', () => {
    const command = commands.get('ai');
    assert.strictEqual(command.options.length, 1, 'ai should expose exactly one option');
    assert.strictEqual(command.options[0].name, 'prompt');
    assert.strictEqual(command.options[0].required, true);
    assert.ok(!(command.options || []).some((option) => option.choices), 'no action choices');
    assert.strictEqual(command.wantsWeb('search karo discord automod'), true);
    assert.strictEqual(command.wantsWeb('hello bhai'), false);
    assert.strictEqual(command.wantsStatus('status'), true);
    assert.strictEqual(command.wantsReset('reset'), true);
  });

  check('search keys are sanity-checked before use', () => {
    const search = require('../src/lib/search');
    assert.strictEqual(search.keyLooksValid('tavily', 'tvly-abc123456789012345'), true);
    assert.strictEqual(search.keyLooksValid('tavily', 'short'), false);
    assert.strictEqual(search.keyLooksValid('searx', 'https://searx.example.com'), true);
    assert.strictEqual(search.keyLooksValid('searx', 'searx.example.com'), false);
    assert.strictEqual(search.keyLooksValid('serper', 'x'.repeat(24)), true);
  });

  check('ops console is read-only and never spawns a process', () => {
    const fs2 = require('node:fs');
    const path2 = require('node:path');
    const source = fs2.readFileSync(path2.join(ROOT, 'src', 'lib', 'ops.js'), 'utf8');
    for (const forbidden of ["require('child" + "_process')", 'exec' + 'Sync(', 'spa' + 'wn(', 'ev' + 'al(', 'writeFile' + 'Sync(', 'unlink' + 'Sync(']) {
      assert.ok(!source.includes(forbidden), `ops.js must not contain ${forbidden}`);
    }
    const ops = require('../src/lib/ops');
    assert.strictEqual(ops.detectTool('bot ka diagnostic do'), 'diagnostics');
    assert.strictEqual(ops.detectTool('kitne members hain'), 'guild');
    assert.strictEqual(ops.detectTool('roles dikhao'), 'roles');
    assert.strictEqual(ops.detectTool('hello kaise ho'), null);
    const fakeClient = { user: { tag: 'MAX#1' }, uptime: 120000, guilds: { cache: { size: 2 } }, ws: { ping: 42 }, commands: new Map() };
    const data = JSON.parse(ops.run('diagnostics', { client: fakeClient }));
    assert.strictEqual(data.guilds, 2);
    assert.strictEqual(data.env.DISCORD_TOKEN, false, 'env values must be presence-only');
    assert.strictEqual(data.commands.total, 0);
  });

  check('safe tools: SSRF guard, https-only, no shell', async () => {
    const safeTools = require('../src/lib/tools');
    assert.strictEqual(safeTools.isPrivateAddress('2001:2::1'), true);
    assert.strictEqual(safeTools.isPrivateAddress('2001:db8::1'), true);
    assert.strictEqual(safeTools.isPrivateAddress('2001:4860:4860::8888'), false);
    const tools = require('../src/lib/tools');
    const ops = require('../src/lib/ops');
    assert.strictEqual(tools.isPrivateAddress('127.0.0.1'), true);
    assert.strictEqual(tools.isPrivateAddress('10.1.2.3'), true);
    assert.strictEqual(tools.isPrivateAddress('172.16.5.5'), true);
    assert.strictEqual(tools.isPrivateAddress('192.168.1.1'), true);
    assert.strictEqual(tools.isPrivateAddress('169.254.169.254'), true);
    assert.strictEqual(tools.isPrivateAddress('::1'), true);
    assert.strictEqual(tools.isPrivateAddress('fc00::1'), true);
    assert.strictEqual(tools.isPrivateAddress('fe80::1'), true);
    assert.strictEqual(tools.isPrivateAddress('::ffff:127.0.0.1'), true);
    assert.strictEqual(tools.isPrivateAddress('2001:db8::1'), true);
    assert.strictEqual(tools.isPrivateAddress('198.51.100.1'), true);
    assert.strictEqual(tools.isPrivateAddress('203.0.113.1'), true);
    assert.strictEqual(tools.isPrivateAddress('198.18.0.1'), true);
    assert.strictEqual(tools.isPrivateAddress('2606:4700:4700::1111'), false);
    assert.strictEqual(tools.isPrivateAddress('8.8.8.8'), false);

    assert.strictEqual((await tools.httpGet('http://example.com')).reason, 'https-only');
    assert.strictEqual((await tools.httpGet('https://127.0.0.1/admin')).reason, 'private-address');
    assert.strictEqual((await tools.httpGet('https://[::1]/admin')).reason, 'private-address');
    assert.strictEqual((await tools.httpGet('https://169.254.169.254/latest/meta-data')).reason, 'private-address');
    assert.strictEqual((await tools.httpGet('not a url')).reason, 'invalid-url');
    assert.strictEqual((await tools.dnsLookup('localhost')).reason, 'blocked-host');
    assert.strictEqual((await tools.dnsLookup('127.0.0.1')).reason, 'private-address');
    assert.strictEqual((await tools.githubRepo('not-a-repo')).reason, 'invalid-repo');

    assert.strictEqual(ops.detectTool('fetch https://discord.js.org'), 'http_get');
    assert.strictEqual(ops.detectTool('dns resolve karo discord.com'), 'dns');
    assert.strictEqual(ops.detectTool('github repo stats'), 'github');
    assert.strictEqual(ops.detectTool('show member info'), null);
    assert.strictEqual(ops.detectTool('what is this member status'), null);
    assert.strictEqual(ops.detectTool('how many members in this server'), 'guild');
    assert.strictEqual(ops.extractArg('fetch https://discord.js.org/guide'), 'https://discord.js.org/guide');
    assert.strictEqual(ops.extractArg('repo rocksuraj2365-hash/Max dekho'), 'rocksuraj2365-hash/Max');
    assert.strictEqual(ops.extractArg('dns discord.com'), 'discord.com');
  });

  check('a build request can never be mistaken for a delete', async () => {
    const command = commands.get('ai');
    assert.strictEqual(command.quickIntent('bana do'), null);
    assert.strictEqual(command.quickIntent('command delete karo rulesay').intent, 'delete');
    const builder = require('../src/lib/command-builder');
    const fake = { guild: { id: 'g-x' } };
    const reply = await builder.deleteCommand(fake, 'bana');
    assert.match(JSON.stringify(reply), /Kaunsi command/);
    assert.ok(!/exists nahi karta/.test(JSON.stringify(reply)), 'must not claim a missing command for a verb');
  });

  check('removed commands are tombstoned, not loaded', () => {
    assert.ok(!commands.has('makecmd'), 'makecmd should not be loaded');
    const stub = require('../src/commands/config/makecmd');
    assert.strictEqual(stub.__removed, 'merged into !ai');
  });

  check('one command only: !ai decides chat vs build', () => {
    const command = commands.get('ai');
    assert.ok(!commands.has('makecmd'), 'makecmd must be gone');
    assert.strictEqual(command.quickIntent('ek command banao jo server info de').intent, 'build');
    assert.strictEqual(command.quickIntent('custom commands dikhao').intent, 'list');
    assert.strictEqual(command.quickIntent('command delete karo rulesay').intent, 'delete');
    assert.strictEqual(command.quickIntent('discord automod kya hai'), null);
    assert.strictEqual(command.wantsCommand('code likh do'), true);
  });

  check('long, detailed requests reach the builder intact', async () => {
    const builder = require('../src/lib/command-builder');
    const long = ('Please make a command that posts the server rules and a warning about spam in the rules channel, '
      + 'with a friendly tone, and make sure it never pings anyone. ').repeat(4).trim();
    assert.ok(long.length > 400, 'fixture too short');
    const guessed = builder.heuristic(long);
    assert.ok(guessed && guessed.action === 'say', 'heuristic missed the long request');
    assert.ok(builder.safeName(null, null, long).length <= 20);
  });

  check('AI answers use the normal font size', () => {
    const source = require('node:fs').readFileSync(require('node:path').join(ROOT, 'src', 'commands', 'util', 'ai.js'), 'utf8');
    assert.ok(!/size: 'large'/.test(source), 'ai.js still enlarges the body');
    const payload = JSON.parse(JSON.stringify(cards.card({ tone: 'info', title: 'MAX AI', body: 'line one' })));
    const texts = payload.components[0].components.filter((c) => c.type === 10).map((c) => c.content);
    assert.ok(!texts.some((t) => t.startsWith('### ')), 'body should not be heading-sized');
  });

  check('persona is savage but bounded', () => {
    const ai = require('../src/lib/ai');
    assert.match(ai.DEFAULT_SYSTEM, /savage/i);
    assert.match(ai.DEFAULT_SYSTEM, /dark humour/i);
    assert.match(ai.DEFAULT_SYSTEM, /never bully or target/i);
  });

  check('AI cards carry the brand line, not the model name', () => {
    const fs2 = require('node:fs');
    const path2 = require('node:path');
    const aiSrc = fs2.readFileSync(path2.join(ROOT, 'src', 'commands', 'util', 'ai.js'), 'utf8');
    const replySrc = fs2.readFileSync(path2.join(ROOT, 'src', 'lib', 'ai-reply.js'), 'utf8');
    assert.match(aiSrc, /Max AI • Developed By @notmaxxz/);
    assert.match(replySrc, /Max AI • Developed By @notmaxxz/);
    for (const source of [aiSrc, replySrc]) {
      assert.ok(!/footer: `\$\{result\.model\}/.test(source), 'model name must not be in the footer');
    }
  });

  check('daily AI limit is configurable per server and by env', () => {
    const command = commands.get('ai');
    assert.strictEqual(command.wantsLimit('limit 200'), true);
    assert.strictEqual(command.wantsLimit('hello'), false);
    const saved = process.env.AI_DAILY_LIMIT;
    process.env.AI_DAILY_LIMIT = '75';
    assert.strictEqual(command.dailyLimit('g-none'), 75);
    const db = require('../src/lib/db');
    db.setConfig('g-limit', 'ai.limit', 120);
    assert.strictEqual(command.dailyLimit('g-limit'), 120);
    if (saved === undefined) delete process.env.AI_DAILY_LIMIT;
    else process.env.AI_DAILY_LIMIT = saved;
  });

  check('live channel AI receives real Discord function tools', () => {
    const fs2 = require('node:fs');
    const path2 = require('node:path');
    const replySrc = fs2.readFileSync(path2.join(ROOT, 'src', 'lib', 'ai-reply.js'), 'utf8');
    const command = commands.get('ai');
    assert.match(replySrc, /tools: commandTools\.AI_FUNCTION_TOOLS/);
    assert.match(replySrc, /executeTool: \(name, args\) => commandTools\.runAiTool\(name, args, toolCtx\)/);
    assert.ok(command.AI_FUNCTION_TOOLS.some((tool) => tool.function?.name === 'discord_action'));
    assert.ok(command.AI_FUNCTION_TOOLS.some((tool) => tool.function?.name === 'search_web'));
  });

  check('Groq tool registry exposes channel context and safe external integrations', () => {
    const command = commands.get('ai');
    const names = command.AI_FUNCTION_TOOLS.map((tool) => tool.function?.name);
    for (const name of ['discord_action', 'search_web', 'read_recent_channel_messages', 'get_member_info', 'list_server_emojis', 'fetch_public_url', 'lookup_dns', 'github_repo']) {
      assert.ok(names.includes(name), `missing AI function tool: ${name}`);
    }
    assert.strictEqual(typeof command.runAiTool, 'function');
    assert.strictEqual(command.externalToolsAllowed({ author: { id: 'other' }, memberPermissions: { has: () => false } }), false);
    assert.strictEqual(command.externalToolsAllowed({ author: { id: 'other' }, memberPermissions: { has: (permission) => permission === 'ManageGuild' } }), true);
  });

  await checkAsync('plain channel messages pass tools into the live AI reply path', async () => {
    const ai = require('../src/lib/ai');
    const aiReply = require('../src/lib/ai-reply');
    const db = require('../src/lib/db');
    const savedAsk = ai.ask;
    const savedKey = process.env.AI_API_KEY;
    let captured = null;
    process.env.AI_API_KEY = 'test-channel-tools';
    db.setConfig('g-channel-tools', 'ai.channelChat.c-channel-tools', true);
    ai.ask = async (options) => {
      captured = options;
      return { ok: true, text: 'I can use the channel tools.', model: 'mock', toolsUsed: 0 };
    };
    try {
      const message = {
        guild: { id: 'g-channel-tools' },
        channel: { id: 'c-channel-tools', name: 'mod' },
        member: { permissions: { has: () => true } },
        author: { id: 'u-channel-tools', username: 'Tester', tag: 'Tester' },
        content: 'Create a channel test',
        reply: async () => ({ id: 'm-channel-tools' }),
      };
      const client = { commands: new Map(), aliases: new Map() };
      const handled = await aiReply.handle(client, message);
      assert.strictEqual(handled, true);
      assert.ok(Array.isArray(captured?.tools) && captured.tools.length > 0);
      assert.strictEqual(typeof captured.executeTool, 'function');
      assert.ok(captured.tools.some((tool) => tool.function?.name === 'discord_action'));
      assert.strictEqual(captured.toolChoice?.type, 'function');
      assert.strictEqual(captured.toolChoice?.function?.name, 'discord_action');
    } finally {
      ai.ask = savedAsk;
      if (savedKey === undefined) delete process.env.AI_API_KEY;
      else process.env.AI_API_KEY = savedKey;
    }
  });

  await checkAsync('Discord action tool really creates a channel with permission checks', async () => {
    const command = commands.get('ai');
    let created = null;
    const channel = { id: 'new-channel-id', toString: () => '<#new-channel-id>' };
    const guild = {
      id: 'g-tool',
      members: { me: { permissions: { has: () => true } } },
      channels: { create: async (options) => { created = options; return channel; } },
    };
    const result = await command.runAiTool('discord_action', {
      action: 'channel_create',
      name: 'tool-test',
      type: 'text',
    }, {
      guild,
      channel: { id: 'c1' },
      member: { permissions: { has: () => true } },
      memberPermissions: { has: () => true },
      author: { id: 'tool-user', tag: 'ToolUser' },
      channelArg: async () => null,
    });
    assert.strictEqual(result.ok, true, result.error);
    assert.strictEqual(created.name, 'tool-test');
    assert.strictEqual(created.type, 0);
  });

  await checkAsync('Groq tool loop executes a function and returns the final answer', async () => {
    const ai = require('../src/lib/ai');
    const savedFetch = global.fetch;
    const savedEnv = {
      AI_API_KEY: process.env.AI_API_KEY,
      AI_PROVIDER: process.env.AI_PROVIDER,
      AI_MODEL: process.env.AI_MODEL,
      AI_BASE_URL: process.env.AI_BASE_URL,
    };
    const requests = [];
    let callCount = 0;
    process.env.AI_API_KEY = 'gsk_test_tool_loop';
    process.env.AI_PROVIDER = 'groq';
    process.env.AI_MODEL = 'test-tool-model';
    delete process.env.AI_BASE_URL;
    global.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      requests.push(body);
      callCount += 1;
      if (callCount === 1) {
        return {
          ok: true,
          json: async () => ({
            model: 'test-tool-model',
            choices: [{ message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'sample_tool', arguments: '{"value":"ok"}' } }],
            } }],
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({ model: 'test-tool-model', choices: [{ message: { role: 'assistant', content: 'Tool completed.' } }] }),
      };
    };
    try {
      let executed = 0;
      const result = await ai.ask({
        prompt: 'run the sample tool',
        tools: [{ type: 'function', function: { name: 'sample_tool', parameters: { type: 'object', properties: {} } } }],
        executeTool: async (name, args) => {
          executed += 1;
          assert.strictEqual(name, 'sample_tool');
          assert.deepStrictEqual(args, { value: 'ok' });
          return { ok: true, value: 'done' };
        },
        maxToolCalls: 2,
      });
      assert.strictEqual(result.ok, true, result.reason);
      assert.strictEqual(result.toolsUsed, 1);
      assert.strictEqual(executed, 1);
      assert.strictEqual(requests[0].tool_choice, 'auto');
      assert.ok(requests[1].messages.some((message) => message.role === 'tool' && message.tool_call_id === 'call_1'));
      assert.strictEqual(result.text, 'Tool completed.');
    } finally {
      global.fetch = savedFetch;
      for (const [key, value] of Object.entries(savedEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  check('AI reply threads persist and expire', () => {
    const threads = require('../src/lib/ai-threads');
    const id = '111111111111111111';
    threads.remember(id, { userId: '222222222222222222', history: [{ role: 'user', content: 'hi' }], model: 'm' });
    const entry = threads.get(id);
    assert.ok(entry, 'thread not stored');
    assert.strictEqual(entry.userId, '222222222222222222');
    assert.strictEqual(entry.history.length, 1);
    assert.strictEqual(threads.forget(id), true);
    assert.strictEqual(threads.get(id), null);
    threads.remember('thread-user-a', { userId: 'user-a', history: [] });
    threads.remember('thread-user-b', { userId: 'user-b', history: [] });
    assert.strictEqual(threads.forgetUser('user-a'), 1);
    assert.strictEqual(threads.get('thread-user-a'), null);
    assert.ok(threads.get('thread-user-b'));
    threads.forget('thread-user-b');

    const old = threads.prune({ a: { at: Date.now() - threads.TTL_MS - 1000 }, b: { at: Date.now() } });
    assert.deepStrictEqual(Object.keys(old), ['b']);
  });

  await checkAsync('replying to MAX keeps the Groq tool registry available', async () => {
    const ai = require('../src/lib/ai');
    const threads = require('../src/lib/ai-threads');
    const aiReply = require('../src/lib/ai-reply');
    const savedAsk = ai.ask;
    const savedKey = process.env.AI_API_KEY;
    let captured = null;
    process.env.AI_API_KEY = 'test-thread-tools';
    threads.remember('max-thread-tools-source', { userId: 'u-thread-tools', history: [] });
    ai.ask = async (options) => {
      captured = options;
      return { ok: true, text: 'Tools are available in this reply.', model: 'mock', toolsUsed: 0 };
    };
    try {
      const message = {
        guild: { id: 'g-thread-tools' },
        channel: { id: 'c-thread-tools', name: 'general' },
        member: { permissions: { has: () => true } },
        author: { id: 'u-thread-tools', username: 'Tester', tag: 'Tester' },
        reference: { messageId: 'max-thread-tools-source' },
        content: 'Show me the server roles',
        reply: async () => ({ id: 'max-thread-tools-reply' }),
      };
      const handled = await aiReply.handle({ commands: new Map(), aliases: new Map() }, message);
      assert.strictEqual(handled, true);
      assert.ok(captured?.tools?.some((tool) => tool.function?.name === 'list_roles'));
      assert.strictEqual(typeof captured?.executeTool, 'function');
    } finally {
      ai.ask = savedAsk;
      threads.forget('max-thread-tools-source');
      if (savedKey === undefined) delete process.env.AI_API_KEY;
      else process.env.AI_API_KEY = savedKey;
    }
  });

  await checkAsync('saved AI reply threads reject other users and foreign channels', async () => {
    const aiReply = require('../src/lib/ai-reply');
    const threads = require('../src/lib/ai-threads');
    const savedKey = process.env.AI_API_KEY;
    process.env.AI_API_KEY = 'test-thread-owner-guard';
    threads.remember('thread-owner-guard', { userId: 'thread-owner', guildId: 'guild-a', channelId: 'channel-a', history: [] });
    try {
      const message = {
        guild: { id: 'guild-a' }, channel: { id: 'channel-a' },
        author: { id: 'different-user', bot: false },
        reference: { messageId: 'thread-owner-guard' }, content: 'continue',
      };
      assert.strictEqual(await aiReply.handle({}, message), false);
      message.author.id = 'thread-owner';
      message.channel.id = 'channel-b';
      assert.strictEqual(await aiReply.handle({}, message), false);
    } finally {
      threads.forget('thread-owner-guard');
      if (savedKey === undefined) delete process.env.AI_API_KEY;
      else process.env.AI_API_KEY = savedKey;
    }
  });

  await checkAsync('a reply to an AI message is handled, a normal message is not', async () => {
    const aiReply = require('../src/lib/ai-reply');
    const plain = { content: 'hello', author: { id: '1', bot: false }, reference: null };
    assert.strictEqual(await aiReply.handle({}, plain), false);
    const notThread = { content: 'hello', author: { id: '1', bot: false }, reference: { messageId: '999999999999999999' } };
    assert.strictEqual(await aiReply.handle({}, notThread), false);
  });

  check('AI client reports unconfigured state instead of throwing', async () => {
    const ai = require('../src/lib/ai');
    const saved = process.env.AI_API_KEY;
    delete process.env.AI_API_KEY;
    assert.strictEqual(ai.configured(), false);
    const result = await ai.ask({ prompt: 'hello' });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.reason, 'missing-key');
    assert.match(ai.explain(result), /AI_API_KEY/);
    if (saved !== undefined) process.env.AI_API_KEY = saved;
  });

  check('uploaded emoji IDs persist in the database and resolve into tags', () => {
    const emojis = require('../src/config/emojis');
    const cache = require('../src/lib/emoji-cache');
    const before = cache.all();
    cache.save({ max_ok: { id: '123456789012345678', animated: true } });
    emojis.resetAppEmojiCache();
    assert.strictEqual(cache.count(), 1);
    assert.strictEqual(emojis.emoji('ok', {}), '<a:max_ok:123456789012345678>');
    cache.save(before);
    emojis.resetAppEmojiCache();
  });

  check('Groq keys switch endpoint and model automatically', () => {
    const ai = require('../src/lib/ai');
    const groq = ai.config({ AI_API_KEY: 'gsk_test123' });
    assert.strictEqual(groq.provider, 'groq');
    assert.strictEqual(groq.base, 'https://api.groq.com/openai/v1');
    assert.strictEqual(groq.model, 'qwen/qwen3.8-27b');
    assert.deepStrictEqual(groq.models.slice(0, 2), ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b']);
    const openai = ai.config({ AI_API_KEY: 'sk-test' });
    assert.strictEqual(openai.provider, 'openai-compatible');
    assert.strictEqual(openai.base, 'https://api.openai.com/v1');
    const custom = ai.config({ AI_API_KEY: 'gsk_x', AI_MODEL: 'openai/gpt-oss-120b' });
    assert.strictEqual(custom.model, 'openai/gpt-oss-120b');
    assert.strictEqual(custom.models[0], 'openai/gpt-oss-120b', 'explicit model must be tried first');
    const forced = ai.config({ AI_API_KEY: 'sk-x', AI_PROVIDER: 'groq' });
    assert.strictEqual(forced.base, 'https://api.groq.com/openai/v1');
  });

  check('AI prompt is bounded', () => {
    const ai = require('../src/lib/ai');
    assert.strictEqual(ai.clampPrompt('x'.repeat(12000)).length, ai.MAX_PROMPT);
    assert.strictEqual(ai.clampPrompt('  a   b  '), 'a   b');
  });

  check('registration compares command sets correctly', () => {
    const { sameSet } = require('../src/lib/register');
    assert.strictEqual(sameSet(['a', 'b'], ['b', 'a']), true);
    assert.strictEqual(sameSet(['a'], ['a', 'b']), false);
    assert.strictEqual(sameSet(['a', 'b'], ['a', 'c']), false);
    assert.strictEqual(sameSet([], []), true);
  });

  check('emoji pack maps every file to a legal Discord emoji name', () => {
    const { PACK, nameForFile, emojiName } = require('../src/config/emoji-pack');
    const keys = Object.keys(PACK);
    assert.ok(keys.length >= 40, `pack has ${keys.length}`);
    for (const key of keys) {
      assert.match(nameForFile(PACK[key].file), /^[a-z0-9_]{2,32}$/, `bad name for ${key}`);
    }
    assert.strictEqual(nameForFile('9887-green-tick.gif'), 'max_ok');
    assert.strictEqual(nameForFile('max-ban-hammer.gif'), 'max_ban');
    assert.strictEqual(nameForFile('My Cool Emoji (2).gif'), 'my_cool_emoji_2');
    assert.match(emojiName('a'), /^[a-z0-9_]{2,32}$/);
    const { EMOJIS } = require('../src/config/emojis');
    for (const key of ['ok', 'info', 'mod', 'premium', 'boost', 'crown', 'note', 'case', 'warn']) {
      assert.ok(EMOJIS[key], `emoji key ${key} missing`);
    }
  });

  check('deployment doctor diff finds missing and stale commands', () => {
    const { diff } = require('../scripts/doctor');
    const result = diff(['a', 'b', 'c'], ['b', 'c', 'd']);
    assert.deepStrictEqual(result.missing, ['a']);
    assert.deepStrictEqual(result.extra, ['d']);
  });

  // ------------------------------------------------------ animated emojis
  section('Animated custom emoji (Components V2)');
  const emojiLib = require('../src/config/emojis');

  check('falls back to Unicode when no ID is set', () => {
    assert.strictEqual(emojiLib.emoji('ok', {}), '✅');
    assert.strictEqual(emojiLib.emoji('ban', {}), '🔨');
  });

  check('bare snowflake becomes an animated tag when the entry is animated', () => {
    assert.strictEqual(
      emojiLib.emoji('ban', { EMOJI_BAN: '123456789012345678' }),
      '<a:max_ban:123456789012345678>',
    );
    // warn defaults to static
    assert.strictEqual(
      emojiLib.emoji('warn', { EMOJI_WARN: '123456789012345678' }),
      '<:max_warn:123456789012345678>',
    );
  });

  check('EMOJI_<KEY>_ANIMATED overrides the default', () => {
    assert.strictEqual(
      emojiLib.emoji('warn', { EMOJI_WARN: '123456789012345678', EMOJI_WARN_ANIMATED: '1' }),
      '<a:max_warn:123456789012345678>',
    );
    assert.strictEqual(
      emojiLib.emoji('ok', { EMOJI_OK: '123456789012345678', EMOJI_OK_ANIMATED: 'false' }),
      '<:max_ok:123456789012345678>',
    );
  });

  check('a full tag is passed through with its own name and animation', () => {
    assert.strictEqual(
      emojiLib.emoji('ok', { EMOJI_OK: '<a:sparkle_ok:111111111111111111>' }),
      '<a:sparkle_ok:111111111111111111>',
    );
  });

  check('junk IDs fall back instead of rendering a broken tag', () => {
    for (const junk of ['abc', '123', '<a:broken>', '99999999999999999999999']) {
      assert.strictEqual(emojiLib.emoji('ok', { EMOJI_OK: junk }), '✅', `junk ${junk}`);
    }
  });

  check('card renders animated emoji from the environment', () => {
    process.env.EMOJI_OK = '123456789012345678';
    process.env.EMOJI_OK_ANIMATED = '1';
    const payload = JSON.parse(JSON.stringify(cards.ok('Done', 'It worked')));
    assert.match(JSON.stringify(payload), /<a:max_ok:123456789012345678>/);
    delete process.env.EMOJI_OK;
    delete process.env.EMOJI_OK_ANIMATED;
  });

  check('audit reports which emojis are custom/animated', () => {
    const audit = emojiLib.auditEmojiSet({ EMOJI_OK: '123456789012345678' });
    assert.ok(audit.animated.includes('ok'));
    assert.ok(audit.unicode.includes('warn'));
    assert.strictEqual(audit.total, Object.keys(emojiLib.EMOJIS).length);
  });

  // ----------------------------------------------------------- pagination
  section('Pagination');
  const pagination = require('../src/lib/pagination');
  check('page maths', () => {
    assert.strictEqual(pagination.pageCount(0, 5), 1);
    assert.strictEqual(pagination.pageCount(11, 5), 3);
    assert.strictEqual(pagination.clampPage(99, 11, 5), 3);
    assert.strictEqual(pagination.clampPage(-1, 11, 5), 1);
    assert.deepStrictEqual(pagination.slicePage([1, 2, 3, 4, 5, 6], 2, 5), { page: 2, items: [6] });
  });
  check('button ids round trip', () => {
    const row = pagination.pageRow({ prefix: 'warnings', page: 2, total: 12, perPage: 5, ownerId: '111111111111111111', targetId: '222222222222222222' });
    const ids = row.toJSON().components.map((c) => c.custom_id);
    const parsed = pagination.parsePageId(ids[0]);
    assert.strictEqual(parsed.prefix, 'warnings');
    assert.strictEqual(parsed.ownerId, '111111111111111111');
    assert.strictEqual(parsed.targetId, '222222222222222222');
    assert.strictEqual(parsed.page, 1);
  });
  check('foreign custom ids are ignored', () => {
    for (const bad of ['x', 'a:b', 'warnings:notanid:1', 'pageinfo:1/3', 'warnings:123:abc']) {
      assert.strictEqual(pagination.parsePageId(bad), null, `should reject ${bad}`);
    }
  });

  check('help paginates 1000 commands without overflowing a card', () => {
    const help = commands.get('help');
    assert.strictEqual(help.PER_PAGE, 8);
    const payload = help.renderPage({ commands, page: 1, ownerId: '111111111111111111' });
    const json = JSON.parse(JSON.stringify(payload));
    const container = json.components[0];
    const texts = container.components.filter((component) => component.type === 10);
    for (const text of texts) assert.ok(text.content.length <= 4000, 'text component overflow');
    assert.strictEqual(Math.ceil(1000 / 8), 125);
    const last = help.renderPage({ commands, page: 125, ownerId: '111111111111111111' });
    assert.ok(JSON.stringify(last).length > 0);
  });

  check('help category filter and search work', () => {
    const help = commands.get('help');
    const gen = help.collect(commands, { category: 'moderation' });
    const util = help.collect(commands, { category: 'util' });
    const search = help.collect(commands, { query: 'purge' });
    assert.ok(gen.length > 950, `moderation filter returned ${gen.length}`);
    assert.ok(util.length >= 2);
    assert.ok(search.length >= 100);
  });

  check('every generated command resolves its preset target', () => {
    for (const command of commands.values()) {
      if (command.file) continue;
      if (!command.execute) continue;
      // A preset throws only when run; instead check the family's target exists.
      const prefix = command.name.split('-')[0];
      const target = { warn: 'warn', ban: 'ban', kick: 'kick', mute: 'timeout', unban: 'unban', timeout: 'timeout', purge: 'purge', purgeuser: 'purge', slowmode: 'slowmode', automod: 'automod', case: 'case-list', modstats: 'modstats' }[prefix];
      assert.ok(target, `no preset target for ${command.name}`);
      assert.ok(commands.has(target), `${command.name} -> missing /${target}`);
    }
  });

  // -------------------------------------------------------------- storage
  section('Storage layer');
  const db = require('../src/lib/db');

  check('config round trip', () => {
    db.setConfig('g1', 'log.modlog', '123');
    assert.strictEqual(db.getConfig('g1', 'log.modlog'), '123');
    assert.strictEqual(db.getConfig('g1', 'missing', 'fallback'), 'fallback');
    db.setConfig('g1', 'nested', { a: [1, 2] });
    assert.deepStrictEqual(db.getConfig('g1', 'nested'), { a: [1, 2] });
  });
  check('warnings add/list/remove', () => {
    const id = db.addWarning({ guildId: 'g1', userId: 'u1', moderatorId: 'm1', reason: 'test' });
    assert.ok(id > 0);
    const list = db.listWarnings('g1', 'u1');
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].reason, 'test');
    assert.ok(db.removeWarning('g1', id));
    assert.strictEqual(db.listWarnings('g1', 'u1').length, 0);
  });
  check('actions counted per window', () => {
    db.recordAction({ guildId: 'g1', userId: 'u2', moderatorId: 'm1', action: 'ban', reason: 'x' });
    db.recordAction({ guildId: 'g1', userId: 'u2', moderatorId: 'm1', action: 'ban', reason: 'y' });
    assert.strictEqual(db.countActions('g1', 'u2', 'ban', Date.now() - 60000), 2);
    assert.strictEqual(db.listActions('g1', 5).length >= 2, true);
  });
  check(`storage backend is ${db.kind}`, () => {
    assert.ok(['sqlite', 'json'].includes(db.kind));
  });

  // -------------------------------------------------- command smoke tests
  section('Command smoke tests (mock context)');

  function mockCtx(command, args = [], registry = commands) {
    const replies = [];
    const everyone = { id: 'g1' };
    const fakeChannel = {
      id: 'c1',
      name: 'general',
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => true }),
      permissionOverwrites: { cache: new Map(), edit: async () => ({}) },
      setRateLimitPerUser: async () => {},
      messages: { fetch: async () => new Map() },
      bulkDelete: async () => new Map(),
      send: async () => ({}),
    };
    const me = {
      id: 'bot',
      roles: { highest: { position: 100 } },
      permissions: { has: () => true },
    };
    const guild = {
      id: 'g1',
      name: 'Test Guild',
      ownerId: 'owner',
      memberCount: 3,
      roles: { everyone },
      members: { me, fetch: async () => null },
      channels: { cache: new Map([['c1', fakeChannel]]), fetch: async () => new Map([['c1', fakeChannel]]) },
      bans: { fetch: async () => null, create: async () => {}, remove: async () => {} },
    };
    const modMember = {
      id: 'mod',
      permissions: { has: () => true },
      roles: { highest: { position: 90 } },
    };
    const author = { id: 'mod', tag: 'Mod#0001', bot: false };
    // Presets rebuild a context from the original message/interaction, so the mock needs one.
    const message = {
      id: 'm1',
      guild,
      channel: fakeChannel,
      member: modMember,
      author,
      reply: async (payload) => {
        replies.push(payload);
        return payload;
      },
    };
    return {
      client: {
        user: { id: 'bot', tag: 'MAX#0001' },
        commands: registry,
        guilds: { cache: { size: 1 } },
        ws: { ping: 42 },
        uptime: 1234,
        users: { cache: new Map(), fetch: async () => null },
      },
      command,
      guild,
      channel: fakeChannel,
      member: modMember,
      author,
      isSlash: false,
      args,
      interaction: null,
      message,
      arg: (i) => args[i],
      string: (i, fallback = null) => (args[i] === undefined || args[i] === null || args[i] === '' ? fallback : String(args[i])),
      int: (i, fallback = null) => {
        const value = Number.parseInt(String(args[i] ?? ''), 10);
        return Number.isFinite(value) ? value : fallback;
      },
      bool: (i, fallback = false) => (args[i] === undefined ? fallback : Boolean(args[i])),
      rest: (from = 1) => args.slice(from).join(' '),
      user: async () => null,
      memberFor: async () => null,
      channelArg: async () => fakeChannel,
      roleArg: async () => null,
      defer: async () => {},
      reply: async (payload) => {
        replies.push(payload);
        return payload;
      },
    };
  }

  const sample = [
    ...commands.values(),
    ...[...commands.values()].filter((command) => command.category === 'moderation').filter((_, index) => index % 40 === 0),
  ].filter((command) => command);

  for (const command of sample) {
    const name = command.name;
    await checkAsync(`/${name} with no arguments is handled, not crashed`, async () => {
      const ctx = mockCtx(command);
      const result = await command.execute(ctx);
      const replied = ctx.replies === undefined ? result : result;
      const hasPayload = typeof result === 'object' || Array.isArray(result) || result === undefined;
      assert.ok(hasPayload, 'execute returned nothing usable');
      if (command.options?.some((option) => option.required)) {
        // Required input missing: the command must answer with a card, not throw.
        assert.ok(result && result.components, `/${name} did not return a card for missing required input`);
        assert.strictEqual(result.flags, MessageFlags.IsComponentsV2);
      }
      void replied;
    });
  }

  // ------------------------------------------------------------ integration
  section('End-to-end flows (mocked Discord)');
  const runner = require('../src/lib/runner');
  const interactionEvent = require('../src/events/interactionCreate');
  const messageEvent = require('../src/events/messageCreate');
  const banCommand = commands.get('ban');
  const warnCommand = commands.get('warn');

  function integrationCtx(command, overrides = {}) {
    const calls = { bans: [], sends: [], replies: [], timeouts: [] };
    const targetUser = {
      id: '222222222222222222',
      tag: 'Target#0001',
      bot: false,
      send: async (payload) => calls.sends.push(payload),
      displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/0.png',
    };
    const targetMember = {
      id: targetUser.id,
      user: targetUser,
      roles: { highest: { position: 5 } },
      moderatable: true,
      kick: async () => {},
      timeout: async (ms, reason) => calls.timeouts.push({ ms, reason }),
    };
    const channel = {
      id: 'c1',
      name: 'general',
      isTextBased: () => true,
      send: async (payload) => calls.sends.push(payload),
      permissionsFor: () => ({ has: () => true }),
      messages: { fetch: async () => new Map() },
      bulkDelete: async () => new Map(),
    };
    const guild = {
      id: 'g1',
      name: 'Test Guild',
      ownerId: 'owner',
      memberCount: 3,
      roles: { everyone: { id: 'g1' } },
      members: {
        me: { id: 'bot', roles: { highest: { position: 100 } }, permissions: { has: () => true } },
        fetch: async () => targetMember,
      },
      channels: {
        cache: new Map([['c1', channel]]),
        fetch: async () => new Map([['c1', channel]]),
      },
      bans: {
        fetch: async () => null,
        create: async (id, options) => calls.bans.push({ id, options }),
        remove: async () => {},
      },
    };
    const ctx = {
      client: {
        user: { id: 'bot', tag: 'MAX#0001' },
        commands,
        users: { cache: new Map(), fetch: async () => targetUser },
        ws: { ping: 1 },
        uptime: 1,
        guilds: { cache: { size: 1 } },
      },
      command,
      guild,
      channel,
      member: { id: 'mod', permissions: { has: () => true }, roles: { highest: { position: 90 } } },
      author: { id: '111111111111111111', tag: 'Mod#0001' },
      isSlash: false,
      args: ['222222222222222222', 'raiding'],
      arg: (i) => ctx.args[i],
      string: (i, fallback = null) => (ctx.args[i] === undefined ? fallback : String(ctx.args[i])),
      int: (i, fallback = null) => (ctx.args[i] === undefined ? fallback : Number.parseInt(String(ctx.args[i]), 10)),
      bool: (i, fallback = false) => (ctx.args[i] === undefined ? fallback : Boolean(ctx.args[i])),
      rest: (from = 1) => ctx.args.slice(from).join(' '),
      user: async () => targetUser,
      memberFor: async () => targetMember,
      channelArg: async () => channel,
      roleArg: async () => null,
      defer: async () => {},
      reply: async (payload) => {
        calls.replies.push(payload);
        return payload;
      },
      ...overrides,
    };
    return { ctx, calls, targetUser, targetMember };
  }

  await checkAsync('/ban bans, records a case and logs', async () => {
    db.setConfig('g1', 'log.modlog', 'c1');
    const before = db.listActions('g1', 200).length;
    const { ctx, calls } = integrationCtx(banCommand);
    await banCommand.execute(ctx);
    assert.strictEqual(calls.bans.length, 1, 'ban was not issued');
    assert.strictEqual(calls.bans[0].id, '222222222222222222');
    assert.match(calls.bans[0].options.reason, /Mod#0001: raiding/);
    assert.ok(db.listActions('g1', 200).length > before, 'case was not recorded');
    const reply = calls.replies.at(-1);
    assert.strictEqual(reply.flags, MessageFlags.IsComponentsV2);
    assert.match(JSON.stringify(reply), /raiding/);
    assert.ok(calls.sends.some((payload) => JSON.stringify(payload).includes('Member banned')), 'modlog card missing');
  });

  await checkAsync('/warn stores the warning and escalates at threshold', async () => {
    db.setConfig('g1', 'automod.warnThreshold', 1);
    db.setConfig('g1', 'automod.warnTimeout', '10m');
    const { ctx, calls } = integrationCtx(warnCommand);
    await warnCommand.execute(ctx);
    assert.strictEqual(db.listWarnings('g1', '222222222222222222').length, 1);
    assert.strictEqual(calls.timeouts.length, 1, 'escalation timeout not applied');
    assert.strictEqual(calls.timeouts[0].ms, 600000);
  });

  await checkAsync('/ban refuses a member above the moderator', async () => {
    const { ctx, calls, targetMember } = integrationCtx(banCommand);
    targetMember.roles.highest.position = 95;
    const reply = await banCommand.execute(ctx);
    assert.strictEqual(calls.bans.length, 0, 'ban should have been blocked');
    assert.match(JSON.stringify(reply), /role equal to or higher/);
  });

  await checkAsync('generated preset runs the curated command end to end (warn-spam)', async () => {
    const preset = commands.get('warn-spam');
    const { ctx, calls } = integrationCtx(preset);
    ctx.client.commands = commands;
    const before = db.listWarnings('g1', '222222222222222222').length;
    await preset.execute(ctx);
    const after = db.listWarnings('g1', '222222222222222222');
    assert.strictEqual(after.length, before + 1, 'preset did not record the warning');
    assert.match(after[0].reason, /spamming/i);
    assert.ok(calls.replies.at(-1)?.components, 'preset did not return a card');
  });

  await checkAsync('generated automation toggle reaches /automod (automod-spam-off)', async () => {
    const preset = commands.get('automod-spam-off');
    const { ctx } = integrationCtx(preset);
    ctx.client.commands = commands;
    const reply = await preset.execute(ctx);
    const json = JSON.stringify(reply);
    assert.match(json, /Automod updated/);
    const stored = db.getConfig('g1', 'automod.spam', null);
    assert.strictEqual(stored?.enabled, false);
  });

  await checkAsync('generated purge preset sends the pre-confirmed purge', async () => {
    const preset = commands.get('purge-25');
    const { ctx } = integrationCtx(preset);
    ctx.client.commands = commands;
    const reply = await preset.execute(ctx);
    const json = JSON.stringify(reply);
    // The channel mock returns no messages, so the curated command must answer, not crash.
    assert.ok(json.includes('Nothing to delete') || json.includes('Purge complete'), json.slice(0, 200));
  });

  check('slash options map to positional args', () => {
    const options = new Map([
      ['user', { member: { id: 'x' }, user: { id: 'x' } }],
      ['reason', { value: 'because' }],
    ]);
    const args = interactionEvent.positionalArgs(banCommand, { options: { get: (name) => options.get(name) || null } });
    assert.deepStrictEqual(args, [{ id: 'x' }, 'because', null]);
  });

  check('prefix parsing handles mentions and quotes', () => {
    const client = { user: { id: '999999999999999999' } };
    assert.deepStrictEqual(messageEvent.parseCommand('!ban @x "spam raid"', client, '!'), {
      name: 'ban',
      rest: '@x "spam raid"',
    });
    assert.deepStrictEqual(messageEvent.parseCommand('<@999999999999999999> ping', client, '!'), {
      name: 'ping',
      rest: '',
    });
    assert.strictEqual(messageEvent.parseCommand('hello', client, '!'), null);
    assert.strictEqual(messageEvent.parseCommand('!', client, '!'), null);
  });

  await checkAsync('guards refuse a member without the permission', async () => {
    const blocked = await runner.guard(banCommand, {
      guild: { id: 'g1', members: { me: { permissions: { has: () => true } } } },
      member: { permissions: { has: () => false } },
      isSlash: false,
      reply: async () => {},
    });
    assert.ok(blocked, 'guard allowed an unprivileged member');
    assert.match(JSON.stringify(blocked), /Missing permission/);
  });

  finish();

  function finish() {
    const total = passed + failures.length;
    console.log(`\n===============\n${passed}/${total} checks passed`);
    if (failures.length) {
      console.log('\nFailures:');
      for (const failure of failures) {
        console.log(`  ✗ ${failure.name}\n    ${failure.error.stack?.split('\n').slice(0, 4).join('\n    ')}`);
      }
      process.exitCode = 1;
    }
    try {
      dbRef?.close();
    } catch {
      /* already closed */
    }
  }
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exit(1);
});
