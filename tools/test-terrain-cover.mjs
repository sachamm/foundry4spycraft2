import test from "node:test";
import assert from "node:assert/strict";
import { terrainCoverPlan as plan, validateTerrainCoverProof as validate } from "../module/rules/terrain-cover.mjs";
const sys = (names = ["Home Turf", "Aquatic Training"]) => ({ activeFeatNames: names }),
  home = (personalCover, sceneryCover, homeTurfCoverSource = "scenery") => ({
    personalCover,
    sceneryCover,
    homeTurfCover: true,
    homeTurfCoverSource,
    terrainCoverConfirmed: true
  }),
  aquatic = (personalCover, sceneryCover) => ({
    personalCover,
    sceneryCover,
    partialSubmersionCover: true,
    terrainCoverConfirmed: true
  });
test("Home Turf improves either cover source by one quarter only while total cover is partial", () => {
  for (const personal of [0, 1, 2, 3, 4])
    for (const scenery of [0, 1, 2, 3, 4])
      for (const source of ["personal", "scenery"]) {
        const base = source === "personal" ? personal : scenery;
        if (!base) {
          assert.throws(() => plan(sys(), home(personal, scenery, source)), /existing/);
          continue;
        }
        const p = plan(sys(), home(personal, scenery, source)),
          g = Math.min(4, personal + scenery);
        assert.equal(p.grade, g > 0 && g < 4 ? g + 1 : g);
        assert.equal(p.personalCover, personal + (source === "personal" && g < 4 ? 1 : 0));
        assert.equal(p.sceneryCover, scenery + (source === "scenery" && g < 4 ? 1 : 0));
      }
});
test("Aquatic Training improves partial-submersion scenery cover without inventing cover from a personal shield alone", () => {
  for (const personal of [0, 1, 2, 3, 4])
    for (const scenery of [0, 1, 2, 3, 4]) {
      if (!scenery) {
        assert.throws(() => plan(sys(), aquatic(personal, scenery)), /scenery/);
        continue;
      }
      const p = plan(sys(), aquatic(personal, scenery)),
        g = Math.min(4, personal + scenery);
      assert.equal(p.grade, g < 4 ? g + 1 : g);
      assert.equal(p.personalCover, personal);
      assert.equal(p.sceneryCover, scenery + (g < 4 ? 1 : 0));
    }
});
test("independent quarter improvements combine, cap at total, preserve source attribution and never add either feat twice", () => {
  for (const personal of [0, 1, 2, 3, 4])
    for (const scenery of [1, 2, 3, 4])
      for (const source of ["personal", "scenery"]) {
        if (source === "personal" && !personal) continue;
        const s = sys(["Home Turf", "Aquatic Training", "Home Turf", "Aquatic Training"]),
          p = plan(s, { ...home(personal, scenery, source), partialSubmersionCover: true }),
          g = Math.min(4, personal + scenery);
        assert.equal(p.grade, Math.min(4, g + 2));
        assert.equal(p.sources.length, 2);
        assert.equal(
          p.sources.reduce((n, x) => n + x.increase, 0),
          p.increase
        );
        assert.deepEqual(
          p.sources.map(x => x.source),
          ["Aquatic Training", "Home Turf"]
        );
      }
});
test("the raw and adjusted personal grades retain a human-shield source rather than attributing its improvement to scenery", () => {
  const p = plan(sys(), home(2, 1, "personal"));
  assert.equal(p.personalCover, 3);
  assert.equal(p.sceneryCover, 1);
  assert.equal(p.context.personalCover, 2);
  assert.equal(p.grade, 4);
  assert.equal(p.sources[0].kind, "personal");
});
test("unselected sources leave ordinary cover alone; unearned sources, unknown source choices and nonboolean declarations are rejected", () => {
  assert.equal(plan(sys(), { personalCover: 2 }), null);
  assert.equal(plan(sys([]), { personalCover: 2 }), null);
  assert.throws(() => plan(sys([]), home(0, 1)), /Home Turf/);
  assert.throws(() => plan(sys([]), aquatic(0, 1)), /Aquatic/);
  for (const patch of [
    { homeTurfCover: "true" },
    { partialSubmersionCover: "true" },
    { terrainCoverConfirmed: "true" },
    { terrainCoverConfirmed: false },
    { homeTurfCoverSource: "all" },
    { homeTurfCoverSource: "__proto__" }
  ])
    assert.throws(() => plan(sys(), { ...home(0, 1), ...patch }));
});
test("all grade inputs must be exact safe integer table entries before applying feat improvements", () => {
  for (const key of ["personalCover", "sceneryCover"])
    for (const value of [-1, 5, 1.5, NaN, Infinity, "1", null, {}, []])
      assert.throws(() => plan(sys(), { ...home(1, 1), [key]: value }), /grades/);
});
test("saved proof rejects changed source or grade circumstances and preserves legacy calculations without a marker", () => {
  const s = sys(),
    p = plan(s, home(0, 1));
  validate(s, p);
  for (const field of ["grade", "increase", "sources", "context", "version"]) {
    const n = structuredClone(p);
    n[field] = "changed";
    assert.throws(() => validate(s, n));
  }
  s.activeFeatNames = [];
  assert.throws(() => validate(s, p), /Home Turf/);
  validate(s, null);
});
test("repeat planning always starts from raw recorded grades, remains immutable and never spends resources", () => {
  const s = sys(),
    i = { ...home(1, 1, "personal"), partialSubmersionCover: true },
    before = structuredClone({ s, i }),
    p = plan(s, i);
  for (let n = 0; n < 10; n++) assert.deepEqual(plan(s, p.context), p);
  assert.deepEqual({ s, i }, before);
  p.context.personalCover = 4;
  assert.equal(i.personalCover, 1);
});

import { coverPlan, saveCoverPlan, validateCoverSaveSource } from "../module/rules/cover.mjs";
import { incomingDefensePlan } from "../module/rules/defense.mjs";
import { superiorCoverPlan, superiorCoverState, superiorCoverReviewPlan } from "../module/rules/superior-cover.mjs";
import { rollEvidence, rollEvidenceMatches } from "../module/rules/outcomes.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
const clock = () => ({ id: "combat", started: true, round: 1, turn: 0, combatantId: "self", ownTurnIndex: 0 }),
  complete = () => ({
    ...sys(),
    activeFeatNames: ["Home Turf", "Aquatic Training", "Superior Cover"],
    defense: { total: 15, dodgeBonuses: 0, dexterity: 1 },
    abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 12, mod: 1 }])),
    saves: { ref: { total: 4, bonusEntries: [] } },
    conditionContext: {}
  });
test("defender terrain increases precede attacker reductions, preserve ordinary Reflex and turn improved three-quarter cover into total cover", () => {
  const s = complete(),
    attacker = { activeFeatNames: ["CQB Supremacy"], classLevels: { counterterrorist: 7 }, cqbRange: 30 };
  for (const raw of [1, 2, 3, 4]) {
    const c = coverPlan({
        ...home(0, raw),
        defenderSystem: s,
        ranged: true,
        attackerSystem: attacker,
        attackerWeapon: { proficiency: "handgun" },
        distanceFeet: 30,
        opponentConfirmed: true
      }),
      g = Math.min(4, raw + 1);
    assert.equal(c.baseGrade, g);
    assert.equal(c.reflexBonus, g);
    assert.equal(c.grade, g === 4 ? 4 : 0);
    assert.equal(c.requiresPenetration, g === 4);
  }
  const d = incomingDefensePlan(s, { cover: home(0, 1) });
  assert.equal(d.cover.grade, 2);
  assert.equal(d.total, 19);
  assert.throws(
    () => incomingDefensePlan({ ...s, activeFeatNames: [] }, { cover: { ...home(0, 1), defenderSystem: s } }),
    /Home Turf/
  );
});
test("Home Turf personal-source attribution retains the enhanced human-shield component for Safe Attack", () => {
  const c = coverPlan({
    ...home(2, 1, "personal"),
    defenderSystem: complete(),
    precisionAttackerSystem: { classLevels: { counterterrorist: 4 } },
    humanShieldDefense: 6,
    humanShieldConfirmed: true
  });
  assert.equal(c.personalCover, 3);
  assert.equal(c.sceneryCover, 1);
  assert.equal(c.humanShieldEffective, 3);
  assert.equal(c.defenseBonus, 5);
  assert.equal(c.reflexBonus, 4);
  assert.equal(c.requiresPenetration, true);
});
test("Reflex receives the improved combined grade only for effects beyond cover, never inherits attacker reductions and retains old unmarked shapes", () => {
  const s = complete();
  for (const beyond of [false, true]) {
    const p = saveCoverPlan(
      "ref",
      {
        ...home(0, 1),
        partialSubmersionCover: true,
        effectBeyondCover: beyond,
        attackerSystem: { activeFeatNames: ["CQB Supremacy"] },
        ranged: true
      },
      s
    );
    assert.equal(p.grade, 3);
    assert.equal(p.bonus, beyond ? 3 : 0);
    assert.equal(p.terrainCover.context.sceneryCover, 1);
    assert.equal(p.sceneryCover, 3);
    validateCoverSaveSource(s, p, { checkKind: "save", checkId: "ref" });
    assert.throws(() => validateCoverSaveSource(s, p, { checkKind: "skill", checkId: "ref" }));
    assert.throws(() => validateCoverSaveSource(s, p, { checkKind: "save", checkId: "fort" }));
    assert.throws(() =>
      validateCoverSaveSource({ ...s, activeFeatNames: [] }, p, { checkKind: "save", checkId: "ref" })
    );
  }
  assert.deepEqual(saveCoverPlan("ref", { personalCover: 0, sceneryCover: 1, effectBeyondCover: true }, s), {
    version: 1,
    personalCover: 0,
    sceneryCover: 1,
    grade: 1,
    effectBeyondCover: true,
    bonus: 1
  });
  assert.equal(saveCoverPlan("fort", { ...home(0, 1) }, s), null);
});
test("Superior Cover freezes adjusted grades once while live DR loses only an expired terrain feat increase and keeps the full-round penalty", () => {
  const s = complete(),
    r = superiorCoverPlan(s, clock(), {
      ...home(0, 1),
      partialSubmersionCover: true,
      confirmed: true,
      note: "Home pond wall"
    });
  r.id = "declaration";
  s.superiorCover = r;
  s.superiorCoverCombatContext = clock();
  assert.equal(r.sceneryCover, 3);
  assert.equal(r.reflexBonus, 3);
  assert.equal(r.terrainCover.context.sceneryCover, 1);
  for (const [names, dr] of [
    [["Superior Cover", "Home Turf", "Aquatic Training"], 3],
    [["Superior Cover", "Home Turf"], 2],
    [["Superior Cover", "Aquatic Training"], 2],
    [["Superior Cover"], 1]
  ]) {
    s.activeFeatNames = names;
    const p = superiorCoverState(s);
    assert.equal(p.dr, dr);
    assert.equal(p.penalty, 2);
    assert.equal(p.needsReview, false);
  }
  s.activeFeatNames = ["Superior Cover", "Home Turf", "Aquatic Training"];
  assert.equal(superiorCoverState(s).dr, 3);
  s.superiorCoverCombatContext = { ...clock(), round: 2 };
  assert.equal(superiorCoverState(s).active, false);
});
test("Superior Cover review starts from raw grades, can remove a declaration without accumulating quarters, and cover loss stays final", () => {
  const s = complete(),
    r = superiorCoverPlan(s, clock(), { ...home(0, 1), confirmed: true, note: "Home wall" });
  s.superiorCover = { ...r, id: "declaration" };
  s.superiorCoverCombatContext = clock();
  for (let n = 0; n < 3; n++) {
    s.superiorCover = superiorCoverReviewPlan(s, { ...home(0, 1), confirmed: true, note: "Same wall" });
    assert.equal(s.superiorCover.reflexBonus, 2);
    assert.equal(s.superiorCover.sceneryCover, 2);
  }
  s.superiorCover = superiorCoverReviewPlan(s, {
    personalCover: 0,
    sceneryCover: 1,
    confirmed: true,
    note: "Outside home"
  });
  assert.equal(s.superiorCover.reflexBonus, 1);
  assert.equal(Object.hasOwn(s.superiorCover, "terrainCover"), false);
  s.superiorCover = superiorCoverReviewPlan(s, {
    personalCover: 0,
    sceneryCover: 0,
    confirmed: true,
    note: "Lost physical cover"
  });
  assert.equal(superiorCoverState(s).dr, 0);
  assert.equal(superiorCoverState(s).penalty, 2);
  assert.throws(() => superiorCoverReviewPlan(s, { ...home(0, 1), confirmed: true, note: "New wall" }), /Losing cover/);
});
test("terrain cover save evidence rejects added, changed or removed grade/source facts without altering ordinary legacy saves", () => {
  const s = complete(),
    p = saveCoverPlan("ref", { ...home(0, 1), effectBeyondCover: true }, s),
    c = { checkKind: "save", checkId: "ref", coverSave: p },
    e = rollEvidence(c);
  for (const field of ["context", "sources", "grade", "increase"]) {
    const n = structuredClone(c);
    n.coverSave.terrainCover[field] = "changed";
    assert.equal(rollEvidenceMatches(e, n), false);
  }
  assert.equal(rollEvidenceMatches(rollEvidence({ ...c, coverSave: null }), c), false);
  assert.equal(rollEvidenceMatches(e, { ...c, coverSave: null }), false);
  validateCoverSaveSource(s, null, c);
});
globalThis.Actor = class {
  constructor() {
    this.system = complete();
    this.items = [];
    this.type = "agent";
    this.uuid = "Actor.cover";
    this.isOwner = true;
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = { user: { isGM: true }, settings: { get: () => false }, i18n: { localize: String } };
globalThis.foundry = { utils: { escapeHTML: String } };
globalThis.ui = { notifications: { warn: () => null } };
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
await import("../module/apps/save-cover.mjs");
test("Reflex entry and dialog expose both sources and add the improved cover once to ordinary save modifiers", async () => {
  const a = new SpycraftActor();
  a.rollCheck = async (f, data, options) => ({ data, options });
  const r = await a.rollSave("ref", { ...home(0, 1), partialSubmersionCover: true, effectBeyondCover: true });
  assert.equal(r.data.total, 7);
  assert.equal(r.options.coverSave.grade, 3);
  validateCoverSaveSource(a.system, r.options.coverSave, { checkKind: "save", checkId: "ref" });
  let content = "";
  const api = foundry.applications;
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
    await a.rollSave("ref", { askContext: true });
    assert.ok(content.includes('name="homeTurfCover"'));
    assert.ok(content.includes('name="partialSubmersionCover"'));
    assert.ok(content.includes('name="homeTurfCoverSource"'));
  } finally {
    foundry.applications = api;
  }
});
