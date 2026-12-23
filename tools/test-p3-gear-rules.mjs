/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Mission readiness and Gear (docs/design/player-experience.md §5, workstream P3 of #531). */
import test from "node:test";
import assert from "node:assert/strict";

import {
  POOL_ORDER,
  boundTermChanged,
  canBecomePersonal,
  caliberDropConflicts,
  charismaCategories,
  isIssued,
  isOverCaliber,
  loadoutKey,
  loadoutCommonItems,
  loadoutEntry,
  loadoutPlan,
  loadoutRecord,
  makePersonalPlan,
  missionAllowance,
  packConflicts,
  pendingPossessionRequests,
  pickPoolRows,
  poolFor,
  possessionState,
  possessionTerms,
  returnIssuedPlan,
  sameTerms,
  savedLoadouts,
  suggestedPack
} from "../module/rules/gear-readiness.mjs";
import { possessionTermGuard } from "../module/possession-guard.mjs";
import { approvalUpdate } from "../module/approvals.mjs";
import { caliberDropItems, confirmCaliberDrop } from "../module/apps/gc/caliber-drop.mjs";
import { TODAY_OPS } from "../module/apps/gc/missions/today-writes-core.mjs";

const NAMES = {
  W: "Weapons",
  S: "Security",
  V: "Vehicles",
  E: "Electronics",
  G: "Gadgets",
  T: "Tradecraft",
  R: "Resources",
  CHA: "Charisma"
};
const pools = values =>
  Object.fromEntries(
    POOL_ORDER.map(key => {
      const [spent, available] = values[key] ?? [0, 0];
      return [key, { spent, available, remaining: available - spent }];
    })
  );
const gear = (id, name, system = {}, type = "gear") => ({ id, name, type, system: { caliber: 1, ...system } });
/** A written patch as the stored state it leaves: removed keys gone. */
const clean = patch => Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
const withGlobals = async (values, work) => {
  const before = Object.fromEntries(Object.keys(values).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, values);
  try {
    return await work();
  } finally {
    Object.assign(globalThis, before);
  }
};

test("the eight pools read in order, and a category shows what Charisma paid for it", () => {
  const items = [
    gear("a", "Bug", { pick: "E", gearCategory: "E" }),
    gear("b", "Scanner", { pick: "CHA", gearCategory: "E" }),
    gear("c", "Own radio", { possessionSource: "wealth", gearCategory: "E" })
  ];
  const system = { affiliationType: "freelance", gearPicks: pools({ E: [1, 1], CHA: [1, 1], W: [3, 2] }) };
  const rows = pickPoolRows(system, items, NAMES);
  assert.deepEqual(
    rows.map(row => row.key),
    ["W", "S", "V", "E", "G", "T", "R", "CHA"]
  );
  const e = rows.find(row => row.key === "E");
  assert.deepEqual([e.name, e.spent, e.available, e.fromCha, e.over], ["Electronics", 2, 1, 1, 0]);
  assert.equal(rows.find(row => row.key === "W").over, 1);
  assert.deepEqual(rows.at(-1).flexes, ["E", "S", "V", "W"]);
  assert.deepEqual(charismaCategories("faction"), ["G", "T", "V", "R"]);
  assert.deepEqual(charismaCategories(undefined), ["G", "T", "V", "R"]);
});

test("a packed item is paid from its own pool first, then Charisma where the affiliation allows it", () => {
  const left = { E: 1, CHA: 1, G: 0 };
  assert.equal(poolFor("E", left, "freelance"), "E");
  assert.equal(poolFor("E", left, "freelance"), "CHA");
  // Nothing left anywhere: its own pool runs over, which the override prompt then names.
  assert.equal(poolFor("E", left, "freelance"), "E");
  assert.equal(left.E, -1);
  // A faction agent's Charisma does not pay for Electronics.
  assert.equal(poolFor("E", { E: 0, CHA: 2 }, "faction"), "E");
  assert.equal(poolFor("G", { G: 0, CHA: 2 }, "faction"), "CHA");
  assert.equal(poolFor("X", {}, "faction"), "");
});

test("issued, personal and over-Caliber are told apart", () => {
  const system = { missionCaliber: 2, campaignEffects: {}, gearPicks: pools({}) };
  assert.equal(missionAllowance(system), 2);
  assert.equal(missionAllowance({ missionCaliber: null }), null);
  const issued = gear("a", "Rifle", { pick: "W", caliber: 3 }, "weapon");
  assert.equal(isIssued(issued), true);
  assert.equal(isOverCaliber(system, issued), true);
  assert.equal(isOverCaliber(system, gear("b", "Pistol", { pick: "W", caliber: 2 }, "weapon")), false);
  // A personal Possession costs no pick and is never over the mission's Caliber.
  const own = gear("c", "Own rifle", { possessionSource: "wealth", caliber: 5 }, "weapon");
  assert.equal(isIssued(own), false);
  assert.equal(isOverCaliber(system, own), false);
  // A one-higher-Caliber grant counts while it is this mission's, and for one Caliber only; a stamp left from an
  // earlier mission exempts nothing.
  const granting = {
    ...system,
    usagePeriods: { mission: "m2" },
    bigStickMissionPick: { epoch: "m2", itemId: "d" }
  };
  const big = caliber => gear("d", "Big", { pick: "W", caliber, bigStickMissionPick: { epoch: "m2" } }, "weapon");
  assert.equal(isOverCaliber(granting, big(3)), false);
  assert.equal(isOverCaliber(granting, big(4)), true);
  assert.equal(isOverCaliber({ ...granting, usagePeriods: { mission: "m3" } }, big(3)), true);
  assert.equal(isOverCaliber(system, big(3)), true);
  // A granted weapon one above the old Caliber is two above a lowered one: the drop check names it.
  const dropped = caliberDropConflicts(
    [{ uuid: "A", name: "A", system: { ...granting, missionCaliber: 3 }, items: [big(4)] }],
    3,
    2
  );
  assert.equal(dropped.length, 1);
  // A granted weapon the lower Caliber still reaches is not a conflict: no prompt, no log entry.
  const reached = caliberDropConflicts(
    [{ uuid: "A", name: "A", system: { ...granting, missionCaliber: 3 }, items: [big(3)] }],
    3,
    2
  );
  assert.equal(reached.length, 0);
  // What a Request brought is not the agent's to convert or hand back for a pick.
  assert.equal(
    canBecomePersonal(gear("r", "Claimed", { pick: "W", reserveAcquisition: { epoch: "m2" } }, "weapon")),
    false
  );
  // Category picks spent, Charisma picks left: a freelance agent is offered a weapon paid from CHA; a faction
  // agent, whose Charisma does not buy weapons, is not.
  const flexCatalog = [
    { uuid: "w9", name: "Spare pistol", type: "weapon", system: { caliber: 1, proficiency: "handgun" } }
  ];
  const flexPools = { missionCaliber: 2, gearPicks: pools({ W: [1, 1], CHA: [0, 1] }) };
  assert.deepEqual(
    suggestedPack({ ...flexPools, affiliationType: "freelance" }, [], flexCatalog).map(row => [row.name, row.pick]),
    [["Spare pistol", "CHA"]]
  );
  assert.deepEqual(suggestedPack({ ...flexPools, affiliationType: "faction" }, [], flexCatalog), []);
  // A mission that lists its allowed weapons: nothing else is suggested.
  const listed = suggestedPack(
    {
      missionCaliber: 2,
      gearPicks: pools({ W: [0, 1] }),
      gearRestriction: { lists: [{ category: "weapons", names: ["Small pistol"] }] }
    },
    [],
    [
      { uuid: "w1", name: "Big rifle", type: "weapon", system: { caliber: 2, proficiency: "rifle" } },
      { uuid: "w2", name: "Small pistol", type: "weapon", system: { caliber: 1, proficiency: "handgun" } }
    ]
  );
  assert.deepEqual(
    listed.map(row => row.name),
    ["Small pistol"]
  );
  // Reserves, once allocated, carry the Caliber; a mission the GC lowered below them is the limit instead.
  assert.equal(missionAllowance({ missionCaliber: 4, activeMissionReserves: { caliber: 4 } }), 4);
  assert.equal(missionAllowance({ missionCaliber: null, activeMissionReserves: { caliber: 4 } }), 4);
  assert.equal(missionAllowance({ missionCaliber: 2, activeMissionReserves: { caliber: 4 } }), 2);
});

test("Pack suggested fits the picks left and the mission's Caliber, and never repeats what is carried", () => {
  const catalog = [
    { uuid: "c1", name: "Alpha pistol", type: "weapon", system: { caliber: 1, proficiency: "handgun" } },
    { uuid: "c2", name: "Beta rifle", type: "weapon", system: { caliber: 2, proficiency: "rifle" } },
    { uuid: "c3", name: "Gamma cannon", type: "weapon", system: { caliber: 4, proficiency: "rifle" } },
    { uuid: "c4", name: "Bug", type: "gear", system: { caliber: 1, gearCategory: "E" } },
    { uuid: "c5", name: "Secret item", type: "gear", system: { caliber: 1, gearCategory: "E", restricted: true } },
    { uuid: "c6", name: "Tape", type: "gear", system: { caliber: 0, common: true } },
    { uuid: "c7", name: "Vest", type: "armor", system: { caliber: 2 } }
  ];
  const system = {
    missionCaliber: 2,
    affiliationType: "faction",
    gearPicks: pools({ W: [0, 2], E: [0, 1], S: [1, 1] }),
    proficiencies: { handgun: { proficient: true } }
  };
  const list = suggestedPack(system, [], catalog);
  // The trained weapon leads; the Caliber IV one is out; a restricted item and a Common Item are never suggested.
  assert.deepEqual(
    list.map(row => [row.name, row.pick]),
    [
      ["Alpha pistol", "W"],
      ["Beta rifle", "W"],
      ["Bug", "E"]
    ]
  );
  // What is already carried is not suggested again, whatever its case.
  const carried = suggestedPack(system, [gear("x", "alpha PISTOL", {}, "weapon")], catalog);
  assert.deepEqual(
    carried.map(row => row.name),
    ["Beta rifle", "Bug"]
  );
  // Among trained weapons, the kind already carried leads; a gadget is never suggested, whatever picks are left.
  const both = { ...system, proficiencies: { handgun: { proficient: true }, rifle: { proficient: true } } };
  assert.equal(suggestedPack(both, [], catalog)[0].name, "Beta rifle");
  const sidearm = gear("y", "Old sidearm", { proficiency: "handgun" }, "weapon");
  assert.equal(suggestedPack(both, [sidearm], catalog)[0].name, "Alpha pistol");
  const gadget = { uuid: "c8", name: "Gadget part", type: "gear", system: { caliber: 1, gearCategory: "G" } };
  const withGadgets = { ...system, gearPicks: pools({ G: [0, 2] }) };
  assert.deepEqual(suggestedPack(withGadgets, [], [...catalog, gadget]), []);
  assert.deepEqual(suggestedPack({ ...system, missionCaliber: null }, [], catalog), []);
  assert.deepEqual(suggestedPack({ ...system, standingStatus: { burned: true } }, [], catalog), []);
});

test("a loadout keeps issued items only, under a name unique whatever its case", () => {
  const items = [
    gear("a", "Rifle", { pick: "W", equipped: true, caliber: 2 }, "weapon"),
    gear("b", "Own pistol", { possessionSource: "wealth" }, "weapon"),
    gear("c", "Tape", { common: true }),
    gear("d", "Claimed", { pick: "E", reserveAcquisition: { id: "x" } })
  ];
  const record = loadoutRecord("  Night Kit ", items, { at: 5 });
  assert.equal(record.name, "Night Kit");
  assert.deepEqual(
    record.items.map(entry => entry.name),
    ["Rifle"]
  );
  assert.equal(record.items[0]._id, undefined);
  assert.equal(record.items[0].system.equipped, undefined);
  assert.deepEqual(
    record.commonItems.map(entry => entry.name),
    ["Tape"]
  );
  assert.equal(loadoutRecord("   ", items), null);
  assert.equal(loadoutKey("Night Kit"), loadoutKey("night kit"));
  assert.equal(loadoutKey("v1.2").includes("."), false);
  assert.deepEqual(
    savedLoadouts({
      [loadoutKey("b")]: { name: "B", items: [] },
      x: null,
      [loadoutKey("a")]: { name: "A", items: [] }
    }).map(row => row.name),
    ["A", "B"]
  );
});

test("packing a loadout adds what is missing and keeps edited and personal versions", () => {
  const record = {
    name: "Kit",
    items: [
      gear(undefined, "Rifle", { pick: "W", caliber: 2 }, "weapon"),
      gear(undefined, "Bug", { pick: "E", gearCategory: "E" }),
      gear(undefined, "Vest", { pick: "S", caliber: 2 }, "armor"),
      gear(undefined, "Scanner", { pick: "E", gearCategory: "E" })
    ]
  };
  const system = { missionCaliber: 2, affiliationType: "freelance", gearPicks: pools({ E: [0, 0], CHA: [0, 1] }) };
  const items = [
    gear("a", "Rifle", { pick: "W", caliber: 3 }, "weapon"),
    gear("b", "bug", { possessionSource: "gcGrant", gearCategory: "E" }),
    gear("c", "Vest", { pick: "S", caliber: 2 }, "armor")
  ];
  const plan = loadoutPlan(system, items, record);
  assert.deepEqual(plan.edited, ["Rifle"]);
  assert.deepEqual(plan.personal, ["Bug"]);
  assert.deepEqual(plan.packed, ["Vest"]);
  assert.deepEqual(
    plan.add.map(entry => [entry.name, entry.system.pick]),
    [["Scanner", "CHA"]]
  );
  assert.deepEqual(packConflicts(system, plan.add, NAMES), []);
});

test("a pack that breaks a rule names each conflict for the override prompt", () => {
  const system = { missionCaliber: 1, gearPicks: pools({ W: [1, 1], E: [0, 2] }) };
  const entries = [
    gear(undefined, "Cannon", { pick: "W", caliber: 3 }, "weapon"),
    gear(undefined, "Bug", { pick: "E", gearCategory: "E" })
  ];
  assert.deepEqual(packConflicts(system, entries, NAMES), [
    { kind: "caliber", name: "Cannon", before: "I", after: "III" },
    { kind: "picks", name: "Weapons", pool: "W", before: 0, after: 1 }
  ]);
  assert.equal(packConflicts({ ...system, standingStatus: { burned: true } }, entries, NAMES)[0].kind, "burned");
  assert.deepEqual(packConflicts(system, [], NAMES), []);
});

test("Return issued keeps personal gear and GC grants, and says when Undo would detach a decision", () => {
  const items = [
    gear("a", "Rifle", { pick: "W" }, "weapon"),
    gear("b", "Granted radio", { pick: "E", possessionApproved: true }),
    gear("c", "Own pistol", { possessionSource: "wealth" }, "weapon"),
    gear("d", "Asked", { pick: "E" }),
    gear("e", "Refused", { pick: "E" })
  ];
  const plan = returnIssuedPlan(items, { d: { status: "pending" }, e: { status: "denied" } });
  assert.deepEqual(
    plan.returned.map(item => item.id),
    ["a", "d", "e"]
  );
  assert.deepEqual([plan.grantKept, plan.personalKept], [1, 1]);
  assert.deepEqual(plan.clearRequests, ["d"]);
  assert.equal(plan.invalidatesUndo, true);
  assert.equal(returnIssuedPlan(items.slice(0, 3), {}).invalidatesUndo, false);
});

test("a lower Caliber finds only the team members it leaves over, and nobody when none is", () => {
  const team = [
    { uuid: "A", name: "Ada", system: {}, items: [gear("a", "Cannon", { pick: "W", caliber: 3 }, "weapon")] },
    { uuid: "B", name: "Ben", system: {}, items: [gear("b", "Pistol", { pick: "W", caliber: 1 }, "weapon")] },
    { uuid: "C", name: "Cy", system: {}, items: [gear("c", "Own", { possessionSource: "wealth", caliber: 5 })] }
  ];
  const found = caliberDropConflicts(team, 3, 2);
  assert.deepEqual(
    found.map(row => [row.actor.name, row.items.map(item => item.name)]),
    [["Ada", ["Cannon"]]]
  );
  assert.deepEqual(caliberDropConflicts(team, 3, 3), []);
  assert.deepEqual(caliberDropConflicts(team, 2, 3), []);
  // Gear that was already over before the drop is no new conflict by itself.
  assert.deepEqual(
    caliberDropConflicts(team, 2, 1).map(row => row.actor.name),
    []
  );
  const rows = caliberDropItems(found);
  assert.equal(rows[0].category, "gear");
  assert.match(rows[0].label, /Ada: issued gear above Caliber II/);
  assert.match(rows[0].reason, /Keeps Cannon \(III\)\. Carried items stay on the sheet\./);
});

test("the Caliber-drop prompt adds no step without a conflict, changes nothing on cancel, and logs one entry per agent", async () => {
  const updates = [];
  const actor = (name, items) => ({
    uuid: `Actor.${name}`,
    name,
    system: {},
    items,
    update: async patch => void updates.push([name, patch])
  });
  const ada = actor("Ada", [gear("a", "Cannon", { pick: "W", caliber: 3 }, "weapon")]),
    ben = actor("Ben", [gear("b", "Pistol", { pick: "W", caliber: 1 }, "weapon")]);
  let asked = 0;
  await withGlobals(
    { game: { user: { id: "gc", name: "GC", isGM: true }, settings: { get: () => true } } },
    async () => {
      const quiet = await confirmCaliberDrop({ before: 3, after: 2, actors: [ben], confirm: async () => void asked++ });
      assert.equal(typeof quiet, "function");
      assert.equal(asked, 0, "no conflict, no prompt");
      const cancelled = await confirmCaliberDrop({
        before: 3,
        after: 2,
        actors: [ada, ben],
        confirm: async ({ items }) => {
          asked++;
          assert.equal(items.length, 1);
          return { decision: "cancel" };
        }
      });
      assert.equal(cancelled, null);
      const note = await confirmCaliberDrop({
        before: 3,
        after: 2,
        actors: [ada, ben],
        confirm: async () => ({ decision: "proceed" })
      });
      assert.equal(updates.length, 0, "nothing is written before the Caliber is lowered");
      await note();
      assert.equal(updates.length, 1);
      const [who, patch] = updates[0];
      assert.equal(who, "Ada");
      const [path, entry] = Object.entries(patch)[0];
      assert.match(path, /^flags\.spycraft2\.exceptionLog\./);
      assert.deepEqual(
        [entry.category, entry.role, entry.before, entry.after],
        ["gear", "GC", "Caliber III", "Caliber II"]
      );
      assert.equal(ada.items.length, 1, "carried items stay");
    }
  );
});

test("a Raise marks the scene being played; an ordinary Caliber write does not", () => {
  const current = {
    record: { caliber: 2, recordId: "r1" },
    sceneState: { scene: "7", dramatic: true },
    sceneEpoch: "7"
  };
  const plain = TODAY_OPS.setCaliber.apply(current, { caliber: 3, expect: 2 });
  assert.deepEqual(plain, { record: { caliber: 3 } });
  const rose = TODAY_OPS.setCaliber.apply(current, { caliber: 3, expect: 2, rose: true });
  assert.equal(rose.record.caliber, 3);
  assert.equal(rose.sceneState.caliberRoseInScene, 3);
  assert.equal(rose.sceneState.scene, "7");
  assert.equal(rose.sceneState.dramatic, true, "the scene's own state is kept");
  // A stored state from an earlier scene is not carried into the new one.
  const stale = TODAY_OPS.setCaliber.apply({ ...current, sceneEpoch: "8" }, { caliber: 3, rose: true });
  assert.equal(stale.sceneState.scene, "8");
  assert.equal(stale.sceneState.dramatic, false);
  assert.ok(TODAY_OPS.setCaliber.writes.includes("sceneState"));
  // A Raise put back (its dice failed, or its Undo) ends the mark, and so does any later ordinary write.
  const raised = { ...current, record: { caliber: 3, recordId: "r1" }, sceneState: rose.sceneState };
  const back = TODAY_OPS.setCaliber.apply(raised, { caliber: 2, expect: 3 });
  assert.equal(back.record.caliber, 2);
  assert.equal(back.sceneState.caliberRoseInScene, undefined);
  assert.equal(back.sceneState.dramatic, true);
});

/* ------------------------------------------------------------------ */
/* Possession requests and bound terms                                 */
/* ------------------------------------------------------------------ */

test("approved comes from the item alone; pending and declined from the request map", () => {
  const item = gear("a", "GPS", { possessionSource: "gcGrant" });
  assert.equal(possessionState(item, {}), "none");
  assert.equal(possessionState(item, { a: { status: "pending" } }), "pending");
  assert.equal(possessionState(item, { a: { status: "denied" } }), "denied");
  assert.equal(possessionState(item, { a: { status: "approved" } }), "none", "the map never says approved");
  const approved = gear("a", "GPS", { possessionSource: "gcGrant", possessionApproved: true });
  assert.equal(possessionState(approved, { a: { status: "pending" } }), "approved", "a stale request reads approved");
  const actor = { items: [item, approved, gear("b", "Radio", {})] };
  assert.deepEqual(
    pendingPossessionRequests(actor, { a: { status: "pending", requestId: "r" }, gone: { status: "pending" } }).map(
      row => row.itemId
    ),
    ["a"]
  );
  assert.equal(pendingPossessionRequests({ items: [approved] }, { a: { status: "pending" } }).length, 0);
  const terms = possessionTerms(gear("a", "GPS", { caliber: 2, pick: "E", streetValue: "$200" }));
  assert.deepEqual(terms, { name: "GPS", cost: "$200", caliber: 2, pick: "E", pickCount: 1 });
  assert.equal(sameTerms(terms, { ...terms }), true);
  assert.equal(sameTerms(terms, { ...terms, caliber: 3 }), false);
  assert.equal(sameTerms(terms, null), false);
});

test("only a bound term counts as a change of terms", () => {
  const item = gear("a", "GPS", { caliber: 2, pick: "E", streetValue: "$200", pickCount: 1, equipped: false });
  assert.equal(boundTermChanged(item, { "system.equipped": true }), false);
  assert.equal(boundTermChanged(item, { system: { quantity: 4, ammo: 2 } }), false);
  assert.equal(boundTermChanged(item, { "system.caliber": 2 }), false, "the same value is no change");
  assert.equal(boundTermChanged(item, { "system.caliber": 3 }), true);
  assert.equal(boundTermChanged(item, { system: { pick: "W" } }), true);
  assert.equal(boundTermChanged(item, { name: "GPS mk II" }), true);
  assert.equal(boundTermChanged(item, { "system.streetValue": "$1" }), true);
  // Deleting a term resets it to its default, so it counts in either spelling and as Foundry 14's operator.
  assert.equal(boundTermChanged(item, { "system.-=pickCount": null }), true);
  assert.equal(boundTermChanged(item, { system: { "-=caliber": null } }), true);
  assert.equal(boundTermChanged(item, { "system.-=equipped": null }), false);
  class ForcedDeletion {}
  const before = globalThis.foundry;
  globalThis.foundry = { data: { operators: { ForcedDeletion } } };
  try {
    assert.equal(boundTermChanged(item, { "system.caliber": new ForcedDeletion() }), true);
    assert.equal(boundTermChanged(item, { "system.equipped": new ForcedDeletion() }), false);
  } finally {
    globalThis.foundry = before;
  }
});

test("an approval is withdrawn when someone who may not approve changes the item's terms", async () => {
  const player = { id: "p1", name: "Pat", isGM: false },
    gc = { id: "gc", isGM: true };
  const actor = {
    documentName: "Actor",
    type: "agent",
    flags: { spycraft2: { gearApprovalRequests: { refused: { status: "denied" } } } },
    testUserPermission: (user, level) => user.id === "p1" && level === "OWNER"
  };
  const make = (id, system) => ({ id, name: "GPS", type: "gear", documentName: "Item", parent: actor, system });
  await withGlobals({ game: { user: player, settings: { get: () => false } } }, async () => {
    // A GC grant edited by its owner: the approval goes, and the item is mission-issued again.
    const granted = make("g", {
      possessionSource: "gcGrant",
      possessionApproved: true,
      caliber: 1,
      gearCategory: "E",
      pick: ""
    });
    // Giving the approval up in the same update changes nothing about that: the grant still ends.
    const outright = { "system.caliber": 4, "system.possessionApproved": false };
    possessionTermGuard(granted, outright, player);
    assert.deepEqual(outright, {
      "system.caliber": 4,
      "system.possessionApproved": false,
      "system.possessionSource": "",
      "system.pick": "E"
    });
    const changed = { "system.caliber": 4 };
    possessionTermGuard(granted, changed, player);
    assert.deepEqual(changed, {
      "system.caliber": 4,
      "system.possessionApproved": false,
      "system.possessionSource": "",
      "system.pick": "E"
    });
    // The owner may record that withdrawal though they could never grant an approval.
    const stamped = approvalUpdate(granted, changed, player);
    assert.equal(Object.values(stamped).find(value => value?.userId === "p1")?.approved, false);
    assert.throws(() =>
      approvalUpdate(make("x", { possessionApproved: false }), { "system.possessionApproved": true }, player)
    );
    // A nested update is answered in its own shape.
    const nested = { system: { caliber: 4 } };
    possessionTermGuard(granted, nested, player);
    assert.deepEqual(nested.system, { caliber: 4, possessionApproved: false, possessionSource: "", pick: "E" });
    // Deleting a term is a change of terms like any other, in either spelling.
    const cut = { "system.-=pickCount": null };
    possessionTermGuard(granted, cut, player);
    assert.deepEqual(cut, {
      "system.-=pickCount": null,
      "system.possessionApproved": false,
      "system.possessionSource": "",
      "system.pick": "E"
    });
    const cutNested = { system: { "-=caliber": null } };
    possessionTermGuard(granted, cutNested, player);
    assert.deepEqual(cutNested.system, {
      "-=caliber": null,
      possessionApproved: false,
      possessionSource: "",
      pick: "E"
    });
    // Deleting the source of a grant ends it too, and the deletion gives way to the written value.
    const noSource = { "system.-=possessionSource": null };
    possessionTermGuard(granted, noSource, player);
    assert.deepEqual(noSource, {
      "system.possessionApproved": false,
      "system.possessionSource": "",
      "system.pick": "E"
    });
    // A Wealth possession loses the approval but stays personal.
    const wealth = make("w", { possessionSource: "wealth", possessionApproved: true, caliber: 1 });
    const edit = { name: "GPS deluxe" };
    possessionTermGuard(wealth, edit, player);
    assert.deepEqual(edit, { name: "GPS deluxe", "system.possessionApproved": false });
    // Pinning, equipping and ammunition never touch it; nor does a GC's own edit.
    const benign = { "system.equipped": true };
    possessionTermGuard(granted, benign, player);
    assert.deepEqual(benign, { "system.equipped": true });
    const byGC = { "system.caliber": 4 };
    possessionTermGuard(granted, byGC, gc);
    assert.deepEqual(byGC, { "system.caliber": 4 });
    // Make personal is the one term change a grant allows; adding another term change to it is not.
    const issued = make("i", {
      pick: "E",
      possessionApproved: true,
      caliber: 1,
      gearCategory: "E",
      possessionSource: ""
    });
    const personal = { "system.possessionSource": "gcGrant", "system.pick": "" };
    possessionTermGuard(issued, personal, player);
    assert.deepEqual(personal, { "system.possessionSource": "gcGrant", "system.pick": "" });
    const sneaky = { "system.possessionSource": "gcGrant", "system.pick": "", "system.caliber": 5 };
    possessionTermGuard(issued, sneaky, player);
    // It stays mission-issued and paid for: no free place for the changed item.
    assert.deepEqual(sneaky, {
      "system.possessionSource": "",
      "system.pick": "E",
      "system.caliber": 5,
      "system.possessionApproved": false
    });
    // What a Request brought is never made personal, by the button or by a direct update.
    const claimed = make("claimed", {
      pick: "E",
      possessionApproved: true,
      caliber: 1,
      gearCategory: "E",
      possessionSource: "",
      reserveAcquisition: { epoch: "m1" }
    });
    const direct = { "system.possessionSource": "gcGrant", "system.pick": "" };
    possessionTermGuard(claimed, direct, player);
    assert.deepEqual(direct, {
      "system.possessionSource": "",
      "system.pick": "E",
      "system.possessionApproved": false
    });
    // A grant whose source is cleared along with a changed term is mission-issued and paid for, not left as neither.
    const cleared = { "system.caliber": 4, "system.possessionSource": "" };
    possessionTermGuard(
      make("g2", { possessionSource: "gcGrant", possessionApproved: true, caliber: 1, gearCategory: "E", pick: "" }),
      cleared,
      player
    );
    assert.deepEqual(cleared, {
      "system.caliber": 4,
      "system.possessionSource": "",
      "system.possessionApproved": false,
      "system.pick": "E"
    });
    // The GC's "no" stands: an owner cannot approve it, whatever the world lets owners confirm.
    const refused = make("refused", { possessionSource: "gcGrant", possessionApproved: false });
    assert.throws(() => possessionTermGuard(refused, { "system.possessionApproved": true }, player), /GC declined/);
    possessionTermGuard(refused, { "system.possessionApproved": true }, gc);
  });
});

test("Make personal names the pick it gives back", () => {
  const system = { gearPicks: { E: { remaining: 0 } } };
  const item = gear("a", "GPS", { pick: "E", possessionApproved: true });
  assert.deepEqual(makePersonalPlan(system, item, NAMES), {
    update: { "system.possessionSource": "gcGrant", "system.pick": "" },
    refund: { pool: "E", name: "Electronics", count: 1, before: 0, after: 1 }
  });
  assert.equal(makePersonalPlan(system, gear("b", "Radio", { pick: "E" }), NAMES), null);
  assert.equal(
    makePersonalPlan(system, gear("c", "Own", { possessionSource: "wealth", possessionApproved: true })),
    null
  );
});

/* ------------------------------------------------------------------ */
/* The sheet's actions and rows                                        */
/* ------------------------------------------------------------------ */

test("a stored loadout is made safe again when it is packed, whoever packs it", () => {
  // The flag is the owner's to write, so a stored entry may claim anything.
  const forged = {
    name: "Forged",
    items: [
      {
        name: "Free cannon",
        type: "weapon",
        _id: "abcdefgh12345678",
        system: {
          caliber: 4,
          pick: "W",
          possessionApproved: true,
          possessionSource: "gcGrant",
          bigStickMissionPick: { missionCaliber: 1 },
          missionCaliberGrant: "x",
          reserveAcquisition: "r1"
        },
        flags: { spycraft2: { approvalAudit: { possessionApproved: { approved: true } } }, other: { kept: 1 } }
      },
      { name: "Not gear", type: "feat", system: {} },
      "nonsense"
    ],
    commonItems: [
      { name: "Tape", type: "gear", system: { pick: "W", possessionApproved: true } },
      { name: "Blade", type: "weapon", system: {} }
    ]
  };
  const system = { missionCaliber: 4, gearPicks: pools({ W: [0, 2] }) };
  const plan = loadoutPlan(system, [], forged);
  assert.equal(plan.add.length, 1);
  const made = plan.add[0];
  for (const key of ["possessionApproved", "possessionSource", "bigStickMissionPick", "missionCaliberGrant"])
    assert.equal(key in made.system, false, key);
  assert.equal("reserveAcquisition" in made.system, false);
  assert.equal("_id" in made, false);
  assert.equal(made.flags.spycraft2, undefined);
  assert.deepEqual(made.flags.other, { kept: 1 });
  // An old Big Stick stamp does not travel: the repacked weapon is over a Caliber I mission like any other.
  assert.equal(isOverCaliber({ missionCaliber: 1, gearPicks: pools({}) }, { ...made, id: "n" }), true);
  assert.deepEqual(
    loadoutCommonItems(forged).map(entry => [entry.name, entry.system.common, entry.system.pick]),
    [["Tape", true, ""]]
  );
  assert.equal("possessionApproved" in loadoutCommonItems(forged)[0].system, false);
  assert.equal(loadoutEntry({ type: "class", name: "x" }), null);
});

test("a loadout with two of an item packs the one that is missing", () => {
  const twin = { name: "Knife", type: "weapon", system: { caliber: 1, pick: "W" } };
  const system = { missionCaliber: 2, gearPicks: pools({ W: [1, 3] }) };
  const carried = gear("k1", "Knife", { pick: "W" }, "weapon");
  const plan = loadoutPlan(system, [carried], { items: [twin, twin] });
  assert.equal(plan.packed.length, 1);
  assert.equal(plan.add.length, 1);
});

test("a waiting request is read by its own fields only; a claimed Request item is never made personal", () => {
  const item = gear("i1", "Real item", { possessionSource: "wealth" });
  const actor = { items: [item] };
  const rows = pendingPossessionRequests(actor, {
    i1: { status: "pending", requestId: "r1", itemId: "other", item: { name: "Fake" }, actor: "Actor.x", terms: 5 },
    i2: { status: "pending", requestId: "r2" },
    i3: { status: "pending" }
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].itemId, "i1");
  assert.equal(rows[0].item, item);
  assert.equal("actor" in rows[0], false);
  assert.equal(rows[0].terms, null);
  // No request id, no request.
  assert.equal(pendingPossessionRequests(actor, { i1: { status: "pending" } }).length, 0);
  const system = { gearPicks: pools({ W: [1, 1] }) };
  const claimed = gear("c", "Claimed", { pick: "W", possessionApproved: true, reserveAcquisition: "a1" }, "weapon");
  assert.equal(makePersonalPlan(system, claimed), null);
  const plain = gear("p", "Plain", { pick: "W", possessionApproved: true }, "weapon");
  assert.ok(makePersonalPlan(system, plain));
});

test("a new source alone ends an approval; a loadout weapon off the mission's list is a conflict", () => {
  const player = { id: "p1", isGM: false };
  const actor = { documentName: "Actor", type: "agent", flags: {}, testUserPermission: () => true };
  const make = system => ({ id: "s", name: "GPS", type: "gear", documentName: "Item", parent: actor, system });
  const before = globalThis.game;
  globalThis.game = { user: player, settings: { get: () => false } };
  try {
    // Issued and approved: naming it a grant without paying back the pick is not Make personal.
    for (const extra of [{}, { reserveAcquisition: { epoch: "m1" } }]) {
      const only = { "system.possessionSource": "gcGrant" };
      possessionTermGuard(
        make({ pick: "E", possessionApproved: true, caliber: 1, gearCategory: "E", possessionSource: "", ...extra }),
        only,
        player
      );
      assert.deepEqual(only, { "system.possessionSource": "", "system.possessionApproved": false });
    }
  } finally {
    globalThis.game = before;
  }
  const system = {
    missionCaliber: 2,
    gearPicks: pools({ W: [0, 2] }),
    gearRestriction: { lists: [{ category: "weapons", names: ["Small pistol"] }] }
  };
  const rifle = { name: "Big rifle", type: "weapon", system: { caliber: 2, pick: "W" } };
  const pistol = { name: "small PISTOL", type: "weapon", system: { caliber: 1, pick: "W" } };
  assert.deepEqual(packConflicts(system, [rifle, pistol], NAMES), [
    { kind: "restricted", name: "Big rifle", before: 0, after: 1 }
  ]);
});

test("a second Raise put back gives the first Raise's mark back; a failed log write does not cost the others theirs", async () => {
  const start = {
    record: { caliber: 2, recordId: "r1" },
    sceneState: { scene: "7", dramatic: false },
    sceneEpoch: "7"
  };
  const first = TODAY_OPS.setCaliber.apply(start, { caliber: 3, expect: 2, rose: true });
  const at3 = { ...start, record: { caliber: 3, recordId: "r1" }, sceneState: clean(first.sceneState) };
  const second = TODAY_OPS.setCaliber.apply(at3, { caliber: 4, expect: 3, rose: true });
  assert.equal(second.sceneState.caliberRoseInScene, 4);
  assert.equal(second.sceneState.caliberRoseBefore, 3);
  const at4 = { ...start, record: { caliber: 4, recordId: "r1" }, sceneState: clean(second.sceneState) };
  const back = TODAY_OPS.setCaliber.apply(at4, { caliber: 3, expect: 4 });
  assert.equal(back.sceneState.caliberRoseInScene, 3);
  assert.equal(back.sceneState.caliberRoseBefore, undefined);
  // Put back past both Raises: no mark is left.
  const gone = TODAY_OPS.setCaliber.apply(at4, { caliber: 2, expect: 4 });
  assert.equal(gone.sceneState.caliberRoseInScene, undefined);

  const written = [];
  const actor = (name, fail) => ({
    uuid: `Actor.${name}`,
    name,
    system: {},
    items: [gear(name, "Cannon", { pick: "W", caliber: 3 }, "weapon")],
    update: async patch => {
      if (fail) throw new Error("locked");
      written.push([name, patch]);
    }
  });
  const warned = [];
  await withGlobals(
    {
      game: { user: { id: "gc", name: "GC", isGM: true }, settings: { get: () => true } },
      ui: { notifications: { warn: text => warned.push(text) } }
    },
    async () => {
      const note = await confirmCaliberDrop({
        before: 3,
        after: 2,
        actors: [actor("Ada", true), actor("Ben", false)],
        confirm: async () => ({ decision: "proceed" })
      });
      const errors = console.error;
      console.error = () => {};
      try {
        assert.deepEqual(await note(), ["Ada"]);
      } finally {
        console.error = errors;
      }
    }
  );
  assert.deepEqual(
    written.map(([name]) => name),
    ["Ben"]
  );
  assert.match(warned[0], /Ada/);
});
