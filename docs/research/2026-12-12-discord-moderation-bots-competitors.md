# Discord Moderation Bots — Competitor & Emoji Asset Research

- **Fetched:** 2026-12-12 (all URLs opened this run)
- **Depth:** quick (5 primary sources read, 1 blocked)
- **Scope:** MEE6 vs Dyno free/premium split, published server counts, Discord's own emoji limits, emoji pack licensing

## Q1. Moderation kaha free hai aur kaha paid? (MEE6)

| Finding | Tag | Source |
|---|---|---|
| MEE6 plans: Monthly $5.99/mo (50% off first month, list $11.99), Yearly $24.99 first year then $49.99, Lifetime $44.99 (sale, list $89.99) | ✅ verified | mee6.xyz/en/premium |
| Plan table me `Moderation` row: Free ✗, Premium ✓ — moderation plugin free tier me nahi hai | ✅ verified | mee6.xyz/en/premium |
| Ek subscription sirf ek server ke liye; transfer possible | ✅ verified | mee6.xyz/en/premium |
| Free tier me sirf "Search anything command", Achievements, Starboard jaise limited features | ✅ verified | mee6.xyz/en/premium |
| MEE6 apni site par sirf "millions of servers" kehta hai — koi exact number publish nahi | ✅ verified (absence) | mee6.xyz/en |

**Takeaway:** MEE6 ka model = moderation ko paywall ke peeche rakhna. Ye Uranium ke liye sabse bada differentiator gap hai.

## Q2. Dyno ka pricing aur free tier

| Finding | Tag | Source |
|---|---|---|
| Dyno "used on over 11.0 million servers" | ✅ verified | dyno.gg |
| Standard $4.17/mo ($49.99/yr), Premium $5.00/mo ($59.99/yr), Custom $8.33/mo ($99.99/yr) | ✅ verified | dyno.gg/premium |
| Free tier me bhi Automod, Starboard, Tickets; limits: 3 embeds, 25 custom commands, 10 autoresponders, 3 giveaways/forms/reaction-role menus, 1 autoban per rule | ✅ verified | dyno.gg/premium |
| Advanced Automod, Autopurge, Slowmode sirf paid tiers me | ✅ verified | dyno.gg/premium |

**Takeaway:** Dyno free tier me moderation deta hai (limits ke saath) — isliye 11M servers. Free automod + clear limits = adoption engine.

## Q3. Carl-bot

| Finding | Tag | Source |
|---|---|---|
| carl.gg (homepage aur /premium dono) ne is run me koi readable content nahi diya — JS-only/empty response | ⚠️ not read | carl.gg — blocked |
| Carl-bot ke features/pricing ka koi claim is report me nahi | — | — |

## Q4. Discord ke apne emoji limits (primary)

| Finding | Tag | Source |
|---|---|---|
| Default 50 static custom emojis per server; Nitro/Nitro Basic ke saath extra 50 animated = total 100 | ✅ verified | support.discord.com |
| Har emoji 256KB se kam, formats JPEG/PNG/GIF/WEBP | ✅ verified | support.discord.com |
| Naam min 2 characters, sirf alphanumeric + underscore | ✅ verified | support.discord.com |
| Nitro ke bina custom emoji sirf usi server me use hota hai | ✅ verified | support.discord.com |
| Naye Discord docs me "slot counts by boost tier" nahi likha — article plain 50 + 50 Nitro slots bolta hai | ✅ verified (absence) | support.discord.com |

## Q5. Emoji pack licensing (emoji.gg)

| License | Kya allowed | Tag |
|---|---|---|
| Basic | Discord/Slack par free-access use, credit optional — **commercial use nahi**, redistribution nahi | ✅ verified |
| Basic (with credits) | Same + attribution zaroori | ✅ verified |
| Streamer | Paid access wale platforms par bhi allowed, credit optional, redistribution nahi | ✅ verified |
| CC BY 4.0 | Commercial allowed with credit | ✅ verified |
| WTFPL | Kuch bhi kar sakte ho | ✅ verified |
| emoji.gg ToS (last updated 06 Jan 2026): uploader ownership retain karta hai, site ko non-exclusive worldwide license deta hai; uploader ko content use karne ki permission honi chahiye | ✅ verified |

**Takeaway:** emoji.gg par har emoji ki license alag hoti hai. Agar Uranium emoji pack ship kare to sirf `Streamer`, `CC BY 4.0` ya `WTFPL` wale emojis hi bundled karne chahiye — `Basic` wale commercial bot me nahi.

## Sources (all opened 2026-12-12)

1. https://mee6.xyz/en/premium — MEE6 plans, prices, free vs premium table (page ne apni date nahi di)
2. https://mee6.xyz/en — MEE6 homepage (koi exact server count nahi)
3. https://dyno.gg — "over 11.0 million servers" claim
4. https://dyno.gg/premium — Dyno tiers + free tier limits
5. https://support.discord.com/hc/en-us/articles/360036479811 — Custom emoji limits, size, formats (published 2025-11-06)
6. https://emoji.gg/licenses — license types
7. https://emoji.gg/terms — ToS, last updated 06 January 2026
8. https://carl.gg — ❌ could not be read (empty response, no content served)

## What this means for MAX / Uranium

1. **Free moderation = growth.** Dyno 11M servers par hai aur free automod deta hai; MEE6 moderation paid hai. Uranium ka free core automod (spam, invites, caps, mentions, links) rakho.
2. **Paid differentiation = limits, not features.** Dono competitors paid me "advanced automod + limits" bech rahe hain (Dyno: advanced automod/autopurge/slowmode; MEE6: moderation + 50 automations). Free me generous limits do, premium me punishment-escalation, audit logs retention, multi-server.
3. **Pricing anchor:** $4–6/month per server industry standard hai (Dyno $4.17–5.00, MEE6 $5.99 monthly / $44.99 lifetime). Isse zyada maangna free-tier value ke bina mushkil.
4. **Emoji packs:** ship karne se pehle per-emoji license check karo; `Basic` license wale emojis commercial bot me nahi. Discord hard limit 256KB + 100 slots (Nitro) design constraint hai.
5. **Numbers ka dhyan:** MEE6 apni server count publish nahi karta, Dyno karta hai. Third-party "X million servers" claims ko verified mat likho.
