/**
 * Claude Code's /cd relocates the session's transcript; the bot follows only
 * when the transcript is in the new directory's slot.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const state: { session?: { claudeSessionId?: string; workingDirectory: string } } = {};
const moveSession = vi.fn((_key: string, dir: string) => {
  if (state.session) state.session.workingDirectory = dir;
});
vi.mock('../../src/claude/session-manager.js', () => ({
  sessionManager: { getSession: () => state.session, moveSession },
}));

let onDisk = new Set<string>();
vi.mock('../../src/claude/session-jsonl.js', () => ({
  claudeSessionFileExists: (cwd: string, id: string) => onDisk.has(`${cwd}|${id}`),
}));

const moveWatcher = vi.fn();
vi.mock('../../src/claude/monitor-relay.js', () => ({ onSessionMoved: moveWatcher }));

const setSessionTopic = vi.fn();
vi.mock('../../src/bot/handlers/command/topic-store.js', () => ({
  getSessionTopic: () => 'auth refactor',
  setSessionTopic,
}));

vi.mock('../../src/claude/ipc-server.js', () => ({ registerIpcHandler: vi.fn() }));

const { followSessionMove, onSessionMove } = await import('../../src/claude/session-move.js');
const listener = vi.fn();
onSessionMove(listener);

const quick = { lookForMs: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  state.session = { claudeSessionId: 'abc', workingDirectory: '/work/app' };
  onDisk = new Set();
});

describe('followSessionMove', () => {
  it('follows a session whose transcript is in the new directory', async () => {
    onDisk.add('/work/lib|abc');
    expect(await followSessionMove('77', 'abc', '/work/lib', quick)).toBe(true);
    expect(moveSession).toHaveBeenCalledWith('77', '/work/lib');
    expect(moveWatcher).toHaveBeenCalledWith('77', '/work/lib');
    expect(listener).toHaveBeenCalledWith('77', '/work/lib');
    // The thread's name is renamed for the new project, under the same topic.
    expect(setSessionTopic).toHaveBeenCalledWith('77', 'auth refactor');
  });

  it('stays when the transcript did not move, as for a change that moves nothing', async () => {
    onDisk.add('/work/app|abc');
    expect(await followSessionMove('77', 'abc', '/work/app/src', quick)).toBe(false);
    expect(moveSession).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });

  it('ignores a session that is not the chat\'s, and a move to where it already is', async () => {
    onDisk.add('/work/lib|other');
    expect(await followSessionMove('77', 'other', '/work/lib', quick)).toBe(false);
    onDisk.add('/work/app|abc');
    expect(await followSessionMove('77', 'abc', '/work/app', quick)).toBe(false);
    expect(moveSession).not.toHaveBeenCalled();
  });

  it('waits for a transcript that arrives after the hook', async () => {
    setTimeout(() => onDisk.add('/work/lib|abc'), 20);
    expect(await followSessionMove('77', 'abc', '/work/lib', { lookForMs: 1000, lookEveryMs: 5 })).toBe(true);
    expect(moveSession).toHaveBeenCalledOnce();
  });
});
