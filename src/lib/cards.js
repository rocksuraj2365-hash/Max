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
const { emojiSet, TONE_ICONS } = require('../config/emojis');

const MAX_CONTENT = 3900;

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
    const icon = (emojiKey && icons[emojiKey]) || icons[TONE_ICONS[safeTone]] || '';
    if (icon) heading = `${icon} ${heading}`;
  }

  // Heading + body + thumbnail live together in one Section so the image sits
  // next to the text instead of pushing it down.
  const hasThumb = isImageUrl(thumbnail);
  if (hasThumb) {
    const section = new SectionBuilder();
    if (heading) section.addTextDisplayComponents(text(`## ${cut(heading, 240)}`));
    if (body) section.addTextDisplayComponents(text(body));
    try {
      section.setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnail));
      container.addSectionComponents(section);
    } catch {
      if (heading) container.addTextDisplayComponents(text(`## ${cut(heading, 240)}`));
      if (body) container.addTextDisplayComponents(text(body));
    }
  } else {
    if (heading) container.addTextDisplayComponents(text(`## ${cut(heading, 240)}`));
    if (body) container.addTextDisplayComponents(text(body));
  }

  for (const field of fields) {
    if (!field || !field.value) continue;
    const label = field.inline === false ? '' : `**${cut(field.name, 100)}** `;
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
  isImageUrl,
  MessageFlags,
};
