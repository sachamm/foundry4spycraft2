import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { markSource, markPlan, markRecordValid, markDisclosurePlan, markRows } from "../module/rules/mark.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
let session = "s",
  serial = 0,
  posts = [],
  mode = "",
  postFails = false,
  commitPost = false,
  writeHook = null,
  dialogHook = null;
const state = (count = 2) => ({
    activeFeatNames: ["Mark"],
    activeFeatSelections: Array.from({ length: count }, () => ({ name: "Style selection", tree: "style" })),
    resourceUses: {},
    actionDice: { value: 0, max: 3 },
    usagePeriods: { session }
  }),
  input = {
    target: "QA character",
    skills: ["athletics", "drive", "resolve"],
    lineOfSightConfirmed: true,
    freeActionConfirmed: true
  },
  combat = { id: "c", started: true, combatantId: "t", round: 1, turn: 0, ownTurnIndex: 0 },
  disclosure = {
    bonuses: { athletics: 5, drive: -2, resolve: 0 },
    contexts: { athletics: "Strength", drive: "Dexterity", resolve: "Constitution" },
    confirmed: true
  };
const record = () => ({
  id: "mark_test",
  ...markPlan(state(), cfg, null, input),
  use: { epoch: session, used: 1 },
  at: 126,
  disclosure: null
});
test("all 4060 distinct three-skill sets are legal and all active Style selection counts set the exact session budget", () => {
  const keys = Object.keys(cfg.skills),
    s = state();
  let count = 0;
  for (let a = 0; a < keys.length; a++)
    for (let b = a + 1; b < keys.length; b++)
      for (let c = b + 1; c < keys.length; c++) {
        const skills = [keys[a], keys[b], keys[c]],
          p = markPlan(s, cfg, null, { ...input, skills });
        assert.deepEqual(p.skills, skills);
        count++;
      }
  assert.equal(count, 4060);
  for (let n = 1; n <= 20; n++) {
    const s = state(n);
    s.activeFeatSelections.push({ tree: "gear" });
    assert.equal(markSource(s).limit, n);
  }
  assert.equal(markSource(state(0)), null);
  const absent = state();
  absent.activeFeatNames = [];
  assert.equal(markSource(absent), null);
});
test("exactly one named character, strict LOS/free-action facts and three distinct canonical skills are required", () => {
  for (const patch of [
    { target: "" },
    { target: "x".repeat(201) },
    { lineOfSightConfirmed: false },
    { lineOfSightConfirmed: "true" },
    { freeActionConfirmed: false },
    { skills: ["drive", "drive", "resolve"] },
    { skills: ["drive", "resolve"] },
    { skills: ["drive", "resolve", "notice", "analysis"] },
    { skills: ["drive", "resolve", "missing"] },
    { skills: "drive" }
  ])
    assert.throws(() => markPlan(state(), cfg, null, { ...input, ...patch }));
});
test("combat requires own Count, while free actions outside combat and Held are permitted; blind, Pinned, Refresh and collapse states block", () => {
  assert.ok(markPlan(state(), cfg, null, input));
  assert.ok(markPlan(state(), cfg, combat, input));
  assert.throws(() => markPlan(state(), cfg, { ...combat, turn: 1 }, input), /Initiative/);
  assert.throws(() => markPlan(state(), cfg, { ...combat, combatantId: "" }, input), /Initiative/);
  const held = state();
  held.conditionContext = { held: true };
  assert.ok(markPlan(held, cfg, null, input));
  for (const conditionContext of [{ blinded: true }, { pinned: true }, { stunned: true }, { unconscious: true }])
    assert.throws(() => markPlan({ ...state(), conditionContext }, cfg, combat, input));
  assert.throws(
    () =>
      markPlan({ ...state(), refreshAction: { state: "waiting", combatId: "c", startRound: 1 } }, cfg, combat, input),
    /Refresh/
  );
  assert.throws(() => markPlan({ ...state(), abilities: { int: { value: 0 } } }, cfg, combat, input));
});
test("use/epoch receipts are required and all three GC bonuses may be positive, zero or negative with context", () => {
  const r = record();
  assert.equal(markRecordValid(r, cfg), true);
  for (const patch of [
    { use: { epoch: "x", used: 1 } },
    { use: { epoch: session, used: 0 } },
    { use: { epoch: session, used: 3 } },
    { skills: ["drive"] },
    { at: NaN }
  ])
    assert.equal(markRecordValid({ ...r, ...patch }, cfg), false);
  const d = markDisclosurePlan(r, cfg, disclosure);
  assert.deepEqual(d.bonuses, disclosure.bonuses);
  for (const patch of [
    { confirmed: false },
    { bonuses: { drive: 2 } },
    { bonuses: { ...disclosure.bonuses, extra: 1 } },
    { bonuses: { ...disclosure.bonuses, drive: 2.5 } },
    { bonuses: { ...disclosure.bonuses, drive: "2" } },
    { contexts: { wrong: "x" } }
  ])
    assert.throws(() => markDisclosurePlan(r, cfg, { ...disclosure, ...patch }));
  assert.throws(() => markDisclosurePlan({ ...r, disclosure: d }, cfg, disclosure));
});
test("rows preserve learned information after feat/session changes, identify malformed history and never throw on malformed skill lists", () => {
  const r = record(),
    rows = markRows({ [r.id]: r }, cfg);
  assert.equal(rows[0].pending, true);
  r.disclosure = markDisclosurePlan(r, cfg, disclosure);
  session = "next";
  assert.equal(markRows({ [r.id]: r }, cfg)[0].disclosed, true);
  for (const bad of [null, { ...r, skills: "bad" }, { ...r, disclosure: { bad: true } }])
    assert.equal(markRows({ mark_test: bad }, cfg)[0].needsReview, true);
  assert.equal(markRows({ mark_wrong: r }, cfg)[0].needsReview, true);
  session = "s";
});
function apply(a, p) {
  for (const [path, value] of Object.entries(p)) {
    const keys = path.split(".");
    let o = a;
    for (const k of keys.slice(0, -1)) o = o[k] ??= {};
    const last = keys.at(-1);
    if (last.startsWith("-=")) delete o[last.slice(2)];
    else o[last] = structuredClone(value);
  }
}
globalThis.Actor = class {
  constructor() {
    this.uuid = "Actor.mark" + ++serial;
    this.type = "agent";
    this.isOwner = true;
    this.items = new Map();
    this.flags = {};
    this.system = state();
    this.system.limitedUses = limitedUseAbilities(this.system, [], cfg);
  }
  async update(p) {
    const claim = Object.keys(p).some(
      k => k.startsWith("flags.spycraft2.markObservations.mark_") && !k.endsWith(".disclosure")
    );
    if (claim && mode === "write") throw Error("write failed");
    if (Object.keys(p).some(k => k.startsWith("flags.spycraft2.markObservations.-=")) && mode === "delete")
      throw Error("delete failed");
    apply(this, p);
    if (claim) {
      await writeHook?.(this);
      if (mode === "commit") throw Error("committed write failed");
    }
    return this;
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = {
  user: { isGM: true, id: "gc" },
  time: { worldTime: 126 },
  settings: { get: () => ({ session }) },
  messages: { find: fn => posts.find(fn) }
};
globalThis.foundry = {
  utils: { randomID: () => String(++serial), escapeHTML: s => String(s).replaceAll("<", "&lt;") },
  applications: { api: { DialogV2: { input: async () => dialogHook?.() ?? null } } }
};
globalThis.ui = { notifications: { warn: () => ({ native: true }) } };
globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  create: async d => {
    if (commitPost) {
      posts.push(d);
      throw Error("committed post");
    }
    if (postFails) throw Error("post failed");
    posts.push(d);
    return d;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
// The entry point adds the app-layer actor methods (module/apps/actor-actions.mjs).
await import("../module/apps/actor-actions.mjs");
function actor() {
  session = "s";
  posts = [];
  mode = "";
  postFails = false;
  commitPost = false;
  writeHook = null;
  dialogHook = null;
  game.user.isGM = true;
  return new SpycraftActor();
}
test("concurrent uses share the Style session budget; repeated use and feat reacquisition do not refresh it", async () => {
  const a = actor();
  await Promise.all([a.useMark(input), a.useMark(input), a.useMark(input)]);
  assert.equal(posts.length, 2);
  assert.equal(Object.keys(a.flags.spycraft2.markObservations).length, 2);
  assert.equal(a.system.resourceUses.mark.used, 2);
  a.system.activeFeatNames = [];
  await assert.rejects(a.useMark(input));
  a.system.activeFeatNames = ["Mark"];
  await a.useMark(input);
  assert.equal(posts.length, 2);
  session = "next";
  await a.useMark(input);
  assert.equal(posts.length, 3);
  assert.equal(a.system.resourceUses.mark.used, 1);
  assert.equal(a.system.actionDice.value, 0);
});
test("cancelled declarations use nothing; failed and committed-then-rejected saves/posts refund and remove unused partial records", async () => {
  assert.equal(await actor().useMark(), null);
  for (const failure of ["write", "commit", "post", "source", "style", "session", "blind"]) {
    const a = actor();
    mode = ["write", "commit"].includes(failure) ? failure : "";
    postFails = failure === "post";
    writeHook = a => {
      if (failure === "source") a.system.activeFeatNames = [];
      if (failure === "style") a.system.activeFeatSelections.push({ tree: "style" });
      if (failure === "session") session = "later";
      if (failure === "blind") a.system.conditionContext = { blinded: true };
    };
    await assert.rejects(a.useMark(input));
    assert.equal(Object.keys(a.flags.spycraft2?.markObservations ?? {}).length, 0, failure);
    assert.equal(a.system.resourceUses.mark?.used ?? 0, 0, failure);
    assert.equal(posts.length, 0);
  }
});
test("committed chat posts retain the real observation; failed cleanup retains the use and saved observation for review", async () => {
  let a = actor();
  commitPost = true;
  const r = await a.useMark(input);
  assert.equal(a.flags.spycraft2.markObservations[r.id].id, r.id);
  assert.equal(a.system.resourceUses.mark.used, 1);
  assert.equal(posts.length, 1);
  a = actor();
  postFails = true;
  mode = "delete";
  const held = await a.useMark(input);
  assert.equal(held.needsReview, true);
  assert.equal(a.system.resourceUses.mark.used, 1);
  assert.ok(a.flags.spycraft2.markObservations[held.id]);
});
test("only the owning GC discloses a recorded target; facts can be completed after feat loss and session end exactly once", async () => {
  const a = actor(),
    r = await a.useMark(input);
  game.user.isGM = false;
  await assert.rejects(a.discloseMark(r.id, disclosure), /owning GC/);
  game.user.isGM = true;
  a.isOwner = false;
  await assert.rejects(a.discloseMark(r.id, disclosure), /owning GC/);
  a.isOwner = true;
  a.system.activeFeatNames = [];
  session = "later";
  await a.discloseMark(r.id, disclosure);
  assert.equal(a.flags.spycraft2.markObservations[r.id].disclosure.reviewedBy, "gc");
  assert.equal(markRows(a.flags.spycraft2.markObservations, cfg)[0].disclosed, true);
  await assert.rejects(a.discloseMark(r.id, disclosure), /pending/);
  assert.equal(a.system.resourceUses.mark.used, 1);
});
test("disclosure rejects concurrent changes and erroneous history corrections preserve spent uses and archived evidence", async () => {
  const a = actor(),
    r = await a.useMark(input);
  dialogHook = () => {
    a.flags.spycraft2.markObservations[r.id].target = "Changed";
    return disclosure;
  };
  await assert.rejects(a.discloseMark(r.id), /changed|bonus/);
  dialogHook = null;
  await assert.rejects(a.correctMark(r.id, { confirmed: false, reason: "wrong" }));
  await a.correctMark(r.id, { confirmed: true, reason: "Wrong target" });
  assert.equal(Object.keys(a.flags.spycraft2.markObservations).length, 0);
  assert.equal(a.flags.spycraft2.markCorrections.length, 1);
  assert.equal(a.system.resourceUses.mark.used, 1);
  await a.useMark(input);
  assert.equal(a.system.resourceUses.mark.used, 2);
  a.system.resourceUses.mark.used = 0;
  await assert.rejects(a.useMark(input), /all been used/);
  assert.equal(a.system.resourceUses.mark.used, 0);
});
test("the declaration dialog lists all thirty skills three times and closes without spending a use", async () => {
  const a = actor();
  let html;
  dialogHook = () => null;
  const old = foundry.applications.api.DialogV2.input;
  try {
    foundry.applications.api.DialogV2.input = async o => {
      html = o.content;
      return null;
    };
    assert.equal(await a.useMark(), null);
    for (const key of Object.keys(cfg.skills)) assert.equal(html.split('value="' + key + '"').length - 1, 3);
    assert.deepEqual(a.system.resourceUses, {});
  } finally {
    foundry.applications.api.DialogV2.input = old;
  }
});

test("committed-then-rejected GC disclosure and correction saves retain their one completed result without another use", async () => {
  const a = actor(),
    r = await a.useMark(input),
    update = a.update.bind(a);
  a.update = async p => {
    await update(p);
    if (Object.keys(p).some(k => k.endsWith(".disclosure") || k === "flags.spycraft2.markCorrections"))
      throw Error("Committed GC save");
    return a;
  };
  await a.discloseMark(r.id, disclosure);
  assert.equal(a.flags.spycraft2.markObservations[r.id].disclosure.bonuses.drive, -2);
  await a.correctMark(r.id, { confirmed: true, reason: "Wrong observation" });
  assert.equal(a.flags.spycraft2.markCorrections.length, 1);
  assert.equal(a.system.resourceUses.mark.used, 1);
});
