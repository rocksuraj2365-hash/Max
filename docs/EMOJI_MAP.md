# MAX emoji map — flat geometric set

The icon vocabulary comes from the reference pack: **flat, geometric, 2–3 colours, ~128 px,
no gradients, no memes**. Nav icons stay **static**; animation is reserved for **signals**
(outcomes, rewards, protection). That rule is enforced by `npm run verify`.

**You upload the icons — MAX never ships third-party files.** Slots are free: paste an ID and
MAX renders it; leave the variable empty and the Unicode fallback is used, never a broken tag.

## Palette (the only accents a card may use)

| Colour | Hex | Used for |
|---|---|---|
| Blurple | `#5865F2` | info cards, moderation, help dashboard |
| Emerald | `#2ECC71` | success |
| Red | `#ED4245` | errors, destructive results |
| Gold | `#F5B942` | owner, premium |
| Amber | `#F0B232` | warnings |

## Slots

Set either an ID (`EMOJI_SHIELD=123456789012345678`) or a full tag
(`EMOJI_SHIELD='<a:max_shield:123456789012345678>'`). `_ANIMATED=0|1` overrides the default.

### Navigation — static

| Key | Emoji name | Glyph | Suggested icon | Where it shows | Env |
|---|---|---|---|---|---|
| `home` | `max_home` | 🏠 | block square | `/help` Home button, dashboard title | `EMOJI_HOME` |
| `shield` | `max_shield` | 🛡️ | shield | Moderation nav button, mod cards, automod log | `EMOJI_SHIELD` |
| `wrench` | `max_wrench` | 🔧 | wrench | Setup nav button, `/help` category | `EMOJI_WRENCH` |
| `code` | `max_code` | ⌨️ | `</>` | Utility nav button, utility detail cards | `EMOJI_CODE` |
| `arrow` | `max_arrow` | ➜ | arrow | list rows, Usage field | `EMOJI_ARROW` |
| `dot` | `max_dot` | • | dot | bullets, quiet cards | `EMOJI_DOT` |
| `search` | `max_search` | 🔍 | magnifier | `/help` search, "nothing found" | `EMOJI_SEARCH` |
| `tag` | `max_tag` | 🏷️ | tag | Category field | `EMOJI_TAG` |
| `link` | `max_link` | 🔗 | link | Aliases field | `EMOJI_LINK` |
| `wallet` | `max_wallet` | 👛 | wallet | economy (reserved) | `EMOJI_WALLET` |

### Signals — animated

| Key | Emoji name | Glyph | Suggested icon | Where it shows | Env |
|---|---|---|---|---|---|
| `check` | `max_check` | ✅ | circle-check | success cards, unban log | `EMOJI_CHECK` |
| `cross` | `max_cross` | ❌ | circle-x | error cards | `EMOJI_CROSS` |
| `warn` | `max_warn` | ⚠️ | warning | warning cards | `EMOJI_WARN` |
| `megaphone` | `max_megaphone` | 📣 | megaphone | warn log entries, announcements | `EMOJI_MEGAPHONE` |
| `hammer` | `max_hammer` | 🔨 | crossed hammer | ban log | `EMOJI_HAMMER` |
| `boot` | `max_boot` | 👢 | kick/arrow-out | kick log | `EMOJI_BOOT` |
| `clock` | `max_clock` | ⏳ | clock | timeout / mute log | `EMOJI_CLOCK` |
| `padlock` | `max_padlock` | 🔒 | padlock | lockdown, lock | `EMOJI_PADLOCK` |
| `rosette` | `max_rosette` | 🎖️ | check rosette | verify (reserved) | `EMOJI_ROSETTE` |
| `gift` | `max_gift` | 🎁 | gift | giveaway / premium reward (reserved) | `EMOJI_GIFT` |
| `crown` | `max_crown` | 👑 | crown | owner, boost tone | `EMOJI_CROWN` |
| `diamond` | `max_diamond` | 💎 | diamond | premium tone (reserved) | `EMOJI_DIAMOND` |
| `trophy` | `max_trophy` | 🏆 | trophy | rank / leaderboard (reserved) | `EMOJI_TROPHY` |

### Supporting — static

| Key | Emoji name | Glyph | Where it shows | Env |
|---|---|---|---|---|
| `info` | `max_info` | 💬 | info cards | `EMOJI_INFO` |
| `note` | `max_note` | 📌 | notes, default mod-log icon | `EMOJI_NOTE` |
| `log` | `max_log` | 📜 | mod-log footer | `EMOJI_LOG` |
| `star` | `max_star` | ⭐ | dashboard stats line | `EMOJI_STAR` |
| `heart` | `max_heart` | 💙 | welcome / join log | `EMOJI_HEART` |
| `staff` | `max_staff` | 🧑‍💼 | staff (reserved) | `EMOJI_STAFF` |
| `premium` | `max_premium` | 💠 | premium surfaces | `EMOJI_PREMIUM` |
| `mod` | `max_mod` | 🛡️ | moderation surfaces | `EMOJI_MOD` |
| `loading` | `max_loading` | 🔄 | async work | `EMOJI_LOADING` |

## Upload checklist

1. Icons must be **unlocked** in the source server (a padlock in the picker means you cannot use
   them). Re-upload them to a server you own: Server Settings → Emoji → Upload.
2. Right-click the emoji → **Copy Link** → the trailing number is the ID.
3. Give MAX the ID: either `EMOJI_SHIELD=123…` in the host's environment, or upload the whole pack
   as application emojis (`!emojipack upload`) so MAX caches IDs in `data/emojis.json`.
4. Animated GIFs must stay **≤150 KB** (`python3 scripts/compress-emoji-assets.py --check`).
5. Run `/emojis` in Discord: every key should read `animated`, `static custom` or `unicode fallback`
   — a key still on `unicode fallback` has no ID yet.
6. `npm run verify` fails if a slot is outside the approved vocabulary, if a nav slot is animated,
   or if a bundled asset is over budget.
