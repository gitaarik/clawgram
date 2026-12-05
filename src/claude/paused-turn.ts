/**
 * A turn the bot stopped waiting on while Claude Code was still paused on a
 * dialog, and what to do when it later carries on.
 *
 * A dialog nobody answers is left open and the turn is handed back with the
 * reason: the chat is free again, and the next message meets the dialog first
 * and gets its buttons. Answer them and Claude Code picks the old turn up
 * where it stopped, with the new message held until it is done. Nothing owns
 * that turn any more: nothing streams it and nothing reads its reply at the
 * end, so what Claude wrote after the dialog reached nobody. A plan approved
 * late was carried out in silence.
 *
 * So the provider remembers the turn it let go of: which prompt it answers,
 * and how much of its text had already gone out above the dialog. When the
 * input box is back it posts the rest, ahead of the message that was held.
 */
import { stripDeliveredPrefix } from './turn-prose.js';

export interface PausedTurn {
  /** The prompt the paused turn answers, as readLastUserPromptMarker names it. */
  promptId: string | undefined;
  /** The turn's text that had reached the chat when the bot stopped waiting. */
  delivered: string | undefined;
}

/**
 * What a paused turn wrote after the bot stopped waiting on it, or '' when
 * there is nothing to post: it wrote no more (a dialog answered No ends the
 * turn there), or the log's last turn is no longer that one.
 *
 * As everywhere the delivered text is taken off the front, text that doesn't
 * start with it is sent whole: a paragraph twice beats a reply lost.
 */
export function pausedTurnRemainder(
  paused: PausedTurn,
  promptIdNow: string | undefined,
  turnText: string | undefined,
): string {
  if (!turnText || paused.promptId !== promptIdNow) return '';
  return stripDeliveredPrefix(turnText, paused.delivered).trim();
}
