/**
 * /ctrlb: Claude Code's Ctrl+B, for a chat that has no such key.
 *
 * In a terminal, Ctrl+B moves the shell command or subagent a turn is waiting
 * on to the background: the turn carries on at once, and the command reports
 * back when it ends, as one started in the background does. Here the command
 * does the pressing. The status line offers it while Claude Code's own screen
 * offers the key, and the provider presses it only then.
 *
 * Registered ahead of the per-chat queue: it is for a turn that is running.
 */

import type { Context } from 'grammy';
import { getPtyProvider } from '../../../providers/claude-provider.js';
import type { MoveToBackgroundResult } from '../../../claude/pty-provider.js';
import { getSessionKeyFromCtx } from '../../../utils/session-key.js';

/** What the chat is told for each way a press can go. Exported for tests. */
export function backgroundReply(result: MoveToBackgroundResult): string {
  if (result.ok) return '⏬ Moved to the background. Claude carries on without waiting for it · /tasks';
  switch (result.reason) {
    case 'no-session':
    case 'not-offered':
      return 'ℹ️ Nothing to move to the background. That takes a shell command or subagent Claude is waiting on; the live status message offers /ctrlb while there is one.';
    case 'dialog-open':
      return 'ℹ️ Claude Code has a dialog open, which takes the keys. Answer it first.';
    case 'unknown-key':
      return `⚠️ Claude Code names "${result.key}" as its key for this, which the bot can't press.`;
    case 'still-running':
      return "⚠️ Pressed Claude Code's key, but what is running stayed in the foreground.";
  }
}

export async function handleCtrlB(ctx: Context): Promise<void> {
  const keyInfo = getSessionKeyFromCtx(ctx);
  if (!keyInfo) return;
  const result = await getPtyProvider().moveToBackground(keyInfo.sessionKey);
  await ctx.reply(backgroundReply(result));
}
