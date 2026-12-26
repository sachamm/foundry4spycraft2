import test from "node:test";
import assert from "node:assert/strict";
import { threatenSkillChecks, threatenCheckPlan } from "../module/rules/threaten.mjs";
const clock = () => ({ id: "combat", started: true, round: 1, turn: 0, combatantId: "self", ownTurnIndex: 0 }),
  weapon = () => ({
    id: "gun",
    uuid: "Actor.test.Item.gun",
    name: "Readied pistol",
    proficiency: "handgun",
    hands: 1,
    requiredHands: 1
  }),
  sys = (names = ["CQB Basics"]) => ({ activeFeatNames: names, cqbRange: 30, readiedRangedWeapons: [weapon()] }),
  input = () => ({
    threatenOpponentName: "Guard",
    threatenOpponentConfirmed: true,
    threatenContextConfirmed: true,
    threatenDistanceFeet: 30,
    threatenVitalityLoss: 5,
    threatenWoundLoss: 0,
    threatenInjuryFromYourAttacksConfirmed: true,
    threatenWeaponId: "gun",
    threatenCombat: clock()
  }),
  atk = () => threatenSkillChecks("intimidate").at(-1),
  def = () => threatenSkillChecks("resolve").at(-1);
test("Threaten creates two distinct Wisdom-only combat checks with exact tags, half action/response, base error1 and no unrelated skill reuse", () => {
  for (const [key, id] of [
    ["intimidate", "threaten"],
    ["resolve", "resist-threaten"]
  ]) {
    const c = threatenSkillChecks(key, [{ id: "ordinary" }]);
    assert.equal(c.length, 2);
    assert.equal(c[0].id, "ordinary");
    assert.equal(c[1].id, id);
    assert.deepEqual(c[1].attributes, ["wis"]);
    assert.equal(c[1].tags, "Hearing, Language");
    assert.equal(c[1].error, 1);
    assert.equal(c[1].page, 361);
    assert.equal(threatenSkillChecks(key, c).length, 2);
  }
  const untouched = [{ id: "coercion" }];
  assert.equal(threatenSkillChecks("bluff", untouched), untouched);
  assert.equal(threatenCheckPlan(sys(), "intimidate", { id: "coercion" }, input()).evidence, null);
});
test("the ordinary Threaten injury requirement includes exactly5vitality or 1 wound caused by your own attacks, within inclusive CQB range", () => {
  for (const vp of [0, 4, 5, 6])
    for (const wp of [0, 1, 2])
      for (const distance of [0, 30, 31]) {
        const p = threatenCheckPlan(sys([]), "intimidate", atk(), {
          ...input(),
          threatenVitalityLoss: vp,
          threatenWoundLoss: wp,
          threatenDistanceFeet: distance,
          threatenWeaponId: ""
        });
        assert.equal(!p.blockedReason, (vp >= 5 || wp >= 1) && distance <= 30);
      }
});
test("CQB Mastery waives injury only with a held/readied ranged weapon, while Basics adds one+2gear source to either participant", () => {
  for (const role of ["attacker", "defender"])
    for (const basics of [false, true])
      for (const mastery of [false, true])
        for (const ready of [false, true]) {
          const s = sys([...(basics ? ["CQB Basics"] : []), ...(mastery ? ["CQB Mastery"] : [])]),
            key = role === "attacker" ? "intimidate" : "resolve",
            c = role === "attacker" ? atk() : def(),
            p = threatenCheckPlan(s, key, c, {
              ...input(),
              threatenVitalityLoss: 0,
              threatenInjuryFromYourAttacksConfirmed: false,
              threatenWeaponId: ready ? "gun" : ""
            });
          assert.equal(!p.blockedReason, role === "defender" || (mastery && ready));
          if (p.evidence) assert.equal(p.evidence.gearBonus, basics && ready ? 2 : 0);
          if (p.bonuses.length) assert.equal(p.bonuses[0].type, "gear");
        }
});
test("opposed checks forbid taking, require exact boolean confirmations and bounded names, and attacker actions require own Count", () => {
  for (const patch of [
    { method: "take10" },
    { method: "take20" },
    { threatenOpponentConfirmed: "true" },
    { threatenOpponentName: "" },
    { threatenOpponentName: "x".repeat(201) },
    { threatenDistanceFeet: "30" },
    { threatenDistanceFeet: -1 },
    { threatenVitalityLoss: 1.5 },
    { threatenWoundLoss: -1 },
    { threatenWeaponId: "missing" },
    { threatenWeaponId: 3 },
    { threatenCombat: { ...clock(), turn: 1 } },
    { threatenCombat: null }
  ])
    assert.ok(threatenCheckPlan(sys(), "intimidate", atk(), { ...input(), ...patch }).blockedReason);
  const s = sys();
  s.readiedRangedWeapons = [];
  assert.ok(threatenCheckPlan(s, "intimidate", atk(), input()).blockedReason);
});
test("the defensive response does not demand the defender own Count or use the defender CQB range", () => {
  const s = sys();
  s.cqbRange = 0;
  const p = threatenCheckPlan(s, "resolve", def(), { ...input(), threatenCombat: null });
  assert.equal(p.blockedReason, "");
  assert.equal(p.evidence.target, null);
  assert.equal(p.evidence.incomingLegalConfirmed, true);
});
test("source/weapon evidence is an immutable snapshot and does not consume ammunition, dice, counters or mutate the input", () => {
  const s = sys(["CQB Basics", "CQB Mastery"]),
    i = input(),
    before = structuredClone({ s, i }),
    p = threatenCheckPlan(s, "intimidate", atk(), i);
  assert.deepEqual({ s, i }, before);
  s.readiedRangedWeapons[0].name = "Changed";
  i.threatenCombat.round = 2;
  assert.equal(p.evidence.weapon.name, "Readied pistol");
  assert.equal(p.evidence.combat.round, 1);
  assert.equal(p.evidence.gearBonus, 2);
});

import { SPYCRAFT as cfg } from "../module/config.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { validateThreatenProof } from "../module/rules/threaten.mjs";
import { rollEvidence, rollEvidenceMatches } from "../module/rules/outcomes.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const complete = () => ({
    ...sys(["CQB Basics", "CQB Mastery"]),
    abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 12, mod: 1 }])),
    skillTotals: Object.fromEntries(
      Object.entries(cfg.skills).map(([key, s]) => [
        key,
        {
          name: s.name,
          ranks: 4,
          cap: 50,
          threat: 20,
          totals: s.abilities.map(ability => ({ ability, total: 5 })),
          bonusEntries: []
        }
      ])
    ),
    conditionContext: {}
  }),
  rollInput = () => ({ ...input(), gearStatus: "available", synergySkill: "none" });
test("both action plans use Wisdom and typed gear stacking before ordinary caps without changing other named checks", () => {
  for (const [key, c] of [
    ["intimidate", atk()],
    ["resolve", def()]
  ])
    for (const gear of [-3, 0, 1, 2, 4]) {
      const s = complete();
      s.skillTotals[key].bonusEntries = [{ type: "gear", value: gear }];
      const i = { ...rollInput(), ability: key === "intimidate" ? "str" : "con" },
        r = resolveSkillCheck(s, key, c, i),
        b = resolveSkillCheck({ ...s, activeFeatNames: [] }, key, c, i);
      assert.equal(r.ability, "wis");
      assert.equal(r.total - b.total, Math.max(2, gear) - Math.max(0, gear));
      assert.equal(r.cap, b.cap);
      assert.equal(r.error, b.error);
      assert.equal(r.blocked, false, r.blockedReason);
      for (const ordinary of cfg.skills[key].checks) {
        const a = resolveSkillCheck(s, key, ordinary, i),
          z = resolveSkillCheck({ ...s, activeFeatNames: [] }, key, ordinary, i);
        assert.equal(a.total, z.total);
        assert.equal(a.threaten, null);
      }
    }
});
test("opposed action checks reject both fixed methods and invalid contexts before rolling", () => {
  for (const [key, c] of [
    ["intimidate", atk()],
    ["resolve", def()]
  ]) {
    for (const method of ["take10", "take20"])
      assert.equal(
        resolveSkillCheck(complete(), key, c, {
          ...rollInput(),
          method,
          safeToTake: true
        }).blocked,
        true
      );
    assert.equal(
      resolveSkillCheck(complete(), key, c, {
        ...rollInput(),
        threatenOpponentConfirmed: false
      }).blocked,
      true
    );
  }
});
test("Threaten replacement/direct proof freezes current source, selected ready weapon and attacker own Count while defending off Count remains legal", () => {
  for (const [key, c] of [
    ["intimidate", atk()],
    ["resolve", def()]
  ]) {
    const s = complete(),
      i = { ...rollInput() },
      p = threatenCheckPlan(s, key, c, i).evidence,
      context = { checkKind: "skill", skillKey: key, checkId: c.id, combat: clock() };
    validateThreatenProof(s, p, context);
    for (const patch of [
      { checkKind: "knowledge" },
      { checkId: "coercion" },
      { skillKey: "bluff" },
      { checkMethod: "take10" }
    ])
      assert.throws(() => validateThreatenProof(s, p, { ...context, ...patch }));
    if (key === "intimidate")
      assert.throws(() => validateThreatenProof(s, p, { ...context, combat: { ...clock(), round: 2 } }));
    else validateThreatenProof(s, p, { ...context, combat: null });
    s.readiedRangedWeapons = [];
    assert.throws(() => validateThreatenProof(s, p, context));
    s.readiedRangedWeapons = [weapon()];
    s.activeFeatNames = [];
    assert.throws(() => validateThreatenProof(s, p, context));
    validateThreatenProof(s, null, context);
  }
});
test("Threaten source, participants, injury history, readied weapon and CQB range cannot be rewritten in outcome evidence", () => {
  const p = threatenCheckPlan(complete(), "intimidate", atk(), rollInput()).evidence,
    c = { checkKind: "skill", skillKey: "intimidate", checkId: "threaten", threaten: p },
    e = rollEvidence(c);
  for (const field of ["opponentName", "target", "weapon", "combat", "basics", "mastery", "gearBonus"]) {
    const n = structuredClone(c);
    n.threaten[field] = "changed";
    assert.equal(rollEvidenceMatches(e, n), false);
  }
  assert.equal(rollEvidenceMatches(e, { checkKind: "skill", skillKey: "intimidate", checkId: "threaten" }), false);
});
globalThis.Actor = class {
  constructor() {
    this.system = complete();
    this.items = [];
    this.type = "agent";
    this.uuid = "Actor.threaten";
    this.isOwner = true;
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = { user: { isGM: true }, settings: { get: () => false }, i18n: { localize: String } };
globalThis.foundry = { utils: { escapeHTML } };
globalThis.ui = { notifications: { warn: () => null } };
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
const { limitedUseAbilities } = await import("../module/rules/limited-uses.mjs");
test("Actor dispatch offers both distinct action checks, parses numeric form values and revalidates sources before posting", async () => {
  for (const [key, id] of [
    ["intimidate", "threaten"],
    ["resolve", "resist-threaten"]
  ]) {
    const a = new SpycraftActor();
    a.mentalLeapCombatContext = clock;
    a.rollCheck = async (f, data, options) => ({ data, options });
    const r = await a.rollSkill(key, null, {
      ...rollInput(),
      check: id,
      threatenDistanceFeet: "30",
      threatenVitalityLoss: "5",
      threatenWoundLoss: "0"
    });
    assert.equal(r.options.threaten.checkId, id);
    assert.equal(r.options.ability, "wis");
    assert.equal(r.data.total, 7);
    r.options.validateSkillContext();
    a.system.readiedRangedWeapons = [];
    assert.throws(() => r.options.validateSkillContext(), /weapon|changed/i);
  }
});
test("Threaten dialogs expose both named checks and bounded participants without changing normal Coercion or Concentrate entry", async () => {
  const api = foundry.applications;
  let content = "";
  foundry.applications = {
    api: {
      DialogV2: {
        input: async o => {
          content = o.content;
          return null;
        }
      }
    }
  };
  try {
    for (const [key, id] of [
      ["intimidate", "threaten"],
      ["resolve", "resist-threaten"]
    ]) {
      const a = new SpycraftActor();
      await a.rollSkill(key);
      assert.ok(content.includes('value="' + id + '"'));
      assert.ok(content.includes('name="threatenOpponentName"'));
      assert.ok(content.includes("Readied pistol"));
      assert.equal(content.includes('name="threatenIncomingLegalConfirmed"'), false);
    }
  } finally {
    foundry.applications = api;
  }
});

test("Glint of Madness permits an uninjured Threaten opponent without requiring a weapon or another feat and preserves CQB gear requirements", () => {
  for (const basics of [false, true])
    for (const mastery of [false, true])
      for (const ready of [false, true]) {
        const s = sys(["Glint of Madness", ...(basics ? ["CQB Basics"] : []), ...(mastery ? ["CQB Mastery"] : [])]),
          p = threatenCheckPlan(s, "intimidate", atk(), {
            ...input(),
            threatenVitalityLoss: 0,
            threatenWoundLoss: 0,
            threatenInjuryFromYourAttacksConfirmed: false,
            threatenWeaponId: ready ? "gun" : ""
          });
        assert.equal(p.blockedReason, "");
        assert.equal(p.evidence.glintOfMadness, true);
        assert.equal(p.evidence.target.injuryQualified, false);
        assert.equal(p.evidence.target.injuryWaived, true);
        assert.equal(p.evidence.gearBonus, basics && ready ? 2 : 0);
        assert.ok(p.notes[0].includes("Glint of Madness"));
      }
});
test("Glint does not waive opponent, range, own Count, fixed-result or current-source guards and adds no field to older non-Glint proof shapes", () => {
  const s = sys(["Glint of Madness"]),
    i = { ...input(), threatenVitalityLoss: 0, threatenInjuryFromYourAttacksConfirmed: false, threatenWeaponId: "" },
    proof = threatenCheckPlan(s, "intimidate", atk(), i).evidence,
    context = { checkKind: "skill", skillKey: "intimidate", checkId: "threaten", combat: clock() };
  validateThreatenProof(s, proof, context);
  for (const patch of [
    { threatenOpponentConfirmed: false },
    { threatenDistanceFeet: 31 },
    { threatenCombat: null },
    { method: "take10" }
  ])
    assert.ok(threatenCheckPlan(s, "intimidate", atk(), { ...i, ...patch }).blockedReason);
  s.activeFeatNames = [];
  assert.throws(() => validateThreatenProof(s, proof, context));
  const legacy = threatenCheckPlan(sys(), "intimidate", atk(), input()).evidence;
  assert.equal(Object.hasOwn(legacy, "glintOfMadness"), false);
  validateThreatenProof(sys(), legacy, context);
  const e = rollEvidence({ ...context, threaten: proof }),
    changed = structuredClone(proof);
  changed.glintOfMadness = false;
  assert.equal(rollEvidenceMatches(e, { ...context, threaten: changed }), false);
});
test("Glint Threaten dispatch succeeds against a confirmed healthy opponent with no weapon and keeps the check as an ordinary half action", async () => {
  const a = new SpycraftActor();
  a.system.activeFeatNames = ["Glint of Madness"];
  a.system.readiedRangedWeapons = [];
  a.mentalLeapCombatContext = clock;
  a.rollCheck = async (f, data, options) => ({ data, options });
  const r = await a.rollSkill("intimidate", null, {
    ...rollInput(),
    check: "threaten",
    threatenVitalityLoss: 0,
    threatenInjuryFromYourAttacksConfirmed: false,
    threatenWeaponId: ""
  });
  assert.equal(r.data.total, 5);
  assert.equal(r.options.threaten.glintOfMadness, true);
  assert.equal(r.options.threaten.weapon, null);
  assert.equal(r.options.threaten.gearBonus, 0);
  r.options.validateSkillContext();
  a.system.activeFeatNames = [];
  assert.throws(() => r.options.validateSkillContext(), /injured|lost|changed/i);
});

test("One Warning dispatch automatically records each opponent once per combat and consumes no second use on refusal", async () => {
  const a = new SpycraftActor();
  a.flags = {};
  a.system.activeFeatNames = ["Spirit Moves"];
  a.system.resourceUses = {};
  a.system.actionDice = { value: 0, max: 3 };
  a.system.limitedUses = limitedUseAbilities(a.system, a.items, cfg);
  a.mentalLeapCombatContext = clock;
  a.rollCheck = async (formula, data, options) => ({ data, options });
  a.update = async patch => {
    for (const [path, value] of Object.entries(patch)) {
      const keys = path.split(".");
      let target = a;
      for (const key of keys.slice(0, -1)) target = target[key] ??= {};
      const key = keys.at(-1);
      if (key.startsWith("-=")) delete target[key.slice(2)];
      else target[key] = value;
    }
  };
  game.combat = { id: "combat", started: true, round: 1, combatants: [{ actor: a }] };
  const options = {
    ...rollInput(),
    check: "threaten",
    threatenOneWarning: true,
    threatenVitalityLoss: 0,
    threatenInjuryFromYourAttacksConfirmed: false,
    threatenWeaponId: ""
  };
  assert.ok(await a.rollSkill("intimidate", null, options));
  assert.equal(Object.values(a.system.resourceUses)[0].used, 1);
  assert.ok(!(await a.rollSkill("intimidate", null, options)));
  assert.ok(await a.rollSkill("intimidate", null, { ...options, threatenOpponentName: "Other guard" }));
  assert.equal(Object.keys(a.system.resourceUses).length, 2);
  game.combat = null;
});

test("a pre-#232 Threaten proof with a waived injury and an unticked injury box still validates (#232)", () => {
  const s = sys(["Glint of Madness"]),
    context = { checkKind: "skill", skillKey: "intimidate", checkId: "threaten", combat: clock() };
  for (const vitalityLoss of [0, 7]) {
    const proof = structuredClone(
      threatenCheckPlan(s, "intimidate", atk(), { ...input(), threatenVitalityLoss: 0, threatenWeaponId: "" }).evidence
    );
    Object.assign(proof.target, {
      vitalityLoss,
      injuryFromYourAttacksConfirmed: false,
      injuryQualified: false,
      injuryWaived: true
    });
    validateThreatenProof(s, proof, context);
    s.activeFeatNames = [];
    assert.throws(() => validateThreatenProof(s, proof, context));
    s.activeFeatNames = ["Glint of Madness"];
  }
});
