# MAX animated emoji pack

Six animated GIFs, drawn for MAX's card palette. Discord serves an **animated** emoji only
when the tag is `<a:name:id>` **and** the emoji really is animated, so both parts matter.

| File | Name it exactly | Used for | Colour |
|---|---|---|---|
| `max_ok.gif` | `max_ok` | success cards | green `#23a55a` |
| `max_error.gif` | `max_error` | error cards | red `#f23f43` |
| `max_ban.gif` | `max_ban` | ban cards | amber `#f0b232` |
| `max_timeout.gif` | `max_timeout` | timeout / mute cards | blurple `#5865f2` |
| `max_shield.gif` | `max_shield` | automod / anti-nuke | violet `#a78bfa` |
| `max_spark.gif` | `max_spark` | info, help, ping | gold |

Static `-64.png` / `-128.png` versions are included for servers that reject GIF uploads
(Nitro-only animated emoji) — use those with `EMOJI_<KEY>_ANIMATED=0`.

## Credits

Base pack: the user's own upload (`discord_emojis.zip`).
Second wave (animated, resized to 128px, under 256 KB) from emoji.gg community packs:

| Pack | Creator | Icons used |
|---|---|---|
| [Utility Ticks](https://emoji.gg/pack/100898-utility-ticks) | Pxlskee | green/red tick → `max_ok`, `max_error` |
| [Animated Utility and Event Icons](https://emoji.gg/pack/702114-animated-utility-and-event-icons) | xchasex | warning, hourglass, bomb, lock, bell, search, megaphone, ballot box, clock, books, package, tickets, scissors, chart, camera, pencil |
| [Animated Arrows](https://emoji.gg/pack/680750-animated-arrows) | Retronix Alt | blue + green arrows |

These are community-uploaded emojis, free to use — credit the creators if you publish the bot.

## 1. Upload

Discord → Server Settings → **Emoji** → Upload Emoji → pick the `.gif` files.
The emoji **name must match** the table above (`max_ok`, not `ok`), because MAX renders
`<a:max_ok:ID>`. If you want a different name, use the full-tag form in `.env` instead:
`EMOJI_OK=<a:your_name:123456789012345678>`.

> Animated emoji uploads need the server to have the animated-emoji perk (Boost level 1+).
> On a server without it, upload the PNGs and set `EMOJI_OK_ANIMATED=0`.

## 2. Get the IDs

Right-click the emoji → **Copy Link** → the number at the end of the URL is the ID:
`https://cdn.discordapp.com/emojis/123456789012345678.gif` → `123456789012345678`.

## 3. Put them in `.env`

```bash
EMOJI_OK=123456789012345678
EMOJI_ERROR=123456789012345679
EMOJI_BAN=123456789012345680
EMOJI_TIMEOUT=123456789012345681
EMOJI_SHIELD=123456789012345682
EMOJI_SPARK=123456789012345683
# optional: force static or animated per emoji
# EMOJI_OK_ANIMATED=0
```

## 4. Verify

Run `/emojis` (or `!emojis`). The card shows every key, its resolved value, and whether it is
`animated`, `static custom`, or `unicode fallback`. If a row says *unicode fallback*, the ID is
missing or malformed; if it says *static custom*, check `EMOJI_<KEY>_ANIMATED`.

## 5. Banner GIF (optional)

Discord renders a GIF inside a Components V2 media gallery, so a looping header works:

```bash
BANNER_GIF_URL=https://cdn.example.com/max-banner.gif
```

Every card then starts with that banner. Keep it under 10 MB and use an `https://` URL.

## Why not download someone else's emoji IDs?

Discord emoji IDs are bound to the guild (or application) that owns them. A tag pointing at an
emoji your bot cannot see renders as plain text, which is why the code falls back to Unicode
instead of printing a broken tag. Upload these to your own server (or as application emojis)
and use *your* IDs.
