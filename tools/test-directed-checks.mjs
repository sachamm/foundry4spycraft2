import test from "node:test";
import assert from "node:assert/strict";
import {
  directedDeclarationPlan,
  directedOutcomePlan,
  directedBenefitActive,
  directedBenefitPlan
} from "../module/rules/directed-checks.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";

const system = () => ({ skillTotals: { analysis: { ranks: 8 } }, activeClassLevels: {} });
const input = () => ({
  id: "lesson",
  tutorUuid: "Actor.tutor",
  skillKey: "analysis",
  checkId: "authenticate",
  task: "Authenticate the same document format",
  confirmed: true
});
const declaration = () => directedDeclarationPlan(system(), input());
const check = () => ({
  checkKind: "skill",
  actorUuid: "Actor.tutor",
  skillKey: "analysis",
  checkId: "authenticate",
  checkMethod: "roll",
  rollMode: "blindroll",
  resolved: true,
  successConfirmed: true,
  directedTutorBonus: 13
});
const context = () => ({ worldTime: 100, scene: "sceneA", sceneSequence: 4, sourceUuid: "ChatMessage.source" });
const observers = () => [{ uuid: "Actor.student", ranks: 4, watched: true }];
const benefit = (c = check(), options) => directedOutcomePlan(declaration(), c, observers(), context(), options)[0];
const matching = () => ({ skillKey: "analysis", checkId: "authenticate", identicalTask: true });

test("directed declarations freeze original task/ranks and require teaching time and enough ranks", () => {
  const sys = system(),
    original = structuredClone(sys);
  const d = directedDeclarationPlan(sys, input());
  assert.equal(d.tutorRanks, 8);
  assert.equal(d.timeMultiplier, 10);
  assert.equal(d.brainTrust, false);
  assert.deepEqual(sys, original);
  for (const patch of [{ confirmed: false }, { task: "" }, { id: "__proto__" }, { checkId: "" }])
    assert.throws(() => directedDeclarationPlan(sys, { ...input(), ...patch }));
  for (const count of [0, 3, 4.5, NaN])
    assert.throws(() => directedDeclarationPlan({ skillTotals: { analysis: { ranks: count } } }, input()));
});

test("observers must watch without acting and have four fewer ranks; failure grants nothing", () => {
  const d = declaration();
  for (const row of [
    { uuid: "Actor.tutor", ranks: 0, watched: true },
    { uuid: "Actor.student", ranks: 5, watched: true },
    { uuid: "Actor.student", ranks: 4, watched: false },
    { uuid: "Actor.student", ranks: -1, watched: true }
  ])
    assert.throws(() => directedOutcomePlan(d, check(), [row], context()));
  assert.throws(() => directedOutcomePlan(d, check(), [...observers(), ...observers()], context()));
  assert.deepEqual(directedOutcomePlan(d, { ...check(), successConfirmed: false }, observers(), context()), []);
  assert.equal(benefit().value, 2);
  assert.equal(benefit().kind, "synergy");
});

test("the original resolved secret roll is required, with no replacement or mismatched task proof", () => {
  for (const patch of [
    { actorUuid: "Actor.other" },
    { skillKey: "notice" },
    { checkId: "examine" },
    { checkMethod: "take10" },
    { rollMode: "publicroll" },
    { resolved: false },
    { superseded: true },
    { focus: "different" },
    { successConfirmed: null },
    { successConfirmed: false, criticalSuccess: true }
  ])
    assert.throws(() => benefit({ ...check(), ...patch }));
});

test("ordinary benefits expire at the first scene/time boundary and reject a clock before completion", () => {
  const r = benefit();
  assert.equal(r.expiresAt, 580);
  assert.equal(r.expiresAtSceneSequence, 5);
  assert.equal(directedBenefitActive(r, { ...context(), worldTime: 579 }), true);
  for (const patch of [{ worldTime: 580 }, { sceneSequence: 5 }, { scene: "sceneB" }, { worldTime: 99 }])
    assert.equal(directedBenefitActive(r, { ...context(), ...patch }), false);
});

test("critical benefits cover the following scene or twice the original ranks in minutes, whichever ends first", () => {
  const r = benefit({ ...check(), criticalSuccess: true });
  assert.equal(r.expiresAt, 1060);
  assert.equal(r.expiresAtSceneSequence, 6);
  assert.equal(directedBenefitActive(r, { ...context(), scene: "sceneB", sceneSequence: 5, worldTime: 1059 }), true);
  assert.equal(directedBenefitActive(r, { ...context(), scene: "sceneC", sceneSequence: 6 }), false);
  assert.equal(directedBenefitActive(r, { ...context(), worldTime: 1060 }), false);
});

test("Brain Trust replaces the bonus only for the retained class and exact Field of Expertise scope", () => {
  const sys = { ...system(), activeClassLevels: { virtuoso: 4 } },
    scope = { fieldOfExpertise: [{ skillKey: "analysis", focus: "" }] };
  const d = directedDeclarationPlan(sys, input(), scope);
  assert.equal(d.brainTrust, true);
  const r = directedOutcomePlan(d, check(), observers(), context())[0];
  assert.equal(r.kind, "replacement");
  assert.equal(r.value, 13);
  assert.equal(
    directedDeclarationPlan({ ...sys, activeClassLevels: { virtuoso: 3 } }, input(), scope).brainTrust,
    false
  );
  assert.equal(directedDeclarationPlan(sys, { ...input(), focus: "other" }, scope).brainTrust, false);
  assert.throws(() => directedOutcomePlan(d, { ...check(), directedTutorBonus: NaN }, observers(), context()));
});

test("paid errors penalize every identical check in the original scene and require an error and whole dice", () => {
  const c = { ...check(), successConfirmed: false, errorConfirmed: true },
    r = benefit(c, { errorDice: 3 });
  assert.equal(r.kind, "penalty");
  assert.equal(r.value, -3);
  assert.equal(r.expiresAt, null);
  assert.equal(directedBenefitActive({ ...r, usedBy: "earlierCheck" }, { ...context(), worldTime: 99999 }), true);
  assert.equal(directedBenefitActive(r, { ...context(), sceneSequence: 5 }), false);
  assert.throws(() => benefit(check(), { errorDice: 1 }));
  for (const errorDice of [-1, 1.5, NaN]) assert.throws(() => benefit(c, { errorDice }));
});

test("using a positive benefit requires the exact task/check/focus and an unspent grant", () => {
  const r = benefit(),
    original = structuredClone(r);
  assert.deepEqual(directedBenefitPlan(r, context(), matching()), r);
  for (const patch of [{ identicalTask: false }, { skillKey: "notice" }, { checkId: "examine" }, { focus: "other" }])
    assert.throws(() => directedBenefitPlan(r, context(), { ...matching(), ...patch }));
  assert.throws(() => directedBenefitPlan({ ...r, usedBy: "ChatMessage.used" }, context(), matching()));
  assert.deepEqual(r, original);
  for (const patch of [{ version: 2 }, { value: NaN }, { expiresAt: null }, { expiresAtSceneSequence: 4 }])
    assert.throws(() => directedBenefitActive({ ...r, ...patch }, context()));
});

function skillFixture(record) {
  return {
    skillTotals: {
      analysis: { name: "Analysis", ranks: 4, cap: 40, threat: 20, totals: [{ ability: "int", total: 8 }] }
    },
    abilities: { int: { mod: 0 } },
    worldTime: 100,
    usagePeriods: { scene: "sceneA", sceneSequence: 4 },
    directedBenefits: record ? { lesson: { ...record, focus: "Authenticate" } } : {}
  };
}
const teachingCheck = () => ({
  name: "Authenticate",
  id: "authenticate",
  attributes: ["int"],
  mode: "Active",
  tags: "",
  error: 1,
  time: "1 Minute",
  page: 97
});
const skillInput = () => ({
  gearStatus: "available",
  directedBenefitId: "lesson",
  directedAttemptId: "attempt",
  directedTaskConfirmed: true
});

test("directed synergy enters the normal stacking path and Brain Trust replaces only the skill bonus", () => {
  const ordinary = resolveSkillCheck(skillFixture(), "analysis", teachingCheck(), { gearStatus: "available" });
  const taught = resolveSkillCheck(skillFixture(benefit()), "analysis", teachingCheck(), skillInput());
  assert.equal(taught.blocked, false);
  assert.equal(taught.total, ordinary.total + 2);
  assert.equal(taught.synergyBonus, 2);
  const brain = resolveSkillCheck(
    skillFixture({ ...benefit(), kind: "replacement", value: 13 }),
    "analysis",
    teachingCheck(),
    { ...skillInput(), directedUseTutorBonus: true }
  );
  assert.equal(brain.normalSkillBonus, 13);
  assert.equal(brain.total, ordinary.total - 8 + 13);
  const standard = resolveSkillCheck(
    skillFixture({ ...benefit(), kind: "replacement", value: 13 }),
    "analysis",
    teachingCheck(),
    skillInput()
  );
  assert.equal(standard.total, ordinary.total + 2);
  const penalty = resolveSkillCheck(
    skillFixture({ ...benefit(), kind: "penalty", value: -3, expiresAt: null }),
    "analysis",
    teachingCheck(),
    skillInput()
  );
  assert.equal(penalty.total, ordinary.total - 3);
});

test("the teaching plan multiplies time while ordinary skill plans remain unchanged", () => {
  const base = resolveSkillCheck(skillFixture(), "analysis", teachingCheck(), { gearStatus: "available" });
  const taught = resolveSkillCheck(skillFixture(), "analysis", teachingCheck(), {
    gearStatus: "available",
    directedTeaching: declaration()
  });
  assert.equal(base.timeMultiplier, 1);
  assert.equal(taught.timeMultiplier, 10);
  assert.match(taught.notes, /GC rolls secretly/);
  assert.equal(Object.hasOwn(base, "directedBenefit"), false);
  const rejected = resolveSkillCheck(skillFixture(benefit()), "analysis", teachingCheck(), {
    ...skillInput(),
    directedTaskConfirmed: false
  });
  assert.equal(rejected.blocked, true);
});

test("a paid teaching penalty is never applied by skill, check and focus alone; the GC matches the task by hand", () => {
  const ordinary = resolveSkillCheck(skillFixture(), "analysis", teachingCheck(), { gearStatus: "available" });
  const record = { ...benefit(), kind: "penalty", value: -2, expiresAt: null };
  // A different task that happens to use the same skill, check and focus is not penalized on its own.
  const unrelated = resolveSkillCheck(skillFixture(record), "analysis", teachingCheck(), {
    gearStatus: "available",
    focus: "Authenticate"
  });
  assert.equal(unrelated.total, ordinary.total);
  // The GC, rolling secretly, matches the taught task by hand and chooses the penalty.
  const matched = resolveSkillCheck(skillFixture(record), "analysis", teachingCheck(), {
    ...skillInput(),
    focus: "Authenticate"
  });
  assert.equal(matched.total, ordinary.total - 2);
  const unconfirmed = resolveSkillCheck(skillFixture(record), "analysis", teachingCheck(), {
    ...skillInput(),
    focus: "Authenticate",
    directedTaskConfirmed: false
  });
  assert.equal(unconfirmed.blocked, true, "choosing it still needs the identical task confirmed");
});
