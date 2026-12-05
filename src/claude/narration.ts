/**
 * Narration: the short updates Claude Code shows in place of what the model
 * wrote before a tool call.
 *
 * Newer models can have the words ahead of a tool call arrive as a `thinking`
 * block and not as a `text` block. The block holds a summary of them ("I'm
 * checking the shared-name commands next."), and its signature says what it
 * is. A terminal draws such a block as it draws the model's text, with the
 * same `●` (measured against the 2.1.332 binary: the message renderer sends a
 * thinking block that passes this test to the component that draws assistant
 * text, and hides every other thinking block unless the transcript is open).
 * The session log keeps it as a thinking block, so a reader that takes `text`
 * blocks only never sees it, and the chat then misses what a terminal shows:
 * the intro above a plan, every line of progress in a long turn.
 *
 * The test is Claude Code's own. The signature is base64 over protobuf, and
 * the kind of block sits in field 8 of the message in field 1 of the message
 * in field 2: `narration` here, `thinking` on the model's reasoning. Nothing
 * else in the record says it reliably: `staysIfReplyIsCut` is on these records
 * only while a feature flag is, and `thinkingDisplay` is on every thinking
 * record alike.
 */

/** As much of the signature as holds its header, in base64 characters (a multiple of four). */
const HEADER_CHARS = 128;
const NARRATION = 'narration';

const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_BYTES = 2;
const WIRE_FIXED32 = 5;

/** Read a varint at `at`: its value and the offset after it, or undefined when it runs off the end. */
function varint(bytes: Uint8Array, at: number): { value: number; next: number } | undefined {
  let value = 0;
  let shift = 0;
  for (let i = at; i < bytes.length && shift < 35; i++, shift += 7) {
    value += (bytes[i] & 0x7f) * 2 ** shift;
    if ((bytes[i] & 0x80) === 0) return { value, next: i + 1 };
  }
  return undefined;
}

/**
 * The bytes of the first length-delimited `field` in a protobuf message, or
 * undefined when it has none or cannot be read. A field cut short by the end
 * of `bytes` comes back as far as it goes: only the head of a signature is
 * decoded, and the outer fields run past it.
 */
function bytesField(bytes: Uint8Array, field: number): Uint8Array | undefined {
  let at = 0;
  while (at < bytes.length) {
    const tag = varint(bytes, at);
    if (!tag) return undefined;
    at = tag.next;
    const wire = tag.value & 7;
    if (wire === WIRE_VARINT) {
      const skipped = varint(bytes, at);
      if (!skipped) return undefined;
      at = skipped.next;
    } else if (wire === WIRE_FIXED64) {
      at += 8;
    } else if (wire === WIRE_FIXED32) {
      at += 4;
    } else if (wire === WIRE_BYTES) {
      const length = varint(bytes, at);
      if (!length) return undefined;
      const end = length.next + length.value;
      if (tag.value >>> 3 === field) return bytes.subarray(length.next, Math.min(end, bytes.length));
      at = end;
    } else {
      return undefined;
    }
  }
  return undefined;
}

/** What kind of block a thinking block's signature says it is (`thinking`, `narration`), or undefined when it doesn't say. */
export function thinkingKind(signature: string): string | undefined {
  let bytes: Uint8Array;
  try { bytes = Buffer.from(signature.slice(0, HEADER_CHARS), 'base64'); }
  catch { return undefined; }
  const outer = bytesField(bytes, 2);
  const header = outer && bytesField(outer, 1);
  const kind = header && bytesField(header, 8);
  return kind ? Buffer.from(kind).toString('utf-8') : undefined;
}

/**
 * The text of a narration block, or undefined for any other block, an empty
 * one included (Claude Code draws nothing for those either).
 */
export function narrationText(block: unknown): string | undefined {
  if (!block || typeof block !== 'object') return undefined;
  const { type, thinking, signature } = block as { type?: unknown; thinking?: unknown; signature?: unknown };
  if (type !== 'thinking' || typeof thinking !== 'string' || typeof signature !== 'string') return undefined;
  const text = thinking.trim();
  if (!text || thinkingKind(signature) !== NARRATION) return undefined;
  return text;
}
