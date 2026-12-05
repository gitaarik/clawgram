/**
 * Dialogs the provider used to miss or refuse.
 *
 * A permission dialog over a collapsed call is never still: the call's `●`
 * blinks about every 0.6 seconds for as long as the dialog waits (claude
 * 2.1.332). Both places that look for a dialog wanted 1.2 seconds without a
 * change first, so a message sent at one failed with "input box never
 * appeared", and one opened mid-turn went unrelayed. And a prompt held behind
 * a turn of claude's own got one relay: a second dialog was called a fault.
 *
 * These run the real waits against a screen that blinks the way that one does.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { blockingModal } from '../../src/claude/modal-relay.js';

const fake = vi.hoisted(() => {
  // Resolved at import; the fake terminal below never runs it.
  process.env.CLAUDE_BIN = '/bin/true';
  class FakeTerm {
    pid = 4242;
    writes: string[] = [];
    onData() { return { dispose() {} }; }
    onExit() { return { dispose() {} }; }
    write(data: string) { this.writes.push(data); }
    resize() {}
    kill() {}
  }
  return { FakeTerm, terms: [] as InstanceType<typeof FakeTerm>[] };
});

vi.mock('node-pty', () => ({
  spawn: () => {
    const term = new fake.FakeTerm();
    fake.terms.push(term);
    return term;
  },
}));

vi.mock('../../src/claude/session-manager.js', () => ({
  sessionManager: {
    getSession: () => ({ workingDirectory: process.cwd(), claudeSessionId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }),
    setClaudeSessionId: () => {},
  },
}));

vi.mock('../../src/claude/ipc-server.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/claude/ipc-server.js')>();
  return { ...actual, getIpcPort: () => 45678 };
});

const log = vi.hoisted(() => ({ promptId: 'p1' as string | undefined, turnText: undefined as string | undefined }));
vi.mock('../../src/claude/session-jsonl.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/claude/session-jsonl.js')>();
  return {
    ...actual,
    readLastUserPromptMarker: () => (log.promptId ? { id: log.promptId, text: 'the prompt' } : undefined),
    readLastAssistantTurnText: () => log.turnText,
  };
});

const chat = vi.hoisted(() => ({ sent: [] as string[], intervening: [] as string[] }));
vi.mock('../../src/telegram/message-sender.js', () => ({
  messageSender: {
    sendMessage: async (_ctx: unknown, text: string) => { chat.sent.push(text); return 1; },
    noteInterveningPost: (key: string) => { chat.intervening.push(key); },
  },
}));

const { PtyProvider } = await import('../../src/claude/pty-provider.js');
const { recordDeliveredProse, clearDeliveredProse } = await import('../../src/claude/turn-prose.js');

const KEY = '999';
const RULE = '─'.repeat(100);
/** The screen of a permission dialog over a collapsed call, with the call's bullet on or off. */
const dialog = (bulletOn: boolean) => [
  '❯ count the bytes in the log',
  `${bulletOn ? '●' : ' '} Reading 1 file… (ctrl+o to expand)`,
  '  ⎿  $ tail -n 2 /var/log/app.log | wc -c',
  RULE,
  ' Bash command',
  '',
  '   tail -n 2 /var/log/app.log | wc -c',
  '   Count bytes in the last two lines of the log',
  '',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  '   2. Yes, allow reading from /var/log from this project',
  '   3. No',
  '',
  ' Esc to cancel · Tab to amend',
].join('\n');
const WORKING = ['● Reading 1 file… (ctrl+o to expand)', '✶ Percolating… (29s)', RULE, '❯ ', RULE, '  esc to interrupt'].join('\n');
const CTX = { chat: { id: 1 } };

interface Session {
  lastChunkAt: number;
  endOfTurnResolver: ((text: string) => void) | null;
  endOfTurnRejector: ((error: Error) => void) | null;
  turnRelay: { sessionKey: string; options: unknown } | null;
  relayingModal: boolean;
  pausedTurn: { promptId: string | undefined; delivered: string | undefined } | null;
}

function makeRig() {
  const provider = new PtyProvider();
  const internals = provider as unknown as Record<string, unknown> & {
    sessions: Map<string, Session>;
    _getOrCreateSession(key: string): unknown;
    _waitForReady(s: Session, key: string, idleMs: number, capMs: number, ceilingMs: number): Promise<string>;
    _awaitReady(s: Session, key: string, options: unknown): Promise<string>;
    _watchForDialog(s: Session, turn: (text: string) => void): void;
    _relayMidTurn(s: Session): void;
    _postPausedTurnReply(s: Session, key: string, options: unknown): Promise<void>;
  };
  internals._getOrCreateSession(KEY);
  const session = internals.sessions.get(KEY)!;
  return { internals, session };
}

/**
 * A screen that redraws the way the dialog does: the bullet flips every 600ms,
 * and each flip is a chunk from the pty, which is what keeps it from ever
 * falling silent.
 */
function blinking(rig: ReturnType<typeof makeRig>): void {
  const onData = rig.internals._onData as (s: Session, chunk: string) => void;
  setInterval(() => onData.call(rig.internals, rig.session, ''), 600);
  rig.internals._getScreenText = () => dialog(Math.floor(Date.now() / 600) % 2 === 0);
}

beforeEach(() => {
  vi.useFakeTimers();
  chat.sent.length = 0;
  chat.intervening.length = 0;
  log.promptId = 'p1';
  log.turnText = undefined;
  clearDeliveredProse(KEY);
});
afterEach(() => { vi.useRealTimers(); });

describe('a permission dialog whose call row blinks', () => {
  it('parses as a dialog in both frames', () => {
    expect(blockingModal(dialog(true))).not.toBeNull();
    expect(blockingModal(dialog(false))).not.toBeNull();
  });

  it('is found by the readiness wait, not waited out as a TUI that never came up', async () => {
    const rig = makeRig();
    const { internals, session } = rig;
    blinking(rig);
    const verdict = internals._waitForReady(session, KEY, 1200, 15_000, 60_000);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(Promise.race([verdict, Promise.resolve('still waiting')])).resolves.toBe('modal');
  });

  it('is relayed mid-turn, though the pty never falls silent', async () => {
    const rig = makeRig();
    const { internals, session } = rig;
    blinking(rig);
    let relays = 0;
    internals._relayMidTurn = (s: Session) => { relays++; s.relayingModal = true; };
    const turn = () => {};
    session.endOfTurnResolver = turn;
    session.turnRelay = { sessionKey: KEY, options: {} };

    internals._watchForDialog(session, turn);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(relays).toBe(1);
  });

  it('is offered again after the relay let go of it without relaying twice at once', async () => {
    const rig = makeRig();
    const { internals, session } = rig;
    blinking(rig);
    let relays = 0;
    internals._relayMidTurn = (s: Session) => { relays++; s.relayingModal = true; };
    const turn = () => {};
    session.endOfTurnResolver = turn;
    session.turnRelay = { sessionKey: KEY, options: {} };

    internals._watchForDialog(session, turn);
    await vi.advanceTimersByTimeAsync(5_000);
    session.relayingModal = false;
    await vi.advanceTimersByTimeAsync(1_000);

    expect(relays).toBe(2);
  });
});

describe('the mid-turn dialog watch', () => {
  it('leaves a working turn alone', async () => {
    const { internals, session } = makeRig();
    internals._getScreenText = () => WORKING;
    let relays = 0;
    internals._relayMidTurn = () => { relays++; };
    const turn = () => {};
    session.endOfTurnResolver = turn;
    session.turnRelay = { sessionKey: KEY, options: {} };

    internals._watchForDialog(session, turn);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(relays).toBe(0);
  });

  it('starts with every turn', async () => {
    const rig = makeRig();
    const { internals, session } = rig;
    blinking(rig);
    let relays = 0;
    internals._relayMidTurn = (s: Session) => { relays++; s.relayingModal = true; };
    session.turnRelay = { sessionKey: KEY, options: {} };

    void (internals._awaitEndOfTurn as (s: Session) => Promise<string>)(session);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(relays).toBe(1);
  });

  it('stops with the turn it was started for', async () => {
    const { internals, session } = makeRig();
    internals._getScreenText = () => WORKING;
    const turn = () => {};
    session.endOfTurnResolver = turn;
    session.turnRelay = { sessionKey: KEY, options: {} };
    internals._watchForDialog(session, turn);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(vi.getTimerCount()).toBe(1);

    // The next turn has its own resolver, and its own watch.
    session.endOfTurnResolver = () => {};
    await vi.advanceTimersByTimeAsync(1_000);

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('a prompt held while claude asks more than once', () => {
  it('relays every dialog in the way and then submits', async () => {
    const { internals, session } = makeRig();
    const verdicts = ['modal', 'modal', 'modal', 'ready'];
    internals._waitForReady = async () => verdicts.shift()!;
    const relayed: string[] = [];
    internals._relayModal = async (_s: unknown, _k: unknown, _o: unknown, stage: string) => { relayed.push(stage); };

    await expect(internals._awaitReady(session, KEY, { telegramCtx: CTX })).resolves.toBe('ready');
    expect(relayed).toEqual(['before-prompt', 'before-prompt', 'before-prompt']);
  });

  it('still fails the prompt when a dialog is left unanswered', async () => {
    const { internals, session } = makeRig();
    internals._waitForReady = async () => 'modal';
    internals._relayModal = async () => { throw new Error("Nobody answered Claude Code's dialog"); };

    await expect(internals._awaitReady(session, KEY, { telegramCtx: CTX })).rejects.toThrow(/Nobody answered/);
  });
});

describe('a turn left paused on a dialog nobody answered', () => {
  /** Run the real mid-turn relay with a relay that gives up, as a timeout does. */
  async function pauseTurn(screen: string) {
    const rig = makeRig();
    const { internals, session } = rig;
    internals._getScreenText = () => screen;
    internals._relayModal = async () => { throw new Error('Nobody answered'); };
    const failed: Error[] = [];
    session.endOfTurnResolver = () => {};
    session.endOfTurnRejector = (error) => { failed.push(error); };
    session.turnRelay = { sessionKey: KEY, options: { telegramCtx: CTX } };
    internals._relayMidTurn(session);
    await vi.advanceTimersByTimeAsync(0);
    return { ...rig, failed };
  }

  it('is remembered, with what had gone out above the dialog', async () => {
    recordDeliveredProse(KEY, 'Here is the plan.');
    const { session, failed } = await pauseTurn(dialog(true));

    expect(failed).toHaveLength(1);
    expect(session.pausedTurn).toEqual({ promptId: 'p1', delivered: 'Here is the plan.' });
  });

  it('is not remembered when the dialog is gone: that turn is over', async () => {
    const { session, failed } = await pauseTurn(WORKING);

    expect(failed).toHaveLength(1);
    expect(session.pausedTurn).toBeNull();
  });

  it('has the rest of its reply posted once claude is back at the input box, ahead of the held prompt', async () => {
    recordDeliveredProse(KEY, 'Here is the plan.');
    const { internals, session } = await pauseTurn(dialog(true));
    // The next message: a new turn starts clean, the dialog is answered, claude carries the plan out.
    clearDeliveredProse(KEY);
    const verdicts = ['modal', 'ready'];
    internals._waitForReady = async () => verdicts.shift()!;
    internals._relayModal = async () => { log.turnText = 'Here is the plan.\n\nApproved, and all three steps are done.'; };

    await expect(internals._awaitReady(session, KEY, { telegramCtx: CTX })).resolves.toBe('ready');

    expect(chat.sent).toEqual(['Approved, and all three steps are done.']);
    expect(chat.intervening).toEqual([KEY]);
    expect(session.pausedTurn).toBeNull();
  });

  it('posts nothing when the answer ended the turn there', async () => {
    recordDeliveredProse(KEY, 'Here is the plan.');
    const { internals, session } = await pauseTurn(dialog(true));
    log.turnText = 'Here is the plan.';
    internals._waitForReady = async () => 'ready';

    await internals._awaitReady(session, KEY, { telegramCtx: CTX });

    expect(chat.sent).toEqual([]);
    expect(session.pausedTurn).toBeNull();
  });

  it('posts nothing for a turn the log has since moved past', async () => {
    const { internals, session } = await pauseTurn(dialog(true));
    log.promptId = 'p2';
    log.turnText = 'An answer to another prompt.';
    internals._waitForReady = async () => 'ready';

    await internals._awaitReady(session, KEY, { telegramCtx: CTX });

    expect(chat.sent).toEqual([]);
  });

  it('keeps the paused turn when its dialog goes unanswered again', async () => {
    const { internals, session } = await pauseTurn(dialog(true));
    internals._waitForReady = async () => 'modal';
    internals._relayModal = async () => { throw new Error('Nobody answered'); };

    await expect(internals._awaitReady(session, KEY, { telegramCtx: CTX })).rejects.toThrow();

    expect(session.pausedTurn).not.toBeNull();
  });
});
