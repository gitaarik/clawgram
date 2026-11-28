/**
 * Claude Code's /cd, followed: when a chat's session moves to another working
 * directory, the bot moves with it.
 *
 * /cd (Claude Code's own; it reaches the pty like any command the bot doesn't
 * have) keeps the conversation and relocates its transcript to the new
 * directory's project slot under ~/.claude/projects. Left alone, the bot
 * would go on reading the transcript where it was — /branch, /history,
 * /resend, /tree, the background relay — and its next respawn would
 * `claude --resume` in the old directory, where the session no longer is.
 *
 * Claude Code runs the CwdChanged hook with old_cwd and new_cwd. That hook may
 * fire for a working-directory change that moves nothing, so the bot follows
 * only once the transcript is in the new directory's slot, and the move is
 * then what the transcript says, not what the hook does.
 */
import * as path from 'path';
import { registerIpcHandler } from './ipc-server.js';
import { sessionManager } from './session-manager.js';
import { claudeSessionFileExists } from './session-jsonl.js';
import { onSessionMoved as moveMonitorWatcher } from './monitor-relay.js';
import { getSessionTopic, setSessionTopic } from '../bot/handlers/command/topic-store.js';

/** Told when a session moved, to update what it keeps of the old directory. */
type MoveListener = (sessionKey: string, cwd: string) => void;
const listeners = new Set<MoveListener>();

/** Have `listener` told of every move this module follows. The pty provider keeps its live pty's directory this way. */
export function onSessionMove(listener: MoveListener): void {
  listeners.add(listener);
}

/** How long, and how often, to look for the transcript in its new slot after the hook. */
const LOOK_FOR_MS = 5_000;
const LOOK_EVERY_MS = 250;

/**
 * Follow `claudeSessionId` to `newCwd` if it is the chat's session, the move
 * is new, and its transcript is there (now, or within LOOK_FOR_MS: the hook
 * and the relocation aren't ordered). Resolves to whether it followed.
 */
export async function followSessionMove(
  sessionKey: string,
  claudeSessionId: string,
  newCwd: string,
  { lookForMs = LOOK_FOR_MS, lookEveryMs = LOOK_EVERY_MS } = {},
): Promise<boolean> {
  const deadline = Date.now() + lookForMs;
  for (;;) {
    const session = sessionManager.getSession(sessionKey);
    if (!session || session.claudeSessionId !== claudeSessionId) return false;
    if (session.workingDirectory === newCwd) return false;
    if (claudeSessionFileExists(newCwd, claudeSessionId)) break;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, lookEveryMs));
  }

  sessionManager.moveSession(sessionKey, newCwd);
  moveMonitorWatcher(sessionKey, newCwd);
  for (const listener of listeners) listener(sessionKey, newCwd);
  // The thread's name carries the project: setting the topic again renames it.
  setSessionTopic(sessionKey, getSessionTopic(sessionKey) ?? '');
  console.log(`[SessionMove] ${sessionKey} followed /cd to ${path.basename(newCwd)}`);
  return true;
}

registerIpcHandler('/hook/cwdChanged', (turn, body) => {
  const claudeSessionId = typeof body.session_id === 'string' ? body.session_id : undefined;
  const newCwd = typeof body.new_cwd === 'string' ? body.new_cwd : undefined;
  if (claudeSessionId && newCwd) {
    // Not awaited: the hook only reports, and claude shouldn't wait on the look.
    void followSessionMove(turn.sessionKey, claudeSessionId, newCwd).catch((err) => {
      console.error('[SessionMove] failed:', err instanceof Error ? err.message : err);
    });
  }
  return { ok: true };
}, { betweenTurns: true });
