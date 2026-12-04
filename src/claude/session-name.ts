/**
 * A chat's topic and its Claude Code session's name, kept as one.
 *
 * Claude Code names a session with `/rename`: the name is drawn into the input
 * box's border, and is what `claude --resume` and the bot's `/resume` list it
 * under. The bot's `/topic` names the same conversation for Telegram, in the
 * status line and as the thread's name. Each used to leave the other as it
 * was, so a session renamed from the chat kept its old thread name, and a
 * topic set there was nowhere to be found in a terminal.
 *
 * Both are now typed once: `/rename <name>` sets the topic to what Claude Code
 * says it named the session, and `/topic <name>` types `/rename <name>` at
 * Claude Code. Only those two commands do. A topic the bot or the agent sets
 * on its own follows every message, and a session renamed that often would
 * have no name.
 *
 * Measured against Claude Code 2.1.332.
 */

/** `/rename`, or `/name`, which Claude Code takes for the same command. */
const RENAME_COMMAND = /^\/(?:rename|name)(?:\s|$)/;

/**
 * What Claude Code answers a rename with. The name is everything after the
 * colon, less the two notes it can add in brackets: the name is another live
 * session's as well, or a newer rename got there first.
 */
const RENAMED = /^Session (?:renamed to|is named): (.+?)(?: \((?:".*" is held by another live session on this machine|a newer rename landed first)\))?$/m;

/** Telegram's limit on a thread's name is 128; a session's name has none, and needs one here. */
const MAX_NAME_LENGTH = 120;

/**
 * The name `command` gave the session, read off Claude Code's reply to it, or
 * null when it wasn't a rename or didn't go through. A bare `/rename` has
 * Claude Code make the name up, so the reply is the only place to read it.
 */
export function renamedTo(command: string, reply: string): string | null {
  if (!RENAME_COMMAND.test(command.trim())) return null;
  return RENAMED.exec(reply)?.[1].trim() || null;
}

/** True when `command` renames the session. */
export function isRenameCommand(command: string): boolean {
  return RENAME_COMMAND.test(command.trim());
}

/**
 * `/rename <name>` as it is typed at Claude Code, or null for a name with
 * nothing in it. One line, with no character a terminal would act on.
 */
export function renameCommand(name: string): string | null {
  const clean = name.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH).trim();
  return clean ? `/rename ${clean}` : null;
}
