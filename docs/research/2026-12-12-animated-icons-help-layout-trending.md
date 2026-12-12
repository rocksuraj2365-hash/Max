# MAX / Uranium — Animated Icon Set + Help Layout + Trending Bot Watch

- **Fetched:** 2026-12-12 (every URL below was opened in this run)
- **Depth:** quick-deep hybrid — 20 emoji detail pages + 4 packs + 3 top.gg pages + Discord docs
- **Scope:** 20 icon candidates (license, size, format), `/help` layout, what's trending on top.gg

## 0. Headline: licensing problem you must know first

| Finding | Tag | Source |
|---|---|---|
| All 20 sampled emoji.gg icons carry **Basic License** — allowed on Discord "where the user is not charged", but **commercial use not permitted** | ✅ verified (20/20) | each emoji page, e.g. emoji.gg/emoji/981358-greencheckmark |
| emoji.gg also offers `Streamer`, `CC BY 4.0`, `WTFPL` (commercial OK) — but **none** of the 20 sampled utility/animated icons used them | ✅ verified (absence) | emoji.gg/licenses |
| Discord hard limit: **256 KB per emoji**, formats JPEG/PNG/GIF/WEBP | ✅ verified | support.discord.com/hc/en-us/articles/360036479811 |
| All sampled icons are **128x128** — matches Discord's display size | ✅ verified | emoji page metadata |

**Matlab:** agar Uranium **free** hai to Basic License theek hai (charge nahi kar rahe). Jis din premium/paid tier me emoji pack jaayega, Basic License wale icons **nahi** ja sakte. Isliye plan: free tier me sanple icons, premium ke liye apne commissioned icons.

## 1. Twenty icon candidates (real pages, real numbers)

### Animated 3D set — "Green Animated Emojis" pack by N1ght (GIF, 128x128, Basic License)

| # | Emoji | Link (read) | Size (real bytes) | Fit for |
|---|---|---|---|---|
| 1 | greencheckmark | emoji.gg/emoji/981358-greencheckmark | 249,214 B / 243.4 KiB — curl-verified | `/ban` `/kick` success card, automod "action taken" |
| 2 | greengift | emoji.gg/emoji/177842-greengift | 248,936 B / 243.1 KiB — curl-verified | giveaway create/end |
| 3 | greendiamond | emoji.gg/emoji/543386-greendiamond | 232,517 B / 227.1 KiB — curl-verified | premium / boost perk cards |
| 4 | greenstar | emoji.gg/emoji/247703-greenstar | 240.167 KiB (page) | featured command, top-user rank |
| 5 | greenheart | emoji.gg/emoji/912720-greenheart | 238.651 KiB (page) | welcome card accent, "thanks" reply |
| 6 | greenribbon | emoji.gg/emoji/478881-greenribbon | 240.133 KiB (page) | verification / onboarding step |

⚠️ All six sit **232–249 KB**, i.e. 95–97% of Discord's 256 KB ceiling. Re-encode before shipping: 128x128, 32–48 frames, `gifsicle -O3 --lossy=60` target ≤150 KB, warna ek frame add karte hi upload fail.

### Static utility set — "White Utility Icons Pack" / "All utilities white set" by Esticiys (PNG, 128x128, Basic License)

| # | Emoji | Link (read) | Size | Fit for |
|---|---|---|---|---|
| 7 | whitepadlockicon | emoji.gg/emoji/918293-whitepadlockicon | 3,291 B — curl-verified | `/lock` `/unlock`, channel lockdown |
| 8 | whitegavelicon | emoji.gg/emoji/58865-whitegavelicon | 5.138 KiB | `/ban` `/kick` `/warn` mod-log |
| 9 | whitesettingsgearicon | emoji.gg/emoji/719539-whitesettingsgearicon | 3.863 KiB | `/setup` category header |
| 10 | whitescrollicon | emoji.gg/emoji/746435-whitescrollicon | 1.846 KiB | rules, audit-log section |
| 11 | whiteeyeicon | emoji.gg/emoji/319762-whiteeyeicon | 3.603 KiB | automod "watching", log entries |
| 12 | whitelightningbolticon | emoji.gg/emoji/598015-whitelightningbolticon | 2.128 KiB | spam/raid alert card |
| 13 | whitecrownicon | emoji.gg/emoji/619773-whitecrownicon | 2.821 KiB | owner / premium badge |
| 14 | whiteopenenvelopeicon | emoji.gg/emoji/671154-whiteopenenvelopeicon | 3.636 KiB | tickets, appeals |
| 15 | whiteheadseticon | emoji.gg/emoji/56432-whiteheadseticon | 4.321 KiB | voice moderation, /deafen |
| 16 | whitelifebuoyicon | emoji.gg/emoji/153272-whitelifebuoyicon | 5.48 KiB | `/help` main, support button |

### Blurple accent set — "Blurple Pack" by Wumpus (PNG, 128x128, Basic License)

| # | Emoji | Link (read) | Size | Fit for |
|---|---|---|---|---|
| 17 | discordblurplecheckmark | emoji.gg/emoji/94550-discordblurplecheckmark | 2.219 KiB | success tick on every CV2 card |
| 18 | discordpingblurplebell | emoji.gg/emoji/683861-discordpingblurplebell | 2.401 KiB | ping/latency, notifications |
| 19 | discordsecurityblurplelock | emoji.gg/emoji/965775-discordsecurityblurplelock | 3.118 KiB | anti-raid, security panel |
| 20 | discorddeveloperwrench | emoji.gg/emoji/377582-discorddeveloperwrench | 3.735 KiB | Utility/dev category, `/debug` |

**Animated/static split: 6 animated + 14 static.** Agar 20 animated chahiye to emoji.gg ke utility/admin categories me animated options nahi mile — wahan sab `.png` hai (verified). Option: static icons ko emoji.gg ke **Emoji Animator** se animate karna (padlock page par "spin and party" effects offer karta hai — ✅ verified), ya khud draw karna.

## 2. `/help` layout suggestion (icon → category, aur kyun)

```
[greencheckmark] MAX — Help                      thumbnail: blurple pack lock
────────────────────────────────────────────
[whitelightbuoy]  Home        ← support/help = global
[whitegavel]      Moderation  ← ban/kick/warn/mute
[whitesettingsgear] Setup     ← prefix, roles, logs
[whiteheadset]    Utility     ← voice, ping, tools
────────────────────────────────────────────
Home · Moderation · Setup · Utility   ← 4 buttons (ek row, active = blurple)
-# Uranium • /help • page 1/4
```
- **Category = ek hi icon, poore bot me repeat.** Help me jo icon, wahi success/error card me — user ko pattern yaad rehta hai.
- **Animated sirf state ke liye:** green set (animated) = success/premium/giveaway. Static white set = navigation. Isse animation "signal" ban jaati hai, decoration nahi.
- **Blurple sirf status:** tick, bell, lock. Teen se zyada accent icons = visual noise.
- Total distinct icons: **20** — requirement pura, aur `src/config/emojis.js` me 20 slots clean fit hote hain.

## 3. Trending / new bots watch (top.gg, fetched 2026-12-12)

| Observation | Tag | Source |
|---|---|---|
| top.gg homepage top bots: Mudae 3.37M, Karuta 916K, OwO 2.06K servers, Pokétwo 1.48M, Lara 302K votes | ✅ verified | top.gg |
| Moderation tag leaders: Loritta 4.27M, Koya 4.06M, Nekotina 4.29M, Arcane 3.18M, FlaviBot 2.18M, Maki 1.57M, Appy 971K, Noctaly 178K | ✅ verified | top.gg/tag/moderation |
| Every moderation leader is **all-in-one** — "moderation + leveling + tickets + logs + welcome" ek hi bot me (Koya, Noctaly, Maki, Arcane, Appy) | ✅ verified | top.gg/tag/moderation |
| New arrivals: In & Out (voice entry/exit sounds), Era (30+ cmds + TikTok downloader), VoiceVisor (voice analytics), Starberry, CITY, TF2Bois — sab **voice/analytics/niche**, moderation-only naya bot koi nahi | ✅ verified | top.gg/tag/new |
| Promotion trend: "custom canvas" cards aur "free all-in-one" messaging (Nao, Koya, Noctaly) | ✅ verified | top.gg/tag/moderation |
| Reddit r/Discord_Bots aur Discord Discovery is run me read nahi kiye (Discovery login maangta hai) — inka koi claim nahi | ⚠️ not read | — |

**Matlab:**
1. Sirf moderation bechne se koi naya bot aaj nahi chadh raha. Har leader ke paas welcome cards, tickets, logs, leveling hai — Uranium ko bhi **moderation + 3-4 adjacent features** chahiye.
2. Naye bots voice (entry/exit sounds, voice analytics) me ja rahe hain — ye ek cheap differentiator hai.
3. "Custom canvas card" ab baseline hai; default Discord embed bhejna = invisible.

## Sources (all opened 2026-12-12)

1. emoji.gg/emoji/981358-greencheckmark | 177842-greengift | 543386-greendiamond | 247703-greenstar | 912720-greenheart | 478881-greenribbon
2. emoji.gg/emoji/918293-whitepadlockicon | 58865-whitegavelicon | 719539-whitesettingsgearicon | 746435-whitescrollicon | 319762-whiteeyeicon | 598015-whitelightningbolticon | 619773-whitecrownicon | 671154-whiteopenenvelopeicon | 56432-whiteheadseticon | 153272-whitelifebuoyicon
3. emoji.gg/emoji/94550-discordblurplecheckmark | 683861-discordpingblurplebell | 965775-discordsecurityblurplelock | 377582-discorddeveloperwrench
4. emoji.gg/pack/937332-all-utilities-white-set | 843132-blurple-pack | 827435-white-utility-icons-pack | 319262-green-animated-emojis
5. emoji.gg/licenses (Basic / Streamer / CC BY 4.0 / WTFPL definitions)
6. emoji.gg/emojis/animated, /emojis/utility, /emojis/admin (category scans)
7. support.discord.com/hc/en-us/articles/360036479811 (256 KB, formats, 50+50 slots)
8. top.gg, top.gg/tag/moderation, top.gg/tag/new

**Curl-verified file sizes:** 981358-greencheckmark.gif = 249,214 B; 177842-greengift.gif = 248,936 B; 543386-greendiamond.gif = 232,517 B; 918293-whitepadlockicon.png = 3,291 B.
