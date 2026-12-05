import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Context } from 'grammy';
import { asksToApprovePlan, planFileOn, readPlan, showPlan, type PlanShown } from '../../src/claude/plan-text.js';
import { relayModal, type ModalPty } from '../../src/claude/modal-relay.js';
import { parseModal } from '../../src/claude/tui-modal.js';
import { resolvePendingQuestion } from '../../src/claude/ask-user.js';
import { _resetTypedAnswersForTests } from '../../src/claude/typed-answer.js';

const SEP = '─'.repeat(120);
const FENCE = '╌'.repeat(120);

/** The whole approval screen off a live 2.1.332 pty, with `footer` as its last lines. */
function planScreen(...footer: string[]): string {
  return [
    '● Updated plan',
    '  ⎿  /plan to preview',
    '',
    SEP,
    ' Ready to code?',
    '',
    " Here is Claude's plan:",
    FENCE,
    ' Plan: create hello.txt',
    '',
    ' 1. Create hello.txt, as described in docs/decoy.md',
    ' 2. Verify the file exists and its contents are hi.',
    FENCE,
    '',
    SEP,
    ' Claude has written up a plan and is ready to execute. Would you like to proceed?',
    '',
    ' ❯ 1. Yes, and switch to BYPASS PERMISSIONS (no further prompts) for this session',
    '   2. Yes, manually approve edits',
    '   3. Tell Claude what to change',
    '      shift+tab to approve with this feedback',
    '',
    ...footer,
  ].join('\n');
}

const BASH_DIALOG = [
  SEP,
  ' Bash command',
  '',
  '   echo "Claude has written up a plan and is ready to execute. Would you like to proceed?" > notes.md',
  '   Print a line',
  '',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  '   2. No',
  '',
  ' Esc to cancel · Tab to amend',
].join('\n');

describe('planFileOn', () => {
  it('reads the file the dialog names', () => {
    expect(planFileOn(planScreen(' ctrl+g to edit in Vim · ~/.claude/plans/create-hello-file.md')))
      .toBe('~/.claude/plans/create-hello-file.md');
  });

  it('reads a name that wrapped onto a line of its own', () => {
    const screen = planScreen(
      ' ctrl+g to edit in Nvim ·',
      ' ~/.claude/plans/a-rather-long-name-for-a-plan-that-does-not-fit-on-the-line-with-the-hint-before-it.md',
    );
    expect(planFileOn(screen))
      .toBe('~/.claude/plans/a-rather-long-name-for-a-plan-that-does-not-fit-on-the-line-with-the-hint-before-it.md');
  });

  it('puts a name back together that was cut at the edge of the screen', () => {
    const name = `${'a-very-long-slug-'.repeat(7)}of-3b25d1f8-1a8f-4035-bdef-0bdb16eaf38e.md`;
    const whole = `~/.claude/plans/${name}`;
    // On a line of its own, then cut at 119 columns.
    expect(planFileOn(planScreen(' ctrl+g to edit in Vim ·', ` ${whole.slice(0, 119)}`, ` ${whole.slice(119)}`))).toBe(whole);
    // Started on the hint's line and cut there.
    const first = ' ctrl+g to edit in Vim · ';
    const room = 120 - first.length;
    expect(planFileOn(planScreen(`${first}${whole.slice(0, room)}`, ` ${whole.slice(room)}`))).toBe(whole);
  });

  it('takes a path inside the project as it stands', () => {
    expect(planFileOn(planScreen(' ctrl+g to edit in Vim · plans/p.md'))).toBe('plans/p.md');
    expect(planFileOn(planScreen(' ctrl+g to edit in Vim ·', ' plans/p.md'))).toBe('plans/p.md');
  });

  it("never takes a path from the plan's own text", () => {
    expect(planFileOn(planScreen(' Esc to cancel'))).toBeNull();
  });

  it('is null for any other dialog', () => {
    expect(planFileOn(BASH_DIALOG)).toBeNull();
  });
});

describe('asksToApprovePlan', () => {
  it('knows the plan dialog from a prompt that quotes it', () => {
    expect(asksToApprovePlan(parseModal(planScreen(' ctrl+g to edit in Vim · ~/.claude/plans/p.md'))!)).toBe(true);
    expect(asksToApprovePlan(parseModal(BASH_DIALOG)!)).toBe(false);
  });
});

describe('with a project on disk', () => {
  let root: string;
  let cwd: string;
  let home: string;
  const realHome = process.env.HOME;
  const realConfigDir = process.env.CLAUDE_CONFIG_DIR;

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'plan-text-')));
    cwd = path.join(root, 'project');
    home = path.join(root, 'home');
    fs.mkdirSync(path.join(cwd, 'plans'), { recursive: true });
    fs.mkdirSync(path.join(home, '.claude', 'plans'), { recursive: true });
    process.env.HOME = home;
    delete process.env.CLAUDE_CONFIG_DIR;
  });

  afterEach(() => {
    process.env.HOME = realHome;
    if (realConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = realConfigDir;
    fs.rmSync(root, { recursive: true, force: true });
    _resetTypedAnswersForTests();
    vi.restoreAllMocks();
  });

  describe('readPlan', () => {
    it("reads a plan from Claude Code's plans folder, as the dialog writes it", async () => {
      fs.writeFileSync(path.join(home, '.claude', 'plans', 'p.md'), '# Plan\n\n1. Do it.\n');
      expect(await readPlan('~/.claude/plans/p.md', cwd)).toBe('# Plan\n\n1. Do it.');
    });

    it('reads one kept in the project, by a relative or a full path', async () => {
      fs.writeFileSync(path.join(cwd, 'plans', 'p.md'), 'In the project.');
      expect(await readPlan('plans/p.md', cwd)).toBe('In the project.');
      expect(await readPlan(path.join(cwd, 'plans', 'p.md'), cwd)).toBe('In the project.');
    });

    it('reads nothing outside those two places', async () => {
      fs.writeFileSync(path.join(root, 'elsewhere.md'), 'Not a plan.');
      fs.writeFileSync(path.join(home, 'notes.md'), 'Not a plan either.');
      expect(await readPlan(path.join(root, 'elsewhere.md'), cwd)).toBeNull();
      expect(await readPlan('../elsewhere.md', cwd)).toBeNull();
      expect(await readPlan('~/notes.md', cwd)).toBeNull();
    });

    it('does not follow a link out of them', async () => {
      fs.writeFileSync(path.join(root, 'elsewhere.md'), 'Not a plan.');
      fs.symlinkSync(path.join(root, 'elsewhere.md'), path.join(cwd, 'plans', 'link.md'));
      expect(await readPlan('plans/link.md', cwd)).toBeNull();
    });

    it('is null for a file that is missing, empty or far too large', async () => {
      fs.writeFileSync(path.join(cwd, 'plans', 'empty.md'), ' \n');
      fs.writeFileSync(path.join(cwd, 'plans', 'huge.md'), 'x'.repeat(1024 * 1024 + 1));
      expect(await readPlan('plans/missing.md', cwd)).toBeNull();
      expect(await readPlan('plans/empty.md', cwd)).toBeNull();
      expect(await readPlan('plans/huge.md', cwd)).toBeNull();
      expect(await readPlan('plans', cwd)).toBeNull();
    });
  });

  interface Sent { text: string; buttons?: string[]; callbacks?: string[]; thread?: number }

  function fakeCtx({ failFirst = false } = {}): {
    ctx: Context; sent: Sent[]; documents: { name: string; body: string; caption?: string }[];
  } {
    const sent: Sent[] = [];
    const documents: { name: string; body: string; caption?: string }[] = [];
    let failing = failFirst;
    const ctx = {
      chat: { id: 42 },
      api: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        sendMessage: vi.fn(async (chat: number, text: string, opts?: any) => {
          if (failing) { failing = false; throw new Error('network down'); }
          const rows: { text: string; callback_data: string }[][] | undefined = opts?.reply_markup?.inline_keyboard;
          sent.push({
            text,
            buttons: rows?.flat().map((b) => b.text),
            callbacks: rows?.flat().map((b) => b.callback_data),
            thread: opts?.message_thread_id,
          });
          return { message_id: sent.length, chat: { id: chat } };
        }),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        sendDocument: vi.fn(async (_chat: number, file: any, opts?: any) => {
          documents.push({ name: file.filename, body: Buffer.from(file.fileData).toString('utf8'), caption: opts?.caption });
          return { message_id: 1 };
        }),
        editMessageText: vi.fn(async () => true),
        editMessageReplyMarkup: vi.fn(async () => true),
      },
    } as unknown as Context;
    return { ctx, sent, documents };
  }

  const screen = (): string => planScreen(' ctrl+g to edit in Vim · plans/p.md');

  describe('showPlan', () => {
    it('posts the plan, formatted, in the thread the dialog is in', async () => {
      fs.writeFileSync(path.join(cwd, 'plans', 'p.md'), '# Rename the flag\n\n1. Change **one** line.\n');
      const { ctx, sent } = fakeCtx();

      await showPlan(ctx, '42:7', cwd, screen());

      expect(sent).toHaveLength(1);
      expect(sent[0].text).toContain("📋 Claude's plan");
      expect(sent[0].text).toContain('Rename the flag');
      expect(sent[0].text).toContain('Change one line.');
      expect(sent[0].thread).toBe(7);
    });

    it('posts one plan once, and a changed one again', async () => {
      const file = path.join(cwd, 'plans', 'p.md');
      fs.writeFileSync(file, 'First draft.');
      const { ctx, sent } = fakeCtx();
      const shown: PlanShown = {};

      await showPlan(ctx, '42', cwd, screen(), shown);
      await showPlan(ctx, '42', cwd, screen(), shown);
      expect(sent).toHaveLength(1);

      fs.writeFileSync(file, 'Second draft.');
      await showPlan(ctx, '42', cwd, screen(), shown);
      expect(sent.map((m) => m.text)).toEqual([
        expect.stringContaining('First draft.'), expect.stringContaining('Second draft.'),
      ]);
    });

    it("says so when the plan can't be read, once", async () => {
      const { ctx, sent } = fakeCtx();
      const shown: PlanShown = {};

      await showPlan(ctx, '42', cwd, screen(), shown);
      await showPlan(ctx, '42', cwd, screen(), shown);

      expect(sent).toHaveLength(1);
      expect(sent[0].text).toContain("I couldn't read Claude's plan (plans/p.md)");
    });

    it('sends a very long plan as its file', async () => {
      const plan = `# Long\n\n${'A step that takes a line.\n'.repeat(1000)}`.trim();
      fs.writeFileSync(path.join(cwd, 'plans', 'p.md'), plan);
      const { ctx, sent, documents } = fakeCtx();

      await showPlan(ctx, '42', cwd, screen());

      expect(sent).toHaveLength(0);
      expect(documents).toEqual([{ name: 'p.md', body: plan, caption: expect.stringContaining('too long') }]);
    });

    it('does not throw when the plan fails to send, and tries again next time', async () => {
      fs.writeFileSync(path.join(cwd, 'plans', 'p.md'), 'The plan.');
      const { ctx, sent } = fakeCtx({ failFirst: true });
      const shown: PlanShown = {};
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});

      await showPlan(ctx, '42', cwd, screen(), shown);
      expect(sent).toHaveLength(0);
      await showPlan(ctx, '42', cwd, screen(), shown);
      expect(sent).toHaveLength(1);
    });
  });

  describe('the relay', () => {
    const pty = (text: string): ModalPty => ({ write: () => {}, screen: () => text });

    /** Tap "Leave it alone" on the dialog once it is out, so the relay returns. */
    async function leaveAlone(sent: Sent[], n: number): Promise<void> {
      await vi.waitFor(() => expect(sent).toHaveLength(n), { timeout: 3000 });
      const dialog = sent[n - 1];
      const [, id, index] = dialog.callbacks![dialog.buttons!.indexOf('✋ Leave it alone')].split(':');
      resolvePendingQuestion(id, Number(index));
    }

    it('puts the plan in the chat ahead of the buttons that approve it', async () => {
      fs.writeFileSync(path.join(cwd, 'plans', 'p.md'), '1. Create hello.txt\n2. Check it.\n');
      const { ctx, sent } = fakeCtx();

      const pending = relayModal(pty(screen()), '42', ctx, cwd, 'mid-turn');
      await leaveAlone(sent, 2);
      await pending;

      expect(sent[0].text).toContain('Create hello.txt');
      expect(sent[0].buttons).toBeUndefined();
      expect(sent[1].text).toContain('Would you like to proceed?');
      expect(sent[1].buttons).toContain('2. Yes, manually approve edits');
    });

    it('posts what Claude wrote before the plan, then the plan, then the buttons', async () => {
      fs.writeFileSync(path.join(cwd, 'plans', 'p.md'), '1. Create hello.txt\n2. Check it.\n');
      const { ctx, sent } = fakeCtx();
      const before: number[] = [];

      const pending = relayModal(pty(screen()), '42', ctx, cwd, 'mid-turn', undefined, {
        beforePost: async () => { before.push(sent.length); },
      });
      await leaveAlone(sent, 2);
      await pending;

      // The hook that posts the turn's prose ran with nothing of the plan out yet.
      expect(before).toEqual([0]);
      expect(sent[0].text).toContain('Create hello.txt');
    });

    it('still sends the dialog when the plan could not be sent', async () => {
      fs.writeFileSync(path.join(cwd, 'plans', 'p.md'), 'The plan.');
      const { ctx, sent } = fakeCtx({ failFirst: true });
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});

      const pending = relayModal(pty(screen()), '42', ctx, cwd, 'mid-turn');
      await leaveAlone(sent, 1);
      await pending;

      expect(sent[0].buttons).toContain('2. Yes, manually approve edits');
    });

    it('posts nothing extra for a dialog that is not a plan', async () => {
      const { ctx, sent } = fakeCtx();

      const pending = relayModal(pty(BASH_DIALOG), '42', ctx, cwd, 'mid-turn');
      await leaveAlone(sent, 1);
      await pending;

      expect(sent).toHaveLength(1);
    });
  });
});
