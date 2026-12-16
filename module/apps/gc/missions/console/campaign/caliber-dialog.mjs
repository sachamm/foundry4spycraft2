/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The `raiseCaliber` console action's dialog and writes; the rules are in caliber.mjs. */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { systemDialog } from "../../../../dialog-theme.mjs";
import { missionOp } from "../../ops.mjs";
import { playedCount, raiseFingerprint, raisePlan, rememberRise } from "./caliber.mjs";
import { campaignWorld } from "./world.mjs";

/** The `raiseCaliber` console action. True when the Caliber rose. */
export async function raiseCaliber(
  journalId,
  world,
  { confirm = systemDialog.confirm, reread = campaignWorld, raise = null, run = missionOp } = {}
) {
  const mission = world.missions?.find(entry => entry.id === journalId) ?? null,
    plan = raisePlan(mission, world);
  if (plan.refusal) throw new Refusal(plan.refusal);
  const sure = await confirm({
    window: { title: plan.title },
    content: plan.lines.map(line => `<p>${esc(line)}</p>`).join(""),
    yes: { label: plan.label },
    rejectClose: false
  });
  if (!sure) return false;
  // Load the writer before the last check, so nothing asynchronous stands between that check and the write.
  const recordCaliberIncrease = plan.inPlay
    ? (raise ?? (await import("../../../spend.mjs")).recordCaliberIncrease)
    : null;
  // Another GC may have switched missions, moved a story scene, filed, deleted or raised it while the question was
  // open: the mission must be as it was asked about. recordCaliberIncrease raises the setting's mission, which the
  // check has just matched to this one.
  const now = reread(),
    fresh = now.missions?.find(entry => entry.id === journalId) ?? null;
  if (!fresh || fresh.deleted) throw new Refusal(loc`That mission's journal is gone.`);
  if (raiseFingerprint(fresh, now) !== raiseFingerprint(mission, world))
    throw new Refusal(loc`${mission.name} changed while you were answering. Nothing was raised; ask again.`);
  if (plan.inPlay) {
    const steps = await recordCaliberIncrease(plan.to);
    if (!steps || (Array.isArray(steps) && !steps.length)) return false;
    rememberRise({ missionId: journalId, played: playedCount(fresh.record), caliber: plan.to });
    return true;
  }
  const result = await run("updateMissionDetails", { journalId, changes: { caliber: plan.to } });
  if (result?.cancelled) return false;
  if (!result?.ok) throw new Refusal(result?.message || loc`The change could not be made (${result?.status ?? "?"}).`);
  return true;
}
