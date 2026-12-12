'use strict';

/**
 * Second wave of the pack: animated icons from emoji.gg community packs
 * (Utility Ticks by Pxlskee, Animated Utility and Event Icons by xchasex,
 * Animated Arrows by Retronix Alt). Downloaded, resized to 128px and kept
 * under Discord's 256 KB limit.
 */
const EXTRA = Object.freeze({
  max_ok: { file: '9887-green-tick.gif', fallback: '✅', animated: true },
  max_error: { file: '2413-red-tick.gif', fallback: '❌', animated: true },
  max_warn: { file: '209331-warning.gif', fallback: '⚠️', animated: true },
  max_timeout: { file: '268692-hourglassnotdone.gif', fallback: '⏳', animated: true },
  max_ban: { file: '761571-bomb.gif', fallback: '💣', animated: true },
  max_lock: { file: '146102-locked.gif', fallback: '🔒', animated: true },
  max_bell: { file: '420497-bell.gif', fallback: '🔔', animated: true },
  max_search: { file: '806489-magnifyingglasstiltedright.gif', fallback: '🔎', animated: true },
  max_megaphone: { file: '886666-megaphone.gif', fallback: '📣', animated: true },
  max_poll: { file: '508077-ballotbox.gif', fallback: '🗳️', animated: true },
  max_clock: { file: '572217-alarmclock.gif', fallback: '⏰', animated: true },
  max_arrow: { file: '91490-animated-arrow-blue.gif', fallback: '➡️', animated: true },
  max_arrowgreen: { file: '68523-animated-arrow-green.gif', fallback: '➜', animated: true },
  max_book: { file: '40790-books.gif', fallback: '📚', animated: true },
  max_package: { file: '567680-package.gif', fallback: '📦', animated: true },
  max_ticket: { file: '251031-admissiontickets.gif', fallback: '🎟️', animated: true },
  max_scissors: { file: '23541-scissors.gif', fallback: '✂️', animated: true },
  max_chart: { file: '946282-chartincreasing.gif', fallback: '📈', animated: true },
  max_camera: { file: '978582-cameraflash.gif', fallback: '📸', animated: true },
  max_pencil: { file: '117925-pencil.gif', fallback: '✏️', animated: true },
  max_sword: { file: '511996-katanaicon.gif', fallback: '⚔️', animated: true },
  max_nuke: { file: '13239-nuke.gif', fallback: '☢️', animated: true },
  max_ticket: { file: '560905-maketicket.gif', fallback: '🎫', animated: true },
  max_cross: { file: '99774-cross-animated.gif', fallback: '❌', animated: true },
  max_antinuke: { file: '86717-security-filter.png', fallback: '🛡️', animated: false },
  max_automod: { file: '17359-botsettings.png', fallback: '🤖', animated: false },
  max_moderator: { file: '96568-moderator.png', fallback: '👮', animated: false },
  max_rules: { file: '81434-greenrules.png', fallback: '📜', animated: false },
  max_report: { file: '4645-report-message.png', fallback: '🚩', animated: false },
  max_webhook: { file: '7970-integrations-webhooks.png', fallback: '🔗', animated: false },
  max_ai: { file: '6951-premium-bot.png', fallback: '🧠', animated: false },
  max_staff: { file: '3081-staff.png', fallback: '🧑‍💼', animated: false },
  max_verified: { file: '2708-verified.png', fallback: '✔️', animated: false },
});

module.exports = { EXTRA };
