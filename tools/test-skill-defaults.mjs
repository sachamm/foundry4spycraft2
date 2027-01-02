/**
 * Tests for unified skill defaults, 30 curated usual checks, 10 dual-attribute context rules,
 * per-requirement multi-tag gear resolution, explicit-check quick roll gear detection, and GC request parity.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildPacks } from "./lib/pack-docs.mjs";
import { computeAgent } from "../module/rules/engine.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import {
  CURATED_DEFAULT_CHECK,
  DUAL_ATTRIBUTE_CONTEXTS,
  VARIABLE_ERROR_CHECKS,
  ACTIVE_OR_SECRET_CHECKS,
  usualCheckForSkill,
  resolveSkillDefaults,
  isConsumableGearRequirement
} from "../module/rules/skill-defaults.mjs";
import { skillGearPlan, skillGearDefault } from "../module/rules/skill-gear.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const kits = JSON.parse(await readFile(new URL("../src/data/kits.json", import.meta.url), "utf8"));
const pack = buildPacks().packs["sample-agents"];
const sampleSystem = (index = 0) => {
  const doc = pack.docs[index];
  const items = doc.embedded.items.map(item => ({ ...structuredClone(item), id: item._id }));
  return computeAgent(structuredClone(doc.system), items, cfg);
};
const makeKit = name => {
  const k = kits.find(entry => entry.name === name);
  return {
    id: k.name,
    uuid: `Item.${k.name}`,
    name: k.name,
    type: "gear",
    system: {
      kitType: k.kitType,
      kitGrade: k.grade,
      kitNonPortable: k.nonPortable,
      kitLocation: k.nonPortable ? "Safehouse" : "",
      quantity: 1,
      carried: !k.nonPortable
    }
  };
};

test("all 30 skills have a canonical curated default entry matching a real check (except focus-driven Science)", () => {
  const keys = Object.keys(cfg.skills);
  assert.equal(keys.length, 30);
  const sys = sampleSystem();
  for (const key of keys) {
    assert.ok(Object.hasOwn(CURATED_DEFAULT_CHECK, key), `Missing CURATED_DEFAULT_CHECK for ${key}`);
    const checks = cfg.skills[key].checks;
    if (key === "science") {
      assert.equal(CURATED_DEFAULT_CHECK.science, "");
      // With no owned Science focus, usualCheckForSkill returns null (prompting discipline picker).
      const noFocus = {
        ...sys,
        focuses: { ...sys.focuses, science: [] },
        focusTotals: { ...sys.focusTotals, science: [] }
      };
      assert.equal(usualCheckForSkill(noFocus, "science", checks), null);
      // With an owned Science focus (e.g. Programming), usualCheckForSkill returns Programming Check.
      const withFocus = {
        ...sys,
        focuses: { ...sys.focuses, science: [{ name: "Programming" }] },
        focusTotals: { ...sys.focusTotals, science: [{ name: "Programming" }] }
      };
      assert.equal(usualCheckForSkill(withFocus, "science", checks)?.id, "programming");
    } else {
      const expected = CURATED_DEFAULT_CHECK[key];
      assert.ok(
        checks.some(c => c.id === expected),
        `Curated default ${key}:${expected} not found in catalog`
      );
      assert.equal(usualCheckForSkill(sys, key, checks)?.id, expected);
    }
  }
});

test("all 10 dual-attribute checks ask contextual circumstances on quick roll rather than picking higher bonus", () => {
  const dualEntries = Object.entries(DUAL_ATTRIBUTE_CONTEXTS);
  assert.equal(dualEntries.length, 10);
  const sys = sampleSystem();
  for (const [pair, spec] of dualEntries) {
    const [skillKey, checkId] = pair.split(":");
    const checks = cfg.skills[skillKey].checks;
    const def = resolveSkillDefaults({
      system: sys,
      items: [],
      checks,
      skillKey,
      explicitCheck: checkId,
      quick: true
    });
    assert.ok(
      def.unresolved.some(u => u.kind === "dualAbility"),
      `${pair} must surface contextual dualAbility question on quick roll`
    );
    assert.equal(spec.choices.length, 2);
    // Once explicitAbility is chosen, dualAbility is resolved.
    const chosen = resolveSkillDefaults({
      system: sys,
      items: [],
      checks,
      skillKey,
      explicitCheck: checkId,
      explicitAbility: spec.choices[1].ability,
      quick: true
    });
    assert.equal(
      chosen.unresolved.some(u => u.kind === "dualAbility"),
      false
    );
    assert.equal(chosen.ability, spec.choices[1].ability);
  }
});

test("multi-tag Electronics/Modify evaluates Upgrade (Gear Only) and Electronics Kit (Gear) independently", () => {
  const modify = cfg.skills.electronics.checks.find(c => c.id === "modify");
  const eKit = makeKit("Electronics Kit II");
  const sys = sampleSystem();
  // Upgrade present, Electronics Kit missing -> -4 ordinary gear penalty, NOT automatic failure.
  const onlyKitMissing = skillGearPlan(modify, {
    gearStatus: "missing",
    gearStatuses: { upgrade: "available", "electronics kit": "missing" },
    system: sys
  });
  assert.equal(onlyKitMissing.autoFail, false);
  assert.equal(onlyKitMissing.blockedReason, "");
  assert.equal(
    onlyKitMissing.bonuses.reduce((n, b) => n + b.value, 0),
    -4
  );
  // Upgrade missing, Electronics Kit present -> automatic failure (Gear Only).
  const upgradeMissing = skillGearPlan(modify, {
    gearStatus: "missing",
    gearStatuses: { upgrade: "missing", "electronics kit": "available" },
    gearItem: eKit,
    system: sys
  });
  assert.equal(upgradeMissing.autoFail, true);
  assert.match(upgradeMissing.blockedReason, /automatically fails/i);
  // Upgrade is consumable and never cached across scene checks.
  assert.equal(isConsumableGearRequirement("Upgrade"), true);
  assert.equal(isConsumableGearRequirement("Per Sport"), true);
  assert.equal(isConsumableGearRequirement("Electronics Kit"), false);
  // Carried valid kit always wins over an earlier "missing" scene memory entry.
  const carriedBeatsMemory = skillGearDefault(
    cfg.skills.medicine.checks.find(c => c.id === "first-aid"),
    [makeKit("First Aid Kit II")],
    {
      sceneMemory: { "first aid kit": "missing" },
      system: sys
    }
  );
  assert.equal(carriedBeatsMemory.quickCanRoll, true);
  assert.equal(carriedBeatsMemory.gearStatus, "available");
  assert.equal(carriedBeatsMemory.gearItem?.name, "First Aid Kit II");
});

test("variable base error checks and Active-or-Secret Science checks surface explicit questions on quick roll", () => {
  const sys = sampleSystem();
  assert.equal(Object.keys(VARIABLE_ERROR_CHECKS).length, 4);
  for (const pair of Object.keys(VARIABLE_ERROR_CHECKS)) {
    const [skillKey, checkId] = pair.split(":");
    const def = resolveSkillDefaults({
      system: sys,
      items: [],
      checks: cfg.skills[skillKey].checks,
      skillKey,
      explicitCheck: checkId,
      quick: true
    });
    assert.ok(
      def.unresolved.some(u => u.kind === "variableError"),
      `${pair} needs variableError prompt`
    );
  }
  assert.equal(Object.keys(ACTIVE_OR_SECRET_CHECKS).length, 2);
  for (const pair of Object.keys(ACTIVE_OR_SECRET_CHECKS)) {
    const [skillKey, checkId] = pair.split(":");
    const def = resolveSkillDefaults({
      system: sys,
      items: [],
      checks: cfg.skills[skillKey].checks,
      skillKey,
      explicitCheck: checkId,
      quick: true
    });
    assert.ok(
      def.unresolved.some(u => u.kind === "mode"),
      `${pair} needs Active-or-Secret mode prompt`
    );
  }
});

test("explicit sub-check quick roll (`{ check: 'first-aid', quick: true }`) auto-detects carried First Aid Kit and GC initialCheck wins", async () => {
  globalThis.CONFIG = { SPYCRAFT: cfg };
  globalThis.game = { user: { isGM: true, targets: [] }, settings: { get: () => false }, i18n: { localize: s => s } };
  globalThis.foundry = { utils: { escapeHTML } };
  globalThis.ui = { notifications: { warn: () => null } };
  const sys = sampleSystem();
  const firstAidKit = makeKit("First Aid Kit II");
  globalThis.Actor = class {
    constructor() {
      this.system = sys;
      this.items = [firstAidKit];
      this.items.get = id => this.items.find(i => i.id === id);
      this.type = "agent";
      this.name = "Medic";
      this.uuid = "Actor.medic";
      this.isOwner = true;
    }
  };
  const { SpycraftActor } = await import("../module/documents/actor.mjs");
  await import("../module/apps/actor-prompts/index.mjs");
  const actor = new SpycraftActor();
  const rolled = [];
  actor.rollCheck = async (_formula, data, opts) => {
    rolled.push({ data, opts });
    return opts;
  };
  // Regression for skill-rolls.mjs:334 bug: explicit `check` + `quick: true` must still run skillGearDefault!
  const res = await actor.rollSkill("medicine", null, { check: "first-aid", quick: true });
  assert.equal(rolled.length, 1);
  assert.equal(res.checkId, "first-aid");
  assert.equal(res.skillGear?.kitGrade, 2);
  assert.ok(res.rollAudit?.quickAssumptions?.some(line => line.includes("First Aid Kit II")));

  // GC request passes `initialCheck`: quick-rolling must roll that exact requested check, never drifting!
  const reqRes = await actor.rollSkill("athletics", null, { initialCheck: "swim", quick: true, source: "request" });
  assert.equal(reqRes.checkId, "swim");
  assert.equal(reqRes.rollAudit?.source, "request");

  // Untouched dialog plan vs Shift-click plan produce identical total, ability, error, threat, and cap.
  const climbCheck = cfg.skills.athletics.checks.find(c => c.id === "climb");
  const climbingKit = makeKit("Climbing Kit I");
  actor.items.push(climbingKit);
  const quickClimb = await actor.rollSkill("athletics", null, { quick: true });
  const untouchedPlan = resolveSkillCheck(sys, "athletics", climbCheck, {
    ability: climbCheck.attributes[0],
    gearStatus: "available",
    gearItem: climbingKit
  });
  assert.equal(quickClimb.checkId, "climb");
  assert.equal(quickClimb.ability, untouchedPlan.ability);
  assert.equal(quickClimb.error, untouchedPlan.error);
  assert.equal(quickClimb.threat, untouchedPlan.threat);
  assert.equal(quickClimb.cap, untouchedPlan.cap);
});

test("pre-review P1/P2 regressions: Roll again secrecy/ability, hidden target filtering, unresolved quick fallback, answered-state non-looping, multi-tag gear, and confirmed Gear Only auto-fail", async () => {
  globalThis.CONFIG = { SPYCRAFT: cfg };
  globalThis.foundry = { utils: { escapeHTML } };
  globalThis.ui = { notifications: { warn: () => null } };
  const sys = sampleSystem();

  // P1 #3: Hidden targets are excluded from opponent picker and never auto-selected.
  const hiddenGuard = {
    actor: { uuid: "Actor.hidden-guard", name: "Secret Sniper" },
    name: "Secret Sniper",
    hidden: true,
    document: { hidden: true, name: "Secret Sniper" },
    visible: false
  };
  const visibleGuard = {
    actor: { uuid: "Actor.vis-guard", name: "Lobby Guard" },
    name: "Lobby Guard",
    hidden: false,
    document: { hidden: false, name: "Lobby Guard" },
    visible: true
  };
  const diversionCheck = {
    id: "diversion",
    name: "Diversion",
    role: "attacker",
    attributes: ["dex"],
    mode: "Active",
    tags: "",
    error: 1
  };
  const hiddenOnlyRes = resolveSkillDefaults({
    system: sys,
    checks: [diversionCheck],
    skillKey: "bluff",
    explicitCheck: "diversion",
    quick: true,
    targets: [hiddenGuard],
    actorUuid: "Actor.agent1"
  });
  assert.equal(hiddenOnlyRes.opponent, null, "lone hidden target must never auto-select");
  assert.equal(hiddenOnlyRes.quickCanRoll, false);
  assert.equal(hiddenOnlyRes.microQuestion?.kind, "opponent");
  assert.deepEqual(hiddenOnlyRes.microQuestion?.targets, [], "hidden target must not appear in opponent picker");

  const mixedTargetRes = resolveSkillDefaults({
    system: sys,
    checks: [diversionCheck],
    skillKey: "bluff",
    explicitCheck: "diversion",
    quick: true,
    targets: [hiddenGuard, visibleGuard],
    actorUuid: "Actor.agent1",
    tokenSeenFn: t => t.visible === true
  });
  assert.equal(mixedTargetRes.opponent?.uuid, "Actor.vis-guard");
  assert.equal(mixedTargetRes.quickCanRoll, true);

  // P2 #6: Explicit answered-state fields prevent focus and opponent micro-questions from looping.
  const twoFocusSys = structuredClone(sys);
  twoFocusSys.focusTotals.drive = [{ name: "Ground" }, { name: "Air" }];
  const noFocusAnswered = resolveSkillDefaults({
    system: twoFocusSys,
    checks: cfg.skills.drive.checks,
    skillKey: "drive",
    explicitCheck: "maneuver",
    explicitFocus: "",
    focusAnswered: true,
    explicitGearStatuses: { vehicle: "available" },
    quick: true
  });
  assert.equal(noFocusAnswered.quickCanRoll, true, "explicit no-focus answer must not re-ask focus");
  assert.equal(noFocusAnswered.focus, "");

  const deferredOpponent = resolveSkillDefaults({
    system: sys,
    checks: [diversionCheck],
    skillKey: "bluff",
    explicitCheck: "diversion",
    opponentDeferred: true,
    opponentAnswered: true,
    quick: true,
    targets: []
  });
  assert.equal(deferredOpponent.quickCanRoll, true, "deferred opponent must not re-ask opponent");

  const selectedOpponentRes = resolveSkillDefaults({
    system: sys,
    checks: [diversionCheck],
    skillKey: "bluff",
    explicitCheck: "diversion",
    explicitOpponent: { uuid: "Actor.vis-guard", name: "Lobby Guard" },
    opponentAnswered: true,
    quick: true,
    targets: [visibleGuard],
    tokenSeenFn: t => t.visible === true
  });
  assert.equal(selectedOpponentRes.quickCanRoll, true, "selected visible opponent must not re-ask opponent");
  assert.equal(selectedOpponentRes.opponent?.uuid, "Actor.vis-guard");

  // P1 #5, P1 #1, P2 #8, P2 #9 through real SpycraftActor.rollSkill + chat-controls rollAgainControl:
  globalThis.game = {
    user: { id: "gm", isGM: true, targets: [hiddenGuard] },
    settings: { get: () => false },
    i18n: { localize: s => s }
  };
  globalThis.Actor = class {
    constructor() {
      this.system = sys;
      this.items = [];
      this.items.get = id => this.items.find(i => i.id === id);
      this.type = "agent";
      this.name = "Tester";
      this.uuid = "Actor.tester-p1";
      this.isOwner = true;
    }
  };
  const { SpycraftActor } = await import("../module/documents/actor.mjs");
  const { systemDialog } = await import("../module/apps/dialog-theme.mjs");
  const { rollPipeline } = await import("../module/rolls/index.mjs");
  await import("../module/apps/actor-prompts/index.mjs");
  await import("../module/apps/chat-controls.mjs");

  const origInput = systemDialog.input;
  const origChatCreate = globalThis.ChatMessage;
  const origDoc = globalThis.document;
  const openedDialogs = [];
  const postedAutoFails = [];
  globalThis.document = { body: {} };
  globalThis.ChatMessage = {
    getSpeaker: () => ({}),
    create: async data => {
      postedAutoFails.push(data);
      return data;
    }
  };
  systemDialog.input = async opts => {
    openedDialogs.push(opts);
    return null;
  };
  try {
    const actor = new SpycraftActor();
    actor.system = sys;
    actor.items = [];
    actor.items.get = () => null;
    actor.uuid = "Actor.tester-p1";
    const rolled = [];
    actor.rollCheck = async (_formula, data, opts) => {
      rolled.push({ data, opts });
      return opts;
    };

    // P1 #5: Unresolved Bribe, Blend, and Science/Chemistry without onMicroQuestion must open dialog, NOT silently roll.
    await actor.rollSkill("bureaucracy", null, { check: "bribe", quick: true });
    assert.equal(rolled.length, 0, "Bribe with unresolved variable error must not silently roll");
    assert.equal(openedDialogs.length, 1);

    await actor.rollSkill("blend", null, { quick: true });
    assert.equal(rolled.length, 0, "Blend with unresolved dual attribute must not silently roll");
    assert.equal(openedDialogs.length, 2);

    const sciActor = new SpycraftActor();
    sciActor.system = structuredClone(sys);
    sciActor.system.focusTotals.science = [{ name: "Chemistry" }];
    sciActor.items = [];
    sciActor.items.get = () => null;
    sciActor.uuid = "Actor.tester-sci";
    sciActor.rollCheck = actor.rollCheck;
    await sciActor.rollSkill("science", null, { check: "chemistry", quick: true });
    assert.equal(rolled.length, 0, "Chemistry with unresolved Active/Secret mode must not silently roll");
    assert.equal(openedDialogs.length, 3);

    // P2 #9: Confirmed missing Gear Only via micro-question posts automatic failure immediately instead of reopening dialog.
    openedDialogs.length = 0;
    postedAutoFails.length = 0;
    const autoFailMsg = await actor.rollSkill("medicine", null, {
      check: "first-aid",
      quick: true,
      gearStatus: "missing",
      gearStatuses: { "first aid kit": "missing" },
      gearConfirmed: true
    });
    assert.equal(openedDialogs.length, 0, "confirmed missing Gear Only must not reopen dialog");
    assert.equal(postedAutoFails.length, 1, "confirmed missing Gear Only must immediately post automatic-failure card");
    assert.equal(autoFailMsg.flags.spycraft2.autoFail, true);

    // P2 #8: Full dialog per-requirement gearReq:* submits independent statuses (Upgrade available + Electronics Kit missing = -4, NOT auto-fail).
    const modifyCheck = cfg.skills.electronics.checks.find(c => c.id === "modify");
    const parsedModify = rollPipeline.read(
      { dialog: "skill", actor, key: "electronics" },
      {
        check: "modify",
        ability: "int",
        method: "roll",
        "gearReq:upgrade": "available",
        "gearReq:electronics kit": "missing"
      }
    );
    const modPlan = resolveSkillCheck(sys, "electronics", modifyCheck, parsedModify);
    assert.equal(modPlan.blocked, false, "Upgrade available + missing Electronics Kit must NOT auto-fail");
    assert.equal(modPlan.skillGear.autoFail, false);
    assert.ok(
      modPlan.skillGear.bonuses.some(b => b.value === -4),
      "missing ordinary Electronics Kit applies -4"
    );

    // P1 #1: Roll again on a blind CHA Therapy check preserves secrecy AND custom CHA attribute on Shift-click!
    const origCheck = await actor.rollSkill("medicine", "cha", {
      check: "therapy",
      ability: "cha",
      abilityOverride: true,
      secret: true,
      gearStatus: "available",
      gearStatuses: { "first aid kit": "available" },
      gearConfirmed: true,
      modifier: 2
    });
    assert.equal(origCheck.ability, "cha");
    assert.equal(origCheck.rollMode, "blindroll");
    assert.equal(origCheck.skillRollReplay.ability, "cha");
    assert.equal(origCheck.skillRollReplay.abilityOverride, true);
    assert.equal(origCheck.skillRollReplay.secret, true);

    const rollAgainReg = rollPipeline.chatControls({
      actor,
      check: { checkKind: "skill", skillRollReplay: origCheck.skillRollReplay },
      message: { isAuthor: true, blind: true, whisper: ["gm"] },
      user: { id: "gm", isGM: true }
    });
    const rollAgain = rollAgainReg.find(c => c.label === "Roll again");
    assert.ok(rollAgain, "rollAgainControl must be present");
    rolled.length = 0;
    const replayed = await rollAgain.run({ shiftKey: true });
    assert.equal(replayed.ability, "cha", "Shift-click Roll again must preserve custom CHA attribute");
    assert.equal(replayed.rollMode, "blindroll", "Shift-click Roll again must preserve blind secrecy");
    assert.deepEqual(replayed.customAbility, { used: "cha", standard: ["wis"] });

    // Re-check P2 #1: Electronics/Modify with Upgrade missing + Electronics Kit unknown immediately auto-fails (no extra prompt).
    const modifyDef = skillGearDefault(modifyCheck, [], {
      explicitStatuses: { upgrade: "missing" }
    });
    assert.equal(modifyDef.quickCanRoll, true);
    assert.equal(modifyDef.autoFail, true);
    assert.equal(modifyDef.gearStatus, "missing");

    // Re-check P2 #3: Non-portable Electronics Kit III answered "missing" ("Not here") clears gearItemId and rolls at -4 without location block.
    const nonPortableKit = makeKit("Electronics Kit III");
    const buildCheck = cfg.skills.electronics.checks.find(c => c.id === "build");
    const notHereDef = skillGearDefault(buildCheck, [nonPortableKit], {
      explicitStatuses: { "electronics kit": "missing" }
    });
    assert.equal(notHereDef.quickCanRoll, true);
    assert.equal(notHereDef.gearItemId, "");
    const notHerePlan = skillGearPlan(buildCheck, {
      gearStatus: notHereDef.gearStatus,
      gearStatuses: notHereDef.gearStatuses,
      gearItem: notHereDef.gearItem
    });
    assert.equal(notHerePlan.blockedReason, "");
    assert.ok(notHerePlan.bonuses.some(b => b.value === -4));

    // Re-check P1 #3: Blind replay stays blindroll even when forceActive (e.g. Field Analyst) would otherwise clear secret.
    const blindReplayOpts = await actor.rollSkill("notice", "wis", {
      check: "awareness",
      quick: true,
      secret: true,
      rollMode: "blindroll"
    });
    assert.equal(blindReplayOpts.rollMode, "blindroll");

    // Re-check P2 #4: restoreDraft preserves method when preserveMethod: true (Roll again) and skips it by default.
    const { restoreDraft } = await import("../module/documents/actor/skill-rolls.mjs");
    const makeFakeRoot = () => {
      const select = {
        name: "method",
        type: "select-one",
        value: "roll",
        options: [{ value: "roll" }, { value: "take10" }]
      };
      return {
        select,
        querySelectorAll: () => [select]
      };
    };
    const rDefault = makeFakeRoot();
    restoreDraft(rDefault, { method: "take10" });
    assert.equal(rDefault.select.value, "roll");
    const rReplay = makeFakeRoot();
    restoreDraft(rReplay, { method: "take10" }, { preserveMethod: true });
    assert.equal(rReplay.select.value, "take10");
  } finally {
    systemDialog.input = origInput;
    globalThis.ChatMessage = origChatCreate;
    globalThis.document = origDoc;
  }
});
