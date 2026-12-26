import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { closedCoursePlan } from "../module/rules/closed-course.mjs";
import { MANEUVER_SKILLS } from "../module/rules/maneuver-actions.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const source = "Professional Driver - Closed Course",
  visible = { closedCourseSeesYou: true, closedCourseSeesVehicle: true },
  opts = { gearStatus: "available", ...visible };
let scene = "s",
  posts = [],
  failPost = false,
  hook = null,
  serial = 0;
const check = key => cfg.skills[key].checks.find(c => c.id === "maneuver");
const state = () => ({
  activeFeatNames: [source],
  activeFeatSelections: [],
  resourceUses: {},
  usagePeriods: { scene, session: "t", mission: "m" },
  actionDice: { value: 0, max: 3, die: 4 },
  abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 14, mod: 2 }])),
  skillTotals: Object.fromEntries(
    Object.values(cfg.skills).map(s => [
      s.key,
      {
        name: s.name,
        ranks: s.key === "drive" ? 14 : s.key === "acrobatics" ? 10 : s.key === "impress" ? 6 : 0,
        cap: 30,
        threat: 20,
        bonusEntries: [],
        totals: s.abilities.map(ability => ({ ability, total: 7 }))
      }
    ])
  )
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
    this.uuid = "Actor.wheel" + ++serial;
    this.type = "agent";
    this.isOwner = true;
    this.flags = {};
    this.items = new Map();
    this.items.filter = fn => [...this.items.values()].filter(fn);
    this.system = state();
    this.system.limitedUses = limitedUseAbilities(this.system, [], cfg);
  }
  async update(p) {
    apply(this, p);
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = {
  user: { isGM: true },
  settings: { get: () => ({ scene, session: "t", mission: "m" }) },
  i18n: { localize: String, format: String }
};
globalThis.foundry = {
  utils: { randomID: () => String(++serial), escapeHTML },
  applications: { api: { DialogV2: { input: async () => null } } }
};
globalThis.ui = { notifications: { warn: () => ({ native: true }) } };
globalThis.ChatMessage = { getSpeaker: () => ({}) };
globalThis.Roll = class {
  constructor(formula, data) {
    const fixed = /^10\b/.test(formula) || /^20\b/.test(formula),
      die = fixed ? parseInt(formula) : 7;
    this.total = die + (data.total ?? 0);
    this.dice = fixed ? [] : [{ total: die }];
  }
  async evaluate() {
    await hook?.();
    return this;
  }
  async toMessage(data) {
    if (failPost) throw Error("post failed");
    const m = {
      ...data,
      id: "r" + ++serial,
      uuid: "ChatMessage.r" + serial,
      async update(p) {
        apply(this, p);
        return this;
      }
    };
    posts.push(m);
    return m;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
function actor(count = 2) {
  scene = "s";
  posts = [];
  failPost = false;
  hook = null;
  const a = new SpycraftActor();
  a.system = state();
  a.system.limitedUses = limitedUseAbilities(a.system, [], cfg);
  return a;
}

test("all five Maneuvers gain Impress synergy without requiring visibility; unrelated checks gain no benefit", () => {
  for (const key of MANEUVER_SKILLS) {
    const p = resolveSkillCheck(state(), key, check(key), { gearStatus: "available", synergySkill: "impress" });
    assert.equal(p.blocked, false, key + ":" + p.blockedReason);
    assert.equal(p.synergy, 1);
    assert.equal(p.closedCourseFeat.selectedSynergy.skill, "impress");
  }
  for (const skill of Object.values(cfg.skills))
    for (const c of skill.checks)
      if (skill.key !== "impress" && !(MANEUVER_SKILLS.includes(skill.key) && c.id === "maneuver"))
        assert.equal(closedCoursePlan(state(), skill.key, c).evidence, null);
});
test("every Impress use requires both separate line-of-sight facts and accepts only true booleans", () => {
  for (const c of cfg.skills.impress.checks) {
    for (const patch of [
      {},
      { closedCourseSeesYou: true },
      { closedCourseSeesVehicle: true },
      { closedCourseSeesYou: "true", closedCourseSeesVehicle: true },
      { closedCourseSeesYou: true, closedCourseSeesVehicle: 1 }
    ]) {
      const p = resolveSkillCheck(state(), "impress", c, {
        ...opts,
        ...patch,
        closedCourseSeesYou: patch.closedCourseSeesYou ?? false,
        closedCourseSeesVehicle: patch.closedCourseSeesVehicle ?? false,
        synergySkill: "drive"
      });
      assert.equal(p.synergy, 0);
      assert.equal(p.closedCourseFeat.synergyRanks.drive, undefined);
    }
    for (const skill of ["acrobatics", "drive"]) {
      const p = resolveSkillCheck(state(), "impress", c, { ...opts, synergySkill: skill });
      assert.equal(p.blocked, false, p.blockedReason);
      assert.equal(p.synergy, 2);
      assert.equal(p.closedCourseFeat.synergyRanks[skill], skill === "drive" ? 14 : 10);
    }
  }
});
test("rank thresholds, normal maximum and named-bonus stacking choose one synergy rather than adding both skills or duplicate sources", () => {
  const c = cfg.skills.impress.checks[0];
  for (let ranks = 0; ranks <= 60; ranks++) {
    const s = state();
    s.skillTotals.drive.ranks = ranks;
    s.skillTotals.acrobatics.ranks = 0;
    const p = resolveSkillCheck(s, "impress", c, opts);
    assert.equal(p.synergy, Math.min(5, Math.floor(ranks / 5)));
  }
  const s = state();
  s.skillTotals.resolve.ranks = 25;
  const stronger = resolveSkillCheck(
    s,
    "impress",
    { ...c, synergies: [{ skill: "resolve", focusSkill: false, condition: "" }] },
    opts
  );
  assert.equal(stronger.synergy, 5);
  assert.equal(stronger.synergySkill, "resolve");
  const duplicate = resolveSkillCheck(
    s,
    "drive",
    { ...check("drive"), synergies: [{ skill: "impress", focusSkill: false, condition: "" }] },
    { gearStatus: "available" }
  );
  assert.equal(duplicate.synergy, 1);
  assert.equal(duplicate.closedCourseFeat.totalSynergy, 1);
  s.skillTotals.impress.bonusEntries = [{ type: "synergy", value: 4, source: "Other named bonus" }];
  assert.equal(resolveSkillCheck(s, "impress", c, opts).closedCourseFeat.totalSynergy, 0);
  assert.equal(resolveSkillCheck(s, "impress", c, { ...opts, synergySkill: "none" }).synergy, 0);
  assert.equal(resolveSkillCheck(s, "impress", { ...c, mode: "Passive" }, opts).synergy, 0);
});
test("the source is required and ordinary fixed-result, safety, focus and Gear Only rules remain in force", () => {
  const s = state(),
    c = cfg.skills.impress.checks[0];
  s.activeFeatNames = [];
  assert.equal(closedCoursePlan(s, "impress", c, visible).evidence, null);
  assert.equal(resolveSkillCheck(s, "impress", c, { ...opts, synergySkill: "drive" }).synergy, 0);
  const d = state();
  d.skillTotals.drive.focus = true;
  const p = resolveSkillCheck(d, "drive", check("drive"), { gearStatus: "available", synergySkill: "impress" });
  assert.equal(p.missingFocus, true);
  // The card says the check went at half ranks for want of a focus, and names a focus that was used (XP5-01).
  assert.match(p.notes, /No focus named: half ranks\./);
  d.focusTotals = { drive: ["Cars"] };
  const owned = resolveSkillCheck(d, "drive", check("drive"), { gearStatus: "available", focus: "Cars" });
  assert.equal(owned.missingFocus, false);
  assert.match(owned.notes, /Focus: Cars\./);
  assert.match(
    resolveSkillCheck(d, "drive", check("drive"), { gearStatus: "available", focus: "Boats" }).notes,
    /Without the Boats focus: half ranks\./
  );
  assert.doesNotMatch(resolveSkillCheck(state(), "drive", check("drive"), opts).notes, /focus/i);
  assert.equal(p.synergy, 1);
  assert.equal(resolveSkillCheck(state(), "drive", check("drive"), { gearStatus: "missing" }).blocked, true);
  const fixed = resolveSkillCheck(state(), "drive", check("drive"), {
    ...opts,
    method: "take10",
    safeToTake: true,
    gcTakingPermissionConfirmed: true
  });
  assert.equal(fixed.fixedDie, 10);
  assert.equal(fixed.synergy, 1);
  assert.equal(fixed.actionDiceAllowed, false);
});
test("document rolls record the source, selected synergy and visibility without consuming dice or uses", async () => {
  const a = actor();
  for (const key of MANEUVER_SKILLS) {
    const m = await a.rollSkill(key, null, { check: "maneuver", gearStatus: "available", synergySkill: "impress" });
    assert.equal(m.flags.spycraft2.closedCourseFeat.selectedSynergy.value, 1);
  }
  for (const c of cfg.skills.impress.checks) {
    const m = await a.rollSkill("impress", null, { check: c.id, ...opts, synergySkill: "drive" });
    assert.equal(m.flags.spycraft2.closedCourseFeat.selectedSynergy.value, 2);
    assert.equal(m.flags.spycraft2.closedCourseFeat.targetSeesVehicle, true);
  }
  assert.equal(a.system.actionDice.value, 0);
  assert.deepEqual(a.system.resourceUses, {});
});
test("source loss, changed ranks or declared visibility during evaluation prevent a stale receipt", async () => {
  for (const kind of ["source", "rank", "visibility"]) {
    const a = actor(),
      input = { check: cfg.skills.impress.checks[0].id, ...opts, synergySkill: "drive" };
    hook = () => {
      if (kind === "source") a.system.activeFeatNames = [];
      if (kind === "rank") a.system.skillTotals.drive.ranks = 15;
      if (kind === "visibility") input.closedCourseSeesVehicle = false;
    };
    await assert.rejects(a.rollSkill("impress", null, input), /changed/);
    assert.equal(posts.length, 0);
    assert.deepEqual(a.system.resourceUses, {});
  }
});
test("failed posting leaves balances untouched and changed source evidence is rejected by outcome adjudication", async () => {
  const a = actor();
  failPost = true;
  await assert.rejects(
    a.rollSkill("drive", null, { check: "maneuver", gearStatus: "available", synergySkill: "impress" }),
    /post failed/
  );
  assert.equal(a.system.actionDice.value, 0);
  assert.deepEqual(a.system.resourceUses, {});
  failPost = false;
  const m = await a.rollSkill("drive", null, { check: "maneuver", gearStatus: "available", synergySkill: "impress" }),
    { rollEvidence, rollEvidenceMatches } = await import("../module/rules/outcomes.mjs"),
    f = m.flags.spycraft2,
    e = rollEvidence(f);
  assert.equal(rollEvidenceMatches(e, f), true);
  const changed = structuredClone(f);
  changed.closedCourseFeat.synergyRanks.impress++;
  assert.equal(rollEvidenceMatches(e, changed), false);
});

test("a dialog's gear answer and focus stand for a quick roll; a quick roll refused for one opens the dialog (XP6-02, XP9-04)", async () => {
  const asked = [],
    dialogApi = foundry.applications.api.DialogV2,
    input = dialogApi.input;
  let answer = null;
  const hadDocument = globalThis.document,
    remembered = [];
  globalThis.document = { body: {} };
  dialogApi.input = async config => {
    asked.push(config);
    return answer;
  };
  try {
    // Nothing remembered yet: the quick roll starts on the Maneuver check, is refused for the gear question, and the
    // dialog opens on that check with the quick roll's entries, once.
    const a = actor();
    remembered.push(a);
    const { rememberChoices, choiceKey } = await import("../module/apps/remembered-choices.mjs");
    rememberChoices(choiceKey("skill", a, "drive"), { check: "maneuver" });
    assert.equal(await a.rollSkill("drive", null, { quick: true }), null);
    assert.equal(asked.length, 1);
    assert.equal(posts.length, 0);
    // Answered in that dialog, the gear answer is kept: the next quick roll goes straight through.
    answer = { check: "maneuver", ability: "dex", method: "roll", gearStatus: "available", ...visible };
    asked.length = 0;
    assert.ok(await a.rollSkill("drive", null, {}));
    assert.equal(asked.length, 1);
    answer = null;
    asked.length = 0;
    assert.ok(await a.rollSkill("drive", null, { quick: true }));
    assert.equal(asked.length, 0, "the remembered gear answer lets the quick roll through");
    // In the next play scene (the GC's Next scene, the same map) the gear answer is asked again.
    a.system.usagePeriods.scene = "elsewhere";
    assert.equal(await a.rollSkill("drive", null, { quick: true }), null);
    assert.equal(asked.length, 1, "a gear answer from another scene is not reused");
    // A remembered "No" does not shut the quick path: the dialog opens so the answer can change.
    asked.length = 0;
    const b = actor();
    remembered.push(b);
    rememberChoices(choiceKey("skill", b, "drive"), { check: "maneuver", gearStatus: "missing", gearScene: "s" });
    assert.ok(!(await b.rollSkill("drive", null, { quick: true })));
    assert.equal(asked.length, 1);
    // A quick roll refused for anything else stays a refusal: no dialog (here, action dice it does not have).
    asked.length = 0;
    const c = actor();
    remembered.push(c);
    rememberChoices(choiceKey("skill", c, "drive"), {
      check: "maneuver",
      gearStatus: "available",
      gearScene: "s",
      hailMaryUncap: true
    });
    assert.ok(!(await c.rollSkill("drive", null, { quick: true })));
    assert.equal(asked.length, 0);
    assert.equal(posts.length, 0);
  } finally {
    const { rememberChoices, choiceKey } = await import("../module/apps/remembered-choices.mjs");
    for (const who of remembered) rememberChoices(choiceKey("skill", who, "drive"), {});
    dialogApi.input = input;
    if (hadDocument) globalThis.document = hadDocument;
    else delete globalThis.document;
  }
});
