/**
 * A message sent mid-turn, end to end on the bot's side of the hook: the
 * PostToolUse command claude runs, the loopback IPC server it calls, and what
 * comes back on its stdout, which is where Claude Code reads
 * `additionalContext` from.
 *
 * The command runs for real under /bin/sh with curl. Which messages are
 * waiting is stood in for; the queue's side is in queued-messages.test.ts.
 */

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { spawn } from 'child_process';

vi.hoisted(() => {
  // Resolved at import; nothing here spawns a pty.
  process.env.CLAUDE_BIN = '/bin/true';
});

vi.mock('node-pty', () => ({ spawn: () => { throw new Error('no pty in this suite'); } }));

vi.mock('../../src/claude/session-manager.js', () => ({
  sessionManager: {
    getSession: () => ({ workingDirectory: process.cwd(), claudeSessionId: 'sess-1' }),
    setClaudeSessionId: () => {},
  },
}));

const {
  startIpcServer, getIpcPort, getIpcToken, registerActiveTurn, unregisterActiveTurn,
  registerSessionChat, unregisterSessionChat, IPC_TOKEN_ENV,
} = await import('../../src/claude/ipc-server.js');
await import('../../src/claude/pty-provider.js');
const { buildSettingsJson } = await import('../../src/claude/pty-spawn-config.js');
const { setMidTurnSource, midTurnNote } = await import('../../src/claude/mid-turn-messages.js');

/** Run claude's PostToolUse hook command for `port` the way claude does: payload on stdin. */
function runHook(port: number, payload: Record<string, unknown>): Promise<{ code: number | null; stdout: string }> {
  const [{ command }] = JSON.parse(buildSettingsJson(port)).hooks.PostToolUse[0].hooks as { command: string }[];
  return new Promise((resolve, reject) => {
    const child = spawn('/bin/sh', ['-c', command], {
      env: { PATH: process.env.PATH ?? '', [IPC_TOKEN_ENV]: getIpcToken() },
    });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout }));
    child.stdin.end(JSON.stringify(payload));
  });
}

const payload = { session_id: 'sess-1', tool_name: 'Bash', tool_input: { command: 'true' }, tool_use_id: 't1' };

describe('the PostToolUse hook, with a message waiting', () => {
  beforeAll(async () => { await startIpcServer(); });

  afterEach(() => {
    setMidTurnSource(undefined);
    unregisterActiveTurn('sess-1');
    unregisterSessionChat('sess-1');
  });

  it('prints the message for Claude Code to put in front of Claude', async () => {
    const asked: [string, number | undefined][] = [];
    setMidTurnSource((sessionKey, startedBy) => { asked.push([sessionKey, startedBy]); return ['use "main", not `dev`\nand $HOME stays as typed']; });
    registerActiveTurn('sess-1', { sessionKey: '42', options: { telegramCtx: { from: { id: 7 } } } });

    const { code, stdout } = await runHook(getIpcPort(), payload);

    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: midTurnNote(['use "main", not `dev`\nand $HOME stays as typed']),
      },
    });
    // Asked for this chat's line, on behalf of whoever started the turn.
    expect(asked).toEqual([['42', 7]]);
  });

  it('prints nothing when nothing is waiting, as it never has', async () => {
    setMidTurnSource(() => []);
    registerActiveTurn('sess-1', { sessionKey: '42', options: {} });

    expect(await runHook(getIpcPort(), payload)).toEqual({ code: 0, stdout: '' });
  });

  it('hands a message to a turn Claude started itself too', async () => {
    setMidTurnSource(() => ['second']);
    registerSessionChat('sess-1', '42', { from: { id: 7 } });

    const { stdout } = await runHook(getIpcPort(), payload);
    expect(JSON.parse(stdout).hookSpecificOutput.additionalContext).toContain('second');
  });

  it('keeps it from a subagent', async () => {
    const source = vi.fn(() => ['second']);
    setMidTurnSource(source);
    registerActiveTurn('sess-1', { sessionKey: '42', options: {} });

    expect(await runHook(getIpcPort(), { ...payload, agent_id: 'a1', agent_type: 'general-purpose' }))
      .toEqual({ code: 0, stdout: '' });
    expect(source).not.toHaveBeenCalled();
  });

  it('exits 0 with nothing printed when the bot cannot be reached', async () => {
    // Nothing listens on port 9: curl fails, and a finished tool is not held up.
    expect(await runHook(9, payload)).toEqual({ code: 0, stdout: '' });
  });
});
