'use strict';

const {
  ActionRowBuilder,
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} = require('discord.js');

const { toneColor, isTone } = require('../config/colors');
const { emojiSet } = require('../config/emojis');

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

/**
 * The one card shape used across MAX.
 * Returns a Components V2 payload ready to send.
 */
function card({
  tone = 'info',
  title = 'MAX',
  body = '',
  fields = [],
  footer = '',
  thumbnail = null,
  actions = null,
  accent = null,
  emojiKey = null,
  toneIcon = true,
} = {}) {
  const icons = emojiSet();
  const safeTone = isTone(tone) ? tone : 'info';
  const container = new ContainerBuilder().setAccentColor(accent ?? toneColor(safeTone));

  let heading = title;
  if (toneIcon) {
    const icon = (emojiKey && icons[emojiKey]) || icons[safeTone] || '';
    if (icon) heading = `${icon} ${heading}`;
  }
  if (heading) container.addTextDisplayComponents(text(`## ${cut(heading, 240)}`));
  if (body) container.addTextDisplayComponents(text(body));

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

/** Split a long list into bordered card "pages" without dropping content. */
function chunk(lines, perPage = 10) {
  const size = Math.max(1, perPage);
  const pages = [];
  for (let i = 0; i < lines.length; i += size) pages.push(lines.slice(i, i + size));
  return pages.length ? pages : [[]];
}

module.exports = { card, ok, err, warn, info, mod, cut, chunk, text, MessageFlags };
