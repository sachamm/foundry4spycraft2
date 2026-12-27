/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Prep's Objectives, Antagonists, Complications and More sections (docs/design/gc-console.md, 6.3). */
import test from "node:test";
import assert from "node:assert/strict";
import { createEnvironment } from "./lib/hbs-harness.mjs";
import {
  checkedMissionRecord,
  completeMissionRecord,
  defaultMissionRecord,
  defaultStoryScene
} from "../module/apps/gc/missions/record.mjs";
import { missionBaseXP } from "../module/rules/gc/mission.mjs";
import { missionCatalog } from "../module/rules/gc/mission-catalog.mjs";
import { GC_DATA } from "../module/rules/gc-tables.mjs";
import { SECURITY_DEVICES } from "../module/rules/gc/security.mjs";
import { ROW_OPS } from "../module/apps/gc/missions/console/prep/rows.mjs";
import { listedIn, prepSections, sectionLabels } from "../module/apps/gc/missions/console/prep/sections-view.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

globalThis.foundry ??= {
  utils: {
    randomID: () => Math.random().toString(36).slice(2, 18),
    escapeHTML
  }
};
const { antagonistEditForm, changedFields, complicationArgs, complicationForm, SECTIONS } =
  await import("../module/apps/gc/missions/console/prep/sections.mjs");

const scene = (sort, kind, title, change = {}) => ({ ...defaultStoryScene(kind), sort, title, ...change });
const paperMoon = (change = {}) => ({
  ...defaultMissionRecord(),
  name: "Paper Moon",
  objectives: [
    { id: "o1", name: "Photograph the ledger", grade: 3, critical: true },
    { id: "o2", name: "Leave unseen", grade: 2, secondary: true },
    { id: "o3", name: "Plant the bug", grade: 1 }
  ],
  antagonists: [
    { id: "n1", name: "Dr. Kray", type: "special", full: true },
    { id: "n2", name: "Gate guard", type: "standard", xp: 40 }
  ],
  security: [{ key: "s1", id: "alarm", name: "Alarm grid (PR 3)", pr: 3, xp: 50, count: 2 }],
  otherComplications: [{ key: "c1", name: "The buyer is early", xp: -25 }],
  bundle: [{ key: "b1", name: "Night glasses", caliber: 2, count: 1 }],
  scriptedEvents: [{ key: "e1", name: "Phone line cut", dice: 2 }],
  storyScenes: {
    i: scene(0, "intel", "", { antagonists: [{ key: "n2", place: 1 }] }),
    a: scene(1, "standard", "Embassy reception", {
      objectives: ["o1", "o2"],
      antagonists: [{ key: "n1", place: 1, mayTurnUp: true }],
      complications: ["s1"],
      events: ["e1"]
    }),
    b: scene(2, "dramatic", "The cipher room", { objectives: ["o1"] }),
    x: scene(9, "standard", "A chase", { extra: true, objectives: ["o2"] })
  },
  ...change
});
const current = (record = paperMoon()) => ({ journalId: "pm", inPlay: false, record, sceneState: {} });
const apply = (name, args, record = paperMoon()) => ROW_OPS[name].apply(current(record), args);
const after = (name, args, record = paperMoon()) => ({ ...record, ...apply(name, args, record).record });
const valid = record => assert.doesNotThrow(() => checkedMissionRecord(completeMissionRecord(record)));

test("an objective's and an antagonist's own fields change one operation at a time", () => {
  const objective = after("updateObjective", {
    id: "o2",
    changes: { name: " Leave  unseen by the guard ", grade: 4, critical: true, secondary: false }
  }).objectives[1];
  assert.deepEqual(objective, {
    id: "o2",
    name: "Leave unseen by the guard",
    grade: 4,
    critical: true,
    secondary: false
  });
  assert.throws(() => apply("updateObjective", { id: "o2", changes: { name: "" } }), /Name the objective/);
  assert.throws(() => apply("updateObjective", { id: "zz", changes: { grade: 2 } }), /no longer in the mission/);
  assert.throws(() => apply("updateObjective", { id: "o2", changes: { complete: true } }), RangeError);
  const npc = after("updateAntagonist", {
    id: "n2",
    changes: { name: "Gate sergeant", type: "special", xp: "55", full: true }
  }).antagonists[1];
  assert.deepEqual(npc, { id: "n2", name: "Gate sergeant", type: "special", xp: 55, full: true });
  assert.equal(after("updateAntagonist", { id: "n2", changes: { xp: -3, type: "villain" } }).antagonists[1].xp, 0);
  // Made standard, a full special NPC stops being full; a number too large to be finite is 0.
  const special = paperMoon({ antagonists: [paperMoon().antagonists[0], npc] });
  const plain = after("updateAntagonist", { id: "n2", changes: { type: "standard", xp: "1e309" } }, special)
    .antagonists[1];
  assert.deepEqual([plain.type, plain.full, plain.xp], ["standard", false, 0]);
  // Asked to be full while standard (another GC may have changed its type): refused, so the GC sees why.
  assert.throws(() => apply("updateAntagonist", { id: "n2", changes: { full: true } }), /is standard now/);
  assert.throws(() => apply("updateAntagonist", { id: "n2", changes: { encountered: true } }), RangeError);
  const other = after("updateComplication", { key: "c1", changes: { name: "The buyer is late", xp: 30.7 } })
    .otherComplications[0];
  assert.deepEqual(other, { key: "c1", name: "The buyer is late", xp: 30 });
  assert.throws(() => apply("updateComplication", { key: "s1", changes: { xp: 1 } }), /no longer in the mission/);
  valid(after("updateObjective", { id: "o1", changes: { grade: 5 } }));
});

test("a complication of each kind joins its own list", () => {
  const quality = GC_DATA.campaignQualities.find(entry => !entry.seasonOnly).id;
  let record = after("addComplication", { kind: "quality", key: "k1", quality });
  assert.deepEqual(record.qualities.at(-1), { id: quality, scripted: true });
  assert.throws(() => apply("addComplication", { kind: "quality", key: "k2", quality }, record), /already scripted/);
  record = after(
    "addComplication",
    { kind: "security", key: "k3", id: "lock", name: "Lock (PR 4)", pr: 4, xp: 80, count: 3 },
    record
  );
  assert.deepEqual(record.security.at(-1), { key: "k3", id: "lock", name: "Lock (PR 4)", xp: 80, count: 3, pr: 4 });
  record = after(
    "addComplication",
    { kind: "gear", key: "k4", id: "list", names: ["Pistol", " ", "Lockpicks"] },
    record
  );
  assert.deepEqual(record.gearRestrictions.at(-1), { key: "k4", id: "list", count: 1, names: ["Pistol", "Lockpicks"] });
  record = after("addComplication", { kind: "exposure", key: "k5", id: "honor" }, record);
  record = after("addComplication", { kind: "exposure", key: "k6", id: "honor" }, record);
  assert.deepEqual(record.exposure, [{ key: "k6", id: "honor" }]);
  // One with a result in play is not replaced.
  const resulted = structuredClone(record);
  resulted.exposure[0].counted = true;
  assert.throws(
    () => apply("addComplication", { kind: "exposure", key: "k9", id: "honor" }, resulted),
    /already has a result in play/
  );
  // Removed, added again, then Undo: the one added again stands (one of each).
  const removal = apply("removeRow", { list: "exposure", key: "k6" }, record);
  const again = after(
    "addComplication",
    { kind: "exposure", key: "k10", id: "honor" },
    { ...record, ...removal.record }
  );
  assert.throws(() => apply("restoreRow", removal.result, again), /already in the mission again/);
  record = after("addComplication", { kind: "bundle", key: "k7", name: "", caliber: 9, count: 0 }, record);
  assert.deepEqual(record.bundle.at(-1), { key: "k7", name: "Gear pick", caliber: 5, count: 1 });
  assert.equal(
    after("addComplication", { kind: "other", key: "kx", name: "Fog", xp: "1e309" }).otherComplications.at(-1).xp,
    0
  );
  assert.equal(
    after("addComplication", { kind: "bundle", key: "ky", name: "Kit", caliber: 1, count: 100 }).bundle.at(-1).count,
    99
  );
  record = after("addComplication", { kind: "other", key: "k8", name: "Rain", xp: "15" }, record);
  assert.deepEqual(record.otherComplications.at(-1), { key: "k8", name: "Rain", xp: 15 });
  valid(record);
  assert.throws(() => apply("addComplication", { kind: "other", key: "k9", name: " " }), /Name the complication/);
  assert.throws(() => apply("addComplication", { kind: "security", key: "k9", id: "lock" }), TypeError);
  // A direct caller's empty Power Rating is left out, and negative XP is 0, as the dialog makes it.
  const bare = after("addComplication", { kind: "security", key: "kz", id: "lock", pr: "", xp: -20 }).security.at(-1);
  assert.deepEqual([bare.pr, bare.xp], [undefined, 0]);
  assert.equal(
    after("addComplication", { kind: "security", key: "kn", id: "lock", pr: null, xp: 5 }).security.at(-1).pr,
    undefined
  );
  assert.throws(() => apply("addComplication", { kind: "weather", key: "k9" }), RangeError);
  assert.throws(() => apply("addComplication", { kind: "other", key: "a.b", name: "Dotted" }), TypeError);
});

test("a removed row leaves every story scene that listed it, and comes back where it was", () => {
  const removed = apply("removeRow", { list: "objectives", key: "o2" });
  assert.deepEqual(
    removed.record.objectives.map(row => row.id),
    ["o1", "o3"]
  );
  assert.deepEqual(removed.record.storyScenes.a.objectives, ["o1"]);
  assert.deepEqual(removed.record.storyScenes.x.objectives, []);
  assert.deepEqual(removed.result, {
    list: "objectives",
    key: "o2",
    row: { id: "o2", name: "Leave unseen", grade: 2, secondary: true },
    at: 1,
    listings: { a: "o2", x: "o2" },
    listingAt: { a: 1, x: 0 }
  });
  const gone = { ...paperMoon(), ...removed.record };
  const back = after("restoreRow", removed.result, gone);
  assert.deepEqual(
    back.objectives.map(row => row.id),
    ["o1", "o2", "o3"]
  );
  assert.deepEqual(back.storyScenes.a.objectives, ["o1", "o2"]);
  assert.deepEqual(back.storyScenes.x.objectives, ["o2"]);
  assert.throws(() => apply("restoreRow", removed.result), /already back/);
  // An NPC removed, then its world copy added (same compendium type), then Undo: the copy's row stands.
  const kray = {
    ...paperMoon(),
    antagonists: [
      { id: "k1", name: "Kray", uuid: "Compendium.sc2.npcs.Actor.kray", typeKey: "Compendium.sc2.npcs.Actor.kray" }
    ]
  };
  const dropped = apply("removeRow", { list: "antagonists", key: "k1" }, kray);
  const copy = { ...kray, ...dropped.record };
  copy.antagonists = [{ id: "k2", name: "Kray", uuid: "Actor.copy", typeKey: "Compendium.sc2.npcs.Actor.kray" }];
  assert.throws(() => apply("restoreRow", dropped.result, copy), /already among the mission's antagonists again/);
  // Removed before its story scene was played, put back after: it was not there, so it counts nothing there.
  const early = apply("removeRow", { list: "security", key: "s1" });
  const played = { ...paperMoon(), ...early.record };
  played.storyScenes = { ...played.storyScenes, a: { ...played.storyScenes.a, played: { order: 1, rows: {} } } };
  assert.equal(after("restoreRow", early.result, played).storyScenes.a.played.rows.s1, "nothere");
  // The first of several listings goes back first, not last.
  const first = apply("removeRow", { list: "objectives", key: "o1" });
  assert.deepEqual(after("restoreRow", first.result, { ...paperMoon(), ...first.record }).storyScenes.a.objectives, [
    "o1",
    "o2"
  ]);
  valid(back);

  // An NPC's listing keeps how many to place and "may turn up".
  const npc = apply("removeRow", { list: "antagonists", key: "n1" });
  assert.deepEqual(npc.result.listings, { a: { key: "n1", place: 1, mayTurnUp: true } });
  assert.deepEqual(npc.record.storyScenes.a.antagonists, []);
  const restored = after("restoreRow", npc.result, { ...paperMoon(), ...npc.record });
  assert.deepEqual(restored.storyScenes.a.antagonists, [{ key: "n1", place: 1, mayTurnUp: true }]);

  // A security device leaves "Complications here"; a scripted event leaves Events; a bundle pick is listed nowhere.
  assert.deepEqual(apply("removeRow", { list: "security", key: "s1" }).record.storyScenes.a.complications, []);
  assert.deepEqual(apply("removeRow", { list: "scriptedEvents", key: "e1" }).record.storyScenes.a.events, []);
  const pick = apply("removeRow", { list: "bundle", key: "b1" });
  assert.deepEqual(pick.record, { bundle: [] });
  // A story scene removed in between no longer lists the row put back.
  const fewer = { ...gone, storyScenes: { a: gone.storyScenes.a } };
  assert.deepEqual(Object.keys(after("restoreRow", removed.result, fewer).storyScenes), ["a"]);
  assert.throws(() => apply("removeRow", { list: "objectives", key: "zz" }), /no longer in the mission/);
  assert.throws(() => apply("removeRow", { list: "team", key: "a1" }), RangeError);
});

test("a row that already has a result in play stays in the mission", () => {
  const record = paperMoon();
  record.objectives[0].complete = true;
  record.antagonists[1].encountered = true;
  record.storyScenes.a.played = { rows: { s1: "overcome" } };
  for (const [list, key] of [
    ["objectives", "o1"],
    ["antagonists", "n2"],
    ["security", "s1"]
  ])
    assert.throws(() => apply("removeRow", { list, key }, record), /already has a result in play: it stays/);
  assert.doesNotThrow(() => apply("removeRow", { list: "objectives", key: "o3" }, record));
  // "Not here", what Stop counting writes down, is no result.
  record.storyScenes.a.played.rows.o2 = "nothere";
  assert.doesNotThrow(() => apply("removeRow", { list: "objectives", key: "o2" }, record));
  // Ignored still earns half its XP: kept, listed in no story scene or mission-wide alike.
  const ignored = paperMoon();
  ignored.security[0].ignored = true;
  ignored.otherComplications[0].ignored = true;
  ignored.storyScenes.a.complications = [];
  for (const [list, key] of [
    ["security", "s1"],
    ["otherComplications", "c1"]
  ])
    assert.throws(() => apply("removeRow", { list, key }, ignored), /already has a result in play: it stays/);
});

test("a complication a played story scene counts from its listing alone also stays", () => {
  const record = paperMoon();
  record.storyScenes.a.played = { order: 1, rows: {} };
  // Listed in a played story scene, nothing pressed: it counts there all the same (counts.mjs rowState).
  assert.throws(() => apply("removeRow", { list: "security", key: "s1" }, record), /already has a result in play/);
  // Pressed "not here" there, it counts nothing and can go, listed or not.
  record.storyScenes.a.played.rows.s1 = "nothere";
  assert.doesNotThrow(() => apply("removeRow", { list: "security", key: "s1" }, record));
  // An NPC pressed "not faced" likewise.
  record.storyScenes.a.played.rows.n2 = "notfaced";
  assert.doesNotThrow(() => apply("removeRow", { list: "antagonists", key: "n2" }, record));
});

test("where a row is listed: story scene numbers, the Intel Phase, an extra story scene, or nowhere", () => {
  const record = paperMoon();
  assert.equal(listedIn(record, "objectives", "o1"), "In: 1, 2");
  assert.equal(listedIn(record, "objectives", "o2"), "In: 1, extra");
  assert.equal(listedIn(record, "objectives", "o3"), "In no story scene");
  assert.equal(listedIn(record, "antagonists", "n2"), "In: Intel");
  assert.equal(listedIn(record, "complications", "s1"), "In: 1");
});

const sections = (change = {}) => {
  const record = paperMoon();
  return prepSections({
    record,
    missionId: "pm",
    xpRows: missionBaseXP(record, missionCatalog, { planned: true }).rows,
    lookup: missionCatalog,
    ...change
  });
};

test("the sections: a count, the XP of their rows, tags and where each row is listed", () => {
  const { objectives, antagonists, complications, more } = sections({ open: { antagonists: true } });
  assert.equal(objectives.summary, "Objectives (3)");
  assert.equal(objectives.xp, "225 XP", "Photograph the ledger counts in both its story scenes");
  assert.equal(objectives.open, false);
  assert.deepEqual(
    objectives.rows.map(row => [row.name, row.detail, row.tags, row.where, row.unlisted]),
    [
      ["Photograph the ledger", "grade 3", ["critical"], "In: 1, 2", false],
      ["Leave unseen", "grade 2", ["secondary"], "In: 1, extra", false],
      ["Plant the bug", "grade 1", [], "In no story scene", true]
    ]
  );
  assert.equal(antagonists.summary, "Antagonists (2)");
  assert.equal(antagonists.open, true);
  assert.match(antagonists.xp, /^\d[\d,]* XP$/);
  assert.deepEqual(
    antagonists.rows.map(row => [row.name, row.detail, row.where]),
    [
      ["Dr. Kray", "full special", "In: 1"],
      ["Gate guard", "standard, 40 XP", "In: Intel"]
    ]
  );
  assert.equal(complications.summary, "Complications (4)");
  assert.deepEqual(
    complications.rows.map(row => [row.list, row.key, row.name, row.kind, row.detail, !!row.canEdit]),
    [
      ["security", "s1", "Alarm grid (PR 3) × 2", "security", "+100 XP", false],
      ["bundle", "b1", "Night glasses (Caliber II)", "mission bundle", "−20 XP", false],
      ["otherComplications", "c1", "The buyer is early", "", "−25 XP", true],
      ["scriptedEvents", "e1", "Phone line cut", "scripted event, 2 GC dice", "", false]
    ]
  );
  assert.deepEqual(more, { open: false, tools: [] });
});

test("an empty section says what it is for; a catalog row takes its name and XP from the rules' tables", () => {
  const quality = GC_DATA.campaignQualities.find(entry => !entry.seasonOnly),
    gear = GC_DATA.tables.gearRestrictions[0],
    exposure = GC_DATA.tables.exposure[0];
  const blocks = prepSections({
    record: {
      ...defaultMissionRecord(),
      qualities: [
        { id: quality.id, scripted: true },
        { id: "spent", scripted: false }
      ],
      gearRestrictions: [
        { key: "g1", id: gear.id, count: 1 },
        { key: "g2", id: gear.id, count: 1, names: ["Pistol", "Lockpicks"] }
      ],
      exposure: [{ key: "x1", id: exposure.id }]
    },
    missionId: "pm",
    lookup: missionCatalog
  });
  assert.equal(blocks.objectives.none, true);
  assert.equal(blocks.objectives.xp, "");
  assert.match(blocks.objectives.empty, /^No objectives yet\./);
  assert.match(blocks.antagonists.empty, /^No antagonists yet\./);
  assert.deepEqual(
    blocks.complications.rows.map(row => [row.list, row.key, row.name, row.kind]),
    [
      ["qualities", quality.id, quality.name, "campaign quality"],
      ["gearRestrictions", "g1", gear.name, "gear restriction"],
      // The allowed names tell two restrictions of one kind apart.
      ["gearRestrictions", "g2", `${gear.name}: Pistol, Lockpicks`, "gear restriction"],
      ["exposure", "x1", exposure.objective, "exposure objective"]
    ]
  );
});

test("More mission tools offers another workstream's tool only once it is registered and applies", () => {
  const has = name => ["showGuide", "recordExposure", "raiseCaliber"].includes(name);
  assert.deepEqual(
    sections({ has, guide: { canShow: true }, world: { planned: true } }).more.tools.map(tool => tool.action),
    ["raiseCaliber", "showGuide"]
  );
  // Record exposure infraction moved to the persistent top pane, so it is no longer duplicated in More mission tools.
  assert.deepEqual(
    sections({ has, guide: { canShow: false }, world: { inSetting: true } }).more.tools.map(tool => tool.action),
    []
  );
  assert.deepEqual(sections({ guide: { canShow: true }, world: { planned: true, inSetting: true } }).more.tools, []);
  assert.equal(sections({ has, guide: { canShow: true } }).more.tools[0].key, "pm");
});

test("Add complication: one form for eight kinds, and what each tells the operation", () => {
  const form = complicationForm({ threatLevel: 4, another: true });
  assert.equal([...form.matchAll(/<select name="kind"[^>]*>([\s\S]*?)<\/select>/g)][0][1].match(/<option /g).length, 8);
  assert.match(form, /name="pr" min="1" value="4"/);
  assert.match(form, /name="another" checked/);
  for (const name of [
    "quality",
    "security",
    "deviceXP",
    "gear",
    "allowedNames",
    "exposure",
    "name",
    "caliber",
    "xp",
    "count"
  ])
    assert.match(
      form,
      new RegExp(`data-when="kind=[a-z|]+">[^<]*<(?:select|input|textarea)[^>]* name="${name}"`),
      name
    );

  const device = SECURITY_DEVICES.find(entry => Number.isFinite(entry.xp)) ?? SECURITY_DEVICES[0];
  const security = complicationArgs({ kind: "security", security: device.id, pr: "3", deviceXP: "60", count: "2" });
  assert.equal(security.kind, "security");
  assert.equal(security.id, device.id);
  assert.equal(security.count, 2);
  assert.match(security.name, / \(PR 3\)$/);
  assert.ok(Number.isFinite(security.xp));

  const quality = GC_DATA.campaignQualities.find(entry => !entry.seasonOnly);
  assert.deepEqual(complicationArgs({ kind: "quality", quality: quality.id }), {
    kind: "quality",
    quality: quality.id
  });
  // A quality already in force this season, or already scripted, is refused before anything is written.
  assert.throws(
    () => complicationArgs({ kind: "quality", quality: quality.id }, { season: { qualities: [quality.id] } }),
    /already in force/
  );
  assert.throws(
    () =>
      complicationArgs(
        { kind: "quality", quality: quality.id },
        { record: { qualities: [{ id: quality.id, scripted: true }] } }
      ),
    /already in force/
  );
  const seasonOnly = GC_DATA.campaignQualities.find(entry => entry.seasonOnly);
  assert.throws(() => complicationArgs({ kind: "quality", quality: seasonOnly.id }), /whole season/);

  const gear = GC_DATA.tables.gearRestrictions.find(entry => !entry.data?.allowed);
  assert.deepEqual(complicationArgs({ kind: "gear", gear: gear.id, allowedNames: "Pistol" }), {
    kind: "gear",
    id: gear.id
  });
  assert.throws(() => complicationArgs({ kind: "gear", gear: "nope" }), /Choose a gear restriction/);
  const exposure = GC_DATA.tables.exposure[0];
  assert.deepEqual(complicationArgs({ kind: "exposure", exposure: exposure.id }), {
    kind: "exposure",
    id: exposure.id
  });
  // One already there with a result in play: refused while the dialog is still open.
  assert.throws(
    () =>
      complicationArgs(
        { kind: "exposure", exposure: exposure.id },
        { record: { exposure: [{ key: "x1", id: exposure.id, counted: true }] } }
      ),
    /already has a result in play/
  );
  assert.deepEqual(complicationArgs({ kind: "bundle", name: " Night glasses ", caliber: "2", count: "" }), {
    kind: "bundle",
    name: "Night glasses",
    caliber: 2,
    count: 1
  });
  assert.deepEqual(complicationArgs({ kind: "timelimit" }), { kind: "timelimit" });
  assert.throws(
    () => complicationArgs({ kind: "timelimit" }, { record: { timeLimit: true } }),
    /already has a time limit/
  );
  assert.deepEqual(complicationArgs({ kind: "common", count: "5" }), { kind: "common", count: 5 });
  assert.deepEqual(complicationArgs({ kind: "other", name: "Rain", xp: "15" }), {
    kind: "other",
    name: "Rain",
    xp: 15
  });
  assert.throws(() => complicationArgs({ kind: "other", name: " " }), /Name the complication/);
});

test("Edit antagonist shows the row's own name, type, XP and full special tick", () => {
  const form = antagonistEditForm({ name: 'Dr. "Kray"', type: "special", xp: 120, full: true });
  assert.match(form, /name="name" maxlength="120" value="Dr. &quot;Kray&quot;" data-sc2-first/);
  assert.match(form, /<option value="special" selected>/);
  assert.match(form, /name="xp" min="0" value="120"/);
  assert.match(form, /name="full" checked/);
  assert.doesNotMatch(antagonistEditForm({ name: "Guard" }), /checked|value="special" selected/);
  // A row typed with no NPC actor offers one to link; a linked row does not.
  const choices = [{ uuid: "Actor.g", name: "Guard", source: "World" }];
  assert.match(
    antagonistEditForm({ name: "Dock guard" }, choices),
    /<select name="uuid"><option value="" selected>None yet<\/option><option value="Actor.g">Guard \(World\)<\/option>/
  );
  assert.doesNotMatch(antagonistEditForm({ name: "Guard", uuid: "Actor.g" }, choices), /name="uuid"/);
});

const TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/prep/prep.hbs";
test("Prep draws the three sections and More, every button named and found again by its own data", () => {
  const blocks = sections({
    open: { objectives: true, complications: true, more: true },
    has: () => true,
    guide: { canShow: true }
  });
  const s = sectionLabels();
  const block = (part, add, edit) => ({
    ...part,
    add,
    quick: { list: part.id, label: `New ${part.id}`, placeholder: "Dock guard 120", tip: `Adds to ${part.id}.` },
    rows: part.rows.map(row => ({ ...row, list: row.list ?? part.id, edit: row.list && !row.canEdit ? "" : edit })),
    removed: part.id === "objectives" ? { text: "Removed Tail the courier." } : null
  });
  const context = {
    missionId: "pm",
    t: { add: "Add" },
    s,
    lower: [
      block(blocks.objectives, { action: "prepAddObjective", label: s.addObjective }, "prepEditObjective"),
      block(blocks.antagonists, { action: "prepAddAntagonist", label: s.addAntagonist }, "prepEditAntagonist"),
      block(blocks.complications, { action: "prepAddComplication", label: s.addComplication }, "prepEditComplication")
    ],
    more: blocks.more
  };
  const html = createEnvironment().render(TEMPLATE, context, { root: context });
  const lower = html.slice(html.indexOf('data-section="objectives"'));
  assert.match(
    lower,
    /data-section="objectives" open>\s*<summary><span class="gc-section-title">Objectives \(3\)<\/span><span class="gc-note">225 XP<\/span><\/summary>/
  );
  assert.match(lower, /data-section="antagonists">/);
  assert.match(
    lower,
    /Removed Tail the courier\.<\/span>\s*<button type="button" class="sc2-action" data-action="prepUndoRow">Undo<\/button>/
  );
  assert.equal([...lower.matchAll(/data-action="prepEditObjective"/g)].length, 3);
  assert.equal([...lower.matchAll(/data-action="prepEditComplication"/g)].length, 1);
  assert.equal([...lower.matchAll(/data-action="prepRemoveRow"/g)].length, 9);
  assert.match(lower, /aria-label="Remove: Alarm grid \(PR 3\) × 2"/);
  assert.match(lower, /grade 3, critical · In: 1, 2<\/span>/);
  assert.match(lower, /data-action="prepGcNotes"/);
  // Each section's quick-add line (v18 19.2): a named field, its Add, then the full dialog's button.
  assert.equal([...lower.matchAll(/<input type="text" name="prepQuickRow" data-list="(\w+)"/g)].length, 3);
  assert.match(lower, /data-focus-key="quick-antagonists" maxlength="120"\s+aria-label="New antagonists"/);
  // Its Add says what it writes (style guide 7.7).
  assert.equal(
    [...lower.matchAll(/data-action="prepQuickRow" data-list="(\w+)" data-tooltip="Adds to \1\.">Add<\/button>/g)]
      .length,
    3
  );
  assert.match(lower, /data-action="showGuide" data-key="pm">Show the first mission guide<\/button>/);
  // A summary holds text only (style guide 6.9).
  for (const [, summary] of lower.matchAll(/<summary>([\s\S]*?)<\/summary>/g))
    assert.doesNotMatch(summary, /<button|<input|<select/);
  const buttons = [...lower.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)];
  for (const [button, attrs, inner] of buttons) {
    assert.match(attrs, /type="button"/, button);
    assert.ok(inner.trim(), button);
  }
  const keys = buttons.map(([, attrs]) =>
    ["data-action", "data-list", "data-key", "data-from"]
      .map(name => new RegExp(`${name}="([^"]*)"`).exec(attrs)?.[1] ?? "")
      .join("|")
  );
  assert.deepEqual(
    keys.filter((key, index) => keys.indexOf(key) !== index),
    []
  );
  // Every action the sections draw is one the view registers, or another workstream's tool drawn from data.
  for (const [, action] of lower.matchAll(/data-action="(prep\w+)"/g))
    assert.ok(["prepXPBreakdown", "prepQuickRow"].includes(action) || action in SECTIONS.actions, action);
});

test("an Edit dialog sends only what the GC changed, a field drawn from a missing value included", () => {
  // An NPC stored with no XP and no type is drawn as 0 XP, standard: saving a new name sends the name alone.
  const drawn = { name: "Gate guard", type: "standard", xp: 0, full: false };
  assert.deepEqual(changedFields(drawn, { name: "Gate sergeant", type: "standard", xp: 0, full: false }), {
    name: "Gate sergeant"
  });
  assert.deepEqual(changedFields(drawn, { ...drawn }), {});
  assert.deepEqual(changedFields(drawn, { ...drawn, full: true, xp: 40 }), { full: true, xp: 40 });
});

test("timeLimit and bundleCommonItems render with signed XP and support Add, Remove, and Undo", () => {
  // Add timeLimit, refuse duplicate, remove, refuse when ignored, restore, refuse restore when present.
  let record = after("addComplication", { kind: "timelimit", key: "tl1" });
  assert.equal(record.timeLimit, true);
  assert.throws(() => apply("addComplication", { kind: "timelimit", key: "tl2" }, record), /already has a time limit/);

  const shown = prepSections({ record, missionId: "pm", lookup: missionCatalog }).complications.rows;
  assert.ok(
    shown.some(
      row => row.list === "timeLimit" && row.key === "timeLimit" && row.name === "Time limit" && row.detail === "+50 XP"
    )
  );

  const ignored = { ...record, timeLimit: { ignored: true } };
  const ignoredRows = prepSections({ record: ignored, missionId: "pm", lookup: missionCatalog }).complications.rows;
  assert.ok(ignoredRows.some(row => row.list === "timeLimit" && row.detail === "+25 XP"));
  assert.throws(
    () => apply("removeRow", { list: "timeLimit", key: "timeLimit" }, ignored),
    /already has a result in play/
  );

  const removedTl = apply("removeRow", { list: "timeLimit", key: "timeLimit" }, record);
  assert.deepEqual(removedTl.record, { timeLimit: false });
  assert.deepEqual(removedTl.result, {
    list: "timeLimit",
    key: "timeLimit",
    row: { value: true },
    at: null,
    listings: {},
    listingAt: {}
  });
  const withoutTl = { ...record, ...removedTl.record };
  assert.throws(
    () => apply("removeRow", { list: "timeLimit", key: "timeLimit" }, withoutTl),
    /no longer in the mission/
  );
  const restoredTl = after("restoreRow", removedTl.result, withoutTl);
  assert.equal(restoredTl.timeLimit, true);
  assert.throws(() => apply("restoreRow", removedTl.result, restoredTl), /already back/);

  // Add bundleCommonItems, accumulate up to 1000, render singular/plural, remove, restore.
  record = after("addComplication", { kind: "common", key: "cm1", count: 1 }, paperMoon());
  assert.equal(record.bundleCommonItems, 1);
  let commonRows = prepSections({ record, missionId: "pm", lookup: missionCatalog }).complications.rows;
  assert.ok(
    commonRows.some(
      row =>
        row.list === "bundleCommonItems" &&
        row.key === "bundleCommonItems" &&
        row.name === "1 Common Item" &&
        row.detail === "−1 XP" &&
        row.kind === "mission bundle"
    )
  );
  record = after("addComplication", { kind: "common", key: "cm2", count: 4 }, record);
  assert.equal(record.bundleCommonItems, 5);
  commonRows = prepSections({ record, missionId: "pm", lookup: missionCatalog }).complications.rows;
  assert.ok(
    commonRows.some(row => row.list === "bundleCommonItems" && row.name === "5 Common Items" && row.detail === "−5 XP")
  );
  assert.equal(after("addComplication", { kind: "common", key: "cm3", count: 999 }, record).bundleCommonItems, 1000);

  const removedCommon = apply("removeRow", { list: "bundleCommonItems", key: "bundleCommonItems" }, record);
  assert.deepEqual(removedCommon.record, { bundleCommonItems: 0 });
  assert.deepEqual(removedCommon.result, {
    list: "bundleCommonItems",
    key: "bundleCommonItems",
    row: { count: 5 },
    at: null,
    listings: {},
    listingAt: {}
  });
  const withoutCommon = { ...record, ...removedCommon.record };
  assert.throws(
    () => apply("removeRow", { list: "bundleCommonItems", key: "bundleCommonItems" }, withoutCommon),
    /no longer in the mission/
  );
  const restoredCommon = after("restoreRow", removedCommon.result, withoutCommon);
  assert.equal(restoredCommon.bundleCommonItems, 5);
  assert.throws(() => apply("restoreRow", removedCommon.result, restoredCommon), /already back/);
  valid(restoredCommon);
});
