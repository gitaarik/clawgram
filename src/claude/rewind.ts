/**
 * Claude Code's `/rewind`, once its dialog has been answered from the chat.
 *
 * `/rewind` is Claude Code's own: it goes to the pty like any prompt, and its
 * two screens come to the chat through the dialog relay (modal-relay.ts) — the
 * list of prompts to go back to, then what to restore. Two things are left
 * over when it closes that only matter outside a terminal, and both are here.
 *
 * It says nothing. In a terminal the transcript redraws shorter and that is
 * the confirmation; the log gets no record at all, so a chat would see "Done"
 * for a conversation that just lost its last ten turns. {@link rewindReport}
 * is what the chat is told instead, from the answers the relay pressed.
 *
 * And it hands the prompt back. A restored conversation leaves the prompt it
 * went back to in the input box, for the person at the keyboard to edit and
 * send again. Nobody is at this keyboard: whatever is typed next would be
 * joined onto it. {@link restoredPromptNeedle} is how the caller finds it
 * there to clear it.
 *
 * Measured against Claude Code 2.1.326.
 */

import type { DialogStep } from './modal-relay.js';

/** What the second screen was answered with. */
export type RewindChoice =
  | 'code-and-conversation'
  | 'conversation'
  | 'code'
  | 'summarize-from'
  | 'summarize-up-to';

export interface Rewind {
  /** The prompt gone back to, as the list showed it: its first line, cut at the screen's edge. */
  prompt: string;
  choice: RewindChoice;
}

/** The heading both of `/rewind`'s screens carry. */
const REWIND_TITLE = 'Rewind';

/**
 * The rows of the second screen, by how they open. A row reads longer with
 * the cursor on it (`Summarize from here: add context (optional)`), and the
 * order matters: `Restore code` also opens `Restore code and conversation`.
 */
const CHOICES: Array<[RegExp, RewindChoice]> = [
  [/^Restore code and conversation\b/, 'code-and-conversation'],
  [/^Restore conversation\b/, 'conversation'],
  [/^Restore code\b/, 'code'],
  [/^Summarize from here\b/, 'summarize-from'],
  [/^Summarize up to here\b/, 'summarize-up-to'],
];

/**
 * The rewind a dialog's answers carried out, or null when they weren't one:
 * another dialog, a rewind backed out of with `Never mind`, or one that closed
 * on `(current)`, which goes nowhere.
 *
 * The screens are told apart by their rows. The prompts are not numbered and
 * the choices are, which is also how the parser tells them apart.
 */
export function rewindIn(steps: DialogStep[]): Rewind | null {
  const ours = steps.filter((step) => step.dialog.title === REWIND_TITLE && step.option);
  const latest = [...ours].reverse();
  const chosen = latest.find((step) => step.option!.number !== undefined);
  const picked = latest.find((step) => step.option!.number === undefined);
  if (!chosen || !picked) return null;

  const choice = CHOICES.find(([opens]) => opens.test(chosen.option!.text))?.[1];
  return choice ? { prompt: picked.option!.text, choice } : null;
}

/** Whether this rewind takes the conversation back, which is what puts the prompt in the input box. */
export function restoresConversation(rewind: Rewind): boolean {
  return rewind.choice !== 'code';
}

/**
 * Enough of the prompt to find it in the input box. The list cuts a long
 * prompt with an ellipsis the box doesn't have, and shows only its first line.
 */
export function restoredPromptNeedle(rewind: Rewind): string {
  return rewind.prompt.replace(/…$/u, '').trim().slice(0, 24);
}

/**
 * A line Claude Code prints when a rewind didn't go through, read off the
 * screen it left: `Failed to restore the code: …`, `Couldn't summarize: …`,
 * `Restored the code, but skipped …`. Only the last rows are looked at, since
 * an older one may have scrolled up from a rewind before this.
 */
export function rewindFailure(screenText: string): string | undefined {
  const tail = screenText.split('\n').map((line) => line.trim()).filter(Boolean).slice(-12);
  return tail.find((line) => /Failed to restore|Couldn't summarize|Restored the code, but skipped/.test(line));
}

/**
 * What the chat is told. `promptCleared` says the prompt was found in the
 * input box and taken out again, which is the proof that the conversation
 * went back; without it the report claims no more than what was pressed.
 */
export function rewindReport(
  rewind: Rewind,
  seen: { promptCleared: boolean; failure?: string },
): string {
  const prompt = `“${rewind.prompt}”`;
  if (seen.failure) {
    return `⚠️ Claude Code couldn't finish the rewind to before ${prompt}:\n${seen.failure}`;
  }

  const lines: string[] = [];
  switch (rewind.choice) {
    case 'code-and-conversation':
      lines.push(`⏪ Rewound to before ${prompt}: the conversation, and the files Claude edited since.`);
      break;
    case 'conversation':
      lines.push(`⏪ The conversation is back to before ${prompt}. The files are as they were.`);
      break;
    case 'code':
      lines.push(`⏪ The files Claude edited are back to how they were before ${prompt}. The conversation is unchanged.`);
      break;
    case 'summarize-from':
      lines.push(`⏪ Summarized the conversation from ${prompt} on.`);
      break;
    case 'summarize-up-to':
      lines.push(`⏪ Summarized the conversation up to ${prompt}.`);
      break;
  }
  if (rewind.choice === 'code-and-conversation' || rewind.choice === 'code') {
    lines.push('Changes made by shell commands are not undone.');
  }
  if (seen.promptCleared) {
    lines.push('That prompt was not sent again. Send it, changed or not, to carry on from there.');
  }
  return lines.join('\n');
}
