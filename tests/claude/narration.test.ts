/**
 * Narration blocks: thinking blocks a terminal draws as Claude's text.
 *
 * The signatures here are built, not copied from a session: only the header
 * Claude Code reads is real in shape, the rest is filler.
 */
import { describe, it, expect } from 'vitest';
import { narrationText, thinkingKind } from '../../src/claude/narration.js';
import { extractText, lastAssistantTurnText, turnRecordIn } from '../../src/claude/session-jsonl.js';

/** A length-delimited protobuf field. Lengths under 128 only, bar the outer one. */
function field(no: number, body: number[]): number[] {
  const length = body.length < 128 ? [body.length] : [(body.length & 0x7f) | 0x80, body.length >> 7];
  return [(no << 3) | 2, ...length, ...body];
}

/** A signature shaped as the API's: field 1 a varint, field 2 a message whose field 1 carries the kind in its field 8. */
function signature(kind: string, fillerBytes = 600): string {
  const header = [0x08, 0x14, 0x18, 0x02, 0x38, 0x01, ...field(8, [...Buffer.from(kind)])];
  const filler = Array.from({ length: fillerBytes }, (_, i) => (i * 37 + 11) & 0xff);
  const outer = [...field(1, header), ...field(2, filler.slice(0, 12)), ...field(3, filler.slice(0, 100))];
  return Buffer.from([0x08, 0x04, ...field(2, outer), ...filler]).toString('base64');
}

const narration = (text: string) => ({ type: 'thinking', thinking: text, signature: signature('narration') });
const reasoning = (text: string) => ({ type: 'thinking', thinking: text, signature: signature('thinking') });

describe('thinkingKind', () => {
  it('reads the kind out of the signature header', () => {
    expect(thinkingKind(signature('narration'))).toBe('narration');
    expect(thinkingKind(signature('thinking'))).toBe('thinking');
  });

  it('reads it from a signature many times longer than the part it decodes', () => {
    expect(thinkingKind(signature('narration', 20_000))).toBe('narration');
  });

  it.each([
    ['empty', ''],
    ['a placeholder timestamp', '1764930000000'],
    ['not base64', '!!!! not a signature !!!!'],
    ['base64 of something else', Buffer.from('plain words, no protobuf here').toString('base64')],
  ])('is undefined for %s', (_name, sig) => {
    expect(thinkingKind(sig)).not.toBe('narration');
  });
});

describe('narrationText', () => {
  it('is the trimmed text of a narration block', () => {
    expect(narrationText(narration("I'm checking the shared-name commands next.\n\n")))
      .toBe("I'm checking the shared-name commands next.");
  });

  it('is undefined for reasoning, for an empty narration block and for other blocks', () => {
    expect(narrationText(reasoning('weighing the options'))).toBeUndefined();
    expect(narrationText(narration('  \n'))).toBeUndefined();
    expect(narrationText({ type: 'text', text: 'hello' })).toBeUndefined();
    expect(narrationText({ type: 'thinking', thinking: 'no signature' })).toBeUndefined();
    expect(narrationText(null)).toBeUndefined();
  });
});

describe('narration in the session log', () => {
  const record = (type: string, content: unknown[]) => JSON.stringify({
    type, uuid: `${type}-${Math.random()}`, promptSource: 'typed', origin: { kind: 'human' },
    message: { role: type, content },
  });

  it('counts as text, in the order the blocks came', () => {
    expect(extractText([
      narration('First the audit.') as never,
      { type: 'tool_use' } as never,
      { type: 'text', text: 'Then the answer.' },
    ])).toBe('First the audit.\n\nThen the answer.');
  });

  it('leaves reasoning out, as before', () => {
    expect(extractText([reasoning('private') as never, { type: 'text', text: 'public' }])).toBe('public');
  });

  it('makes a record of narration alone one of the turn\'s text records', () => {
    expect(turnRecordIn(record('assistant', [narration('Reading the relay code now.')])))
      .toEqual({ kind: 'text', text: 'Reading the relay code now.' });
    expect(turnRecordIn(record('assistant', [reasoning('hm')]))).toBeUndefined();
  });

  it('is part of the turn\'s reply: the words above a plan are not lost', () => {
    const log = [
      record('user', [{ type: 'text', text: 'plan the change' }]),
      record('assistant', [narration('Here is how the three rounds work.')]),
      record('assistant', [{ type: 'tool_use' }]),
      record('assistant', [{ type: 'text', text: 'The plan is approved.' }]),
    ].join('\n');
    expect(lastAssistantTurnText(log)).toBe('Here is how the three rounds work.\n\nThe plan is approved.');
  });
});
