'use strict';

const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

/**
 * Pure page maths, kept separate so it can be tested without Discord.
 */
function pageCount(totalItems, perPage) {
  const size = Math.max(1, Math.floor(perPage) || 1);
  return Math.max(1, Math.ceil(Math.max(0, totalItems) / size));
}

function clampPage(page, totalItems, perPage) {
  const max = pageCount(totalItems, perPage);
  const value = Number.isFinite(Number(page)) ? Math.floor(Number(page)) : 1;
  return Math.min(max, Math.max(1, value));
}

function slicePage(items, page, perPage) {
  const size = Math.max(1, Math.floor(perPage) || 1);
  const current = clampPage(page, items.length, size);
  const start = (current - 1) * size;
  return { page: current, items: items.slice(start, start + size) };
}

/**
 * Prev/next buttons. The custom id carries the page number so the handler can
 * rebuild the exact view without server state.
 */
function pageRow({ prefix, page, total, perPage, ownerId, targetId = null }) {
  const count = pageCount(total, perPage);
  if (count <= 1) return null;
  const current = clampPage(page, total, perPage);
  // targetId (when present) is part of the id so the handler can rebuild the
  // exact view without server-side state.
  const id =
    typeof targetId === 'string' && targetId
      ? (target) => `${prefix}:${targetId}:${ownerId}:${target}`
      : (target) => `${prefix}:${ownerId}:${target}`;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(id(Math.max(1, current - 1)))
      .setLabel('Previous')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(current <= 1),
    new ButtonBuilder()
      .setCustomId(`pageinfo:${current}/${count}`)
      .setLabel(`${current} / ${count}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(id(Math.min(count, current + 1)))
      .setLabel('Next')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(current >= count),
  );
}

/**
 * Parse `prefix:ownerId:page` or `prefix:targetId:ownerId:page`.
 * Returns null for anything that is not one of our buttons.
 */
function parsePageId(customId) {
  if (typeof customId !== 'string') return null;
  const parts = customId.split(':');
  if (parts.length !== 3 && parts.length !== 4) return null;
  const valid = (value) => /^\d{15,20}$/.test(value);
  const numeric = (value) => /^\d+$/.test(value);

  if (parts.length === 3) {
    const [prefix, ownerId, page] = parts;
    if (!valid(ownerId) || !numeric(page)) return null;
    return { prefix, ownerId, page: Number(page), targetId: null };
  }

  const [prefix, targetId, ownerId, page] = parts;
  if (!valid(targetId) || !valid(ownerId) || !numeric(page)) return null;
  return { prefix, ownerId, page: Number(page), targetId };
}

module.exports = { pageCount, clampPage, slicePage, pageRow, parsePageId };
