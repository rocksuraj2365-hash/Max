# MAX — how the whole system fits together

Read this before changing anything. One page, no fluff.

## 1. Runtime

```
index.js                     boot: intents, loaders, graceful shutdown
src/lib/commands.js          curated (disk) + generated (985) -> 1000 commands, 100 slash budget
src/lib/register.js          registers slash on boot, skips when Discord already matches
src/events/                  ready, interaction, message, member, message edit/delete, audit log
```

Intents required: Guilds, GuildMembers, GuildModeration, GuildMessages, MessageContent.
Storage: `src/lib/db.js` — SQLite (optional better-sqlite3) with a JSON fallback, all values JSON-encoded.

## 2. Commands

- **Curated** (`src/commands/**`): ban, unban, kick, timeout, warn, warnings, purge, slowmode,
  lockdown, np, setlog, automod, emojipack, ai, emojis, help, ping, userinfo.
- **Generated** (`src/generated/`): 985 presets built from 500 real rules/reasons + numeric presets.
  Every preset re-runs a curated command, so hierarchy/reason/case-log apply exactly once.
- **Custom** (`src/lib/custom-commands.js`): created through `!ai`, stored per guild in the DB,
  limited to an action allowlist (say, serverinfo, userinfo, avatar, ai, search, ping, poll, and
  permission-gated moderation actions). Dispatched from `src/events/messageCreate.js`.
- **Aliases**: 1,030+ short forms (`b`, `k`, `m`, `w`, `p`, `sm`, `lock`, `h`, `n`, `am`, `cl`, `ep`,
  `p25`, `t45m`, `w-spam`). Collisions fail the boot.

## 3. AI (`!ai`)

One entry point. Flow in `src/commands/util/ai.js`:

1. `quickIntent()` handles obvious phrasings without a model call.
2. Otherwise `classify()` asks the model for `chat | build | list | delete | act | terminal | repo`.
3. Routing:
   - **build** → `src/lib/command-builder.js` (AI plan → validated spec → stored command, replies "type this")
   - **act** → `src/lib/actions.js` (real Discord ops: channel/role create-rename-delete, role add/remove,
     slowmode, nickname, say) — permission + hierarchy + audit-log gated
   - **terminal** → `src/lib/pyterm.js` + `sandbox/terminal.py` (pure functions only)
   - **repo** → `src/lib/repo-writer.js` (GitHub write, path-scoped)
   - **chat** → model with persona (`src/lib/ai.js`, `DEFAULT_SYSTEM`) + optional ops context + web search
4. Replies are Components V2 cards; any AI answer is reply-able and continues the thread
   (`src/lib/ai-threads.js`, DB-backed, 6 h TTL).

Providers: Groq (auto-detected by `gsk_` key) or any OpenAI-compatible endpoint; fallback chain
`qwen/qwen3.8-27b → openai/gpt-oss-20b → openai/gpt-oss-120b`.
Web search: `TAVILY → SERPER → FIRECRAWL → EXA → SEARX → BRAVE → keyless Firecrawl`.

## 4. Safety model (do not weaken)

| Surface | Guard |
|---|---|
| Moderation | role hierarchy, reason required, case id, modlog card |
| Destructive custom commands | permission of the *maker*, curated command does the work |
| Mass actions | `confirm:true` for purge > 50 and guild lockdown |
| AI actions | `src/lib/actions.js` allowlist + permission + role-position + audit |
| AI terminal | pure-function allowlist, no os/subprocess/eval, 2 s timeout |
| AI GitHub write | `GITHUB_TOKEN` + only `sandbox/ docs/ notes/ snippets/`, ≤200 KB, secret-pattern refusal |
| AI http fetch | https only, SSRF block (private/loopback/metadata), 3 redirects, 200 KB |
| Secrets | env only; `!ai status` shows presence, never values |

There is deliberately **no shell, no eval, no nmap**. A bot process holds `DISCORD_TOKEN`;
arbitrary command execution would hand that token to anyone who can talk to the bot.

## 5. Emoji & visuals

151 bundled emoji in `assets/emojis/*.b64` (manifest + `src/config/emoji-pack*.js`), uploaded as
application emojis with `!emojipack upload` (IDs cached in the DB, no boost needed).
Palette in `src/config/colors.js`; cards in `src/lib/cards.js` (banner, section+thumbnail,
field icons, progress bars, pagination buttons).

## 6. Deploy & verify

```bash
npm install
npm run verify          # 1290+ checks, no Discord needed
npm run deploy:check    # Discord's command list vs this code
npm run deploy:force     # rewrite the slash scope
npm start                # or on a panel: node index.js
```

Panel env: `DISCORD_TOKEN`, `CLIENT_ID`, optional `GUILD_ID`, `PREFIX`, `DATABASE_PATH`,
`OWNER_IDS`, `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL`, `AI_DAILY_LIMIT`, search keys,
`GITHUB_TOKEN`, `GITHUB_REPO`, `BANNER_GIF_URL`, `AUTO_DEPLOY`.
