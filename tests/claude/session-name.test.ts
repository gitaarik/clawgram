import { describe, it, expect } from 'vitest';
import { isRenameCommand, renameCommand, renamedTo } from '../../src/claude/session-name.js';

describe('renamedTo', () => {
  it('reads the name off the reply to /rename', () => {
    expect(renamedTo('/rename billing fixes', 'Session renamed to: billing fixes')).toBe('billing fixes');
    // `/name` is the same command.
    expect(renamedTo('/name billing fixes', 'Session renamed to: billing fixes')).toBe('billing fixes');
  });

  it('reads the name Claude Code made up for a bare /rename', () => {
    expect(renamedTo('/rename', 'Session renamed to: clarify-probe-name-request')).toBe('clarify-probe-name-request');
  });

  it('leaves out the note Claude Code can add in brackets', () => {
    expect(renamedTo('/rename x', 'Session renamed to: x ("x" is held by another live session on this machine)')).toBe('x');
    expect(renamedTo('/rename x', 'Session is named: y (a newer rename landed first)')).toBe('y');
    // Brackets of the name's own stay.
    expect(renamedTo('/rename fix (again)', 'Session renamed to: fix (again)')).toBe('fix (again)');
  });

  it('is nothing for another command, or a rename that did not go through', () => {
    expect(renamedTo('/renamed x', 'Session renamed to: x')).toBeNull();
    expect(renamedTo('tell me about: Session renamed to: x', 'Session renamed to: x')).toBeNull();
    expect(renamedTo('/rename x', 'Could not rename the session')).toBeNull();
    expect(renamedTo('/rename x', '')).toBeNull();
  });
});

describe('renameCommand', () => {
  it('is /rename with the name on one line', () => {
    expect(renameCommand('billing fixes')).toBe('/rename billing fixes');
    expect(renameCommand('  billing\n\tfixes\x1b[A ')).toBe('/rename billing fixes [A');
  });

  it('is nothing for a name with nothing in it', () => {
    expect(renameCommand('')).toBeNull();
    expect(renameCommand(' \n ')).toBeNull();
  });

  it('keeps a long name to a length a thread can carry too', () => {
    expect(renameCommand('x'.repeat(300))).toBe(`/rename ${'x'.repeat(120)}`);
  });
});

describe('isRenameCommand', () => {
  it('knows the command by either name', () => {
    expect(isRenameCommand('/rename')).toBe(true);
    expect(isRenameCommand(' /name x')).toBe(true);
    expect(isRenameCommand('/names')).toBe(false);
    expect(isRenameCommand('rename this')).toBe(false);
  });
});
