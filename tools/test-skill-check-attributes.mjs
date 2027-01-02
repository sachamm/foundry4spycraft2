/**
 * Every check a skill offers can be worked out for a real agent, including the checks that actions add at run time
 * with an attribute the skill's own list lacks (Diversion: Bluff with Dex). A check that cannot be worked out is
 * refused with a reason, in the quick roll and in the dialog, never dropped without a word (issue #605).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { buildPacks } from "./lib/pack-docs.mjs";
import { ACTION_CHECK_ABILITIES, computeAgent } from "../module/rules/engine.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { orderSkillChecks } from "../module/rules/skill-check-order.mjs";
import { skillBreakdown } from "../module/rules/bonus-breakdown.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const warnings = [];
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = { user: { isGM: true }, settings: { get: () => false }, i18n: { localize: s => s } };
globalThis.foundry = { utils: { escapeHTML }, applications: { api: { DialogV2: {} } } };
globalThis.ui = { notifications: { warn: message => warnings.push(String(message)) } };

const FEATS = ["Fan Service", "Local Hero"];
const pack = buildPacks().packs["sample-agents"];
/** A sample agent as the engine derives it, with the feats that add checks to skills. */
const agentSystem = (index = 0) => {
  const doc = pack.docs[index],
    items = doc.embedded.items.map(item => ({ ...structuredClone(item), id: item._id }));
  const system = computeAgent(structuredClone(doc.system), items, cfg);
  system.activeFeatNames = [...new Set([...(system.activeFeatNames ?? []), ...FEATS])];
  return system;
};

globalThis.Actor = class {
  constructor(system = agentSystem()) {
    this.system = system;
    this.items = [];
    this.type = "agent";
    this.name = "Test Agent";
    this.uuid = "Actor.tester";
    this.isOwner = true;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
await import("../module/apps/diversion.mjs");
const { rollPipeline } = await import("../module/rules/roll-pipeline.mjs");
const { systemDialog } = await import("../module/apps/dialog-theme.mjs");
const themedInput = systemDialog.input;

const checksOf = (system, key, options = {}) =>
  orderSkillChecks(
    rollPipeline.skillChecks(
      { actor: { system }, checkKind: "skill", skillKey: key, options, optionalRules: [] },
      cfg.skills[key]?.checks ?? []
    )
  );
const ownTurn = { id: "c", started: true, round: 1, turn: 0, combatantId: "own", ownTurnIndex: 0 };
const named = { diversionOpponentUuid: "Actor.guard", diversionOpponentName: "Guard", diversionCombat: ownTurn };

test("every check of every skill has a total for each attribute it can use", () => {
  for (const index of pack.docs.keys()) {
    const system = agentSystem(index);
    for (const key of Object.keys(cfg.skills)) {
      const skill = system.skillTotals[key],
        rows = [...skill.totals, ...skill.checkTotals].map(row => row.ability);
      for (const check of checksOf(system, key)) {
        for (const ability of check.attributes)
          assert.ok(
            rows.includes(ability),
            `${key} / ${check.id} needs a ${ability} row; add it to ACTION_CHECK_ABILITIES`
          );
        const plan = resolveSkillCheck(system, key, check, {});
        assert.notEqual(plan, null, `${pack.docs[index].name}: ${key} / ${check.id} has no plan`);
        assert.ok(Number.isFinite(plan.total), `${key} / ${check.id} total`);
      }
    }
  }
});

test("the extra rows are only the ones an action's check needs, and never change the skill's own figures", () => {
  const system = agentSystem();
  for (const [key, skill] of Object.entries(system.skillTotals)) {
    assert.deepEqual(
      skill.checkTotals.map(row => row.ability),
      (ACTION_CHECK_ABILITIES[key] ?? []).filter(ability => !cfg.skills[key].abilities.includes(ability)),
      key
    );
    assert.deepEqual(
      skill.totals.map(row => row.ability),
      cfg.skills[key].abilities,
      `${key}: the sheet's attributes`
    );
    assert.ok(cfg.skills[key].abilities.includes(skill.ability), `${key}: the total shown uses a listed attribute`);
  }
  const bluff = system.skillTotals.bluff,
    dex = bluff.checkTotals.find(row => row.ability === "dex"),
    cha = bluff.totals.find(row => row.ability === "cha");
  // The same ranks and bonuses, with the other attribute's modifier.
  assert.equal(
    dex.normalSkillBonus - system.abilities.dex.mod,
    cha.normalSkillBonus - system.abilities.cha.mod,
    "Bluff with Dex differs from Bluff with Cha by the attribute modifier only"
  );
});

test("Diversion is planned with Dex on Bluff, Wis on Sense Motive and Cha on Impress through its feat", () => {
  const system = agentSystem();
  const pick = (key, id) => checksOf(system, key).find(check => check.id === id);

  const acting = resolveSkillCheck(system, "bluff", pick("bluff", "diversion"), named);
  assert.equal(acting.blocked, false, acting.blockedReason);
  assert.equal(acting.ability, "dex");
  assert.equal(acting.diversion.role, "attacker");
  assert.equal(acting.diversion.opponentName, "Guard");
  const bluffDex = system.skillTotals.bluff.checkTotals.find(row => row.ability === "dex");
  const plain = resolveSkillCheck(system, "bluff", pick("bluff", "diversion"), {});
  assert.equal(plain.total, acting.total, "naming the opponent does not change the bonus");
  assert.equal(acting.total, bluffDex.normalSkillBonus, "the bonus is the Dex row's");
  assert.notEqual(system.abilities.dex.mod, system.abilities.cha.mod, "the sample agent tells the two rows apart");
  assert.equal(
    skillBreakdown(system, "bluff", "dex").some(row => row.label === "DEX"),
    true,
    "breakdown names Dex"
  );

  const resisting = resolveSkillCheck(system, "senseMotive", pick("senseMotive", "resist-diversion"), {
    ...named,
    diversionCombat: { ...ownTurn, turn: 1 }
  });
  assert.equal(resisting.blocked, false, resisting.blockedReason);
  assert.equal(resisting.ability, "wis");
  assert.equal(resisting.diversion.role, "defender");

  const fan = resolveSkillCheck(system, "impress", pick("impress", "diversion"), named);
  assert.equal(fan.blocked, false, fan.blockedReason);
  assert.equal(fan.ability, "cha");
  assert.equal(fan.diversion.skillKey, "impress");

  const without = agentSystem();
  without.activeFeatNames = without.activeFeatNames.filter(name => name !== "Fan Service");
  assert.equal(
    checksOf(without, "impress").some(check => check.id === "diversion"),
    false,
    "Impress offers no Diversion without the feat"
  );
});

test("a Diversion that cannot be taken says why: no opponent, not this character's Count, no fight, or taking 10", () => {
  const system = agentSystem(),
    check = checksOf(system, "bluff").find(row => row.id === "diversion");
  const reason = input => {
    const plan = resolveSkillCheck(system, "bluff", check, input);
    assert.equal(plan.blocked, true);
    return plan.blockedReason;
  };
  assert.match(reason({}), /Choose the opposing character/);
  assert.match(reason({ ...named, diversionCombat: null }), /started combat/);
  assert.match(reason({ ...named, diversionCombat: { ...ownTurn, turn: 1 } }), /your Initiative Count/);
  assert.match(reason({ ...named, method: "take10", safeToTake: true }), /taking 10 or 20 is unavailable/);
});

/** An actor whose roll is captured, in a fight on its own Initiative Count unless told otherwise. */
function actor({ combat = ownTurn, system = agentSystem() } = {}) {
  const a = new SpycraftActor(system);
  a.rolled = [];
  a.rollCheck = async (_formula, _data, options) => {
    a.rolled.push(options);
    return options;
  };
  a.mentalLeapCombatContext = () => combat;
  return a;
}
const guard = { uuid: "Actor.guard", name: "Guard", type: "npc", system: {}, statuses: new Set(), isOwner: true };
const withGuard = () => {
  game.actors = [guard];
  game.combats = [];
  game.combat = null;
  game.user.targets = [];
};

test("Diversion rolls from the dialog's answers with its Dex bonus and records both participants", async () => {
  withGuard();
  warnings.length = 0;
  const a = actor();
  const posted = await a.rollSkill("bluff", null, { check: "diversion", diversionOpponentUuid: guard.uuid });
  assert.equal(a.rolled.length, 1, warnings.join(" | "));
  assert.equal(posted.checkId, "diversion");
  assert.equal(posted.diversion.role, "attacker");
  assert.equal(posted.diversion.opponentUuid, guard.uuid);
  assert.equal(posted.diversion.opponentName, "Guard");
  assert.deepEqual(warnings, []);

  const resisting = actor({ combat: { ...ownTurn, turn: 1 } });
  const answer = await resisting.rollSkill("senseMotive", null, {
    check: "resist-diversion",
    diversionOpponentUuid: guard.uuid
  });
  assert.equal(resisting.rolled.length, 1, warnings.join(" | "));
  assert.equal(answer.diversion.role, "defender");

  const fan = actor();
  const impress = await fan.rollSkill("impress", null, { check: "diversion", diversionOpponentUuid: guard.uuid });
  assert.equal(fan.rolled.length, 1, warnings.join(" | "));
  assert.equal(impress.diversion.skillKey, "impress");
});

test("a Diversion outside a fight, or off this character's Count, is refused with the reason", async () => {
  withGuard();
  for (const [combat, reason] of [
    [null, /started combat/],
    [{ ...ownTurn, turn: 2 }, /your Initiative Count/]
  ]) {
    warnings.length = 0;
    const a = actor({ combat });
    assert.equal(await a.rollSkill("bluff", null, { check: "diversion", diversionOpponentUuid: guard.uuid }), false);
    assert.equal(a.rolled.length, 0);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], reason);
  }
});

test("Shift-click on Bluff defaults to Deception, while quick-rolling Diversion without an opponent opens the dialog on Diversion", async () => {
  withGuard();
  warnings.length = 0;
  const a0 = actor();
  const deception = await a0.rollSkill("bluff", null, { quick: true });
  assert.equal(a0.rolled.length, 1);
  assert.equal(deception.checkId, "deception");

  const previousBody = globalThis.document;
  globalThis.document = { body: {} };
  const opened = [];
  systemDialog.input = async options => {
    opened.push(options);
    return null;
  };
  try {
    const a = actor();
    const result = await a.rollSkill("bluff", null, { check: "diversion", quick: true });
    assert.equal(a.rolled.length, 0);
    assert.equal(result, null, "the dialog it opened was cancelled");
    assert.equal(opened.length, 1, "one dialog, on the unresolved check");
    assert.match(opened[0].content, /value="diversion"[^>]* selected/);
    assert.match(opened[0].content, /name="diversionOpponentUuid"/);
    // The dialog holds a press on Roll with the reason until the opponent is chosen.
    const held = await opened[0].validate({ check: "diversion", method: "roll" });
    assert.match(typeof held === "string" ? held : held.reason, /Choose the opposing character/);
    assert.equal(
      await opened[0].validate({ check: "diversion", method: "roll", diversionOpponentUuid: guard.uuid }),
      null
    );
  } finally {
    globalThis.document = previousBody;
    systemDialog.input = themedInput;
  }
});

test("a check with no total to roll is refused by name in the quick roll and held open in the dialog", async () => {
  withGuard();
  warnings.length = 0;
  // Figures from before the extra rows existed: Bluff has no Dex total.
  const system = agentSystem();
  delete system.skillTotals.bluff.checkTotals;
  const a = actor({ system });
  assert.equal(await a.rollSkill("bluff", null, { check: "diversion", diversionOpponentUuid: guard.uuid }), false);
  assert.equal(a.rolled.length, 0);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Diversion Action can’t be rolled: Test Agent has no Bluff total with DEX/);
  assert.match(warnings[0], /reopen the sheet/);

  let validate;
  systemDialog.input = async options => {
    validate = options.validate;
    return null;
  };
  try {
    await a.rollSkill("bluff", null, {});
    const held = await validate({ check: "diversion", method: "roll", diversionOpponentUuid: guard.uuid });
    assert.match(held.reason, /can’t be rolled/);
    assert.equal(held.field, "check");
  } finally {
    systemDialog.input = themedInput;
  }
});

test("a named check the character no longer has is refused with a reason", async () => {
  withGuard();
  warnings.length = 0;
  const system = agentSystem();
  system.activeFeatNames = system.activeFeatNames.filter(name => name !== "Fan Service");
  const a = actor({ system });
  assert.equal(await a.rollSkill("impress", null, { check: "diversion", diversionOpponentUuid: guard.uuid }), false);
  assert.match(warnings[0], /That Impress check is no longer available to Test Agent/);
});
