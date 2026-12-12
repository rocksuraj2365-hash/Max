'use strict';

const { createContext } = require('../lib/context');

/**
 * Generated commands never re-implement moderation logic. Each one is a *preset* that
 * re-runs a curated command with fixed arguments, so every safety check (hierarchy,
 * permissions, confirmation, case recording) applies exactly once, in one place.
 */

/** Run a curated command with preset positional arguments. */
function preset(commandName, buildArgs) {
  return async function execute(ctx) {
    const target = ctx.client.commands.get(commandName);
    if (!target?.execute) {
      throw new Error(`Preset target /${commandName} is not loaded`);
    }
    const inner = createContext({
      client: ctx.client,
      interaction: ctx.interaction,
      message: ctx.message,
      command: target,
      args: buildArgs(ctx),
    });
    // Inherit the responder and identity from the invoking context. For a real
    // interaction they are the same objects; for tests and for future entry points
    // (buttons, modals) this keeps presets working without a message/interaction object.
    inner.reply = ctx.reply;
    inner.defer = ctx.defer;
    inner.member = ctx.member ?? inner.member;
    inner.author = ctx.author ?? inner.author;
    inner.channel = ctx.channel ?? inner.channel;
    inner.guild = ctx.guild ?? inner.guild;
    inner.page = ctx.page;
    return target.execute(inner);
  };
}

const handlers = {
  /** `timeout-10m` -> /timeout @user 10m */
  timeoutMinutes: (minutes) =>
    preset('timeout', (ctx) => [
      ctx.arg(0),
      `${minutes}m`,
      ctx.string(1) || `Preset timeout: ${minutes}m`,
    ]),

  /** `timeout-6h` -> /timeout @user 6h */
  timeoutHours: (hours) =>
    preset('timeout', (ctx) => [
      ctx.arg(0),
      `${hours}h`,
      ctx.string(1) || `Preset timeout: ${hours}h`,
    ]),

  /** `purge-25` -> /purge 25 (already confirmed by invoking the preset) */
  purgeAmount: (amount) =>
    preset('purge', (ctx) => [amount, ctx.arg(0) ?? null, ctx.string(1) || 'Preset purge', true]),

  /** `purgeuser-25` -> /purge 25 @user */
  purgeUserAmount: (amount) =>
    preset('purge', (ctx) => [amount, ctx.arg(0), ctx.string(1) || 'Preset per-member purge', true]),

  /** `slowmode-30` -> /slowmode 30 */
  slowmodeSeconds: (seconds) =>
    preset('slowmode', () => [seconds, `Preset slowmode: ${seconds}s`]),

  /** `warn-spam` -> /warn @user "Repeated spamming in chat" */
  warnRule: (rule) => preset('warn', (ctx) => [ctx.arg(0), rule.text]),

  /** `ban-raid` -> /ban @user "Organising or leading a raid" */
  banReason: (reason) => preset('ban', (ctx) => [ctx.arg(0), reason.text, 0]),

  /** `kick-inactivity` -> /kick @user "Inactive account..." */
  kickReason: (reason) => preset('kick', (ctx) => [ctx.arg(0), reason.text]),

  /** `mute-spam` -> /timeout @user 10m "Spamming in chat" */
  muteRule: (rule, minutes = 10) =>
    preset('timeout', (ctx) => [ctx.arg(0), `${minutes}m`, rule.text]),

  /** `unban-appeal-accepted` -> /unban <id> "Appeal accepted" */
  unbanReason: (reason) => preset('unban', (ctx) => [ctx.arg(0), reason.text]),

  /** `automod-spam-off` -> /automod module:spam enabled:false */
  automod: (module, mode) =>
    preset('automod', () => {
      if (mode === 'status') return [module];
      return [module, mode === 'on' ? 'true' : 'false'];
    }),
};

module.exports = { preset, handlers };
