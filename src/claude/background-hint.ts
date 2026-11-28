/**
 * Claude Code's "run in background" hint, read off the rendered screen.
 *
 * While a shell command or subagent has been running in the foreground for a
 * couple of seconds, Claude Code draws a line under it that names the key
 * which moves it to the background:
 *
 *     ● Bash(npm test)
 *       ⎿  tick 5
 *          … +3 lines (7s)
 *          (ctrl+b to run in background)
 *
 * The turn then carries on without waiting for the command, and the command
 * reports back when it ends, the way one started with run_in_background does.
 * In a terminal that is Ctrl+B; a chat has no such key, so the bot presses it
 * for whoever sends /ctrlb.
 *
 * The hint is the whole test for whether the key does anything. Without a
 * foreground task the same key moves the cursor in the input box, so the bot
 * presses it only while the hint is on screen, and presses the key the hint
 * names: `task:background` can be rebound in keybindings.json.
 *
 * A line that ends in "to background" without the "run in" is a different
 * offer on the same key, to send the whole session to the background and free
 * the terminal. That one is left alone: the bot's pty is the terminal.
 *
 * Only the rows on screen are read. The hint is drawn in the live block at the
 * bottom and redrawn in place, so a copy in scrollback would be a line of the
 * conversation that happens to read the same.
 */

import type headless from '@xterm/headless';

/** A key as Claude Code spells one: `ctrl+b`, `alt+shift+b`. */
const KEY = '[a-z0-9]+(?:\\+[a-z0-9]+)+';

/**
 * The hint, in the three places Claude Code draws it: in brackets of its own
 * under a running command, among other hints joined by ` · `, and alone on a
 * row under the spinner. Group 1 is the key, or the keys of a chord.
 *
 * A row of its own has to start with the key, or any indented sentence that
 * ends in these words would pass for one.
 */
const HINT_RE = new RegExp(
  `(?:\\(|· |^\\s+)(${KEY}(?: ${KEY})*)(?: \\(twice\\))? to run in background(?=\\)| ·|\\s*$)`,
  'u',
);

/** `ctrl+b`, the one kind of key the bot presses here. */
const CTRL_KEY_RE = /^ctrl\+([a-z])$/u;

/**
 * The key the hint in `rows` names, or null when no hint is among them.
 *
 * Inside tmux, Claude Code names the key twice (`ctrl+b ctrl+b (twice)`, or
 * just `ctrl+b ctrl+b`): tmux takes the first press as its own prefix. The
 * binding is still the one key, and the bot's pty has no tmux in front of it
 * even when the bot itself was started from one, so a key named twice over is
 * pressed once.
 */
export function findBackgroundHint(rows: readonly string[]): string | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const m = HINT_RE.exec(rows[i]);
    if (!m) continue;
    const keys = m[1].split(' ');
    return keys.length === 2 && keys[0] === keys[1] ? keys[0] : keys.join(' ');
  }
  return null;
}

/**
 * What to write to the pty for a key as the hint spells it: `ctrl+b`, or a
 * chord of such keys (`ctrl+x ctrl+b`). Null for anything else, which the bot
 * doesn't guess at.
 */
export function backgroundKeystroke(key: string): string | null {
  let out = '';
  for (const part of key.split(' ')) {
    const m = CTRL_KEY_RE.exec(part);
    if (!m) return null;
    out += String.fromCharCode(m[1].charCodeAt(0) - 96);
  }
  return out || null;
}

/** The rows on screen now, top to bottom. */
function screenRows(xterm: headless.Terminal): string[] {
  const buf = xterm.buffer.active;
  const rows: string[] = [];
  for (let i = Math.max(0, buf.length - xterm.rows); i < buf.length; i++) {
    rows.push(buf.getLine(i)?.translateToString(true) ?? '');
  }
  return rows;
}

/** The key Claude Code offers right now for moving the running task to the background, or null. */
export function scrapeBackgroundHint(xterm: headless.Terminal): string | null {
  return findBackgroundHint(screenRows(xterm));
}
