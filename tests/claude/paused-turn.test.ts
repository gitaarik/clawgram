import { describe, it, expect } from 'vitest';
import { pausedTurnRemainder } from '../../src/claude/paused-turn.js';

describe('pausedTurnRemainder', () => {
  const paused = { promptId: 'p1', delivered: 'Here is the plan.' };

  it('is what the turn wrote after the bot stopped waiting', () => {
    expect(pausedTurnRemainder(paused, 'p1', 'Here is the plan.\n\nApproved. All three steps are done.'))
      .toBe('Approved. All three steps are done.');
  });

  it('is empty when the turn wrote no more: a dialog answered No ends it there', () => {
    expect(pausedTurnRemainder(paused, 'p1', 'Here is the plan.')).toBe('');
    expect(pausedTurnRemainder(paused, 'p1', undefined)).toBe('');
  });

  it('is empty when the log has moved on to another prompt', () => {
    expect(pausedTurnRemainder(paused, 'p2', 'An answer to something else.')).toBe('');
  });

  it('is the whole text when none of it had gone out', () => {
    expect(pausedTurnRemainder({ promptId: 'p1', delivered: undefined }, 'p1', 'Intro.\n\nDone.'))
      .toBe('Intro.\n\nDone.');
  });

  it('is the whole text when it does not start with what went out: twice beats lost', () => {
    expect(pausedTurnRemainder(paused, 'p1', 'A rewritten log.\n\nDone.')).toBe('A rewritten log.\n\nDone.');
  });
});
