# MAX — Discord moderation bot

A complete, self-hosted moderation bot for Discord: **1000 moderation commands**, slash **and**
prefix, Components V2 cards with **animated custom emoji**, automod, anti-nuke, warning history,
configurable logging and a real test harness.

- **Runtime:** Node.js 20+, discord.js v14, CommonJS
- **Storage:** SQLite (`better-sqlite3`) with an automatic JSON-file fallback
- **UI:** Components V2 only (`MessageFlags.IsComponentsV2`) — no legacy embeds
- **Tests:** `npm run verify` — 1,232 checks, no live Discord needed

> **Why 16 slash and 984 prefix-only?** Discord caps an app at **100 chat-input commands per
> scope**, but a clean picker beats a full one. Slash is reserved for the **curated** commands —
> `/ban`, `/kick`, `/timeout`, `/warn`, `/unban`, `/warnings`, `/purge`, `/slowmode`, `/lockdown`,
> `/automod`, `/help`, `/ping`, `/emojis`, `/emojipack`, `/setlog`, `/np` — each with real options
> (`user`, `reason`, `dm`, plus `delete_days` on `/ban`).
>
> Every preset (`ban-spam`, `warn-slurs`, `purge-25`, …) is **prefix-only** (`!ban-spam @user`).
> Presets never take a slash slot, so the picker stays readable and no reason is baked into a
> slash command. `npm run deploy` refuses to register more than 100 in any case.

## Quick start

```bash
npm install
cp .env.example .env          # fill DISCORD_TOKEN and CLIENT_ID
npm run deploy                # register slash commands
npm start                     # or: node --env-file=.env index.js
```

`npm install` installs `better-sqlite3` as an optional dependency. If it cannot build on your
host, MAX logs one line and uses `data/max.json` instead — every feature still works.

### Environment

| Variable | Required | Purpose |
|---|---|---|
| `DISCORD_TOKEN` | yes | Bot token |
| `CLIENT_ID` | yes | Application ID (used by `npm run deploy`) |
| `GUILD_ID` | no | Register commands to one server instantly (dev) |
| `PREFIX` | no | Prefix commands (default `!`) |
| `DATABASE_PATH` | no | SQLite path (default `./data/max.sqlite`) |
| `EMOJI_<KEY>` | no | Emoji ID **or** a full tag `<a:name:id>`; Unicode fallback when empty |
| `EMOJI_<KEY>_ANIMATED` | no | `1`/`0` to force animated/static (animated is the default for `ok`, `error`, `ban`, `kick`, `timeout`, `shield`, `spark`, `loading`) |
| `BANNER_GIF_URL` | no | GIF/image shown as a hero banner at the top of every card |
| `OWNER_IDS` | no | Comma-separated extra owner IDs. The bot owner is always included |
| `COMMAND_DEBUG` | no | `1` logs per-command timing |

### Hosting without a terminal (FadeHost free, panels)

No shell needed anywhere in the setup:

1. Panel → **Start command** `node index.js`, **env vars** `DISCORD_TOKEN`, `CLIENT_ID`,
   `DATABASE_PATH=/data/max.sqlite` (if the panel has `/data`).
2. Push to GitHub → the panel installs and restarts automatically. `discord.js` is the only
   required dependency; `better-sqlite3` is optional and the bot falls back to JSON if it cannot build.
3. Slash commands register **on boot** — no `npm run deploy`.
4. Emoji pack uploads **from Discord**: `!emojipack upload` (owner only, bundled in the repo).

If a panel still insists on a manual step, run `npm run deploy` / `npm run emojis:upload` from your
own PC once — both only talk to Discord's API, so the host does not matter.

### Required bot setup

1. **Intents** — Message Content, Server Members and Moderation are required; enable all three in
   the Developer Portal.
2. **Permissions** — Ban Members, Kick Members, Moderate Members, Manage Messages, Manage Channels,
   Manage Roles, View Channels, Send Messages, Embed Links (for cards), Read Message History.
3. **Role position** — move the MAX role **above** every role it must moderate. Discord enforces
   role hierarchy regardless of the Administrator permission.
4. **Logging** — run `/setlog modlog #mod-log` (and optionally `joinlog`, `leavelog`,
   `messagelog`, `automodlog`).

## MAX AI verification and sandbox

MAX exposes an evidence-based `verify_result` function to Groq tool calling:

- `website`: checks a public HTTPS response and optional expected text/status.
- `api`: checks a public HTTPS endpoint, response status and JSON validity.
- `dns`: resolves public A/AAAA records and rejects private/special-use answers.
- `github`: verifies a public repository and reports its default branch and metadata.

The tool reports `PASS`, `FAIL` or `UNVERIFIED` with the checks and evidence. A passing uptime/API check is **not** a security audit. The existing HTTPS fetch restrictions still apply.

### Per-user workspace service

MAX can connect to the separate Docker service in `shell-service/` through `MAX_SHELL_URL` and `MAX_SHELL_TOKEN`.

- Each Discord user's workspace is keyed by their Discord ID and has independent files.
- MAX can list, read, write and create workspace files, check Python/Node syntax, inspect Git status, query installed tool versions and install a small allowlist of Python packages (`requests`, `colorama`, `httpx`, `beautifulsoup4`, `python-dateutil`) into that Discord user's `.python-packages` directory.
- The image includes Node/npm, Python 3/pip, Git, curl, Bash and common Linux utilities.
- The API uses bearer-token authentication, fixed command allowlists, path traversal/symlink checks, file/workspace quotas and request rate limits.
- Set `MAX_SHELL_URL` and `MAX_SHELL_TOKEN` on the FadeHost bot service. Set the matching `SHELL_API_TOKEN` on the separate Render service.

**Important limits:** this is a restricted workspace API, not an unrestricted terminal. It does not run arbitrary Python/Node scripts or arbitrary Bash commands, and does not permit runtime `apt`, arbitrary `pip install`, `npm install` or sudo. The only Python install operation is the fixed allowlist above, using binary wheels and the per-user workspace quota. Installed packages are not executable through this API because arbitrary script execution remains disabled. Those features need a stronger isolated execution worker per user. Render Free has an ephemeral filesystem and sleeps after inactivity. The first request may take up to about a minute to wake the service, and workspace files may disappear after restarts/redeploys/sleep. No 24/7 or persistent storage guarantee is made.

Never put the bot token or Groq key in the workspace service. The bot communicates with it using a separate high-entropy bearer token.

## The 1000 commands

| Family | Count | Example | Behaviour |
|---|---|---|---|
| Warning rules | 120 | `!warn-spam @user` | `/warn` with a preset rule text, counted and logged |
| Ban reasons | 120 | `!ban-raid @user` | `/ban` with a preset reason |
| Kick reasons | 100 | `!kick-inactivity @user` | `/kick` with a preset reason |
| Mute (10m) rules | 100 | `!mute-caps @user` | `/timeout` 10m with a preset rule |
| Unban reasons | 60 | `!unban-appeal-accepted <id>` | `/unban` with a preset reason |
| Timeout presets | 147 | `!timeout-45m @user` | 1–99 minutes and 1–48 hours |
| Purge presets | 200 | `!purge-50` / `!purgeuser-25 @user` | Pre-confirmed bulk delete |
| Slowmode presets | 120 | `!slowmode-30` | 1–120 seconds |
| Automod switches | 18 | `!automod-spam-off` | Per-module on / off / status |
| Case tools | 2 | `!case-list` / `!modstats` | Paginated case log, 7-day activity |
| Curated commands | 13 | `/ban`, `/lockdown`, `/help` | Full commands with arguments |

**Every generated command is a preset over a curated command** (`src/generated/handlers.js`), so a
preset can never skip a permission check, a role-hierarchy check or a case record. Nothing is
duplicated, and there is exactly one implementation of each destructive action.

`!help` paginates all 1000 (8 per page, 125 pages) with category filters and free-text search.

## Curated commands

| Command | Permission | What it does |
|---|---|---|
| `/ban <user> [reason] [delete_days]` | Ban Members | Bans, DMs the member, records a case, logs it |
| `/unban <user_id> [reason]` | Ban Members | Lifts a ban by ID (banned users are not members) |
| `/kick <user> [reason]` | Kick Members | Kicks with hierarchy checks and a log entry |
| `/timeout <user> <duration> [reason]` | Moderate Members | `30s`/`10m`/`2h`/`1d`/`1w`, max 28 days |
| `/warn <user> <reason>` | Moderate Members | Permanent warning, optional auto-timeout escalation |
| `/warnings <user>` | Moderate Members | Paginated history with buttons |
| `/purge <amount> [user] [reason] [confirm]` | Manage Messages | Bulk delete; `confirm:true` required above 50 |
| `/slowmode <seconds> [reason]` | Manage Channels | 0–21600 seconds |
| `/lockdown <on\|off> [channel\|guild] [reason] [confirm]` | Manage Channels | Freezes channels and restores the exact previous overwrites |
| `/automod [module] [enabled] [threshold] [action]` | Manage Server | Spam, link, invite, caps, mentions, duplicate |
| `/setlog <type> <channel> [clear]` | Manage Server | Routes each log type |
| `/help [command]`, `/ping` | everyone | Discovery and health |

Prefix equivalents work everywhere (`!ban @user spam`), with quoted reasons supported.

## Owner, no-prefix, and the deploy doctor

**Owner.** `1329092621083086874` is the default owner (add more with `OWNER_IDS`). Owners bypass
*user* permission checks, so every command is usable without granting a role — Discord's own bot
permissions are still enforced, because the bot cannot do what it cannot do.

**Short forms.** Every command has short aliases: `!b` ban, `!k` kick, `!m` timeout, `!w` warn,
`!p` purge, `!sm` slowmode, `!lock` lockdown, `!h` help, `!n` no-prefix, `!am` automod, and the
generated families too — `!p25` = `purge-25`, `!t45m` = `timeout-45m`, `!w-spam` = `warn-spam`,
`!cl` = `case-list`. 1,030 aliases total, collisions rejected at boot.

**Slash commands not showing up?** The bot now re-registers on boot and only touches Discord when
the set actually differs (`AUTO_DEPLOY=false` disables it). Logs show
`[commands] registered 16 slash commands (global) — was 84`.

**No-prefix (`np`).** Owners always have it; server managers can grant it to themselves; only an
owner can grant it to someone else.

```
np on @user      # grant no-prefix (owner, or self for managers)
np off @user     # revoke
np list          # who has it (max 50)
np status @user  # check one member
!help            # works without the prefix once granted
```

**Only a handful of slash commands showing?** That is almost always a stale registration, not a
code bug — run the doctor:

```bash
npm run deploy:check     # compares Discord's list with this code, names what is missing
npm run deploy:force     # clears the scope, then registers all 100
```

The doctor also flags commands registered **both** globally and in a guild (duplicates in the
picker), and stale commands left from an older deploy. Global commands can take up to an hour to
appear; guild commands (`GUILD_ID`) are instant.

## How it is built

```
index.js                     boot: client, intents, loaders, graceful shutdown
src/config/colors.js         one palette (ok/error/warn/info/mod/neutral)
src/config/emojis.js         custom emoji registry with Unicode fallback
src/lib/cards.js             the single Components V2 card shape
src/lib/context.js           one context for slash + prefix, typed accessors
src/lib/runner.js            guards (permissions, guild-only) + timing + error path
src/lib/errors.js            friendly card to the user, full stack to the console
src/lib/db.js                SQLite/JSON storage: config, warnings, mod actions
src/lib/permissions.js       role-hierarchy and permission checks
src/lib/modlog.js            log channels; logging never breaks the action
src/lib/pagination.js        page maths + buttons whose custom_id carries the page
src/lib/slash.js             declarative options -> slash payload
src/commands/**              one command per file, one concern per module
src/events/**                ready, interactions, messages, member/message logs, audit log
src/handlers/automod.js      pure `evaluate()` + rate tracker + action executor
src/handlers/antinuke.js     audit-log burst detection (alert by default)
src/generated/catalog.js     500 real rules/reasons (120 warn, 120 ban, 100 kick, 100 mute, 60 unban)
src/generated/handlers.js    preset wrappers that re-run a curated command
src/generated/registry.js    builds 987 commands, enforces the 100-slash budget
src/generated/extras.js      case-list and modstats
src/lib/commands.js          curated + generated merge, collision + budget checks
src/lib/owners.js            owner IDs, permission bypass
src/lib/noprefix.js          no-prefix grants, stored per guild
scripts/doctor.js            deploy doctor: registered vs expected, duplicates, stale
scripts/verify.js            the test harness (1,240 checks)
```

Design rules that are enforced by the code:

- **One error path.** `runCommand` catches everything; expected user errors never print a stack.
- **One card shape.** Every reply is built by `card()` so branding cannot drift.
- **Storage only through `src/lib/db.js`.** No SQL from user input; all values bounded.
- **Hierarchy before destruction.** `hierarchyError()` runs before ban/kick/timeout/warn.
- **Mass actions need confirmation.** Purge above 50 and whole-server lockdown require `confirm:true`.

## Testing

```bash
npm run verify
```

The harness syntax-checks every file, loads all 1000 commands and every event, asserts that only
the curated commands are slash-enabled (16 slash / 984 prefix) and that `/ban`, `/kick`,
`/timeout` and `/warn` expose `user`, `reason` and `dm`, validates every slash payload and every card tone through the
discord.js builders (invalid CV2 throws there), unit-tests durations, permissions, automod decisions,
pagination and both storage backends, renders animated emoji tags, pages the 1000-command help, and
drives presets end to end: `warn-spam` records a warning, `automod-spam-off` writes the setting,
`purge-25` runs the pre-confirmed purge, `/ban` issues the ban and logs the case, `/warn` escalates.
It also proves owner bypass, the no-prefix add/remove/cap flow, and the doctor's diff logic.

## Animated custom emoji

**The 25-icon pack** (11 animated) is mapped in `src/config/emoji-pack.js`. `src/config/emojis.js`
declares **32 approved slots**, each with a name, an `EMOJI_<KEY>` ID/tag hint, an `_ANIMATED`
override and a Unicode fallback. Anything outside that allowlist fails the build.

**Licence.** The bundled icons are collected from emoji.gg under its **Basic Licence**: free use
inside a Discord server and in a free bot is allowed, **commercial use is not**. Shipping MAX as a
free bot is fine. If you sell a premium tier or a hosted plan, replace the pack with commissioned
or CC BY 4.0 / WTFPL icons first — the same rule applies to any icon you add from a marketplace;
check the licence field on the asset page, not the pack description.

**Size budget: 150 KB per asset.** Discord rejects an emoji over 256 KB, and an animated GIF
sitting at 95% of that limit breaks the first time a frame is added or the file is re-encoded. The
bundled `max_ok` was 189 KB and is now 89 KB. Keep every asset under **150 KB**, which leaves room:

```bash
python3 scripts/compress-emoji-assets.py           # rewrites anything over budget
python3 scripts/compress-emoji-assets.py --check   # CI-style check; exits 1 when over
gifsicle -O3 --lossy=40 in.gif -o out.gif          # the manual alternative
```

`npm run verify` fails if any bundled asset exceeds the budget.

**The icon vocabulary and every slot are documented in [`docs/EMOJI_MAP.md`](docs/EMOJI_MAP.md)** —
name, glyph, colour, where it renders and the `EMOJI_<KEY>` variable. The palette is fixed to five
accents (blurple `#5865F2`, emerald `#2ECC71`, red `#ED4245`, gold `#F5B942`, amber `#F0B232`) and
the style gate is flat-geometric only — meme/anime icons are rejected by `npm run verify`.

**Layout rule: animation is a signal, not decoration.** Animated slots are reserved for outcomes —
success, error, ban/kick/timeout, premium, giveaway, welcome, verify, rank. Navigation stays
static so the help page reads as a menu instead of a light show: **Home = lifebuoy, Moderation =
gavel, Setup = gear, Utility = headset**. The verify suite asserts both halves of that rule.

**The 25-icon pack** (11 animated) is mapped in `src/config/emoji-pack.js`. Upload it as
*application emojis* and the bot picks the IDs up automatically — no `.env` editing:

```bash
npm run emojis:upload -- ./discord_emojis.zip   # then restart; /emojis shows the result
```

It renames each file to the name MAX renders (`max_ok`, `max_ban`, …) and caches IDs in
`data/emojis.json`.

Cards render whatever `EMOJI_<KEY>` resolves to, animated included:

```bash
EMOJI_OK=123456789012345678          # -> <a:max_ok:123456789012345678> (animated by default)
EMOJI_BAN=123456789012345678
EMOJI_BAN_ANIMATED=0                 # force static
EMOJI_WARN='<a:my_warn:111111111111111111>'   # full tag wins, name and animation preserved
```

A bad ID falls back to Unicode, so a wrong environment value degrades instead of printing a broken
tag. `/emojis` shows the resolved state of every key (`animated`, `static custom`, `unicode
fallback`) — the fastest way to see whether your IDs actually work. The bot needs access to the emoji (it must be in a server that has it, or it must be an
application emoji); Discord silently drops a tag the bot cannot see.

## Known limits

- **AI and web search require provider configuration.** Set `AI_API_KEY` for Groq-compatible chat. Web search tries configured providers in priority order and falls back when one is rate-limited; keyless Firecrawl is the final fallback.
- Anti-nuke is **alert-only by default**; `antinuke.action=punish` strips roles and is opt-in.
- Automod state (spam/duplicate counters) is in memory, so a restart clears the windows.
- Bulk delete cannot remove messages older than 14 days — Discord's limit, surfaced in the card.
- No dashboard; configuration is commands only.
- 984 of the 1000 commands are prefix-only by design — the 984 presets stay `!name` only, so the
  slash picker lists the 16 curated commands with real options instead of 100 reason-baked
  duplicates.

## Next actions after deploying

1. Set `DISCORD_TOKEN` / `CLIENT_ID`, run `npm run deploy`.
2. Enable the three privileged intents in the Developer Portal.
3. Move the bot role above moderator roles.
4. `/setlog modlog #mod-log` and `/automod` to review the module defaults (invites are on).
