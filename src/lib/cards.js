'use strict';

const {
  ActionRowBuilder,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require('discord.js');

const { toneColor, isTone } = require('../config/colors');
const { emojiSet } = require('../config/emojis');

const MAX_CONTENT = 3900;

/**
 * Field-label icons. Every card gets context emoji automatically, so the uploaded pack
 * is actually visible across commands instead of only in the heading.
 */
const FIELD_ICONS = [
  [/\breason\b/i, 'max_note'],
  [/\bcase\b/i, 'max_case'],
  [/\bduration|timeout|expires\b/i, 'max_timeout'],
  [/\bchannel\b/i, 'max_home'],
  [/\bmoderator|staff\b/i, 'max_staff'],
  [/\bwarning/i, 'max_warn'],
  [/\bdm\b/i, 'max_mail'],
  [/\bpermission/i, 'max_shield'],
  [/\bscope|lockdown\b/i, 'max_lock'],
  [/\bslots?\b/i, 'max_ticket'],
  [/\bmodel\b/i, 'max_ai'],
  [/\bprefix|automod\b/i, 'max_automod'],
  [/\bpage\b/i, 'max_book'],
  [/\bfilter|search\b/i, 'max_search'],
  [/\buploaded|missing\b/i, 'max_package'],
  [/\bsource\b/i, 'max_webhook'],
  [/\bnext\b/i, 'max_arrow'],
  [/\bowner|granted\b/i, 'max_crown'],
  [/\bverified|clean\b/i, 'max_verified'],
  [/\brules?\b/i, 'max_rules'],
  [/\breport\b/i, 'max_report'],
  [/\baccount age|stayed\b/i, 'max_clock'],
  [/\bmembers?\b/i, 'max_star'],
];

function fieldIcon(name) {
  const icons = emojiSet();
  for (const [pattern, key] of FIELD_ICONS) {
    if (pattern.test(name) && icons[key]) return icons[key];
  }
  return '';
}

/** Bound every user-supplied string before it reaches a card. */
function cut(value, max = 1024) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

function text(content) {
  return new TextDisplayBuilder().setContent(cut(content, MAX_CONTENT));
}

/** ▰▰▰▰▱▱▱▱▱▱ 40% — a progress bar without an image. */
function bar(percent, size = 10) {
  const clamped = Math.min(100, Math.max(0, Number(percent) || 0));
  const filled = Math.round((clamped / 100) * size);
  return `${'▰'.repeat(filled)}${'▱'.repeat(Math.max(0, size - filled))} ${Math.round(clamped)}%`;
}

/** "a\nb\nc" -> "• a\n• b\n• c" */
function bullets(lines) {
  return (Array.isArray(lines) ? lines : [lines])
    .filter(Boolean)
    .map((line) => `• ${line}`)
    .join('\n');
}

function isImageUrl(value) {
  return typeof value === 'string' && /^https?:\/\/\S+\.(png|jpe?g|gif|webp)(\?\S*)?$/i.test(value);
}

/**
 * The one card shape used across MAX (Components V2).
 *
 * Order: optional hero banner -> heading -> body (with optional thumbnail) ->
 * fields -> footer -> buttons. Every string is bounded, so hostile input cannot
 * exceed Discord's component limits.
 */
/**
 * Discord has no font-size API. `size:'large'` renders the body as `###` headings, which the
 * client draws ~1.5x larger than normal text — the closest thing to a bigger font.
 */
function enlarge(body, factor = '###') {
  return String(body)
    .split('\n')
    .map((line) => (line.trim() ? `${factor} ${line.replace(/^#+\s*/, '')}` : line))
    .join('\n')
    .slice(0, MAX_CONTENT);
}

function card({
  tone = 'info',
  title = 'MAX',
  body = '',
  fields = [],
  footer = '',
  thumbnail = null,
  banner = null,
  actions = null,
  accent = null,
  emojiKey = null,
  toneIcon = true,
  size = 'normal',
} = {}) {
  const icons = emojiSet();
  const safeTone = isTone(tone) ? tone : 'info';
  const container = new ContainerBuilder().setAccentColor(accent ?? toneColor(safeTone));

  const hero = banner || (isImageUrl(process.env.BANNER_GIF_URL) ? process.env.BANNER_GIF_URL : null);
  if (hero) {
    try {
      container.addMediaGalleryComponents(
        new MediaGalleryBuilder().addItems(
          new MediaGalleryItemBuilder().setURL(hero).setDescription(cut(title, 100)),
        ),
      );
    } catch {
      /* a broken banner must never stop the card */
    }
  }

  let heading = title;
  if (toneIcon) {
    const icon = (emojiKey && icons[emojiKey]) || icons[safeTone] || '';
    if (icon) heading = `${icon} ${heading}`;
  }

  // Heading + body + thumbnail live together in one Section so the image sits
  // next to the text instead of pushing it down.
  const bodyText = size === 'large' ? enlarge(body) : body;
  const hasThumb = isImageUrl(thumbnail);
  if (hasThumb) {
    const section = new SectionBuilder();
    if (heading) section.addTextDisplayComponents(text(`## ${cut(heading, 240)}`));
    if (bodyText) section.addTextDisplayComponents(text(bodyText));
    try {
      section.setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnail));
      container.addSectionComponents(section);
    } catch {
      if (heading) container.addTextDisplayComponents(text(`## ${cut(heading, 240)}`));
      if (bodyText) container.addTextDisplayComponents(text(bodyText));
    }
  } else {
    if (heading) container.addTextDisplayComponents(text(`## ${cut(heading, 240)}`));
    if (bodyText) container.addTextDisplayComponents(text(bodyText));
  }

  for (const field of fields) {
    if (!field || !field.value) continue;
    const icon = field.icon || fieldIcon(field.name || '');
    const label = field.inline === false ? '' : `${icon ? `${icon} ` : ''}**${cut(field.name, 100)}** `;
    container.addTextDisplayComponents(text(`${label}${cut(field.value, 1000)}`));
  }

  if (footer) {
    container.addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    );
    container.addTextDisplayComponents(text(`-# ${cut(footer, 400)}`));
  }

  if (actions) {
    const rows = Array.isArray(actions) ? actions : [actions];
    const valid = rows.filter((row) => row && row.components?.length);
    if (valid.length) container.addActionRowComponents(valid);
  }

  return { flags: MessageFlags.IsComponentsV2, components: [container], allowedMentions: { parse: [] } };
}

const ok = (title, body, extra = {}) => card({ tone: 'ok', title, body, ...extra });
const err = (title, body, extra = {}) => card({ tone: 'error', title, body, ...extra });
const warn = (title, body, extra = {}) => card({ tone: 'warn', title, body, ...extra });
const info = (title, body, extra = {}) => card({ tone: 'info', title, body, ...extra });
const mod = (title, body, extra = {}) => card({ tone: 'mod', title, body, ...extra });
const neutral = (title, body, extra = {}) => card({ tone: 'neutral', title, body, ...extra });

/** Split a long list into pages without dropping content. */
function chunk(lines, perPage = 10) {
  const size = Math.max(1, perPage);
  const pages = [];
  for (let i = 0; i < lines.length; i += size) pages.push(lines.slice(i, i + size));
  return pages.length ? pages : [[]];
}

module.exports = {
  card,
  ok,
  err,
  warn,
  info,
  mod,
  neutral,
  cut,
  chunk,
  text,
  bar,
  bullets,
  enlarge,
  fieldIcon,
  FIELD_ICONS,
  isImageUrl,
  MessageFlags,
};
