import { describe, it, expect } from 'vitest';
import {
  restoredPromptNeedle, restoresConversation, rewindFailure, rewindIn, rewindReport, type Rewind,
} from '../../src/claude/rewind.js';
import type { DialogStep } from '../../src/claude/modal-relay.js';
import { parseModal } from '../../src/claude/tui-modal.js';

const SEP = '─'.repeat(120);

/** `/rewind`'s list of prompts, off a live pty running claude 2.1.326. */
const prompts = parseModal([
  '❯ /rewind', SEP, '  Rewind', '  Restore the code and/or conversation to the point before…',
  '    reply with just the number 4', '    No code changes',
  '  ❯ reply with just the number 5', '    a.txt +1',
  '    (current)',
  '  Enter to continue · Esc to cancel',
].join('\n'))!;

/** Its second screen, with the cursor on `row` (from 0). */
function choices(row: number) {
  const rows = ['Restore code and conversation', 'Restore conversation', 'Restore code', 'Summarize from here', 'Never mind'];
  return parseModal([
    SEP, '  Rewind', '  Restore to the point before you sent this message:', '  │ reply with just the number 5',
    ...rows.map((text, i) => `  ${i === row ? '❯' : ' '} ${i + 1}. ${text}${i === row && i === 3 ? ': add context (optional)' : ''}`),
    '  ⚠ Restored files go back whole, losing later changes by anyone.',
  ].join('\n'))!;
}

/** The answers a relay would hand back for picking prompt 5 and then `row` on the second screen. */
function stepsFor(row: number): DialogStep[] {
  const second = choices(0);
  return [
    { dialog: prompts, label: 'reply with just the number 5', option: prompts.options[1] },
    { dialog: second, label: `${row + 1}.`, option: second.options[row] },
  ];
}

describe('rewindIn', () => {
  it('reads the prompt gone back to and what was restored', () => {
    expect(rewindIn(stepsFor(0))).toEqual({ prompt: 'reply with just the number 5', choice: 'code-and-conversation' });
    expect(rewindIn(stepsFor(1))?.choice).toBe('conversation');
    expect(rewindIn(stepsFor(2))?.choice).toBe('code');
    expect(rewindIn(stepsFor(3))?.choice).toBe('summarize-from');
  });

  it('reads a row that says more with the cursor on it', () => {
    const second = choices(3);
    const steps: DialogStep[] = [
      { dialog: prompts, label: 'x', option: prompts.options[1] },
      { dialog: second, label: 'x', option: second.options[3] },
    ];
    expect(second.options[3].text).toBe('Summarize from here: add context (optional)');
    expect(rewindIn(steps)?.choice).toBe('summarize-from');
  });

  it('is nothing for a rewind backed out of, or one that never got to a choice', () => {
    expect(rewindIn(stepsFor(4))).toBeNull(); // Never mind
    expect(rewindIn(stepsFor(0).slice(0, 1))).toBeNull(); // closed on the list of prompts
    expect(rewindIn([{ dialog: choices(0), label: 'Esc — cancel' }])).toBeNull();
    expect(rewindIn([])).toBeNull();
  });

  it('is nothing for another dialog, whatever its rows say', () => {
    const other = parseModal([
      SEP, '  Restore defaults', '  ❯ 1. Restore code and conversation', '    2. No', '  Enter to confirm · Esc to cancel',
    ].join('\n'))!;
    expect(rewindIn([{ dialog: other, label: 'x', option: other.options[0] }])).toBeNull();
  });

  it('goes by the last prompt picked, after a look at another', () => {
    const second = choices(0);
    const steps: DialogStep[] = [
      { dialog: prompts, label: 'x', option: prompts.options[0] },
      { dialog: second, label: 'Esc' },
      { dialog: prompts, label: 'x', option: prompts.options[1] },
      { dialog: second, label: 'x', option: second.options[1] },
    ];
    expect(rewindIn(steps)).toEqual({ prompt: 'reply with just the number 5', choice: 'conversation' });
  });
});

describe('the prompt a rewind hands back', () => {
  const rewind = (choice: Rewind['choice'], prompt = 'reply with just the number 5'): Rewind => ({ prompt, choice });

  it('comes back with the conversation, and not with the code alone', () => {
    expect(restoresConversation(rewind('code-and-conversation'))).toBe(true);
    expect(restoresConversation(rewind('conversation'))).toBe(true);
    expect(restoresConversation(rewind('summarize-from'))).toBe(true);
    expect(restoresConversation(rewind('code'))).toBe(false);
  });

  it('is looked for by its opening words, without the cut the list made', () => {
    expect(restoredPromptNeedle(rewind('conversation'))).toBe('reply with just the numb');
    expect(restoredPromptNeedle(rewind('conversation', 'fix the bug…'))).toBe('fix the bug');
  });
});

describe('rewindReport', () => {
  const rewind: Rewind = { prompt: 'add a retry', choice: 'code-and-conversation' };

  it('says what went back, what did not, and that the prompt was not sent again', () => {
    expect(rewindReport(rewind, { promptCleared: true })).toBe([
      '⏪ Rewound to before “add a retry”: the conversation, and the files Claude edited since.',
      'Changes made by shell commands are not undone.',
      'That prompt was not sent again. Send it, changed or not, to carry on from there.',
    ].join('\n'));
    expect(rewindReport({ ...rewind, choice: 'conversation' }, { promptCleared: true }))
      .toMatch(/^⏪ The conversation is back to before “add a retry”\. The files are as they were\.\nThat prompt/);
    expect(rewindReport({ ...rewind, choice: 'code' }, { promptCleared: false })).toBe([
      '⏪ The files Claude edited are back to how they were before “add a retry”. The conversation is unchanged.',
      'Changes made by shell commands are not undone.',
    ].join('\n'));
  });

  it('claims nothing about the prompt it did not see come back', () => {
    expect(rewindReport({ ...rewind, choice: 'conversation' }, { promptCleared: false })).not.toContain('not sent again');
  });

  it('passes on what Claude Code said when the rewind failed', () => {
    const failure = rewindFailure([
      '● done', SEP, '  Failed to restore the code: a.txt changed on disk', SEP, '❯ ', SEP,
    ].join('\n'));
    expect(failure).toBe('Failed to restore the code: a.txt changed on disk');
    expect(rewindReport(rewind, { promptCleared: false, failure })).toBe(
      "⚠️ Claude Code couldn't finish the rewind to before “add a retry”:\nFailed to restore the code: a.txt changed on disk",
    );
    expect(rewindFailure(['● done', SEP, '❯ ', SEP].join('\n'))).toBeUndefined();
  });
});
