/**
 * The messages that link to a branch's thread, so a branch whose thread was
 * deleted can be opened again from them.
 *
 * A branch into a new thread leaves messages behind in the thread it came
 * from, with a t.me link to the new one: the "Branched into" reply, the
 * message whose 🌱 Branch button was tapped (the button becomes the link), the
 * /spinoff confirmation, the "Asked in a branch" ack. Telegram opens those
 * links itself, so the bot never sees a tap on a dead one. What it can see is
 * the thread being let go (deleted-threads.ts): then each message that links
 * to it gets a 🌱 Reopen branch button in place of the link button, and that
 * button resumes the branch's conversation in a new thread (branch:reopen in
 * branch.handler.ts), after which it links to that thread instead.
 *
 * A thread deleted by hand is let go within a minute or so, by the sweep in
 * deleted-threads.ts; until then its links open nothing.
 */

import * as crypto from 'crypto';
import * as path from 'path';
import { z } from 'zod';
import type { Api } from 'grammy';
import type { InlineKeyboardButton } from 'grammy/types';
import { BOT_ID } from '../config.js';
import { sanitizeError } from '../utils/sanitize.js';
import { ensureStateDir, getStateDir, readJsonFile, writeJsonFile } from '../utils/json-store.js';

/** Plenty for the branches anyone still scrolls back to; the oldest go first. */
const MAX_LINKS = 500;

export const REOPEN_BUTTON_TEXT = '🌱 Reopen branch';

const buttonSchema = z.union([
  z.object({ text: z.string(), callback_data: z.string() }),
  z.object({ text: z.string(), url: z.string() }),
]);

const linkSchema = z.object({
  id: z.string(),
  chatId: z.number(),
  messageId: z.number(),
  /** The thread the message is in, where the branch came from. */
  originKey: z.string(),
  /** The branch's thread. */
  threadKey: z.string(),
  /** The message's buttons other than the one that opens the branch. */
  keep: z.array(z.array(buttonSchema)),
  /** Whether the branch's thread is gone, so the message offers to reopen it. */
  gone: z.boolean().optional(),
});

export type BranchLink = z.infer<typeof linkSchema>;
type KeyboardRows = InlineKeyboardButton[][];

const fileSchema = z.object({ links: z.array(linkSchema) });

function stateFile(): string {
  return path.join(getStateDir(), `branch-links-${BOT_ID}.json`);
}

let linksList: BranchLink[] | undefined;

function links(): BranchLink[] {
  linksList ??= readJsonFile(stateFile(), fileSchema, 'BranchLinks')?.links ?? [];
  return linksList;
}

function save(): void {
  ensureStateDir(getStateDir(), 'BranchLinks');
  writeJsonFile(stateFile(), { links: links() }, 'BranchLinks');
}

/** The buttons a message linking to a live branch shows: one that opens the thread, then its own. */
export function openKeyboard(keep: KeyboardRows, name: string, url: string): { inline_keyboard: KeyboardRows } {
  return { inline_keyboard: [[{ text: `Open ${name}`, url }], ...keep] };
}

function reopenKeyboard(link: BranchLink): { inline_keyboard: KeyboardRows } {
  return { inline_keyboard: [[{ text: REOPEN_BUTTON_TEXT, callback_data: `branch:reopen:${link.id}` }], ...link.keep] };
}

/** Note that a message links to a branch's thread. */
export function recordBranchLink(link: Omit<BranchLink, 'id' | 'gone'>): void {
  const all = links();
  all.push({ ...link, id: crypto.randomBytes(6).toString('base64url') });
  if (all.length > MAX_LINKS) all.splice(0, all.length - MAX_LINKS);
  save();
}

/** Whether a message already links to a branch, as a confirmation or a tapped message does. */
export function hasBranchLinkOn(chatId: number, messageId: number): boolean {
  return links().some((l) => l.chatId === chatId && l.messageId === messageId);
}

export function getBranchLink(id: string): BranchLink | undefined {
  return links().find((l) => l.id === id);
}

/** The branch threads some message still links to as open. */
export function linkedBranchThreads(): string[] {
  return links().filter((l) => !l.gone).map((l) => l.threadKey);
}

/**
 * The branch that was in `goneKey` is open again, in `threadKey`. Returns the
 * messages that linked to it, which all link to the new thread from now on.
 */
export function moveBranchLinks(goneKey: string, threadKey: string): BranchLink[] {
  const moved = links().filter((l) => l.threadKey === goneKey);
  for (const link of moved) {
    link.threadKey = threadKey;
    delete link.gone;
  }
  if (moved.length) save();
  return moved;
}

/**
 * The thread `sessionKey` is gone. Each message linking to it as a branch
 * offers to reopen it, and links that lived in it are dropped, since their
 * messages went with it.
 */
export async function onBranchThreadGone(api: Api, sessionKey: string): Promise<void> {
  const all = links();
  const before = all.length;
  const kept = all.filter((l) => l.originKey !== sessionKey);
  const toMark = kept.filter((l) => l.threadKey === sessionKey && !l.gone);
  if (kept.length === before && toMark.length === 0) return;
  linksList = kept;

  const unreachable = new Set<string>();
  for (const link of toMark) {
    link.gone = true;
    try {
      await api.editMessageReplyMarkup(link.chatId, link.messageId, { reply_markup: reopenKeyboard(link) });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Deleted, or too old to edit: nothing left to offer the button on.
      if (!/not modified/i.test(message)) {
        console.warn(`[BranchLinks] Could not offer to reopen ${sessionKey} on message ${link.messageId}:`, sanitizeError(err));
        unreachable.add(link.id);
      }
    }
  }
  if (unreachable.size) linksList = links().filter((l) => !unreachable.has(l.id));
  save();
  if (toMark.length) {
    console.log(`[BranchLinks] ${sessionKey} is gone; ${toMark.length - unreachable.size} message(s) now offer to reopen it`);
  }
}

/** Test seam: forget every link, on disk too. */
export function resetBranchLinksForTest(): void {
  linksList = [];
  save();
}
