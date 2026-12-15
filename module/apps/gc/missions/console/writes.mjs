/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Writes that wait for a pause (plan v17 section 9: a state choice is written 400 ms after the last key, or on blur).
 * The shell flushes and awaits them before any action, dialog, view switch or close, so nothing acts on stale data.
 */
const waiting = new Map(),
  running = new Set();

/** Run `write` after `delay` ms without another call for the same key; a newer call replaces the waiting one. */
export function deferWrite(key, write, delay = 400) {
  clearTimeout(waiting.get(key)?.timer);
  // A write the timer starts has nobody to catch its failure; a flush that joins it still gets the reason.
  const entry = { write, timer: setTimeout(() => runWrite(key, entry).catch(() => null), delay) };
  waiting.set(key, entry);
}

/** Start a waiting write. It stays known until it settles, so a flush waits for a save already on its way. */
function runWrite(key, entry) {
  if (waiting.get(key) !== entry) return Promise.resolve();
  waiting.delete(key);
  clearTimeout(entry.timer);
  const saving = Promise.resolve()
    .then(() => entry.write())
    .finally(() => running.delete(job));
  const job = { key, saving };
  running.add(job);
  return saving;
}

/**
 * Run one waiting write now (on blur), or all of them, and wait for those already being saved too. Resolves when
 * they are saved; the first failure is thrown.
 */
export async function flushWrites(key = null) {
  const entries = key === null ? [...waiting] : waiting.has(key) ? [[key, waiting.get(key)]] : [];
  const started = entries.map(([name, entry]) => runWrite(name, entry));
  const under = [...running].filter(job => key === null || job.key === key).map(job => job.saving);
  const results = await Promise.allSettled([...started, ...under]);
  const failed = results.find(result => result.status === "rejected");
  if (failed) throw failed.reason;
}

export const writesWaiting = () => waiting.size + running.size;
