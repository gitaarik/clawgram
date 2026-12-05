/**
 * Claude Code's own /clear, /resume and /branch put the running claude on
 * another session; the bot follows, and only a move its claude announced.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

interface FakeSession { claudeSessionId?: string; workingDirectory: string; ownerProvider?: string }
const state: { session?: FakeSession } = {};

const startNewConversation = vi.fn(() => {
  state.session = { workingDirectory: state.session!.workingDirectory };
});
const setClaudeSessionId = vi.fn((_key: string, id: string, owner?: string) => {
  state.session!.claudeSessionId = id;
  state.session!.ownerProvider = owner;
});
const resumeSession = vi.fn((_key: string, conversationId: string) => {
  state.session = { workingDirectory: '/work/app', claudeSessionId: history[conversationId], ownerProvider: 'claude' };
});
vi.mock('../../src/claude/session-manager.js', () => ({
  sessionManager: { getSession: () => state.session, startNewConversation, setClaudeSessionId, resumeSession },
}));

/** conversationId → the Claude session it held, for the chat under test. */
let history: Record<string, string> = {};
vi.mock('../../src/claude/session-history.js', () => ({
  sessionHistory: {
    findByClaudeSessionId: (id: string) => Object.entries(history)
      .filter(([, sessionId]) => sessionId === id)
      .map(([conversationId]) => ({ sessionKey: '77', entry: { conversationId, topic: 'the old topic' } }))
      // Another chat that was in the same session doesn't make it this chat's.
      .concat(id === 'elsewhere' ? [{ sessionKey: '99', entry: { conversationId: 'conv_99', topic: 'theirs' } }] : []),
  },
}));

let onDisk = new Set<string>();
let writtenBy: Record<string, 'claude' | 'ccr'> = {};
vi.mock('../../src/claude/session-jsonl.js', () => ({
  claudeSessionFileExists: (cwd: string, id: string) => onDisk.has(`${cwd}|${id}`),
  sessionJsonlPath: (cwd: string, id: string) => `${cwd}|${id}`,
  detectOwnerProvider: (file: string) => writtenBy[file],
}));

const switchWatcher = vi.fn();
vi.mock('../../src/claude/monitor-relay.js', () => ({ onSessionSwitched: switchWatcher }));

const setSessionTopic = vi.fn();
const clearTopic = vi.fn();
const restoreTopic = vi.fn();
vi.mock('../../src/bot/handlers/command/topic-store.js', () => ({
  getSessionTopic: () => 'auth refactor',
  setSessionTopic,
  clearTopic,
  restoreTopic,
}));

type Handler = (turn: { sessionKey: string }, body: Record<string, unknown>) => unknown;
const routes = new Map<string, { fn: Handler; options: Record<string, unknown> }>();
vi.mock('../../src/claude/ipc-server.js', () => ({
  registerIpcHandler: (route: string, fn: Handler, options: Record<string, unknown> = {}) => {
    routes.set(route, { fn, options });
  },
}));

const { followSessionSwitch, noteSessionLeaving, onSessionSwitch } =
  await import('../../src/claude/session-switch.js');
const listener = vi.fn();
onSessionSwitch(listener);

beforeEach(() => {
  vi.clearAllMocks();
  state.session = { claudeSessionId: 'old', workingDirectory: '/work/app', ownerProvider: 'claude' };
  history = {};
  onDisk = new Set(['/work/app|new']);
  writtenBy = {};
});

describe('followSessionSwitch', () => {
  it('follows a /clear into a new conversation, and drops the topic', () => {
    noteSessionLeaving('77', 'old');
    expect(followSessionSwitch('77', 'new', 'clear')).toBe(true);
    // The conversation that was left stays in the history for /resume.
    expect(startNewConversation).toHaveBeenCalledWith('77');
    expect(setClaudeSessionId).toHaveBeenCalledWith('77', 'new', 'claude');
    expect(clearTopic).toHaveBeenCalledWith('77');
    expect(switchWatcher).toHaveBeenCalledWith('77', 'new');
    expect(listener).toHaveBeenCalledWith('77', 'new', 'clear');
  });

  it('follows a /branch into a new conversation under the same topic', () => {
    noteSessionLeaving('77', 'old');
    expect(followSessionSwitch('77', 'new', 'fork')).toBe(true);
    expect(startNewConversation).toHaveBeenCalledWith('77');
    expect(setClaudeSessionId).toHaveBeenCalledWith('77', 'new', 'claude');
    expect(setSessionTopic).toHaveBeenCalledWith('77', 'auth refactor');
    expect(clearTopic).not.toHaveBeenCalled();
  });

  it('goes back to a conversation this chat had, topic and all', () => {
    history = { conv_1: 'new' };
    noteSessionLeaving('77', 'old');
    expect(followSessionSwitch('77', 'new', 'resume')).toBe(true);
    expect(resumeSession).toHaveBeenCalledWith('77', 'conv_1');
    expect(startNewConversation).not.toHaveBeenCalled();
    expect(restoreTopic).toHaveBeenCalledWith('77', 'the old topic');
    expect(state.session?.claudeSessionId).toBe('new');
  });

  it('starts a conversation for a resumed session the chat never had, owned by the backend that wrote it', () => {
    onDisk.add('/work/app|elsewhere');
    writtenBy['/work/app|elsewhere'] = 'ccr';
    noteSessionLeaving('77', 'old');
    expect(followSessionSwitch('77', 'elsewhere', 'resume')).toBe(true);
    expect(resumeSession).not.toHaveBeenCalled();
    expect(setClaudeSessionId).toHaveBeenCalledWith('77', 'elsewhere', 'ccr');
    // No topic of this chat's to restore: the transcript's own title stands in.
    expect(restoreTopic).toHaveBeenCalledWith('77', undefined);
  });

  it('does not follow a session nobody said the claude was leaving for', () => {
    // What a claude starting up says, and any other claude running these hooks.
    expect(followSessionSwitch('77', 'new', 'resume')).toBe(false);
    expect(state.session?.claudeSessionId).toBe('old');
    expect(listener).not.toHaveBeenCalled();
  });

  it('does not follow out of a session the chat is not in', () => {
    noteSessionLeaving('77', 'some-other');
    expect(followSessionSwitch('77', 'new', 'clear')).toBe(false);
    expect(startNewConversation).not.toHaveBeenCalled();
  });

  it('takes the word of a leaving claude once, and not long after', () => {
    noteSessionLeaving('77', 'old', 1_000);
    expect(followSessionSwitch('77', 'new', 'clear', 1_000 + 61_000)).toBe(false);

    noteSessionLeaving('77', 'old');
    expect(followSessionSwitch('77', 'new', 'clear')).toBe(true);
    // The note is spent: a second SessionStart moves nothing.
    expect(followSessionSwitch('77', 'newer', 'clear')).toBe(false);
    expect(state.session?.claudeSessionId).toBe('new');
  });

  it('stays put when the claude comes back to the session it was in', () => {
    noteSessionLeaving('77', 'old');
    expect(followSessionSwitch('77', 'old', 'resume')).toBe(false);
    expect(startNewConversation).not.toHaveBeenCalled();
  });
});

describe('the hooks', () => {
  const turn = { sessionKey: '77' };

  it('follow a SessionEnd and the SessionStart after it', () => {
    routes.get('/hook/sessionEnd')!.fn(turn, { session_id: 'old', reason: 'clear' });
    routes.get('/hook/sessionStart')!.fn(turn, { session_id: 'new', source: 'clear' });
    expect(state.session?.claudeSessionId).toBe('new');
  });

  it('ignore a claude that is exiting, starting or compacting', () => {
    routes.get('/hook/sessionEnd')!.fn(turn, { session_id: 'old', reason: 'prompt_input_exit' });
    routes.get('/hook/sessionStart')!.fn(turn, { session_id: 'new', source: 'clear' });
    expect(state.session?.claudeSessionId).toBe('old');

    routes.get('/hook/sessionEnd')!.fn(turn, { session_id: 'old', reason: 'clear' });
    routes.get('/hook/sessionStart')!.fn(turn, { session_id: 'new', source: 'startup' });
    expect(state.session?.claudeSessionId).toBe('old');
  });

  it('find the SessionStart by its claude, since the session it names is new to the bot', () => {
    expect(routes.get('/hook/sessionStart')!.options).toMatchObject({ byClaude: true, betweenTurns: true });
    // SessionEnd names the session the chat is in, which routes as any hook does.
    expect(routes.get('/hook/sessionEnd')!.options.byClaude).toBeUndefined();
  });
});
