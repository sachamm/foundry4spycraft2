/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Writes that wait for a pause (plan v17 section 9: a state choice is written 400 ms after the last key, or on blur).
 * The shell flushes and awaits them before any action, dialog, view switch or close, so nothing acts on stale data.
 */
const waiting = new Map(),
  running = new Set();

/**
 * Run `write` after `delay` ms without another call for the same key; a newer call replaces the waiting one.
 * A write that fails rejects the flush that started or joined it. When the pause started it and no flush joined,
 * nobody is waiting, so `failed(error)` is called instead: each failure is told once.
 */
/** The flushes under way: each hears of the failures of its own writes. */
const flushes = new Set();

export function deferWrite(key, write, delay = 400, failed = null) {
  clearTimeout(waiting.get(key)?.timer);
  const entry = {
    write,
    timer: setTimeout(() => {
      const job = runWrite(key, entry);
      job?.saving.catch(error => void (job.joined || failed?.(error)));
    }, delay)
  };
  waiting.set(key, entry);
}

/** Start a waiting write. It stays known until it settles, so a flush waits for a save already on its way. */
function runWrite(key, entry) {
  if (waiting.get(key) !== entry) return null;
  waiting.delete(key);
  clearTimeout(entry.timer);
  const job = { key, joined: false };
  // One save at a time, whatever the key: two rows of one mission are not written over each other, and a newer
  // choice is written after the older one settles, so it is the one kept.
  const before = [...running].map(other => other.saving.catch(() => null));
  job.saving = Promise.all(before)
    .then(() => entry.write())
    .finally(() => running.delete(job));
  // A flush under way is told of every failure of its own writes, also of one that starts and fails between two of
  // its rounds; it then counts as having joined, so the failure is told once.
  job.saving.catch(error => {
    for (const watch of flushes) {
      if (!watch.mine(key)) continue;
      watch.failures.push(error);
      job.joined = true;
    }
  });
  running.add(job);
  return job;
}

/**
 * Run one waiting write now (on blur), or all of them, and wait for those already being saved too. Resolves when
 * they are saved; the first failure is thrown.
 */
export async function flushWrites(key = null) {
  const mine = name => key === null || name === key,
    watch = { mine, failures: [] };
  flushes.add(watch);
  try {
    // Round after round, until nothing is left: a choice made while a save was under way is saved too.
    for (;;) {
      for (const [name, entry] of [...waiting]) if (mine(name)) runWrite(name, entry);
      const under = [...running].filter(job => mine(job.key));
      for (const job of under) job.joined = true;
      await Promise.allSettled(under.map(job => job.saving));
      if (watch.failures.length) throw watch.failures[0];
      if (!under.length) return;
    }
  } finally {
    flushes.delete(watch);
  }
}

export const writesWaiting = () => waiting.size + running.size;
