/**
 * Handing Claude a message sent while it is working, at its next step.
 *
 * In a terminal a message typed during a turn does not wait for the turn to
 * end. Claude Code queues it, and Claude reads it as soon as the tool it is
 * running has finished, before it decides what to do next. Only a turn that
 * calls no further tool leaves the message for afterwards, as the next prompt.
 *
 * Here every message sent mid-turn waited for the end of the turn, however
 * long that was: "stop, wrong branch" arrived after the hour of work it was
 * meant to stop.
 *
 * The same moment is reachable without typing at a terminal that is busy
 * drawing a turn. Claude Code runs the PostToolUse hook when a tool finishes,
 * and whatever that hook answers as `additionalContext` is put in front of
 * Claude with the tool's result. The bot's hook already calls in here after
 * every tool, so a message that is waiting goes out as its answer.
 *
 * Typing the message into Claude Code's own queue was the other way to do it,
 * and was measured (2.1.332): it works, but a message still queued when the
 * turn ends is submitted by Claude Code as a turn of its own, at once, outside
 * the bot's turn and everything that streams one to the chat. With the hook, a
 * message no tool call came for is still in the bot's line when the turn ends,
 * and goes as the next prompt the way it always has.
 *
 * Which messages are waiting, and whose they are, is the queue's to say
 * (bot/middleware/queued-messages.ts). It registers itself here, since it
 * already depends on the provider that would otherwise have to import it.
 */

/** The messages waiting for `sessionKey` that may go now, oldest first, taken off the line. */
export type MidTurnSource = (sessionKey: string, startedBy: number | undefined) => string[];

let source: MidTurnSource | undefined;

/** Called once at startup by the queue. */
export function setMidTurnSource(fn: MidTurnSource | undefined): void {
  source = fn;
}

/** What Claude is told. The first line is the one Claude Code's own queue opens with. */
export function midTurnNote(messages: string[]): string {
  const opening = messages.length === 1
    ? 'The user sent a new message while you were working:'
    : 'The user sent new messages while you were working:';
  return `${opening}\n\n${messages.join('\n\n')}\n\n`
    + '(Sent in the Telegram chat during this turn and passed on by TeleCoder, as Claude Code passes on '
    + 'a message typed while it works. It is the user\'s own: take it into account from here on. '
    + 'No separate turn will follow for it.)';
}

/**
 * The PostToolUse hook's answer when messages are waiting, or null. The
 * property order matters: the hook's shell wrapper prints an answer that
 * opens with `{"hookSpecificOutput"` and nothing else (pty-spawn-config.ts).
 *
 * `body` is the hook's payload. A tool call inside a subagent carries the
 * subagent's `agent_id`, and its context is not the one the user is talking
 * to, so nothing is handed over there.
 */
export function midTurnHookAnswer(
  sessionKey: string, startedBy: number | undefined, body: Record<string, unknown>,
): { hookSpecificOutput: { hookEventName: 'PostToolUse'; additionalContext: string } } | null {
  if (!source || body.agent_id !== undefined) return null;
  let messages: string[];
  try {
    messages = source(sessionKey, startedBy);
  } catch (err) {
    console.warn('[MidTurn] Could not read the waiting messages:', err instanceof Error ? err.message : err);
    return null;
  }
  if (messages.length === 0) return null;
  console.log(`[MidTurn] ${sessionKey}: handed Claude ${messages.length} message(s) at a tool boundary`);
  return { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: midTurnNote(messages) } };
}

/** The opening of {@link midTurnHookAnswer} as JSON, which is what the hook's wrapper matches on. */
export const HOOK_ANSWER_PREFIX = '{"hookSpecificOutput"';
