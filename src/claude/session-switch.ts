/**
 * Claude Code's own /clear, /resume and /branch, followed: when a chat's
 * claude moves to another session, the bot moves with it.
 *
 * Each of those keeps the process and puts it on another session id. /clear
 * starts an empty one, /branch a copy of the conversation so far, and /resume
 * opens one that was already there. They reach the pty through /cc (the bot
 * has commands of its own under those names), and approving a plan with
 * "clear context" does what /clear does. Left alone, the bot would go on with
 * the id it started the claude with: it would read replies from the log of the
 * session that was left, find no chat for any hook of the new one, which the
 * permission gate answers by refusing every tool, and resume the old
 * conversation at its next respawn.
 *
 * Claude Code says what it is doing in two hooks. SessionEnd names the session
 * it leaves, with the reason `clear` or `resume` (a branch is a `resume` too).
 * SessionStart then names the one it is in, with the source `clear`, `resume`
 * or `fork`. Measured on 2.1.332. The bot follows only that pair, in that
 * order, out of the session the chat is in: SessionStart alone is also what a
 * claude says when it starts, and what any other claude that came to run this
 * one's hooks would say.
 *
 * A session in another directory isn't followed there. Claude Code doesn't
 * open one in the running process: it prints the command to run instead.
 */
import { registerIpcHandler } from './ipc-server.js';
import { sessionManager } from './session-manager.js';
import { sessionHistory } from './session-history.js';
import { claudeSessionFileExists, detectOwnerProvider, sessionJsonlPath } from './session-jsonl.js';
import { onSessionSwitched as switchMonitorWatcher } from './monitor-relay.js';
import { clearTopic, getSessionTopic, restoreTopic, setSessionTopic } from '../bot/handlers/command/topic-store.js';

/** How the claude came to be in its new session, as SessionStart's `source` has it. */
export type SwitchSource = 'clear' | 'resume' | 'fork';

const SWITCH_SOURCES: ReadonlySet<string> = new Set<SwitchSource>(['clear', 'resume', 'fork']);
/** SessionEnd's `reason` when the process goes on in another session. */
const LEAVE_REASONS: ReadonlySet<string> = new Set(['clear', 'resume']);

/** The reasons and sources above as hook matchers, so no other SessionEnd or SessionStart runs a hook at all. */
export const SESSION_END_MATCHER = [...LEAVE_REASONS].join('|');
export const SESSION_START_MATCHER = [...SWITCH_SOURCES].join('|');

/** Told when a chat's claude changed session, to update what it keeps of the old one. */
type SwitchListener = (sessionKey: string, claudeSessionId: string, source: SwitchSource) => void;
const listeners = new Set<SwitchListener>();

/** Have `listener` told of every switch this module follows. The pty provider keeps its live pty's session this way. */
export function onSessionSwitch(listener: SwitchListener): void {
  listeners.add(listener);
}

/**
 * How long after a claude said it was leaving its session the bot still takes
 * its word for where it went. The two hooks run back to back; a /resume that
 * failed after the first one leaves a note behind that nothing should act on.
 */
const LEAVE_WINDOW_MS = 60_000;

/** The session each chat's claude has said it is leaving, until it says where it went. */
const leaving = new Map<string, { claudeSessionId: string; at: number }>();

/** `sessionKey`'s claude is leaving `claudeSessionId`: its SessionEnd hook said so. */
export function noteSessionLeaving(sessionKey: string, claudeSessionId: string, now = Date.now()): void {
  leaving.set(sessionKey, { claudeSessionId, at: now });
}

/**
 * Follow `sessionKey`'s claude into `claudeSessionId`, if it just left the
 * session the chat is in. Returns whether it followed.
 *
 * What the chat keeps is what the bot's own /clear, /branch and /resume
 * leave it with. The conversation that was left stays in the history, so
 * /resume lists it. A session this chat has been in before becomes its
 * conversation again, topic included; any other starts a new one. A /clear
 * drops the topic and a branch carries it on.
 */
export function followSessionSwitch(
  sessionKey: string,
  claudeSessionId: string,
  source: SwitchSource,
  now = Date.now(),
): boolean {
  const left = leaving.get(sessionKey);
  leaving.delete(sessionKey);

  const session = sessionManager.getSession(sessionKey);
  if (!session?.claudeSessionId || session.claudeSessionId === claudeSessionId) return false;
  if (!left || left.claudeSessionId !== session.claudeSessionId || now - left.at > LEAVE_WINDOW_MS) return false;

  const { workingDirectory, ownerProvider } = session;
  const topic = getSessionTopic(sessionKey);
  const own = sessionHistory.findByClaudeSessionId(claudeSessionId)
    .find((owner) => owner.sessionKey === sessionKey)?.entry;

  if (own) {
    sessionManager.resumeSession(sessionKey, own.conversationId);
  } else {
    // Whichever backend wrote a resumed transcript owns it. A new session is
    // this claude's own, and so its backend's.
    const owner = source === 'resume'
      ? detectOwnerProvider(sessionJsonlPath(workingDirectory, claudeSessionId)) ?? ownerProvider
      : ownerProvider;
    sessionManager.startNewConversation(sessionKey);
    sessionManager.setClaudeSessionId(sessionKey, claudeSessionId, owner);
  }

  if (source === 'clear') {
    clearTopic(sessionKey);
  } else if (source === 'resume') {
    restoreTopic(sessionKey, own?.topic);
  } else if (topic) {
    // Set again so the branch's own history entry holds it.
    setSessionTopic(sessionKey, topic);
  }

  switchMonitorWatcher(sessionKey, claudeSessionId);
  for (const listener of listeners) listener(sessionKey, claudeSessionId, source);

  if (source !== 'clear' && !claudeSessionFileExists(workingDirectory, claudeSessionId)) {
    console.warn(`[SessionSwitch] ${sessionKey}: no transcript for ${claudeSessionId} under ${workingDirectory}`);
  }
  console.log(`[SessionSwitch] ${sessionKey} followed Claude Code's ${source} from ${left.claudeSessionId} to ${claudeSessionId}`);
  return true;
}

registerIpcHandler('/hook/sessionEnd', (turn, body) => {
  const claudeSessionId = typeof body.session_id === 'string' ? body.session_id : undefined;
  if (claudeSessionId && typeof body.reason === 'string' && LEAVE_REASONS.has(body.reason)) {
    noteSessionLeaving(turn.sessionKey, claudeSessionId);
  }
  return { ok: true };
}, { betweenTurns: true, quietWithoutTurn: true });

// By the claude it ran in: the session it names is the one the bot has yet to
// hear of. Quiet without a turn, as for the SessionStart of a claude the bot
// started ahead of a chat's first message, with a conversation to resume.
registerIpcHandler('/hook/sessionStart', (turn, body) => {
  const claudeSessionId = typeof body.session_id === 'string' ? body.session_id : undefined;
  const source = typeof body.source === 'string' ? body.source : undefined;
  if (claudeSessionId && source && SWITCH_SOURCES.has(source)) {
    try {
      followSessionSwitch(turn.sessionKey, claudeSessionId, source as SwitchSource);
    } catch (err) {
      console.error('[SessionSwitch] failed:', err instanceof Error ? err.message : err);
    }
  }
  return { ok: true };
}, { betweenTurns: true, byClaude: true, quietWithoutTurn: true });
