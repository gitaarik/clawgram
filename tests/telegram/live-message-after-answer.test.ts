/**
 * Where a turn shows it is alive once the user has answered a question.
 *
 * A question doesn't end the turn. Its live message — the status line, the
 * reply as it is written — was posted before the question went up, so after
 * the answer the turn carried on above the question: the command it ran next
 * showed up there, and the bottom of the chat, where the user had just tapped
 * Submit, looked like nothing was happening. The live message now moves under
 * the answer, and the action log's next message opens below that.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Context } from 'grammy';
import type { ToolResultEvent } from '../../src/providers/types.js';

const verbosity = vi.hoisted(() => ({ actionLog: true }));
vi.mock('../../src/utils/verbosity.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils/verbosity.js')>()),
  resolveVerbosityFlags: () => ({
    showUsageFooter: true,
    notifyCompaction: true,
    fullToolInputs: true,
    sendCompletionPing: true,
    showToolResults: verbosity.actionLog,
    toolResultMaxLines: 20,
    toolResultMaxChars: 2000,
    showDiffs: verbosity.actionLog,
    diffMaxLines: 25,
    useActionLog: verbosity.actionLog,
  }),
}));

const hasPendingQuestionForSession = vi.fn((_sessionKey: string) => false);
vi.mock('../../src/claude/ask-user.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/claude/ask-user.js')>()),
  hasPendingQuestionForSession: (sessionKey: string) => hasPendingQuestionForSession(sessionKey),
}));

const { MessageSender } = await import('../../src/telegram/message-sender.js');

const POINTER = '⏳ Working — live log below ↓';
const SETTLE_MS = 1500;

/** A chat that numbers its messages in the order they arrive, whoever posts them. */
function fakeChat(chatId: number) {
  let nextId = 50;
  const posts: Array<{ id: number; text: string; silent: boolean }> = [];
  const post = (text: unknown, other: unknown) => {
    const id = nextId++;
    posts.push({ id, text: String(text), silent: (other as { disable_notification?: boolean })?.disable_notification === true });
    return { message_id: id };
  };
  const api = {
    sendMessage: vi.fn(async (_chatId: number, text: string, other?: unknown) => post(text, other)),
    editMessageText: vi.fn(async (_chatId: number, _messageId: number, _text: string) => true),
    editMessageReplyMarkup: vi.fn(async () => true),
    deleteMessage: vi.fn(async (_chatId: number, _messageId: number) => true),
  };
  const reply = vi.fn(async (text: string, other?: unknown) => post(text, other));
  const ctx = { chat: { id: chatId, type: 'private' }, message: { message_id: 1 }, api, reply } as unknown as Context;
  /** Every text `messageId` was edited to, in order. */
  const edits = (messageId: number) => api.editMessageText.mock.calls
    .filter((call) => call[1] === messageId)
    .map((call) => call[2]);
  const deleted = () => api.deleteMessage.mock.calls.map((call) => call[1]);
  return { ctx, api, reply, posts, edits, deleted };
}

const bash = (command: string): ToolResultEvent => ({
  toolUseId: `t-${command}`,
  toolName: 'Bash',
  input: { command },
  content: 'ok',
  isError: false,
});

/** The question goes up under the live message, and the user answers it. */
async function askAndAnswer(sender: InstanceType<typeof MessageSender>, ctx: Context, sessionKey: string) {
  hasPendingQuestionForSession.mockReturnValue(true);
  await sender.noteQuestionPosted(ctx, sessionKey);
  hasPendingQuestionForSession.mockReturnValue(false);
  await sender.noteQuestionAnswered(ctx, sessionKey);
}

beforeEach(() => {
  vi.useFakeTimers();
  verbosity.actionLog = true;
  hasPendingQuestionForSession.mockReturnValue(false);
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the live message after an answer', () => {
  it('moves under the answer, silently, and the one above the question goes', async () => {
    const sender = new MessageSender();
    const { ctx, posts, edits, deleted } = fakeChat(7101);
    await sender.startStreaming(ctx, 'ship it');
    const bubble = posts[0].id;

    await askAndAnswer(sender, ctx, '7101');
    // Not at once: the bot's "✅ You answered" goes first.
    expect(posts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);

    expect(posts).toHaveLength(2);
    // The status line, as a turn's first message has it.
    expect(posts[1].text).toBe(posts[0].text.replace(/ \S+\.\.\.$/, '') + posts[1].text.slice(posts[1].text.lastIndexOf(' ')));
    expect(posts[1].text).toMatch(/\.\.\.$/);
    expect(posts[1].silent).toBe(true);
    expect(deleted()).toEqual([bubble]);

    // What the turn does next shows there, not above the question.
    const editsAbove = edits(bubble).length;
    sender.updateToolOperation('7101', 'Bash', { command: 'npm test' }, ctx);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(edits(posts[1].id).at(-1)).toContain('npm test');
    expect(edits(bubble)).toHaveLength(editsAbove);
    await sender.cancelStreaming(ctx);
  });

  it('opens the next action log below it, however soon the next action comes', async () => {
    const sender = new MessageSender();
    const { ctx, posts, edits } = fakeChat(7102);
    await sender.startStreaming(ctx, 'ship it');
    await sender.postToolResult(ctx, bash('ls'), 20, 2000);
    expect(posts.map((p) => p.text.slice(0, 12))).toEqual([expect.any(String), '⏳ Action Log']);

    await askAndAnswer(sender, ctx, '7102');
    // The question's own result, say: well inside the settle time.
    await vi.advanceTimersByTimeAsync(200);
    await sender.postToolResult(ctx, bash('npm test'), 20, 2000);
    expect(posts).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(posts).toHaveLength(4);
    const [, , moved, log] = posts;
    expect(moved.text).not.toContain('Action Log');
    expect(log.text).toMatch(/^⏳ Action Log\n/);
    expect(log.text).toContain('npm test');
    expect(log.text).not.toContain('$ ls');

    // The log carries the status line from here, and the moved message points
    // at it on its next refresh.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(edits(moved.id).at(-1)).toBe(POINTER);
    await sender.cancelStreaming(ctx);
  });

  it('takes the final answer in place when nothing was posted under it since', async () => {
    verbosity.actionLog = false;
    const sender = new MessageSender();
    const { ctx, posts, edits } = fakeChat(7103);
    await sender.startStreaming(ctx, 'ship it');
    await askAndAnswer(sender, ctx, '7103');
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    const moved = posts[1].id;

    await sender.finishStreaming(ctx, 'Shipped.');

    expect(edits(moved).at(-1)).toBe('Shipped.');
    expect(posts).toHaveLength(2);
  });

  it('stays put while another question is up, and moves once that one is answered', async () => {
    const sender = new MessageSender();
    const { ctx, posts, deleted } = fakeChat(7104);
    await sender.startStreaming(ctx, 'ship it');

    await askAndAnswer(sender, ctx, '7104');
    // The next screen of the dialog is up before the settle time is over.
    hasPendingQuestionForSession.mockReturnValue(true);
    await sender.noteQuestionPosted(ctx, '7104');
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(posts).toHaveLength(1);
    expect(deleted()).toEqual([]);

    hasPendingQuestionForSession.mockReturnValue(false);
    await sender.noteQuestionAnswered(ctx, '7104');
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(posts).toHaveLength(2);
    expect(deleted()).toEqual([posts[0].id]);
    await sender.cancelStreaming(ctx);
  });

  it('moves once for answers that follow each other closely', async () => {
    const sender = new MessageSender();
    const { ctx, posts } = fakeChat(7105);
    await sender.startStreaming(ctx, 'ship it');

    await askAndAnswer(sender, ctx, '7105');
    await vi.advanceTimersByTimeAsync(1000);
    await askAndAnswer(sender, ctx, '7105');
    await vi.advanceTimersByTimeAsync(1000);
    expect(posts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(posts).toHaveLength(2);
    await sender.cancelStreaming(ctx);
  });

  it('does not move for a turn that ended in the meantime', async () => {
    const sender = new MessageSender();
    const { ctx, posts, deleted, edits } = fakeChat(7106);
    await sender.startStreaming(ctx, 'ship it');
    await askAndAnswer(sender, ctx, '7106');

    await sender.cancelStreaming(ctx);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);

    expect(posts).toHaveLength(1);
    expect(deleted()).toEqual([]);
    expect(edits(posts[0].id).at(-1)).toBe('⚠️ Request cancelled');
  });

  it('has a turn that ends mid-move finish on the message it moved to', async () => {
    verbosity.actionLog = false;
    const sender = new MessageSender();
    const { ctx, reply, posts, edits } = fakeChat(7107);
    await sender.startStreaming(ctx, 'ship it');
    await askAndAnswer(sender, ctx, '7107');

    // The post of the moved message is slow.
    let land!: () => void;
    const slow = new Promise<void>((resolve) => { land = resolve; });
    const post = reply.getMockImplementation()!;
    reply.mockImplementationOnce(async (text, other) => {
      await slow;
      return post(text, other);
    });
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(posts).toHaveLength(1);

    const finished = sender.finishStreaming(ctx, 'Shipped.');
    land();
    await finished;

    expect(posts).toHaveLength(2);
    expect(edits(posts[1].id).at(-1)).toBe('Shipped.');
    expect(edits(posts[0].id)).not.toContain('Shipped.');
  });

  it('turns the message above into a pointer when it cannot be deleted', async () => {
    const sender = new MessageSender();
    const { ctx, api, posts, edits } = fakeChat(7108);
    api.deleteMessage.mockRejectedValue(new Error("message can't be deleted"));
    await sender.startStreaming(ctx, 'ship it');
    await askAndAnswer(sender, ctx, '7108');
    await vi.advanceTimersByTimeAsync(SETTLE_MS);

    expect(posts).toHaveLength(2);
    expect(edits(posts[0].id).at(-1)).toBe('↓ The turn carries on below');
    await sender.cancelStreaming(ctx);
  });
});
