/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Writes that wait for a pause (plan v17 section 9: a state choice is written 400 ms after the last key, or on blur).
 * The shell flushes and awaits them before any action, dialog, view switch or close, so nothing acts on stale data.
 */
const waiting = new Map();

/** Run `write` after `delay` ms without another call for the same key; a newer call replaces the waiting one. */
export function deferWrite(key, write, delay = 400) {
  clearTimeout(waiting.get(key)?.timer);
  const entry = { write, timer: setTimeout(() => runWrite(key, entry), delay) };
  waiting.set(key, entry);
}

async function runWrite(key, entry) {
  if (waiting.get(key) !== entry) return;
  waiting.delete(key);
  clearTimeout(entry.timer);
  await entry.write();
}

/** Run one waiting write now (on blur), or all of them. Resolves when they are saved; the first failure is thrown. */
export async function flushWrites(key = null) {
  const entries = key === null ? [...waiting] : waiting.has(key) ? [[key, waiting.get(key)]] : [];
  const results = await Promise.allSettled(entries.map(([name, entry]) => runWrite(name, entry)));
  const failed = results.find(result => result.status === "rejected");
  if (failed) throw failed.reason;
}

export const writesWaiting = () => waiting.size;
