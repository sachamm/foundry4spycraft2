/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * `todayWrite(name, args)`: how today's surviving writers (today-writes-core.mjs) change mission state.
 *
 * With the new missions code on (`spycraft2.missionsNext`), every write is the named operation, run on the lead GC
 * (`missionOp`), so the mission journal's mirror and the record's revision follow. With it off, today's console has no
 * write path yet: the same pure operation is applied here, on this GC's client, and written as today's code wrote it.
 * The switch-over removes that branch with the gate (#491), so this file is in the writer ratchet's NEW_FILES.
 *
 * Resolves to the operation's `result` (null when a repair finished it), and throws a Refusal when the change was
 * refused or could not be made.
 */
import { loc } from "../../../i18n.mjs";
import { Refusal } from "../../../error-notices.mjs";
import { missionsNextEnabled } from "./gate.mjs";
import { appliedToday } from "./today-writes-core.mjs";
import { getMission, requireGC, sceneEpoch, setMission } from "../state.mjs";

const SYSTEM = "spycraft2";

export async function todayWrite(name, args = {}) {
  if (missionsNextEnabled()) {
    // Loaded here: the write path needs Foundry to load, and the callers are also read by Node tests.
    const { missionOp } = await import("./ops.mjs");
    const result = await missionOp(name, args);
    if (!result?.ok)
      throw new Refusal(result?.message || loc`The change could not be made (${result?.status ?? "?"}).`);
    return result.result ?? null;
  }
  requireGC();
  const stored = game.settings.get(SYSTEM, "sceneState"),
    { record, sceneState, result } = appliedToday(
      name,
      {
        record: getMission(),
        sceneState: stored && typeof stored === "object" ? stored : {},
        sceneEpoch: sceneEpoch()
      },
      args
    );
  if (record) await setMission(record);
  if (sceneState) await game.settings.set(SYSTEM, "sceneState", sceneState);
  return result ?? null;
}
