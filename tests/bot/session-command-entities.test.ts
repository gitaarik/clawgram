/**
 * The session, project and topic commands send entities, never a parse mode:
 * a project path, a topic or a session name goes out verbatim, however many
 * underscores, dots or brackets it has.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Context } from 'grammy';

const state: {
  session?: { workingDirectory: string; conversationId: string; claudeSessionId?: string; lastActivity: Date };
  history: Array<{ conversationId: string; projectName: string; topic?: string; claudeSessionId?: string; lastActivity: string }>;
} = { history: [] };

const startNewConversation = vi.fn();
vi.mock('../../src/claude/session-manager.js', () => ({
  sessionManager: {
    getSession: () => state.session,
    getOrRestoreSession: () => state.session,
    getSessionHistory: () => state.history,
    startNewConversation,
  },
}));

const clearConversation = vi.fn();
vi.mock('../../src/providers/provider-router.js', () => ({
  clearConversation,
  getCachedUsage: vi.fn(),
}));
vi.mock('../../src/claude/prewarm.js', () => ({ prewarmClaude: vi.fn(async () => {}) }));

const setSessionTopic = vi.fn();
const clearTopic = vi.fn();
vi.mock('../../src/bot/handlers/command/topic-store.js', () => ({
  setSessionTopic,
  clearTopic,
  restoreTopic: vi.fn(),
  getSessionTopic: vi.fn(),
  getMsSinceTopicSet: vi.fn(),
}));

const { handleTopic } = await import('../../src/bot/handlers/command/topic.js');
const { handleClear, handleTerminal } = await import('../../src/bot/handlers/command/session.js');

function chat(command: string) {
  const reply = vi.fn(async (_text: string, _opts?: Record<string, unknown>) => ({}));
  const ctx = { chat: { id: 77, type: 'private' }, message: { text: command }, reply } as unknown as Context;
  return { ctx, reply };
}

/** The text covered by each entity, keyed by type, to read a message's formatting at a glance. */
function spans(text: string, opts?: Record<string, unknown>): Array<[string, string]> {
  expect(opts).not.toHaveProperty('parse_mode');
  const entities = (opts?.entities ?? []) as Array<{ type: string; offset: number; length: number }>;
  return entities.map((e) => [e.type, text.slice(e.offset, e.offset + e.length)]);
}

beforeEach(() => {
  state.session = undefined;
  state.history = [];
  vi.clearAllMocks();
});

describe('/topic', () => {
  it('names the topic in bold, verbatim', async () => {
    const { ctx, reply } = chat('/topic fix_the (parser).');
    await handleTopic(ctx);
    const [text, opts] = reply.mock.calls[0];
    expect(text).toBe('✅ Topic: fix_the (parser).');
    expect(spans(text, opts)).toEqual([['bold', 'fix_the (parser).']]);
  });
});

describe('/clear', () => {
  it('starts a new conversation at once, as Claude Code does, and says where the old one is', async () => {
    state.session = { workingDirectory: '/work/my_app.v2', conversationId: 'c1', lastActivity: new Date() };
    const { ctx, reply } = chat('/clear');
    await handleClear(ctx);
    expect(clearConversation).toHaveBeenCalledOnce();
    expect(startNewConversation).toHaveBeenCalledOnce();
    expect(clearTopic).toHaveBeenCalledOnce();
    const [text, opts] = reply.mock.calls[0];
    expect(text).toBe('🔄 New conversation. Project my_app.v2 is still selected. The previous conversation stays in /resume.');
    expect(spans(text, opts)).toEqual([['bold', 'my_app.v2']]);
  });

  it('takes a name, as the new conversation\'s topic, verbatim', async () => {
    state.session = { workingDirectory: '/work/app', conversationId: 'c1', lastActivity: new Date() };
    const { ctx, reply } = chat('/new fix_the (parser)');
    await handleClear(ctx);
    expect(setSessionTopic).toHaveBeenCalledWith('77', 'fix_the (parser)');
    expect(clearTopic).not.toHaveBeenCalled();
    const [text, opts] = reply.mock.calls[0];
    expect(text).toBe('🔄 New conversation: fix_the (parser). Project app is still selected. The previous conversation stays in /resume.');
    expect(spans(text, opts)).toEqual([['bold', 'fix_the (parser)'], ['bold', 'app']]);
  });

  it('ignores the -y that used to skip a confirmation', async () => {
    state.session = { workingDirectory: '/work/app', conversationId: 'c1', lastActivity: new Date() };
    const { ctx } = chat('/clear -y');
    await handleClear(ctx);
    expect(setSessionTopic).not.toHaveBeenCalled();
    expect(clearTopic).toHaveBeenCalledOnce();
  });
});

describe('/terminal', () => {
  it('puts a forking resume command in a pre block, quotes and all', async () => {
    state.session = {
      workingDirectory: '/work/my app',
      conversationId: 'c1',
      claudeSessionId: 'abcdef12-3456',
      lastActivity: new Date(),
    };
    const { ctx, reply } = chat('/terminal');
    await handleTerminal(ctx);
    const [text, opts] = reply.mock.calls[0];
    expect(spans(text, opts)).toEqual(expect.arrayContaining([
      ['code', 'my app'],
      ['code', 'abcdef12...'],
      ['pre', expect.stringMatching(/^cd "\/work\/my app" && .+ --resume abcdef12-3456 --fork-session$/)],
    ]));
  });
});
