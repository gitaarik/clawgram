import { describe, it, expect } from 'vitest';
import {
  buildCommandMenu,
  buildCommandSearchMessage,
  buildUnknownCommandMessage,
  editDistance,
  findCommandFix,
  searchCommands,
  suggestCommands,
  type CommandMenuEntry,
} from '../../src/bot/command-catalog.js';

const menu: CommandMenuEntry[] = [
  { command: 'info', description: '📊 Show current session info' },
  { command: 'tasks', description: '🔄 List active background tasks' },
  { command: 'shells', description: '🔍 List & kill background shells' },
  { command: 'loop', description: '🔁 Run a prompt now and again on an interval (5m, every 1h, daily 9am)' },
  { command: 'loops', description: '🔁 List your loops, with a button to stop each' },
  { command: 'users', description: '👥 Show who can use this bot' },
  { command: 'mode', description: '🔐 How much Claude asks before acting' },
  { command: 'model', description: '🤖 Switch AI model' },
  { command: 'terminal', description: '💻 Continue this session in a terminal' },
  { command: 'topic', description: '💬 Set the conversation topic' },
  { command: 'commands', description: '📜 List all commands' },
];
const names = [...menu.map((e) => e.command), 'cost'];

describe('editDistance', () => {
  it('counts insertions, deletions, substitutions and swaps as one each', () => {
    expect(editDistance('tasks', 'tasks')).toBe(0);
    expect(editDistance('task', 'tasks')).toBe(1);
    expect(editDistance('satus', 'status')).toBe(1);
    expect(editDistance('stauts', 'status')).toBe(1);
    expect(editDistance('comand', 'commands')).toBe(2);
  });
});

describe('suggestCommands', () => {
  it('completes a prefix, shortest completion first', () => {
    expect(suggestCommands('loo', names, menu).map((e) => e.command)).toEqual(['loop', 'loops']);
  });

  it('finds a command within a typo', () => {
    expect(suggestCommands('inof', names, menu)[0].command).toBe('info');
    expect(suggestCommands('shel', names, menu)[0].command).toBe('shells');
    expect(suggestCommands('comand', names, menu)[0].command).toBe('commands');
  });

  it('allows one edit on a short token and two on a longer one', () => {
    expect(suggestCommands('mod', names, menu).map((e) => e.command)).toEqual(['mode', 'model']);
    expect(suggestCommands('mdl', names, menu)).toEqual([]);
    expect(suggestCommands('termnial', names, menu)[0].command).toBe('terminal');
  });

  it('needs three letters before a prefix counts', () => {
    expect(suggestCommands('t', names, menu)).toEqual([]);
    expect(suggestCommands('te', names, menu)).toEqual([]);
    expect(suggestCommands('ter', names, menu).map((e) => e.command)).toEqual(['terminal']);
  });

  it('puts a case variant of the real name first', () => {
    expect(suggestCommands('Tasks', names, menu)[0].command).toBe('tasks');
  });

  it('includes a registered alias missing from the menu, without a description', () => {
    expect(suggestCommands('cos', names, menu)).toEqual([{ command: 'cost', description: '' }]);
  });

  it('caps the list', () => {
    expect(suggestCommands('s', names, menu, 2).length).toBeLessThanOrEqual(2);
    expect(suggestCommands('loo', names, menu, 1).map((e) => e.command)).toEqual(['loop']);
  });

  it('never suggests a name from before the renaming, though the bot still answers to it', () => {
    const withOld = [...names, 'status', 'schedule', 'schedules', 'rebuildbot', 'cron'];
    expect(suggestCommands('statu', withOld, menu)).toEqual([]);
    expect(suggestCommands('sched', withOld, menu)).toEqual([]);
    expect(suggestCommands('rebuildbo', withOld, menu)).toEqual([]);
    expect(suggestCommands('cro', withOld, menu)).toEqual([]);
  });
});

describe('searchCommands', () => {
  it('matches a word in the description', () => {
    expect(searchCommands('kill', menu).map((e) => e.command)).toEqual(['shells']);
  });

  it('ranks a name match above a description match', () => {
    expect(searchCommands('background', [...menu, { command: 'background', description: 'x' }]).map((e) => e.command)).toEqual(['background', 'shells', 'tasks']);
  });

  it('requires every word', () => {
    expect(searchCommands('list background', menu).map((e) => e.command)).toEqual(['shells', 'tasks']);
    expect(searchCommands('active background', menu).map((e) => e.command)).toEqual(['tasks']);
    expect(searchCommands('active nonsense', menu)).toEqual([]);
  });

  it('tolerates a typo in a long enough word, in the name or the description', () => {
    expect(searchCommands('intervl', menu).map((e) => e.command)).toEqual(['loop']);
    expect(searchCommands('terminl', menu).map((e) => e.command)).toEqual(['terminal']);
  });

  it('ignores a leading slash and emoji', () => {
    expect(searchCommands('/model', menu).map((e) => e.command)).toEqual(['model']);
    expect(searchCommands('🔔', menu)).toEqual([]);
  });
});

describe('findCommandFix', () => {
  const opts = { botNames: names, forwarded: ['compact'], entries: menu };

  it('ignores plain text and paths', () => {
    expect(findCommandFix('hello', opts)).toBeNull();
    expect(findCommandFix('/tmp/foo.txt', opts)).toBeNull();
  });

  it('ignores a registered command and one that forwards to the agent', () => {
    expect(findCommandFix('/tasks', opts)).toBeNull();
    expect(findCommandFix('/compact keep the plan', opts)).toBeNull();
  });

  it('ignores a name nothing comes close to', () => {
    expect(findCommandFix('/code-review', opts)).toBeNull();
    expect(findCommandFix('/init', opts)).toBeNull();
  });

  it('keeps the arguments as typed', () => {
    const fix = findCommandFix('/loo every 1h  check the builds', opts);
    expect(fix?.token).toBe('loo');
    expect(fix?.args).toBe('every 1h  check the builds');
    expect(fix?.suggestions.map((e) => e.command)).toEqual(['loop', 'loops']);
  });
});

describe('messages', () => {
  it('lists the suggestions as tappable commands', () => {
    const msg = buildUnknownCommandMessage('shel', suggestCommands('shel', names, menu));
    expect(msg.text).toContain("/shel isn't a command of the bot's, and Claude Code didn't list one");
    expect(msg.text).toContain('/shells — 🔍 List & kill background shells');
  });

  it('says when a search finds nothing', () => {
    expect(buildCommandSearchMessage('zzz', []).text).toContain('No command matches zzz');
    expect(buildCommandSearchMessage('kill', searchCommands('kill', menu)).text).toContain('/shells');
  });
});

describe('buildCommandMenu', () => {
  it('has a description for every command and no duplicates', () => {
    const list = buildCommandMenu();
    expect(list.length).toBeGreaterThan(30);
    expect(new Set(list.map((e) => e.command)).size).toBe(list.length);
    for (const e of list) expect(e.description.length).toBeGreaterThan(0);
  });

  it('leaves /teleport to Claude Code: the hand-off to a terminal is /terminal', () => {
    const list = buildCommandMenu();
    const names = list.map((e) => e.command);
    expect(names).toContain('terminal');
    // Claude Code has a /teleport of its own (alias /tp), and a bot command of
    // the same name wins over it. Nor may either read as a typo of a bot
    // command: the headless command list leaves them out, so a "did you mean"
    // would be answered in their place.
    expect(names).not.toContain('teleport');
    const opts = { botNames: names, forwarded: [], entries: list };
    expect(findCommandFix('/teleport', opts)).toBeNull();
    expect(findCommandFix('/tp', opts)).toBeNull();
  });
});
