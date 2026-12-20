/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * `todayWrite(name, args)`: how today's surviving writers (today-writes-core.mjs) change mission state. Every write is
 * the named operation, run on the lead GC (`missionOp`), so the mission journal's mirror and the record's revision
 * follow.
 *
 * Resolves to the operation's `result` (null when a repair finished it), and throws a Refusal when the change was
 * refused or could not be made.
 */
import { loc } from "../../../i18n.mjs";
import { Refusal } from "../../../error-notices.mjs";
import { registerTodayWrite } from "../gm-loader.mjs";

export async function todayWrite(name, args = {}) {
  // Loaded here: the write path needs Foundry to load, and the callers are also read by Node tests.
  const { missionOp } = await import("./ops.mjs");
  const result = await missionOp(name, args);
  if (!result?.ok) throw new Refusal(result?.message || loc`The change could not be made (${result?.status ?? "?"}).`);
  return result.result ?? null;
}

registerTodayWrite(todayWrite);
