/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * What the Gear tab shows about mission readiness (docs/design/player-experience.md §5): the mission line, the eight
 * pick pools, reserves, Pack suggested, saved loadouts, the Undo bar and each row's tags, badges and Possession
 * state. Built here so the agent sheet only merges the result into its context.
 */
import { loc } from "../i18n.mjs";
import { canApprove } from "../approvals.mjs";
import { deltaScopedFlags } from "../exceptions.mjs";
import { currentReserves, missionEpoch } from "../rules/gear-acquisition.mjs";
import {
  canBecomePersonal,
  isIssued,
  isOverCaliber,
  isPersonal,
  makePersonalPlan,
  missionAllowance,
  pickPoolRows,
  possessionState,
  romanCaliber
} from "../rules/gear-readiness.mjs";
import { missionContext } from "../apps/mission-context.mjs";
import { loadGearCatalog, loadoutRows, returnIssuedLabel, suggestionPreview } from "../apps/gear-loadouts.mjs";

const names = () => globalThis.CONFIG?.SPYCRAFT?.gearPicks ?? {};

/** One pool as a line of text: `Electronics 2/1 (1 from CHA)`, with `over by N` when it runs over. */
function poolRow(row, uid) {
  const text = row.fromCha
    ? loc`${row.spent}/${row.available} (${row.fromCha} from CHA)`
    : `${row.spent}/${row.available}`;
  const flex =
    row.key === "CHA" && row.flexes.length ? loc`Charisma picks may pay for ${row.flexes.join(", ")} gear.` : "";
  return {
    key: row.key,
    name: row.name,
    text,
    over: row.over,
    overText: row.over ? loc`over by ${row.over}` : "",
    overId: row.over ? `${uid}-over-${row.key}` : "",
    tip: [loc`${row.name} (${row.key}): ${row.spent} spent of ${row.available}.`, flex].filter(Boolean).join(" ")
  };
}

/** A row's tags, badges and actions. `gm`, `approver` and `editMode` decide which controls the viewer is offered. */
export function gearRowStatus(actor, item, { pools, requests, allowance, gm, approver, owner, editMode }) {
  const system = actor.system,
    labels = names(),
    issued = isIssued(item),
    personal = isPersonal(item);
  const roman = romanCaliber(item.system?.caliber);
  const tags = [];
  if (roman) tags.push(loc`Caliber ${roman}`);
  if (issued) tags.push(loc`${item.system.pick} pick`);
  else if (personal) tags.push(loc`Personal`);
  else if (item.system?.common) tags.push(loc`Common Item`);
  const badges = [];
  if (isOverCaliber(system, item, allowance)) badges.push(loc`Over Caliber`);
  if (issued && (pools[item.system.pick]?.remaining ?? 0) < 0) badges.push(loc`Over budget`);
  const actions = [];
  // Not for an approved item (Make personal is its way out) nor one a Request brought (no pick would come back).
  if (owner && badges.length && item.system?.possessionApproved !== true && canBecomePersonal(item))
    actions.push({ action: "returnGearItem", label: loc`Return`, aria: loc`Return ${item.name}` });
  const state = possessionState(item, requests);
  const entry = requests?.[item.id];
  let note = "";
  if (personal && state === "none") {
    note = loc`Needs GC approval`;
    if (owner)
      actions.push({
        action: "requestItemPossession",
        label: gm ? loc`Approve…` : approver ? loc`Confirm GC approval` : loc`Request approval`,
        aria: gm ? loc`Approve ${item.name}` : loc`Request approval for ${item.name}`
      });
  } else if (state === "pending") {
    note = loc`Waiting for the GC`;
    if (gm) {
      actions.push({
        action: "decidePossession",
        decision: "approve",
        requestId: entry.requestId,
        label: loc`Approve`,
        aria: loc`Approve ${item.name}`
      });
      actions.push({
        action: "decidePossession",
        decision: "decline",
        requestId: entry.requestId,
        label: loc`Decline`,
        aria: loc`Decline ${item.name}`
      });
    } else if (owner)
      actions.push({
        action: "withdrawPossession",
        label: loc`Withdraw`,
        aria: loc`Withdraw the request for ${item.name}`
      });
  } else if (state === "denied") {
    note = loc`Declined by the GC`;
    if (gm)
      actions.push({
        action: "reopenPossession",
        label: loc`Reopen decision`,
        aria: loc`Reopen the decision on ${item.name}`
      });
  } else if (issued && state === "approved") {
    const plan = makePersonalPlan(system, item, labels);
    note = loc`Approved as a Possession`;
    if (owner && plan)
      actions.push({
        action: "makePersonal",
        label: loc`Make personal · refund ${plan.refund.count} ${plan.refund.name} ${plan.refund.count === 1 ? loc`pick` : loc`picks`} (${plan.refund.before} → ${plan.refund.after} left)`,
        aria: loc`Make ${item.name} personal`
      });
  } else if (issued && canBecomePersonal(item) && state === "none" && owner && editMode && !gm)
    actions.push({
      action: "requestItemPossession",
      label: loc`Request as personal`,
      aria: loc`Request ${item.name} as a personal Possession`
    });
  return {
    tags,
    badges,
    note,
    actions,
    over: badges.length > 0,
    any: tags.length + badges.length + actions.length > 0 || !!note
  };
}

/** The Reserves & Field Requests summary: what is still to assign, to claim and to spend freely. */
function reservesSummary(actor, mission) {
  const system = actor.system;
  const reserves = system.activeMissionReserves ?? null;
  const finalized = !!reserves && reserves.initialized !== false;
  const lines = [];
  lines.push(
    finalized
      ? loc`Reserves ${system.reserveUsed ?? 0}/${system.reserveCapacity ?? 0}: ${
          Object.entries(reserves.picks ?? {})
            .filter(([, count]) => count > 0)
            .map(([key, count]) => `${key} ${count}`)
            .join(" · ") || loc`no picks`
        } · ${loc`Common Items`} ${reserves.common ?? 0}`
      : loc`Reserves not finalized: up to ${system.reserveCapacity ?? 0} picks or Common Items can be held back for field Requests.`
  );
  const claimable = Object.values(currentReserves(system)?.attempts ?? {}).filter(
    attempt => attempt.epoch === missionEpoch(system) && attempt.success && !attempt.claimedItemId
  ).length;
  const free = (system.limitedUses ?? []).filter(source => source.freePick === true).map(source => source.name);
  if (system.activeFeatNames?.includes("Personal Stash")) free.unshift("Personal Stash");
  if (free.length) lines.push(loc`Free of Reserves: ${free.join(", ")}.`);
  if (system.standingStatus?.burned)
    lines.push(loc`Burned (p.440): no mission gear, Requests or Gear checks; Personal Stash at home still works.`);
  if (system.companionOf?.feat) lines.push(loc`A Personal Lieutenant's gear comes from the agent they serve.`);
  return {
    heading: loc`Reserves & Field Requests`,
    lines,
    claimable,
    claimLabel: claimable === 1 ? loc`Claim 1 delivery` : loc`Claim ${claimable} deliveries`,
    finalize: !!mission && !finalized && !system.standingStatus?.burned,
    finalizeLabel: loc`Finalize Intel Phase reserves`,
    finalizeTip: loc`Set aside this mission's reserve picks and Common Items now, so a Request in the field is never refused for want of them.`
  };
}

/**
 * Everything the Gear tab's readiness header needs, and each inventory row's `status`.
 * @param {object} sheet    the agent sheet (`actor`, `isEditable`, `_gearUndo`, `id`)
 * @param {object} context  the sheet context so far: its `weapons`, `armor`, `gear` and `vehicles` rows gain `status`
 */
export async function gearReadinessContext(sheet, context, { catalog = loadGearCatalog } = {}) {
  const actor = sheet.actor,
    system = actor.system,
    items = [...actor.items],
    user = globalThis.game?.user;
  const owner = sheet.isEditable === true;
  const mission = missionContext(user);
  const uid = sheet.id ?? "agent";
  const rows = pickPoolRows(system, items, names());
  const requests = deltaScopedFlags(actor).gearApprovalRequests ?? {};
  const status = {
    pools: system.gearPicks ?? {},
    requests,
    allowance: missionAllowance(system),
    gm: user?.isGM === true,
    approver: canApprove(actor, user),
    owner,
    editMode: context.editMode === true
  };
  for (const list of [context.weapons, context.armor, context.gear, context.vehicles])
    for (const row of list ?? []) row.status = gearRowStatus(actor, row.item, status);
  const issuedCount = items.filter(isIssued).length;
  const suggestion = owner && mission ? suggestionPreview(actor, await catalog()) : null;
  const waiting = items.filter(item => possessionState(item, requests) === "pending").length;
  const unapproved = items.filter(item => isPersonal(item) && item.system.possessionApproved !== true);
  const fresh = unapproved.filter(item => possessionState(item, requests) === "none");
  const declined = unapproved.filter(item => possessionState(item, requests) === "denied").length;
  const askable = status.gm || status.approver ? unapproved.length - declined : fresh.length;
  return {
    gearUid: uid,
    possessionApprovalWaiting: askable === 0,
    possessionApprovalStatus:
      askable > 0
        ? loc`These Possessions need GC approval. You can keep playing while you wait.`
        : declined && !waiting
          ? loc`The GC declined these Possessions. Only the GC can reopen a decision.`
          : loc`Waiting for the GC's approval. You can keep playing.`,
    missionGear: mission,
    gearUndo: owner && sheet._gearUndo ? { label: sheet._gearUndo.label } : null,
    gearLoadoutLabel: loc`Mission gear picks`,
    gearBarLabel: loc`Mission gear actions`,
    pickPools: rows.map(row => poolRow(row, uid)),
    activePickPools: rows.filter(row => row.available > 0 || row.spent > 0).map(row => poolRow(row, uid)),
    emptyPickPools: rows.filter(row => row.available === 0 && row.spent === 0).map(row => poolRow(row, uid)),
    emptyPickPoolsLabel: (() => {
      const count = rows.filter(row => row.available === 0 && row.spent === 0).length;
      return count === 1 ? loc`1 empty pool` : count ? loc`${count} empty pools` : "";
    })(),
    pickPoolsLabel: loc`Mission gear picks by pool`,
    commonItemsLine: loc`Common Items ${system.commonItems?.used ?? 0}/${system.commonItems?.count ?? 0}`,
    reserveLine: loc`Reserve capacity ${system.reserveUsed ?? 0}/${system.reserveCapacity ?? 0}`,
    reserveTip: loc`Picks and Common Items you may hold back: your Wisdom modifier, +2 with Procure.`,
    gearReserves: reservesSummary(actor, mission),
    gearSuggestion: suggestion
      ? {
          label: loc`Pack suggested`,
          line: suggestion.line,
          // The one primary action of the bar, unless Charisma's own step already leads or gear is packed.
          primary: issuedCount === 0 && !context.chaPickOwed
        }
      : null,
    gearSaved: {
      heading: loc`Saved`,
      summary: loc`Saved loadouts and returning issued gear`,
      loadouts: owner ? loadoutRows(actor) : [],
      empty: loc`No saved loadouts yet. Save the issued gear you carry to pack it again in two clicks.`,
      saveLabel: loc`Save current issued gear…`,
      canSave: owner && issuedCount > 0,
      packLabel: loc`Pack`,
      deleteLabel: loc`Delete`,
      commonLabel: loc`Reuse Common Items`,
      returnLabel: owner ? returnIssuedLabel(actor) : null
    },
    possessionWaitingLine:
      waiting === 1
        ? loc`1 Possession request is waiting for the GC.`
        : waiting
          ? loc`${waiting} Possession requests are waiting for the GC.`
          : ""
  };
}
