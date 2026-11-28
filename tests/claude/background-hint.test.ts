/**
 * Claude Code's "(ctrl+b to run in background)" line, which is how the bot
 * knows its /ctrlb has something to move and which key moves it.
 */

import { describe, it, expect } from 'vitest';
import headless from '@xterm/headless';
import { findBackgroundHint, backgroundKeystroke, scrapeBackgroundHint } from '../../src/claude/background-hint.js';

const { Terminal } = headless;

// As Claude Code 2.1.326 draws a foreground command a few seconds in.
const RUNNING = [
  '● Bash(python3 slow.py 40)',
  '  ⎿  tick 3',
  '     tick 4',
  '     … +3 lines (7s)',
  '     (ctrl+b to run in background)',
  '',
  '* Accomplishing… (8s · ↓ 91 tokens)',
  '──────────────────────────────────────────',
  '❯ ',
  '──────────────────────────────────────────',
  '  ⏵⏵ bypass permissions on (shift+tab to cycle)',
];

// The same command once the key was pressed.
const MOVED = [
  '● Bash(python3 slow.py 40)',
  '  ⎿  Running in the background (↓ to manage)',
  '',
  '* Accomplishing… (10s · ↓ 204 tokens · thinking)',
  '──────────────────────────────────────────',
  '❯ ',
  '──────────────────────────────────────────',
  '  ⏵⏵ bypass permissions on · 1 shell',
];

async function render(lines: string[], rows = 40): Promise<headless.Terminal> {
  const term = new Terminal({ cols: 120, rows, scrollback: 1000, allowProposedApi: true });
  await new Promise<void>((resolve) => term.write(lines.join('\r\n'), resolve));
  return term;
}

describe('findBackgroundHint', () => {
  it('names the key while a foreground command can be moved', () => {
    expect(findBackgroundHint(RUNNING)).toBe('ctrl+b');
  });

  it('finds nothing once the command is in the background', () => {
    expect(findBackgroundHint(MOVED)).toBeNull();
  });

  it('takes one key from a hint that says to press it twice, which is for tmux', () => {
    const inTmux = RUNNING.map((row) => row.replace('(ctrl+b to', '(ctrl+b ctrl+b (twice) to'));
    expect(findBackgroundHint(inTmux)).toBe('ctrl+b');
  });

  it('does the same where the twice is left unsaid', () => {
    expect(findBackgroundHint(['  ctrl+b ctrl+b to run in background'])).toBe('ctrl+b');
  });

  it('reads the hint on a row of its own, as it is drawn under the spinner', () => {
    expect(findBackgroundHint(['* Accomplishing… (8s)', '  ctrl+b to run in background', ''])).toBe('ctrl+b');
  });

  it('leaves the offer to send the whole session to the background alone', () => {
    expect(findBackgroundHint(['* Accomplishing… (8s)', '  ctrl+b to background'])).toBeNull();
  });

  it('reads a key that was rebound, and a chord', () => {
    expect(findBackgroundHint(['     (ctrl+g to run in background)'])).toBe('ctrl+g');
    expect(findBackgroundHint(['     (ctrl+x ctrl+b to run in background)'])).toBe('ctrl+x ctrl+b');
  });

  it('reads the hint among others on one line', () => {
    expect(findBackgroundHint(['  ⎿  Running… (ctrl+o to expand · ctrl+b to run in background)'])).toBe('ctrl+b');
    expect(findBackgroundHint(['  ⎿  Running… (ctrl+b to run in background · ctrl+o to expand)'])).toBe('ctrl+b');
  });

  it('is not set off by the words in a sentence', () => {
    expect(findBackgroundHint(['● Press ctrl+b to run in background if the build takes long.'])).toBeNull();
    expect(findBackgroundHint(['  Use run_in_background to run in background.'])).toBeNull();
    expect(findBackgroundHint(['  press ctrl+b to run in background'])).toBeNull();
    expect(findBackgroundHint(['  it is safe to run in background'])).toBeNull();
  });
});

describe('backgroundKeystroke', () => {
  it('is the control character for a ctrl key', () => {
    expect(backgroundKeystroke('ctrl+b')).toBe('\x02');
    expect(backgroundKeystroke('ctrl+g')).toBe('\x07');
  });

  it('is each key of a chord in turn', () => {
    expect(backgroundKeystroke('ctrl+x ctrl+b')).toBe('\x18\x02');
  });

  it('is null for a key the bot does not press', () => {
    expect(backgroundKeystroke('alt+b')).toBeNull();
    expect(backgroundKeystroke('f5')).toBeNull();
    expect(backgroundKeystroke('ctrl+x b')).toBeNull();
    expect(backgroundKeystroke('')).toBeNull();
  });
});

describe('scrapeBackgroundHint', () => {
  it('reads the hint off the screen', async () => {
    expect(scrapeBackgroundHint(await render(RUNNING))).toBe('ctrl+b');
    expect(scrapeBackgroundHint(await render(MOVED))).toBeNull();
  });

  it('leaves scrollback alone: a line up there is conversation, not an offer', async () => {
    const pushedOff = [...RUNNING.slice(0, 5), ...Array.from({ length: 12 }, (_, i) => `line ${i}`)];
    const term = await render(pushedOff, 10);
    expect(scrapeBackgroundHint(term)).toBeNull();
  });
});
