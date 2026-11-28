/**
 * The names commands had before they were renamed, and what each old name
 * does until it is removed.
 *
 * The renaming had two reasons, and an old name is handled by which one
 * applied to it:
 *
 * - **Retired**: Claude Code has a command of that name which does something
 *   else (`/status`, `/fork`, `/schedule`). The bot gave the name up so that
 *   it can mean in the chat what it means in Claude Code. Until the old names
 *   are removed, one of these only says what the new name is: running the
 *   bot's command would keep the habit alive, and handing the text to Claude
 *   Code straight away would surprise whoever typed it out of habit, since
 *   `/fork` and `/schedule` there start an agent.
 * - **Former**: nothing else uses the name; it changed so that related
 *   commands start alike (`/rebuildbot` → `/botrebuild`) or say what they act
 *   on (`/keep` → `/threadkeep`). These still do their job, after a line
 *   naming the new name.
 *
 * Neither kind is in Telegram's menu, in `/commands` or on the Commands page
 * beyond its table of renames, and the typo fallback never suggests one.
 *
 * To end the transition, delete the `retired(...)` and `formerly(...)` lines
 * in bot.ts and this file with them. A retired name then reaches Claude Code
 * like any other command the bot doesn't own.
 */

import type { Context, NextFunction } from 'grammy';

export interface RetiredCommand {
  /** The bot command that does what this name used to. */
  to: string;
  /**
   * Whether Claude Code's command of this name can be run: `/cc <name>`
   * reaches it while the bot still holds the name.
   */
  native: boolean;
}

/** Old names that are Claude Code's: they point at the new name and do nothing else. */
export const RETIRED_COMMANDS: Readonly<Record<string, RetiredCommand>> = {
  status: { to: 'info', native: true },
  permissions: { to: 'gate', native: true },
  fork: { to: 'branch', native: true },
  schedule: { to: 'loop', native: true },
  project: { to: 'dir', native: true },
  recap: { to: 'history', native: true },
  statusline: { to: 'footer', native: true },
  // Claude Code has a /version, but switched off (2.1.326), so there is nothing to point at.
  version: { to: 'botversion', native: false },
  update: { to: 'botupdate', native: true },
  stop: { to: 'cancel', native: true },
};

/** Old names nothing else uses: they still work, and name their replacement. */
export const FORMER_COMMANDS: Readonly<Record<string, string>> = {
  accept: 'branchaccept',
  decline: 'branchdecline',
  schedules: 'loops',
  unschedule: 'loops',
  // /cron and its family lasted a day before taking Claude Code's /loop name.
  cron: 'loop',
  cronlist: 'loops',
  crondelete: 'loops',
  restartbot: 'botrestart',
  rebuildbot: 'botrebuild',
  deletethread: 'threaddelete',
  cleanup: 'threadcleanup',
  keep: 'threadkeep',
  sync: 'resend',
  ping: 'botstatus',
};

/** Whether `name` is a command name from before the renaming. */
export function isOldCommandName(name: string): boolean {
  return Object.hasOwn(RETIRED_COMMANDS, name) || Object.hasOwn(FORMER_COMMANDS, name);
}

/** What a retired name answers with. */
export function retiredCommandText(old: string): string {
  const entry = RETIRED_COMMANDS[old];
  if (!entry) throw new Error(`/${old} is not a retired command`);
  const moved = `ℹ️ /${old} is now /${entry.to}.`;
  if (!entry.native) return moved;
  return `${moved}\n\nClaude Code has a /${old} of its own, which is /cc ${old} for now.`;
}

/** The line a former name puts in front of what it still does. */
export function formerCommandText(old: string): string {
  const to = FORMER_COMMANDS[old];
  if (!to) throw new Error(`/${old} is not a former command`);
  return `ℹ️ /${old} is now /${to}. The old name still works for now.`;
}

/** Handler for a retired name: the pointer, and nothing else. */
export function retiredCommand(old: string): (ctx: Context) => Promise<void> {
  const text = retiredCommandText(old);
  return async (ctx) => {
    await ctx.reply(text);
  };
}

/**
 * Middleware in front of a former name's handler: says what the name is now,
 * then lets the command run. A note that can't be sent doesn't stop the command.
 */
export function renameNote(old: string): (ctx: Context, next: NextFunction) => Promise<void> {
  const text = formerCommandText(old);
  return async (ctx, next) => {
    await ctx.reply(text).catch(() => {});
    await next();
  };
}
