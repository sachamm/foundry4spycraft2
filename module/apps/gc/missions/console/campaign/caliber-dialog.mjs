/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The `raiseCaliber` console action's dialog and writes; the rules are in caliber.mjs. */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { systemDialog } from "../../../../dialog-theme.mjs";
import { missionOp } from "../../ops.mjs";
import { playedCount, raisePlan, rememberRise } from "./caliber.mjs";

/** The `raiseCaliber` console action. True when the Caliber rose. */
export async function raiseCaliber(journalId, world) {
  const mission = world.missions?.find(entry => entry.id === journalId) ?? null,
    plan = raisePlan(mission, world);
  if (plan.refusal) throw new Refusal(plan.refusal);
  const sure = await systemDialog.confirm({
    window: { title: plan.title },
    content: plan.lines.map(line => `<p>${esc(line)}</p>`).join(""),
    yes: { label: plan.label },
    rejectClose: false
  });
  if (!sure) return false;
  if (plan.inPlay) {
    const { recordCaliberIncrease } = await import("../../../spend.mjs");
    const steps = await recordCaliberIncrease(plan.to);
    if (!steps) return false;
    rememberRise({ missionId: journalId, played: playedCount(mission.record), caliber: plan.to });
    return true;
  }
  const result = await missionOp("updateMissionDetails", { journalId, changes: { caliber: plan.to } });
  if (result?.cancelled) return false;
  if (!result?.ok) throw new Refusal(result?.message || loc`The change could not be made (${result?.status ?? "?"}).`);
  return true;
}
