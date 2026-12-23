/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Lowering the Caliber of the mission being played (docs/design/player-experience.md §5.3). When a team member
 * carries issued gear above the new Caliber the GC is shown who and what before the change; with no conflict there
 * is no extra step. Proceeding keeps every carried item and notes one entry in each affected agent's rule-override
 * log.
 */
import { loc } from "../../i18n.mjs";
import { buildExceptionCommitPatch } from "../../exceptions.mjs";
import { caliberDropConflicts, romanCaliber } from "../../rules/gear-readiness.mjs";
import { characterName } from "../../rules/token-numbers.mjs";

/** The prompt's rows, one per affected agent. */
export function caliberDropItems(conflicts) {
  return conflicts.map(({ actor, items, before, after }) => ({
    actor,
    category: "gear",
    label: loc`${characterName(actor)}: issued gear above Caliber ${romanCaliber(after)}`,
    before: loc`Caliber ${romanCaliber(before)}`,
    after: loc`Caliber ${romanCaliber(after)}`,
    reason: loc`Keeps ${items.map(item => `${item.name} (${romanCaliber(item.system.caliber) || "—"})`).join(", ")}. Carried items stay on the sheet.`
  }));
}

/**
 * Ask before a Caliber drop that leaves someone over it.
 * @returns {Promise<null | (() => Promise<void>)>} null when the GC keeps the standard rule (nothing is to change);
 *   else a function that writes the log entries, to call once the Caliber has been lowered.
 */
export async function confirmCaliberDrop({ before, after, actors = [], confirm = null } = {}) {
  const conflicts = caliberDropConflicts(actors, before, after);
  if (!conflicts.length) return async () => {};
  const items = caliberDropItems(conflicts);
  const ask = confirm ?? (await import("../exception-dialog.mjs")).confirmRuleExceptions;
  const answer = await ask({
    actor: null,
    items,
    mode: "discrete",
    title: loc`Lower the mission to Caliber ${romanCaliber(after)}`
  });
  if (answer?.decision !== "proceed") return null;
  return async () => {
    for (const item of items) {
      const patch = buildExceptionCommitPatch(item.actor, [item]);
      if (Object.keys(patch).length) await item.actor.update(patch);
    }
  };
}
