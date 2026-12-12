'use strict';

const { err } = require('./cards');

/** Expected, user-facing failures (bad input, missing permission) — not crashes. */
class UserError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UserError';
    this.expected = true;
  }
}

function safeReply(ctx, payload) {
  return ctx.reply(payload).catch((error) => {
    console.error(`[reply] ${error.message}`);
    return null;
  });
}

/**
 * The single error path: friendly card to the user, full stack in the console.
 * Expected errors skip the stack dump so real bugs stay visible.
 */
async function handleCommandError(ctx, error, { where = 'command' } = {}) {
  if (error?.expected || error instanceof UserError) {
    return safeReply(ctx, err('Could not complete that', error.message));
  }

  console.error(`[${where}] ${error?.stack || error}`);
  const id = `${Date.now().toString(36)}`;
  return safeReply(
    ctx,
    err(
      'Something broke',
      'The action did not complete. Nothing was partially applied where I could avoid it.',
      {
        fields: [{ name: 'Error', value: `\`${error?.message || 'unknown error'}\`` }],
        footer: `Reference ${id} — full stack is in the console.`,
      },
    ),
  );
}

module.exports = { UserError, handleCommandError, safeReply };
