/**
 * /loop reads its input the way Claude Code's /loop does — an interval first,
 * or a trailing every clause — plus the bot's times of day and raw cron.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/claude/session-manager.js', () => ({ sessionManager: {} }));

const { parseLoop } = await import('../../src/bot/handlers/loop.handler.js');

describe('parseLoop', () => {
  it('takes a leading interval, as Claude Code does, and runs at once', () => {
    expect(parseLoop('5m /babysit-prs')).toEqual({
      parsed: { kind: 'interval', intervalMs: 300_000, humanDescription: 'every 5m' },
      prompt: '/babysit-prs',
      runNow: true,
    });
  });

  it('takes a trailing every clause, with a unit letter or word', () => {
    expect(parseLoop('check the deploy every 20m')).toMatchObject({
      parsed: { kind: 'interval', intervalMs: 1_200_000 },
      prompt: 'check the deploy',
      runNow: true,
    });
    expect(parseLoop('run tests every 5 minutes')).toMatchObject({
      parsed: { kind: 'interval', intervalMs: 300_000 },
      prompt: 'run tests',
    });
  });

  it('keeps the bot\'s own leading every', () => {
    expect(parseLoop('every 1h summarize the log')).toMatchObject({
      parsed: { kind: 'interval', intervalMs: 3_600_000 },
      prompt: 'summarize the log',
      runNow: true,
    });
  });

  it('waits for a time of day or a cron time instead of running at once', () => {
    expect(parseLoop('daily 9am morning standup')).toMatchObject({
      parsed: { kind: 'cron', cronExpr: '0 9 * * *' },
      prompt: 'morning standup',
      runNow: false,
    });
    expect(parseLoop('0 9 * * 1-5 weekday summary')).toMatchObject({
      parsed: { kind: 'cron', cronExpr: '0 9 * * 1-5' },
      prompt: 'weekday summary',
      runNow: false,
    });
  });

  it('has no interval where "every" isn\'t followed by a time, or there is none', () => {
    expect(parseLoop('check every PR')).toEqual({ noInterval: true });
    expect(parseLoop('check the deploy')).toEqual({ noInterval: true });
    expect(parseLoop('2fa codes still work')).toEqual({ noInterval: true });
  });

  it('says what is wrong with a schedule that is one', () => {
    expect(parseLoop('5m')).toEqual({ error: expect.stringContaining('Missing prompt') });
    expect(parseLoop('20s check')).toEqual({ error: expect.stringContaining('at least 60s') });
    expect(parseLoop('check it every 30s')).toEqual({ error: expect.stringContaining('at least 60s') });
    expect(parseLoop('every 10x check')).toEqual({ error: expect.stringContaining('Unknown unit') });
  });
});
