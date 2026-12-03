/**
 * /refocus <task> — carry on with one task in a lean context: the
 * conversation is compacted around the task, and the task goes in as the next
 * prompt. /spinoff without the new thread, for a conversation whose full
 * context isn't worth keeping.
 *
 * Claude Code's own `/compact <text>` takes its text as instructions for the
 * summary, so that's what it stays. This is the bot's own command, which
 * writes the instructions from the task and then sends it.
 */

import type { Context } from 'grammy';
import { getSessionKeyFromCtx } from '../../utils/session-key.js';
import { replayInPlace, stopCount } from '../middleware/queued-messages.js';
import { requireSession } from './session-guard.js';
import { sanitizeError } from '../../utils/sanitize.js';

const COMMAND = /^\/refocus(?:@\w+)?\s*/i;

export const REFOCUS_USAGE = 'Usage: /refocus <task>\n\n'
  + 'Compacts this conversation around the task, then starts on it, in this chat. '
  + 'To keep the conversation as it is and carry on with the task in a new thread, use /spinoff.';

/** What the conversation is compacted around: the task, which comes next. */
export function refocusCompactFocus(task: string): string {
  return 'This conversation carries on with one task, which is the next message. '
    + 'Keep what that task needs: the decisions, constraints and knowledge of the code that bear on it. '
    + 'Work that has no bearing on it can go, down to a line on what was done. '
    + 'Keep any background tasks still running, since they belong to this session. '
    + `The task: ${task}`;
}

/**
 * Registered ahead of sequentialize, the way /steer is: it only rewrites
 * itself, and what it sends goes through the whole chain, so the compact waits
 * behind a running turn like any message, with the same ack and Take back.
 * The task follows once the compact is over, unless the compact was taken back
 * or set aside, or the session was stopped meanwhile.
 *
 * Two replays of one update need two ids, or the message handler drops the
 * second as a retry. The notice this posts lends the compact its id, and the
 * task keeps the /refocus's own, so its reply lands under the message with the
 * task in it.
 */
export async function handleRefocus(ctx: Context): Promise<void> {
  const keyInfo = getSessionKeyFromCtx(ctx);
  const message = ctx.message;
  if (!keyInfo || !message?.text) return;

  const argStart = message.text.match(COMMAND)?.[0].length ?? message.text.length;
  const task = message.text.slice(argStart).trim();
  if (!task) {
    await ctx.reply(REFOCUS_USAGE);
    return;
  }
  if (!await requireSession(ctx, keyInfo.sessionKey)) return;

  let noticeId: number;
  try {
    noticeId = (await ctx.reply('🎯 Compacting this conversation around the task, then starting on it.', {
      reply_parameters: { message_id: message.message_id },
    })).message_id;
  } catch (err) {
    console.error('[Refocus] Could not post the notice:', sanitizeError(err));
    return;
  }

  const taskEntities = message.entities
    ?.filter((e) => e.offset >= argStart && e.type !== 'bot_command')
    .map((e) => ({ ...e, offset: e.offset - argStart }));
  const stopsBefore = stopCount(keyInfo.sessionKey);
  const update = ctx.update;
  void (async () => {
    const compacted = await replayInPlace(update, {
      message_id: noticeId,
      text: `/compact ${refocusCompactFocus(task)}`,
      entities: [{ type: 'bot_command', offset: 0, length: '/compact'.length }],
    });
    if (!compacted || stopCount(keyInfo.sessionKey) !== stopsBefore) {
      console.log(`[Refocus] Not sending the task in ${keyInfo.sessionKey}: the compact was stopped or taken back`);
      return;
    }
    await replayInPlace(update, {
      text: task,
      entities: taskEntities?.length ? taskEntities : undefined,
    });
  })().catch((err: unknown) => {
    console.error(`[Refocus] Refocusing ${keyInfo.sessionKey} failed:`, sanitizeError(err));
  });
}
