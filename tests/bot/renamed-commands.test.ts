/**
 * The names commands had before the renaming: which only point at the new
 * name, which still run, and that the two lists agree with the menu.
 */

import { describe, it, expect, vi } from 'vitest';
import type { Context } from 'grammy';
import {
  FORMER_COMMANDS,
  RETIRED_COMMANDS,
  formerCommandText,
  isOldCommandName,
  renameNote,
  retiredCommand,
  retiredCommandText,
} from '../../src/bot/renamed-commands.js';
import { buildCommandMenu } from '../../src/bot/command-catalog.js';

describe('the old command names', () => {
  it('knows an old name from a current one', () => {
    expect(isOldCommandName('status')).toBe(true);
    expect(isOldCommandName('rebuildbot')).toBe(true);
    expect(isOldCommandName('info')).toBe(false);
    expect(isOldCommandName('botrebuild')).toBe(false);
    // Not fooled by what every object inherits.
    expect(isOldCommandName('toString')).toBe(false);
  });

  it('keeps no name on both lists, and renames none to another old name', () => {
    const retired = Object.keys(RETIRED_COMMANDS);
    const former = Object.keys(FORMER_COMMANDS);
    expect(retired.filter((name) => former.includes(name))).toEqual([]);
    const targets = [...Object.values(RETIRED_COMMANDS).map((r) => r.to), ...Object.values(FORMER_COMMANDS)];
    expect(targets.filter(isOldCommandName)).toEqual([]);
  });

  it('points every old name at a command the menu has, bar its aliases', () => {
    const menu = new Set(buildCommandMenu().map((entry) => entry.command));
    // Only a source checkout has /botrebuild in its menu.
    menu.add('botrebuild');
    for (const [old, { to }] of Object.entries(RETIRED_COMMANDS)) expect(menu, `/${old} → /${to}`).toContain(to);
    for (const [old, to] of Object.entries(FORMER_COMMANDS)) expect(menu, `/${old} → /${to}`).toContain(to);
    for (const old of [...Object.keys(RETIRED_COMMANDS), ...Object.keys(FORMER_COMMANDS)]) {
      expect(menu, `/${old}`).not.toContain(old);
    }
  });
});

describe('a retired name', () => {
  it('says what the command is called now, and how to reach Claude Code\'s', () => {
    expect(retiredCommandText('schedule')).toBe(
      'ℹ️ /schedule is now /loop.\n\nClaude Code has a /schedule of its own, which is /cc schedule for now.',
    );
  });

  it('leaves /cc out where Claude Code has nothing to run', () => {
    expect(retiredCommandText('version')).toBe('ℹ️ /version is now /botversion.');
  });

  it('answers with that and does nothing else', async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    await retiredCommand('fork')({ reply } as unknown as Context);

    expect(reply).toHaveBeenCalledTimes(1);
    expect(reply.mock.calls[0][0]).toContain('/fork is now /branch.');
  });

  it('refuses a name that was never retired', () => {
    expect(() => retiredCommandText('model')).toThrow();
    expect(() => formerCommandText('status')).toThrow();
  });
});

describe('a former name', () => {
  it('names the new one, then runs the command', async () => {
    const order: string[] = [];
    const reply = vi.fn(async (text: string) => { order.push(text); });
    const next = vi.fn(async () => { order.push('ran'); });

    await renameNote('rebuildbot')({ reply } as unknown as Context, next);

    expect(order).toEqual(['ℹ️ /rebuildbot is now /botrebuild. The old name still works for now.', 'ran']);
  });

  it('runs the command even when the note could not be sent', async () => {
    const reply = vi.fn().mockRejectedValue(new Error('message thread not found'));
    const next = vi.fn().mockResolvedValue(undefined);

    await renameNote('deletethread')({ reply } as unknown as Context, next);

    expect(next).toHaveBeenCalledTimes(1);
  });
});
