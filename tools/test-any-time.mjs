import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { anyTimeAnyPlaceSource, anyTimeAnyPlacePlan, temporaryFeatActive } from "../module/rules/temporary-feats.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { isolatedClassAbilityCalculation as computeAgent } from "./lib/class-ability-fixture.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const definitions = JSON.parse(readFileSync(new URL("../src/data/feats.json", import.meta.url))),
  guide = JSON.parse(readFileSync(new URL("../src/data/classes.json", import.meta.url))).find(c => c.key === "guide"),
  classItem = {
    id: "guide",
    name: guide.name,
    type: "class",
    system: { ...guide, identifier: "guide", vitalityDie: guide.vitality }
  },
  feats = definitions
    .filter(f => f.tree === "Terrain")
    .map((f, i) => ({
      id: "terrain" + i,
      _id: "terrain" + i,
      uuid: "Compendium.spycraft2.feats.terrain" + i,
      name: f.name,
      type: "feat",
      system: { ...f, tree: "terrain" }
    })),
  feat = name => feats.find(f => f.name === name);
function source(level = 8, mission = "a") {
  return {
    usagePeriods: { mission },
    abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { base: 12 }])),
    progression: Array.from({ length: level }, (_, i) => ({
      classId: "guide",
      vitality: 6,
      skills: { survival: i === 0 ? 4 : 1 }
    })),
    actionDice: { value: 0 },
    resourceUses: {}
  };
}
const state = level => ({ level, classLevels: { guide: level }, usagePeriods: { mission: "a" } });
test("Guide gains one mission use at four and a second at eight, and all sixteen Terrain choices receive source-scoped temporary grants", () => {
  assert.equal(feats.length, 16);
  for (let level = 0; level <= 11; level++) {
    const p = anyTimeAnyPlaceSource(state(level)),
      limit = level < 4 || level > 10 ? 0 : level >= 8 ? 2 : 1;
    assert.equal(p?.limit ?? 0, limit);
    const spec = limitedUseAbilities(state(level), [], cfg).find(s => s.id === "anyTimeAnyPlace");
    assert.equal(spec?.limit ?? 0, limit);
    if (spec) {
      assert.equal(spec.period, "mission");
      assert.equal(spec.cost, 0);
      assert.equal(spec.workflow, "selfTerrainFeat");
    }
  }
  for (const f of feats) {
    const before = structuredClone(f),
      g = anyTimeAnyPlacePlan(state(8), [], f, { epoch: "a", sourceActorUuid: "Actor.guide" });
    assert.equal(g.system.featKind, "temporary");
    assert.equal(g.system.granted, true);
    assert.equal(g.system.temporaryGrant.ability, "anyTimeAnyPlace");
    assert.equal(g.system.temporaryGrant.sourceFeatUuid, f.uuid);
    assert.equal(g.system.temporaryGrant.epoch, "a");
    assert.deepEqual(f, before);
  }
});
test("Terrain grants reject missing sources, wrong trees and active duplicates while allowing a new selection after expiry", () => {
  assert.throws(() => anyTimeAnyPlacePlan(state(3), [], feat("Forest Training")), /Guide/);
  assert.throws(
    () => anyTimeAnyPlacePlan(state(8), [], { name: "Guts", type: "feat", system: { tree: "basicCombat" } }),
    /Terrain/
  );
  assert.throws(() => anyTimeAnyPlacePlan(state(8), [feat("Forest Training")], feat("Forest Training")), /already/);
  const expired = {
    ...feat("Forest Training"),
    system: {
      ...feat("Forest Training").system,
      featKind: "temporary",
      temporaryGrant: { period: "mission", epoch: "old" }
    }
  };
  assert.ok(anyTimeAnyPlacePlan(state(8), [expired], feat("Forest Training")));
  assert.equal(temporaryFeatActive(state(8), expired), false);
});
test("a temporary Terrain feat derives its skill/travel benefits without permanent slots and loses them after the mission", () => {
  const before = computeAgent(source(), [classItem], cfg),
    g = { ...anyTimeAnyPlacePlan(before, [], feat("Forest Training"), { epoch: "a" }), id: "forest" },
    active = computeAgent(source(), [classItem, g], cfg),
    expired = computeAgent(source(8, "b"), [classItem, g], cfg),
    check = cfg.skills.survival.checks.find(c => c.id === "foraging");
  const roll = s =>
    resolveSkillCheck(s, "survival", check, { gearStatus: "available", terrain: "forest", synergySkill: "none" });
  assert.equal(roll(active).total, roll(before).total + 2);
  assert.equal(roll(expired).total, roll(before).total);
  assert.equal(active.feats.any.spent, before.feats.any.spent);
  assert.equal(active.survivalStats.overlandTerrainSpeeds.find(r => r.terrain === "forest").speed, 40);
  assert.equal(
    expired.survivalStats.overlandTerrainSpeeds.some(r => r.terrain === "forest"),
    false
  );
});
let mission = "a",
  level = 8,
  failPost = false,
  failCreate = false,
  failDelete = false,
  creationHook = null,
  sequence = 0,
  posts = [],
  warnings = [];
globalThis.Actor = class {
  constructor() {
    this.uuid = "Actor.guide";
    this.type = "agent";
    this.isOwner = true;
    this.items = [structuredClone(classItem)];
    this.system = source(level);
    this.derive();
  }
  derive() {
    this.system.usagePeriods = { mission };
    computeAgent(this.system, this.items, cfg);
  }
  async update(patch) {
    for (const [path, value] of Object.entries(patch)) {
      const keys = path.replace(/^system\./, "").split(".");
      let o = this.system;
      for (const key of keys.slice(0, -1)) o = o[key] ??= {};
      const key = keys.at(-1);
      if (key.startsWith("-=")) delete o[key.slice(2)];
      else o[key] = structuredClone(value);
    }
    this.derive();
  }
  async createEmbeddedDocuments(_type, data) {
    if (failCreate) throw Error("creation failed");
    const out = data.map(d => ({
      ...structuredClone(d),
      id: "created" + ++sequence,
      uuid: "Actor.guide.Item.created" + sequence
    }));
    this.items.push(...out);
    this.derive();
    creationHook?.(this);
    return out;
  }
  async deleteEmbeddedDocuments(_type, ids) {
    if (failDelete) throw Error("cleanup failed");
    this.items = this.items.filter(i => !ids.includes(i.id));
    this.derive();
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.foundry = {
  utils: { escapeHTML, deepClone: structuredClone },
  applications: { api: { DialogV2: { input: async () => null } } }
};
globalThis.game = {
  user: { id: "gm", isGM: true },
  packs: new Map([
    [
      "spycraft2.feats",
      {
        async getDocument(id) {
          return id === "wrong"
            ? { name: "Guts", type: "feat", system: { tree: "basicCombat" } }
            : feats.find(f => f.id === id);
        },
        async getIndex() {
          return feats;
        }
      }
    ]
  ]),
  settings: { get: () => ({ mission, session: "s" }) },
  combat: null
};
globalThis.ui = {
  notifications: {
    warn: s => {
      warnings.push(s);
      return null;
    }
  }
};
globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  async create(data) {
    if (failPost) throw Error("post failed");
    posts.push(data);
    return data;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
function reset(n = 8) {
  mission = "a";
  level = n;
  failPost = false;
  failCreate = false;
  failDelete = false;
  creationHook = null;
  sequence = 0;
  posts = [];
  warnings = [];
  game.combat = null;
  return new SpycraftActor();
}
const options = name => ({ featId: feat(name).id, freeActionConfirmed: true });
test("two Guide uses grant separately at zero dice, deletion does not refund a use, and a new mission refreshes the allowance", async () => {
  const a = reset(),
    first = await a.useAnyTimeAnyPlace(options("Forest Training"));
  assert.equal(a.system.resourceUses.anyTimeAnyPlace.used, 1);
  assert.equal(first.system.temporaryGrant.period, "mission");
  await a.deleteEmbeddedDocuments("Item", [first.id]);
  assert.equal(a.system.resourceUses.anyTimeAnyPlace.used, 1);
  assert.ok(await a.useAnyTimeAnyPlace(options("Arctic Training")));
  assert.equal(await a.useAnyTimeAnyPlace(options("Desert Training")), null);
  assert.equal(a.system.resourceUses.anyTimeAnyPlace.used, 2);
  assert.equal(a.system.actionDice.value, 0);
  mission = "b";
  a.derive();
  assert.ok(await a.useAnyTimeAnyPlace(options("Forest Training")));
  assert.equal(a.system.resourceUses.anyTimeAnyPlace.used, 1);
  assert.equal(a.system.resourceUses.anyTimeAnyPlace.epoch, "b");
});
test("cancellation, strict free-action declaration, prerequisites and own-initiative timing guard the native workflow", async () => {
  let a = reset();
  assert.equal(await a.useAnyTimeAnyPlace(), null);
  assert.equal(await a.useAnyTimeAnyPlace({ ...options("Forest Training"), freeActionConfirmed: "true" }), false);
  await assert.rejects(a.useAnyTimeAnyPlace({ featId: "wrong", freeActionConfirmed: true }), /Terrain/);
  await assert.rejects(a.useAnyTimeAnyPlace(options("Firefighter Training")), /prerequisites/);
  assert.equal(a.system.resourceUses.anyTimeAnyPlace, undefined);
  game.combat = {
    started: true,
    combatants: [{ actor: { uuid: a.uuid } }],
    combatant: { actor: { uuid: "Actor.other" } }
  };
  await assert.rejects(a.useAnyTimeAnyPlace(options("Forest Training")), /initiative/);
  assert.equal(a.system.resourceUses.anyTimeAnyPlace, undefined);
  game.combat.combatant.actor.uuid = a.uuid;
  assert.ok(await a.useAnyTimeAnyPlace(options("Forest Training")));
  game.combat = null;
  a = reset(3);
  assert.equal(await a.useAnyTimeAnyPlace(options("Forest Training")), false);
});
test("creation/posting/source-downgrade failures roll back; cleanup failure retains its spent use and concurrent last claims cannot duplicate grants", async () => {
  let a = reset();
  failCreate = true;
  await assert.rejects(a.useAnyTimeAnyPlace(options("Forest Training")), /creation failed/);
  assert.equal(a.system.resourceUses.anyTimeAnyPlace, undefined);
  failCreate = false;
  failPost = true;
  await assert.rejects(a.useAnyTimeAnyPlace(options("Forest Training")), /post failed/);
  assert.equal(a.items.filter(i => i.type === "feat").length, 0);
  assert.equal(a.system.resourceUses.anyTimeAnyPlace, undefined);
  failDelete = true;
  assert.ok(await a.useAnyTimeAnyPlace(options("Forest Training")));
  assert.equal(a.system.resourceUses.anyTimeAnyPlace.used, 1);
  assert.match(warnings.at(-1), /use remains spent/);
  a = reset();
  await a.useAnyTimeAnyPlace(options("Forest Training"));
  creationHook = actor => {
    actor.system.progression = actor.system.progression.slice(0, 4);
    actor.derive();
  };
  await assert.rejects(a.useAnyTimeAnyPlace(options("Arctic Training")), /source or mission changed/);
  assert.equal(a.system.resourceUses.anyTimeAnyPlace.used, 1);
  assert.equal(a.items.filter(i => i.type === "feat").length, 1);
  a = reset();
  await a.useAnyTimeAnyPlace(options("Forest Training"));
  const results = await Promise.all([
    a.useAnyTimeAnyPlace(options("Arctic Training")),
    a.useAnyTimeAnyPlace(options("Desert Training"))
  ]);
  assert.equal(results.filter(r => r?.type === "feat").length, 1);
  assert.equal(a.items.filter(i => i.type === "feat").length, 2);
  assert.equal(a.system.resourceUses.anyTimeAnyPlace.used, 2);
  assert.equal(a.system.actionDice.value, 0);
});
