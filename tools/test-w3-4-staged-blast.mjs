import test from "node:test";
import assert from "node:assert/strict";
import {
  blastAttack,
  groundZero,
  freezeBlast,
  blastTypes,
  previousMove,
  escapeSquares
} from "../module/rules/staged-blast.mjs";
import { blastEffects } from "../module/apps/blast-effects.mjs";
import { openBlast, settleTarget, undoBlast, exits } from "../module/apps/blast-settlement.mjs";
import { boxOf } from "../module/apps/map.mjs";
import { CORE_SPECIAL_STATUS_DEFAULTS, buildSystemStatusEffects } from "../module/rules/system-statuses.mjs";
import { isInactiveForEngagement } from "../module/rules/map.mjs";
import { DAMAGE_TYPES, survivalFailure } from "../module/rules/damage-types.mjs";
import { hazardSaveResolvers } from "../module/apps/hazards.mjs";
import "../module/apps/damage-types.mjs";

const placement = {
  x: 5,
  y: 5,
  elevation: 0,
  shape: "circle",
  direction: 0,
  type: "explosive",
  attack: 15,
  range: 1,
  cut: 0,
  body: ""
};
const box = { x: 25, y: 25, width: 5, height: 5, elevation: 0 };
const g = {
  scene: "s",
  square: 5,
  size: 100,
  increment: 5,
  shape: "circle",
  originBox: box,
  rolled: 16,
  type: "explosive",
  diagonal: "alternating"
};
const target = {
  tokenUuid: "secret",
  uuid: "private",
  box,
  ring: 0,
  included: true,
  route: "clear",
  damage: 16,
  grade: 0,
  moved: "none",
  lineOfSight: true
};
test("Defense 15 binds deviation to the range pair and offsets to the landing square", async () => {
  const hit = await blastAttack(15, 1, assert.fail);
  assert.equal(hit.hit, true);
  for (let i = 1; i <= 10; i++) {
    const rolls = [];
    const attack = await blastAttack(14, i, die => {
      rolls.push(die);
      return die === "1d8" ? 3 : 2;
    });
    assert.deepEqual(rolls, ["1d8", `1d${Math.ceil(i / 2) * 2}`]);
    const geometry = { ...g, increment: 10, x: 2, y: 1, elevation: 10, attack, offsetX: 1, offsetY: 1 };
    const b = groundZero(geometry);
    assert.equal(b.x, (2 + attack.distance - 1) * 5);
    assert.equal(b.y, 0);
    assert.equal(b.width, 10);
    assert.throws(() => groundZero({ ...geometry, offsetX: 2 }));
  }
});
test("frozen footprint preserves exclusions, cover evidence and smothering", () => {
  const rows = [
    { ...target, barrier: true, route: "blocked" },
    { ...target, uuid: "Actor.b", tokenUuid: "b", ring: 1, route: "breached", coverNote: "failed" },
    { ...target, tokenUuid: "c", included: false },
    { ...target, uuid: "Scene.s.Token.d.Actor.b", tokenUuid: "d" }
  ];
  assert.throws(() => freezeBlast(g, [target, { ...target, tokenUuid: "b" }]));
  const frozen = freezeBlast({ ...g, smothered: 8, smothererUuid: "d", maximum: 24, containedBonus: 4 }, rows);
  rows[0].route = "clear";
  assert.deepEqual(
    frozen.targets.map(r => r.damage),
    [0, 6, 0, 24]
  );
  assert.throws(() => freezeBlast(g, rows));
  assert.throws(() => freezeBlast(g, [{ ...target, route: "breached" }]));
});
test("only unobstructed next-ring footprints qualify, including large tokens", () => {
  const options = { bounds: { x: 0, y: 0, width: 100, height: 100 }, occupied: [], clear: () => true };
  assert.equal(escapeSquares(g, target, options).length, 8);
  assert.equal(escapeSquares(g, target, { ...options, clear: () => null }).length, 0);
  const large = { ...target, box: { ...box, width: 10 } };
  const dest = escapeSquares(g, large, { ...options, occupied: [{ ...box, x: 35 }] });
  assert.ok(!dest.some(d => d.x === 30 && d.y === 25));
  assert.ok(dest.some(d => d.y === 20));
  const diagonal = occupied =>
    escapeSquares({ ...g, increment: 10 }, target, { ...options, occupied }).some(d => d.x === 35 && d.y === 30);
  assert.ok(diagonal([]));
  assert.ok(!diagonal([{ ...box, x: 30 }]));
});
class NoRoll {
  constructor() {
    assert.fail("reroll");
  }
}
function blockAfterRoll(backend) {
  globalThis.Roll = class extends Roll {
    evaluate() {
      backend.testCollision = () => true;
      return super.evaluate();
    }
  };
}
const start = (message, targets) => openBlast(message, { ...g, targets });
function setup(length = 2) {
  let store = {},
    id = 0;
  const updates = [];
  globalThis.game = {
    user: { isGM: true, id: "gc" },
    time: { worldTime: 1 },
    settings: {
      get: (_, k) => (k === "gcAdjudicationSecrets" ? store : undefined),
      set: (_, k, v) => {
        assert.equal(k, "gcAdjudicationSecrets");
        store = structuredClone(v);
      }
    }
  };
  globalThis.foundry = {
    utils: { randomID: () => `opaque${++id}`, getProperty: (o, p) => p.split(".").reduce((a, b) => a?.[b], o) }
  };
  globalThis.CONFIG = {
    Canvas: { polygonBackends: { move: { testCollision: () => false } } },
    statusEffects: buildSystemStatusEffects(
      CORE_SPECIAL_STATUS_DEFAULTS,
      new Set(CORE_SPECIAL_STATUS_DEFAULTS.map(status => status.id))
    )
  };
  globalThis.Roll = class {
    constructor(formula) {
      this.total = formula === "1d4" ? 2 : 20;
    }
    evaluate() {
      return this;
    }
  };
  const tokens = Array.from({ length }, (_, i) => {
    const actor = {
      id: `actor${i}`,
      uuid: `private${i}`,
      type: "agent",
      statuses: new Set(),
      effects: [],
      flags: { spycraft2: { damageEvents: {} } },
      system: {
        vitality: { value: 30 },
        wounds: { value: 12, max: 12 },
        saves: { ref: { total: 0 }, fort: { total: -8 } },
        stressThreshold: 12,
        survivalStats: { resistances: {} },
        accumulatedDamage: { version: 1, revision: 1, stress: 0, subdual: 0, pending: [] }
      },
      async update(patch) {
        patch._id = this.id;
        updates.push(i);
        const isPlain = v => v !== null && typeof v === "object" && !Array.isArray(v);
        const mergeInto = (target, src) => {
          for (const [k, v] of Object.entries(src)) {
            if (isPlain(v) && isPlain(target[k])) mergeInto(target[k], v);
            else target[k] = structuredClone(v);
          }
        };
        for (const [p, value] of Object.entries(patch)) {
          if (p === "_id") continue;
          const path = p.split("."),
            rawKey = path.pop(),
            owner = path.reduce((o, k) => (o[k] ??= {}), this);
          if (rawKey.startsWith("-=")) delete owner[rawKey.slice(2)];
          else if (rawKey.startsWith("==")) owner[rawKey.slice(2)] = structuredClone(value);
          else if (isPlain(value) && isPlain(owner[rawKey])) mergeInto(owner[rawKey], value);
          else owner[rawKey] = structuredClone(value);
        }
        // Enforce real actor data limits from module/data/actor.mjs:
        // BaseActorData (NPC) clamps vitality.value and wounds.value to min: 0;
        // AgentData clamps vitality.value to min: 0 and allows negative wounds.value.
        if (Number.isFinite(this.system?.vitality?.value))
          this.system.vitality.value = Math.max(0, Math.trunc(this.system.vitality.value));
        if (this.type === "npc" && Number.isFinite(this.system?.wounds?.value))
          this.system.wounds.value = Math.max(0, Math.trunc(this.system.wounds.value));
        if (this.type === "vehicle" && Number.isFinite(this.system?.failedSaves))
          this.system.failedSaves = Math.max(0, Math.trunc(this.system.failedSaves));
      },
      async createEmbeddedDocuments(_, docs) {
        return docs.map(d => {
          const statusId = d.statuses[0];
          this.statuses.add(statusId);
          const effect = {
            flags: d.flags,
            id: statusId,
            statuses: new Set(d.statuses),
            toObject: () => ({ ...d, _id: statusId })
          };
          this.effects.push(effect);
          return effect;
        });
      },
      async deleteEmbeddedDocuments(_, ids) {
        if (!ids) {
          this.statuses.clear();
          this.effects = [];
          return;
        }
        this.effects = this.effects.filter(e => !ids.includes(e.id));
        this.statuses = new Set(this.effects.flatMap(e => [...(e.statuses ?? e.toObject?.().statuses ?? [])]));
      }
    };
    const document = {
      id: `token${i}`,
      uuid: `secret${i}`,
      x: 500 + i * 100,
      y: 500,
      elevation: 0,
      width: 1,
      height: 1,
      async update(p) {
        p._id = this.id;
        const { _id, ...rest } = p;
        Object.assign(this, rest);
      }
    };
    return { actor, document, id: String(i), name: document.uuid };
  });
  globalThis.canvas = {
    ready: true,
    scene: { uuid: "s" },
    grid: { size: 100, distance: 5 },
    dimensions: { sceneRect: { x: 0, y: 0, width: 2000, height: 2000 } },
    tokens: { placeables: tokens }
  };
  const message = {
    flags: { spycraft2: { effectiveTotal: 16 } },
    async setFlag(_, key, v) {
      this.flags.spycraft2[key] = v;
    }
  };
  const targets = tokens.map((t, i) => ({
    ...target,
    tokenUuid: t.document.uuid,
    uuid: t.actor.uuid,
    box: boxOf(t),
    ring: i,
    damage: 16
  }));
  return { tokens, targets, message, updates };
}
test("typed saves respect senses, gas and preceding Count bonuses", async () => {
  const { tokens } = setup(),
    actor = tokens[0].actor;
  assert.deepEqual(blastTypes("gas"), ["gas"]);
  actor.statuses.add("deaf");
  assert.deepEqual((await blastEffects(actor, target, { type: "bang" }, assert.fail)).saves, []);
  assert.deepEqual(
    (await blastEffects(actor, { ...target, lineOfSight: false }, { type: "flash" }, assert.fail)).saves,
    []
  );
  actor.statuses.add("blind");
  assert.deepEqual((await blastEffects(actor, target, { type: "flash" }, assert.fail)).saves, []);
  actor.statuses.clear();
  for (const type of ["bang", "flash"])
    assert.deepEqual(
      (await blastEffects(actor, target, { type }, () => 30)).saves.map(s => s.key),
      ["fort"]
    );
  const combat = { started: true, id: "a", round: 2, combatant: { initiative: 10 } };
  for (const [action, bonus] of [
    ["half", 4],
    ["full", 8]
  ]) {
    const moved = previousMove({ combat: "a", round: 2, count: 11, action }, combat);
    const plan = await blastEffects(actor, { ...target, moved, cannotMove: true, grade: 2 }, g, () => 20);
    assert.equal(plan.saves[0].bonus, bonus + 2);
    assert.equal(plan.saves[1].bonus, bonus);
    assert.equal(plan.move, false);
  }
  assert.equal(previousMove({ combat: "a", round: 2, count: 12, action: "full" }, combat), "none");
  const plan = await blastEffects(actor, { ...target, cannotMove: true, grade: 1 }, g, () => 10);
  assert.equal(plan.saves[0].die, null);
  assert.equal(plan.damage, 16);
});
test("new occupancy pauses movement, retry keeps dice and Undo reverses commits", async () => {
  const { tokens, targets, message, updates } = setup();
  const session = await start(message, targets);
  const dest = exits(g, targets[0])[0];
  const block = { document: { uuid: "block", x: dest.x * 20, y: dest.y * 20, width: 1, height: 1, elevation: 0 } };
  tokens.push(block);
  await assert.rejects(settleTarget(session, 0, dest), /escape path/);
  assert.deepEqual(updates, []);
  tokens.pop();
  CONFIG.Canvas.polygonBackends.move.testCollision = () => true;
  await assert.rejects(settleTarget(session, 0, dest), /escape path/);
  CONFIG.Canvas.polygonBackends.move.testCollision = () => false;
  const resumed = await openBlast(message);
  await settleTarget(resumed, 0, dest);
  await settleTarget(resumed, 1, exits(g, targets[1])[0]);
  assert.deepEqual(updates, [0, 1]);
  assert.doesNotMatch(JSON.stringify(message.flags), /private|secret|targets|saves|damage/);
  assert.equal(tokens[0].actor.system.vitality.value, 22);
  assert.ok(tokens[0].actor.statuses.has("stunned"));
  assert.equal((await resumed.journal.get("target-0")).receipts.length, 1);
  await undoBlast(await openBlast(message));
  assert.deepEqual(updates, [0, 1, 1, 0]);
  for (const [i, t] of tokens.entries()) {
    assert.deepEqual(boxOf(t), targets[i].box);
    assert.equal(t.actor.system.vitality.value, 30);
    assert.equal(t.actor.system.accumulatedDamage.stress, 0);
    assert.equal(t.actor.statuses.size, 0);
    assert.deepEqual(t.actor.flags.spycraft2.damageEvents, {});
  }
});
test("Blast releases the original stage and token HUD on scene change, even before dialog close", async t => {
  const { stagedBlast } = await import("../module/apps/staged-blast.mjs");
  const { message } = setup();
  message.id = "placement";
  const old = { document: globalThis.document, Hooks: globalThis.Hooks };
  t.after(() => Object.assign(globalThis, old));
  const classes = {},
    hooks = new Map(),
    listeners = new Map();
  globalThis.document = { documentElement: { classList: { toggle: (name, active) => (classes[name] = active) } } };
  globalThis.Hooks = { on: (key, fn) => hooks.set(key, fn), off: key => hooks.delete(key) };
  canvas.stage = { on: (key, fn) => listeners.set(key, fn), off: key => listeners.delete(key) };
  const form = {
    elements: { namedItem: () => ({}) },
    addEventListener() {},
    querySelectorAll: () => [],
    querySelector: selector => (selector === "form" ? form : null)
  };
  const input = async dialog => {
    dialog.render({ target: form });
    assert.equal(classes["sc2-map-picking"], true);
    assert.ok(listeners.has("pointerdowncapture"));
    canvas.stage = null;
    hooks.get("canvasTearDown")();
    assert.equal(classes["sc2-map-picking"], false);
    assert.equal(listeners.size, 0);
    assert.equal(hooks.size, 0);
    dialog.close();
    return null;
  };
  foundry.applications = { api: { DialogV2: { input } } };
  await stagedBlast(message, { rolled: 16, increment: 5, profile: { type: "explosive" } });
  assert.equal(classes["sc2-map-picking"], false);
});

test("six occupied footprints resolve in three GC confirmations, with a separate private owner decision", async () => {
  const { stagedBlast } = await import("../module/apps/staged-blast.mjs");
  const { tokens, message } = setup(6);
  message.id = "damage";
  message.flags.spycraft2.effectiveTotal = 16;
  tokens[0].document.hidden = true;
  tokens[1].actor.hasPlayerOwner = true;
  tokens[1].actor.testUserPermission = () => true;
  const requests = [];
  game.users = [
    game.user,
    {
      active: true,
      query: async (_, data) => {
        requests.push(data);
        return 0;
      }
    }
  ];
  CONFIG.Canvas.polygonBackends.sight = { testCollision: () => false };
  const replies = [
    {
      source: "",
      x: 7,
      y: 6,
      elevation: 0,
      shape: "circle",
      direction: 0,
      type: "explosive",
      attack: 15,
      range: 1,
      cut: 0,
      body: ""
    },
    {},
    Object.fromEntries(
      tokens.flatMap((_, i) => [
        [`include${i}`, true],
        [`route${i}`, "clear"]
      ])
    )
  ];
  let calls = 0;
  foundry.applications = { api: { DialogV2: { input: async () => replies[calls++] } } };
  globalThis.ui = { notifications: { info: () => {}, warn: assert.fail } };
  await stagedBlast(message, { rolled: 16, increment: 5, profile: { type: "explosive" } });
  assert.equal(calls, 3);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].choices, ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]);
  assert.doesNotMatch(JSON.stringify(requests), /secret0|private0/);
  const session = await openBlast(message);
  const entries = Object.values((await session.journal.readAll()).entries);
  assert.equal(entries.filter(e => e.state === "complete").length, 6);
  await undoBlast(session, 1);
  assert.equal((await session.journal.get("target-1")).state, "undone");
  assert.equal((await session.journal.get("target-0")).state, "complete");
});
test("standard NPC blast damage uses its Damage save track and special NPCs use running stress", async () => {
  const { tokens } = setup();
  const actor = tokens[0].actor;
  actor.type = "npc";
  actor.system.npcType = "standard";
  const standard = await blastEffects(actor, target, g, () => 1);
  assert.equal(standard.patch["system.damageTrack"].state, "dead");
  assert.equal(standard.saves[1].key, "damage");
  actor.system.npcType = "special";
  const special = await blastEffects(actor, target, g, () => 1);
  assert.equal(special.patch["flags.spycraft2.nonLethal"].stress, 5);
});
test("small footprints sample the center and fail closed at a wall", () => {
  const small = { ...target, box: { ...box, width: 2.5, height: 2.5 } };
  const samples = [];
  const options = {
    bounds: { x: 0, y: 0, width: 100, height: 100 },
    occupied: [],
    clear: a => {
      samples.push(a);
      return false;
    }
  };
  assert.deepEqual(escapeSquares(g, small, options), []);
  assert.deepEqual(samples[0], { x: 26.25, y: 26.25 });
});
test("blocked exits pause before dice or reuse earlier rolls", async () => {
  const { targets, message, tokens } = setup();
  const session = await start(message, targets);
  const dest = exits(g, targets[0])[0];
  const backend = CONFIG.Canvas.polygonBackends.move;
  backend.testCollision = () => true;
  await assert.rejects(settleTarget(session, 0, dest), /escape path/);
  assert.deepEqual(session.data.plans, {});
  backend.testCollision = () => false;
  blockAfterRoll(backend);
  await assert.rejects(settleTarget(session, 0, dest), /escape path/);
  assert.equal(session.data.plans["target-0"].plan.move, true);
  globalThis.Roll = NoRoll;
  const reopened = await openBlast(message);
  await settleTarget(reopened, 0, null, true);
  assert.equal(reopened.data.plans["target-0"].plan.saves[0].success, false);
  assert.equal(tokens[0].actor.system.vitality.value, 14);
  assert.deepEqual(boxOf(tokens[0]), targets[0].box);
});
test("supersession, changed increment and concurrent edits cannot overwrite health", async () => {
  const { targets, message, tokens, updates } = setup();
  const session = await start(message, targets);
  const dest = exits(g, targets[0])[0];
  const flags = message.flags.spycraft2;
  flags.superseded = true;
  await assert.rejects(settleTarget(session, 0, dest), /original blast/);
  flags.superseded = false;
  flags.weaponQualities = "BLS (10 ft.)";
  await assert.rejects(settleTarget(session, 0, dest), /original blast/);
  flags.weaponQualities = "BLS (5 ft.)";
  const Base = Roll;
  globalThis.Roll = class extends Base {
    evaluate() {
      if (this.total === 2) tokens[0].actor.system.vitality.value = 27;
      return super.evaluate();
    }
  };
  await assert.rejects(settleTarget(session, 0, dest), /escape path/);
  assert.deepEqual(updates, []);
  assert.equal(tokens[0].actor.system.vitality.value, 27);
});
test("closed damage cannot start placement and disabled measurement retains manual blast", async () => {
  const { message, tokens } = setup();
  const { applyDamage } = await import("../module/apps/damage-application.mjs");
  const { rollPipeline } = await import("../module/rules/roll-pipeline.mjs");
  const check = message.flags.spycraft2;
  Object.assign(check, {
    checkKind: "damage",
    weaponQualities: "BLS (5 ft.)",
    sourceAttack: { targetUuid: "private0" }
  });
  globalThis.fromUuidSync = () => tokens[0].actor;
  tokens[0].actor.isOwner = true;
  tokens[0].actor.statuses.add("dead");
  const controls = () =>
    rollPipeline
      .chatControls({ checkKind: "damage", message, check, user: game.user, actor: tokens[1].actor })
      .map(c => c.label);
  assert.ok(!controls().includes("Place Ground Zero"));
  tokens[0].actor.statuses.clear();
  assert.ok(controls().includes("Place Ground Zero"));
  const { targetResponseControls } = await import("../module/apps/target-response.mjs");
  const take = () =>
    targetResponseControls({ message, check, user: { isGM: false } }).some(c => c.id === "targetTakeDamage");
  for (const stagedBlast of [undefined, { operationId: "sealed" }]) {
    check.stagedBlast = stagedBlast;
    assert.ok(!take());
    assert.equal(await applyDamage(message, { targetUuid: "private0" }), null);
  }
  delete check.stagedBlast;
  game.settings.get = () => false;
  assert.ok(take());
  assert.ok(controls().includes("Apply blast to all caught"));
});
test("movement-time edits survive rollback and a retry uses saved dice", async () => {
  const { targets, message, tokens, updates } = setup();
  const session = await start(message, targets);
  const t = tokens[0],
    dest = exits(g, targets[0])[0];
  const original = t.document.update;
  t.document.update = async function (p) {
    await original.call(this, p);
    t.actor.system.vitality.value = 27;
  };
  await assert.rejects(settleTarget(session, 0, dest));
  assert.equal(t.actor.system.vitality.value, 27);
  assert.deepEqual(boxOf(t), targets[0].box);
  assert.deepEqual(updates, []);
  t.document.update = original;
  globalThis.Roll = NoRoll;
  await settleTarget(await openBlast(message), 0, dest);
  assert.equal(t.actor.system.vitality.value, 19);
});
test("trapped recalculation crossing 20 damage preserves the stun die separately from takedown", async () => {
  const { targets, message, tokens } = setup();
  const t = tokens[0];
  targets[0].damage = 22;
  t.actor.system.saves.ref.total = 10;
  t.actor.system.saves.fort.total = 20;
  const session = await start(message, targets);
  const dest = exits(g, targets[0])[0];
  const dice = [16, 2, 9, 11];
  globalThis.Roll = class {
    constructor() {
      this.total = dice.shift();
    }
    evaluate() {
      CONFIG.Canvas.polygonBackends.move.testCollision = () => true;
      return this;
    }
  };
  await assert.rejects(settleTarget(session, 0, dest), /escape path/);
  await settleTarget(session, 0, null, true);
  const saves = session.data.plans["target-0"].plan.saves;
  assert.equal(saves.find(s => s.purpose === "takedown").die, 11);
  assert.equal(saves.find(s => s.purpose === "stun").die, 9);
});
test("empty exposure cannot consume a card and special NPC consequences are actionable", async () => {
  const { stagedBlast } = await import("../module/apps/staged-blast.mjs");
  const { targets, message, tokens } = setup();
  CONFIG.Canvas.polygonBackends.sight = { testCollision: () => false };
  const replies = [placement, {}, {}];
  foundry.applications = { api: { DialogV2: { input: async () => replies.shift() } } };
  await assert.rejects(stagedBlast(message, { rolled: 16, increment: 5, profile: {} }), /Include a target/);
  assert.ok(!message.flags.spycraft2.stagedBlast);
  const actor = tokens[0].actor;
  actor.type = "npc";
  actor.system.npcType = "special";
  actor.system.stressThreshold = 3;
  actor.system.saves.will = { total: -20 };
  const session = await start(message, targets);
  await settleTarget(session, 0, exits(g, targets[0])[0]);
  let opened = false;
  actor.sheet = {
    render: () => {
      opened = true;
    }
  };
  foundry.applications.api.DialogV2.input = async ({ content }) => {
    assert.match(content, /Shaken I/);
    assert.match(content, /Pending effect/);
    return { undo: "sheet-0" };
  };
  await stagedBlast(message, {});
  assert.equal(opened, true);
});
test("only a GC can prompt an owner and cancellation leaves the decision pending", async () => {
  const { answerBlastChoice } = await import("../module/apps/blast-choice.mjs");
  setup();
  globalThis.fromUuidSync = () => ({ isOwner: true, name: "Owner" });
  let prompts = 0;
  foundry.applications = {
    api: {
      DialogV2: {
        input: async () => {
          prompts++;
          return "cancel";
        }
      }
    }
  };
  const request = { actorUuid: "actor", choices: ["N", "S"] };
  assert.equal(await answerBlastChoice(request, { user: { isGM: false } }), null);
  assert.equal(await answerBlastChoice(request, { user: { isGM: true } }), null);
  assert.equal(prompts, 1);
});
for (const stage of ["movement", "deletion"])
  test(`Undo preserves health edited during ${stage} and requires review`, async () => {
    const { tokens, targets, message } = setup();
    const session = await start(message, targets);
    await settleTarget(session, 0, exits(g, targets[0])[0]);
    const { actor, document } = tokens[0];
    const obj = stage === "movement" ? document : actor,
      key = stage === "movement" ? "update" : "deleteEmbeddedDocuments",
      original = obj[key];
    obj[key] = async function (...args) {
      await original.apply(this, args);
      actor.system.vitality.value = 9;
    };
    await assert.rejects(undoBlast(session));
    assert.equal(actor.system.vitality.value, 9);
    assert.equal((await (await openBlast(message)).journal.get("target-0")).state, "needsReview");
  });
for (const [change, expected] of Object.entries({ vitality: 19, ref: 14, dr: 29, resistance: 27, fort: 22 }))
  test(`stale ${change} requires confirmation and retains rolled evidence`, async () => {
    const { tokens, targets, message } = setup();
    const session = await start(message, targets);
    const dest = exits(g, targets[0])[0],
      backend = CONFIG.Canvas.polygonBackends.move;
    blockAfterRoll(backend);
    await assert.rejects(settleTarget(session, 0, dest));
    backend.testCollision = () => false;
    const actor = tokens[0].actor,
      s = actor.system;
    if (change === "dr") s.dr = { other: 7 };
    else if (change === "resistance") s.survivalStats.resistances.EX = 5;
    else if (change === "vitality") s.vitality.value = 27;
    else s.saves[change].total = change === "ref" ? -10 : 20;
    globalThis.Roll = NoRoll;
    const resumed = await openBlast(message);
    await assert.rejects(settleTarget(resumed, 0, dest));
    await settleTarget(resumed, 0, dest, false, true);
    assert.equal(actor.effects.length, change === "fort" ? 0 : 1);
    await settleTarget(resumed, 0, dest, false, true);
    assert.equal(s.vitality.value, expected);
  });
for (const blocked of [true, false])
  test(`exit availability must be reviewed again when initially blocked is ${blocked}`, async () => {
    const { stagedBlast } = await import("../module/apps/staged-blast.mjs");
    const { message } = setup();
    CONFIG.Canvas.polygonBackends.sight = { testCollision: () => false };
    let closed = blocked;
    CONFIG.Canvas.polygonBackends.move.testCollision = (a, b) => closed && a.x !== 550;
    const replies = [placement, {}, { include0: true, route0: "clear", include1: true, route1: "clear" }];
    foundry.applications = {
      api: {
        DialogV2: {
          input: async () => {
            if (replies.length === 1) closed = !closed;
            return replies.shift();
          }
        }
      }
    };
    await assert.rejects(stagedBlast(message, { rolled: 16, increment: 5, profile: {} }), /Escape availability/);
    assert.ok(!message.flags.spycraft2.stagedBlast);
  });
test("Flash blindness and Bang stun keep their own durations in either order", async () => {
  for (const [flash, bang, blind, stun] of [
    [4, 15, 3, 1],
    [15, 4, 1, 6]
  ]) {
    const actor = setup().tokens[0].actor;
    actor.system.saves.fort.total = 0;
    const plan = await blastEffects(
      actor,
      target,
      { type: "flashBang" },
      (_, purpose) => ({ flash, bang })[purpose] ?? 1
    );
    assert.equal(plan.conditions.blind, blind);
    assert.equal(plan.conditions.stunned, stun);
  }
});
test("a fractional edge cell can block escape", () => {
  const options = { bounds: { x: 0, y: 0, width: 100, height: 100 }, occupied: [], clear: a => a.x < 30 };
  const row = { ...target, box: { ...box, width: 7.5 } };
  assert.ok(escapeSquares(g, row, { ...options, clear: () => true }).length);
  assert.deepEqual(escapeSquares(g, row, options), []);
});
test("unsupported BLS fire retains ordinary application and exits honor derived restrictions", async () => {
  const { tokens, message, targets } = setup();
  const { rollPipeline } = await import("../module/rules/roll-pipeline.mjs");
  const check = message.flags.spycraft2;
  Object.assign(check, {
    checkKind: "damage",
    weaponQualities: "BLS (5 ft.)",
    damageProfile: { kind: "lethal", type: "fire" }
  });
  const controls = rollPipeline
    .chatControls({ checkKind: "damage", message, check, user: game.user, actor: tokens[0].actor })
    .map(c => c.label);
  assert.ok(controls.includes("Apply blast to all caught"));
  assert.ok(!controls.includes("Place Ground Zero"));
  for (const key of ["attributeCollapse", "encumbrance", "conditionContext"]) {
    const system = tokens[0].actor.system;
    system[key] = key === "conditionContext" ? { bound: true } : { immobile: true, conditions: [] };
    assert.deepEqual(exits(g, targets[0]), []);
    delete system[key];
  }
});
for (const edit of [false, true])
  test(`wound loss and fluid Undo with intervening edit: ${edit}`, async () => {
    const { tokens, message, targets } = setup();
    const actor = tokens[0].actor;
    actor.system.vitality.value = 0;
    const combat = (game.combat = { started: true, round: 2 });
    const c = {
      id: "c",
      uuid: "c",
      actor,
      parent: combat,
      isOwner: true,
      initiative: 10,
      flags: { spycraft2: {} },
      async update(p) {
        p._id = this.id;
        if (edit && p["flags.spycraft2.fluid"]) actor.system.wounds.value = 7;
        if (p["flags.spycraft2.fluid"]) this.flags.spycraft2.fluid = p["flags.spycraft2.fluid"];
        else delete this.flags.spycraft2.fluid;
      }
    };
    combat.combatants = [c];
    const session = await start(message, targets);
    if (edit) {
      await assert.rejects(settleTarget(session, 0, exits(g, targets[0])[0]));
      await undoBlast(await openBlast(message));
      assert.equal(actor.system.wounds.value, 7);
      assert.equal(c.flags.spycraft2.fluid, undefined);
      return;
    }
    await settleTarget(session, 0, exits(g, targets[0])[0]);
    assert.deepEqual(
      c.flags.spycraft2.fluid.modifiers.map(m => m.amount),
      [-2]
    );
    await undoBlast(await openBlast(message));
    assert.equal(c.flags.spycraft2.fluid, undefined);
    assert.equal(actor.system.wounds.value, 12);
  });
test("destroyed casualties receive the dead condition", async () => {
  const actor = setup().tokens[0].actor;
  actor.system.vitality.value = 0;
  const plan = await blastEffects(actor, { ...target, cannotMove: true, damage: 40 }, g, formula =>
    formula === "1d20" ? 60 : 1
  );
  assert.equal(plan.patch["system.wounds.value"], -28);
  assert.equal(plan.conditions.dead, 0);
});
test("an ordinary failed write is retryable after verified rollback", async () => {
  const { tokens, message, targets } = setup();
  const actor = tokens[0].actor,
    original = actor.update;
  const session = await start(message, targets),
    dest = exits(g, targets[0])[0];
  actor.update = async () => {
    throw new Error("write failed");
  };
  await assert.rejects(settleTarget(session, 0, dest));
  assert.equal((await session.journal.get("target-0")).state, "declined");
  actor.update = original;
  globalThis.Roll = NoRoll;
  await settleTarget(await openBlast(message), 0, dest);
  assert.equal(actor.system.vitality.value, 22);
});
test("only earned Still Standing improves private Bang and Explosive takedown saves", async () => {
  for (const type of ["bang", "explosive"])
    for (const earned of [true, false]) {
      const actor = setup().tokens[0].actor;
      Object.assign(actor.system, {
        classLevels: { brawler: 3 },
        activeFeatNames: ["Still Standing"],
        classOptionSelections: earned ? [{ classId: "brawler", name: "Still Standing", level: 3 }] : []
      });
      actor.system.saves.fort.total = 0;
      const result = await blastEffects(actor, { ...target, damage: 21, cannotMove: true }, { ...g, type }, formula =>
        formula === "1d20" ? 20 : 1
      );
      const takedown = result.saves.find(s => s.purpose.endsWith("takedown"));
      assert.equal(takedown.total, earned ? 28 : 20);
      assert.equal(takedown.stillStandingSave.bonus, earned ? 8 : 0);
      assert.equal(takedown.success, earned);
      assert.equal(Object.hasOwn(result.conditions, "sprawled"), !earned);
      for (const save of result.saves.filter(s => s !== takedown)) {
        assert.equal(save.bonus, 0);
        assert.equal(save.stillStandingSave, undefined);
      }
    }
});
for (const priorStatus of ["stunned", "stun"])
  for (const original of [1, 8])
    test(`blast stun coexists with an existing ${original}-round ${priorStatus} and Undo removes only its own effect`, async () => {
      const { targets, tokens, message } = setup();
      const actor = tokens[0].actor;
      const existing = (id, status, rounds) => ({
        id,
        statuses: new Set([status]),
        toObject: () => ({ _id: id, statuses: [status], duration: { value: rounds, units: "rounds" } })
      });
      actor.effects = [existing("old", priorStatus, original), existing("other", "blind", 4)];
      actor.statuses = new Set([priorStatus, "blind"]);
      actor.system.saves.fort.total = -28;
      targets[0].cannotMove = true;
      actor.deleteEmbeddedDocuments = async (_, ids) => {
        assert.deepEqual(ids, ["stunned"]);
        actor.effects = actor.effects.filter(e => !ids.includes(e.id));
        actor.statuses = new Set(actor.effects.flatMap(e => [...e.statuses]));
      };
      const session = await start(message, targets);
      await settleTarget(session, 0, null);
      const durations = actor.effects
        .map(e => e.toObject())
        .filter(e => e.statuses.includes("stunned") || e.statuses.includes("stun"))
        .map(e => e.duration.value);
      assert.deepEqual(durations, [original, 6]);
      await undoBlast(await openBlast(message), 0);
      assert.deepEqual(
        actor.effects.map(e => e.id),
        ["old", "other"]
      );
      assert.ok(actor.statuses.has(priorStatus));
    });
for (const phase of ["condition", "receipt"])
  test(`health edits during ${phase} survive rollback and Undo`, async () => {
    const { tokens, targets, message } = setup(),
      actor = tokens[0].actor;
    const session = await start(message, targets);
    const edit = () => {
      actor.system.vitality.value = 17;
    };
    if (phase === "condition") {
      const create = actor.createEmbeddedDocuments.bind(actor);
      actor.createEmbeddedDocuments = async (...args) => {
        const effects = await create(...args);
        edit();
        return effects;
      };
    } else {
      const set = game.settings.set;
      game.settings.set = (...args) => {
        if (session.data.journal?.entries["target-0"]?.receipts?.length) edit();
        return set(...args);
      };
    }
    await assert.rejects(settleTarget(session, 0, exits(g, targets[0])[0]));
    await undoBlast(await openBlast(message));
    assert.equal(actor.system.vitality.value, 17);
    if (phase === "condition") assert.equal(actor.effects.length, 0);
  });
test("vacated exits are usable unless immobility was explicit", async () => {
  const { stagedBlast } = await import("../module/apps/staged-blast.mjs");
  for (const cannotMove of [false, true]) {
    const { targets, message, tokens } = setup();
    CONFIG.Canvas.polygonBackends.sight = { testCollision: () => false };
    canvas.dimensions.sceneRect = { x: 500, y: 500, width: 200, height: 100 };
    const replies = [placement, {}, { include0: true, route0: "clear", fixed0: cannotMove }, {}];
    foundry.applications = { api: { DialogV2: { input: async () => replies.shift() } } };
    globalThis.ui = { notifications: { info() {}, warn: assert.fail } };
    game.users = [{ active: true, query: async () => null }];
    Object.assign(tokens[0].actor, { hasPlayerOwner: true, testUserPermission: () => true });
    assert.deepEqual(exits(g, targets[0]), []);
    await stagedBlast(message, { rolled: 16, increment: 5, profile: {} });
    assert.equal((await openBlast(message)).data.frozen.targets[0].cannotMove, cannotMove);
    game.users = [];
    const { ownerDecision } = await import("../module/apps/blast-choice.mjs");
    assert.equal(await ownerDecision(tokens[0].actor, ["N"], true), undefined);
    tokens[1].document.x = 700;
    if (!cannotMove) await assert.rejects(settleTarget(await openBlast(message), 0, null, true));
    await stagedBlast(message, {});
    assert.equal(tokens[0].document.x, cannotMove ? 500 : 600);
  }
});

test("escape crosses allies and incapacitated opponents but always requires a vacant endpoint", () => {
  const { tokens, targets } = setup();
  const [mover, other] = tokens;
  mover.document.disposition = 1;
  const canReach = x => exits({ ...g, increment: 10 }, targets[0]).some(d => d.x === x && d.y === 25);
  other.document.disposition = -1;
  assert.ok(!canReach(35));
  other.actor.statuses.add("unconscious");
  assert.ok(canReach(35));
  other.document.x = 700;
  assert.ok(!canReach(35));
  other.actor.statuses.clear();
  other.document.disposition = 1;
  assert.ok(!canReach(35));
  other.document.x = 600;
  assert.ok(canReach(35));
});

for (const type of ["flash", "bang"])
  test(type + " doubles animal stress before resistance", async () => {
    const actor = setup().tokens[0].actor;
    actor.type = "npc";
    actor.system.npcType = "animal";
    actor.system.survivalStats.resistances.stress = 1;
    const plan = await blastEffects(actor, target, { type }, f => (f === "1d4" ? 4 : 12));
    const save = plan.saves.find(s => s.kind === "stress");
    assert.equal(save.dc, 13);
    assert.equal(save.state, "unconscious");
  });

test("Stone Cold counts on private Will saves only during the actor's combat", async () => {
  const actor = setup().tokens[0].actor;
  actor.type = "npc";
  Object.assign(actor.system, { npcType: "special", stressThreshold: 3, activeFeatNames: ["Stone Cold"] });
  actor.system.saves.will = { total: 0 };
  for (const started of [true, false]) {
    actor.mentalLeapCombatContext = () => ({
      started,
      id: "fight",
      combatantId: "npc",
      round: 1,
      turn: 1,
      ownTurnIndex: 0
    });
    const plan = await blastEffects(actor, target, { type: "bang" }, f => (f === "1d4" ? 4 : 11));
    const save = plan.saves.find(s => s.key === "will");
    assert.equal(save.total, started ? 12 : 11);
    assert.equal(save.success, started);
    assert.equal(plan.secondary.length, started ? 0 : 1);
  }
});

test("critical dice add automatic failures only to the explosive Damage save", async () => {
  const actor = setup().tokens[0].actor;
  actor.type = "npc";
  actor.system.npcType = "standard";
  const plan = await blastEffects(actor, { ...target, critical: { critical: true, criticalDice: 2 } }, g, () => 20);
  assert.equal(plan.patch["system.damageTrack"].failures, 2);
  assert.equal(plan.conditions.dead, 0);
});

test("AP(all) bypasses character DR but only numeric AP modifies vehicle Damage saves", async () => {
  const actor = setup().tokens[0].actor;
  actor.type = "vehicle";
  actor.system.damageSaveNow = 7;
  for (const armorPiercing of [0, 4]) {
    const plan = await blastEffects(actor, target, { ...g, armorPiercingAll: true, armorPiercing }, () => 12);
    assert.equal(plan.saves[0].total, 19 - armorPiercing);
  }
});

async function stagedCard({ vehicle = false, hidden = false, combat = null } = {}) {
  const { applyBlast } = await import("../module/apps/damage-application.mjs");
  const { message, tokens } = setup(vehicle ? 1 : 2);
  const actor = tokens[0].actor;
  if (vehicle) {
    actor.type = "vehicle";
    Object.assign(actor.system, { damageSaveNow: 0, damageSave: 10, failedSaves: 1 });
    tokens[0].document.hidden = hidden;
    actor.hasPlayerOwner = true;
    actor.testUserPermission = () => true;
    game.users = [{ active: true, query: async () => null }];
  } else {
    actor.system.weaponSpecialist = { abilities: ["Foibles"], proficiencies: ["hurled"] };
    actor.system.wounds = { value: 24, max: 24 };
    if (combat) {
      game.combat = combat;
      const blastMove = { combat: "fight", round: 1, count: 11, action: "half" };
      tokens[1].document.combatant = JSON.parse(JSON.stringify({ flags: { spycraft2: { movement: { blastMove } } } }));
    }
  }
  Object.assign(message.flags.spycraft2, {
    weaponQualities: "BLS (5 ft.)",
    weaponProficiency: "hurled",
    damageProfile: { kind: "lethal", type: "explosive", armorPiercing: vehicle ? 4 : 0 },
    sourceAttack: {
      criticalSource: {
        criticalSuccess: true,
        criticalActivation: { baseCost: 2, scope: { kind: "cover", actorUuid: actor.uuid } }
      }
    }
  });
  CONFIG.Canvas.polygonBackends.sight = { testCollision: () => false };
  const replies = [placement, {}, { include0: true, route0: "clear", include1: true, route1: "clear" }];
  foundry.applications = { api: { DialogV2: { input: async () => replies.shift() } } };
  globalThis.ui = { notifications: { info() {}, warn: assert.fail } };
  await applyBlast(message);
  return { actor, session: await openBlast(message), message };
}
test("placement freezes hurled Foibles DR and limits critical wounds to the receipt scope", async () => {
  const { actor, session } = await stagedCard();
  const [first, second] = session.data.frozen.targets;
  assert.equal(first.critical.criticalDice, 2);
  assert.equal(second.critical.critical, false);
  assert.equal(actor.system.vitality.value, 30);
  assert.equal(actor.system.wounds.value, 17);
  await undoBlast(session);
  assert.equal(actor.system.wounds.value, 24);
});
test("placement reads persisted movement only on the following Count of the same combat", async () => {
  for (const [id, initiative, expected] of [
    ["fight", 10, "half"],
    ["fight", 9, "none"],
    ["other", 10, "none"]
  ]) {
    const { session } = await stagedCard({
      combat: { id, started: true, round: 1, combatant: { initiative }, combatants: [] }
    });
    assert.equal(session.data.frozen.targets[1].moved, expected);
    assert.equal(session.data.plans["target-1"].plan.saves[0].bonus, expected === "half" ? 4 : 0);
  }
});
for (const hidden of [true, false])
  test(`owned vehicle saves privately without an escape prompt (hidden ${hidden})`, async () => {
    const { actor, session, message } = await stagedCard({ vehicle: true, hidden });
    const plan = session.data.plans["target-0"].plan;
    assert.equal(plan.saves[0].total, 16);
    assert.equal(actor.system.failedSaves, 3);
    assert.equal(plan.secondary.length, 1);
    assert.ok(!JSON.stringify(message.flags.spycraft2.stagedBlast).includes(actor.uuid));
    await undoBlast(session);
    assert.equal(actor.system.failedSaves, 1);
  });

function trackLockAndWrites(tokens) {
  const locked = [];
  const writes = [];
  game.spycraft2 = {
    resourceLocks: {
      run: async (actors, work) => {
        locked.push(actors.map(a => a.uuid));
        return work();
      }
    }
  };
  for (const token of tokens) {
    const actor = token.actor;
    for (const method of ["update", "createEmbeddedDocuments", "deleteEmbeddedDocuments"]) {
      const orig = actor[method].bind(actor);
      actor[method] = async (...args) => {
        writes.push(`${actor.uuid}:${method}`);
        return orig(...args);
      };
    }
    const origMove = token.document.update.bind(token.document);
    token.document.update = async (...args) => {
      writes.push(`${token.document.uuid}:update`);
      return origMove(...args);
    };
  }
  return { locked, writes };
}

test("unchanged blast targets skip actor locks and document writes on settle and Undo", async () => {
  const { tokens, targets, message } = setup(3);
  const { locked, writes } = trackLockAndWrites(tokens);
  // Target 0: Bang save succeeds with no effects.
  tokens[0].actor.system.saves.fort.total = 20;
  // Target 1: Stopped by cover (damage 0).
  targets[1] = { ...targets[1], route: "blocked", damage: 0 };
  // Target 2: Bang save fails and applies stun.
  tokens[2].actor.system.saves.fort.total = -10;
  const bang = { ...g, type: "bang", targets };
  const session = await openBlast(message, bang);

  await settleTarget(session, 0, null);
  assert.deepEqual(locked, []);
  assert.deepEqual(writes, []);
  const entry0 = await session.journal.get("target-0");
  assert.equal(entry0.state, "complete");
  assert.equal(entry0.receipts.length, 1);

  globalThis.Roll = NoRoll;
  await settleTarget(session, 1, null);
  assert.deepEqual(locked, []);
  assert.deepEqual(writes, []);
  assert.equal(await session.journal.get("target-1"), null);

  // Target 2 changes and still takes the actor lock and writes.
  globalThis.Roll = class {
    constructor(formula) {
      this.total = formula === "1d4" ? 2 : 10;
    }
    evaluate() {
      return this;
    }
  };
  await settleTarget(session, 2, null);
  assert.deepEqual(locked, [[tokens[2].actor.uuid]]);
  assert.ok(writes.some(w => w.startsWith(`${tokens[2].actor.uuid}:`)));
  assert.equal((await session.journal.get("target-2")).state, "complete");

  // Undo of unchanged target 0 does not lock or write to target 0.
  locked.length = 0;
  writes.length = 0;
  await undoBlast(await openBlast(message), 0);
  assert.deepEqual(locked, []);
  assert.deepEqual(writes, []);
  assert.equal((await (await openBlast(message)).journal.get("target-0")).state, "undone");

  // Undo of changed target 2 still locks and restores target 2.
  await undoBlast(await openBlast(message), 2);
  assert.deepEqual(locked, [[tokens[2].actor.uuid]]);
  assert.ok(writes.some(w => w.startsWith(`${tokens[2].actor.uuid}:`)));
  assert.equal((await (await openBlast(message)).journal.get("target-2")).state, "undone");
});

test("moved explosive target with no damage still locks on settle and Undo", async () => {
  const { tokens, targets, message } = setup(1);
  const { locked, writes } = trackLockAndWrites(tokens);
  tokens[0].actor.system.saves.ref.total = 20;
  // Resistance 8 does not negate 16 before the save, but negates the halved 8 after a successful Reflex escape.
  tokens[0].actor.system.survivalStats.resistances.EX = 8;
  const session = await start(message, targets);
  const dest = exits(g, targets[0])[0];

  await settleTarget(session, 0, dest);
  assert.deepEqual(locked, [[tokens[0].actor.uuid]]);
  assert.deepEqual(writes, [`${tokens[0].document.uuid}:update`]);
  assert.equal((await session.journal.get("target-0")).state, "complete");

  locked.length = 0;
  writes.length = 0;
  await undoBlast(await openBlast(message), 0);
  assert.deepEqual(locked, [[tokens[0].actor.uuid]]);
  assert.deepEqual(writes, [`${tokens[0].document.uuid}:update`]);
  assert.deepEqual(boxOf(tokens[0]), targets[0].box);
});

test("state changed between planning and acquiring the actor lock triggers stale-plan pause and reuses dice", async () => {
  const { tokens, targets, message } = setup(1);
  const { writes } = trackLockAndWrites(tokens);
  let mutateOnLock = true;
  let lockCalls = 0;
  game.spycraft2.resourceLocks.run = async (actors, work) => {
    lockCalls++;
    if (mutateOnLock) {
      mutateOnLock = false;
      tokens[0].actor.system.vitality.value = 25;
    }
    return work();
  };
  const session = await start(message, targets);
  const dest = exits(g, targets[0])[0];

  await assert.rejects(settleTarget(session, 0, dest), /escape path/);
  assert.equal(lockCalls, 1);
  assert.deepEqual(writes, []);
  assert.equal(tokens[0].actor.system.vitality.value, 25);

  globalThis.Roll = NoRoll;
  const resumed = await openBlast(message);
  await assert.rejects(settleTarget(resumed, 0, dest), /escape path/);
  await settleTarget(resumed, 0, dest, false, true);
  assert.equal(lockCalls, 2);
  assert.equal(tokens[0].actor.system.vitality.value, 17);
});

test("retry after lock interruption reuses recorded dice without rerolling", async () => {
  const { tokens, targets, message } = setup(1);
  const { writes } = trackLockAndWrites(tokens);
  let failOnce = true;
  game.spycraft2.resourceLocks.run = async (actors, work) => {
    if (failOnce) {
      failOnce = false;
      throw new Error("lock busy");
    }
    return work();
  };
  const session = await start(message, targets);
  const dest = exits(g, targets[0])[0];

  await assert.rejects(settleTarget(session, 0, dest), /lock busy/);
  assert.deepEqual(writes, []);

  globalThis.Roll = NoRoll;
  await settleTarget(await openBlast(message), 0, dest);
  assert.equal((await (await openBlast(message)).journal.get("target-0")).state, "complete");
  assert.equal(tokens[0].actor.system.vitality.value, 22);
});

test("concurrent settleTarget calls on the same target roll once and settle once", async () => {
  for (const unchanged of [true, false]) {
    const { tokens, targets, message } = setup(1);
    const { locked, writes } = trackLockAndWrites(tokens);
    tokens[0].actor.system.saves.fort.total = unchanged ? 20 : -10;
    let rolls = 0;
    globalThis.Roll = class {
      constructor(formula) {
        this.formula = formula;
      }
      async evaluate() {
        rolls++;
        await new Promise(resolve => setTimeout(resolve, 10));
        this.total = this.formula === "1d4" ? 2 : 20;
        return this;
      }
    };
    const session1 = await openBlast(message, { ...g, type: "bang", targets });
    const session2 = await openBlast(message);

    const results = await Promise.all([
      settleTarget(session1, 0, null),
      settleTarget(session1, 0, null),
      settleTarget(session2, 0, null)
    ]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(rolls, unchanged ? 1 : 2);
    assert.deepEqual(locked, unchanged ? [] : [[tokens[0].actor.uuid]]);
    if (unchanged) assert.deepEqual(writes, []);
    else assert.ok(writes.length > 0);
    assert.equal((await (await openBlast(message)).journal.get("target-0")).state, "complete");
  }
});

test("Undo of a no-write blast target never reverts a concurrent token move", async () => {
  const { tokens, targets, message } = setup(1);
  const { locked, writes } = trackLockAndWrites(tokens);
  tokens[0].actor.system.saves.fort.total = 20;
  const session = await openBlast(message, { ...g, type: "bang", targets });
  const set = game.settings.set;
  let movedConcurrently = false;
  game.settings.set = (...args) => {
    const res = set(...args);
    if (!movedConcurrently && session.data.journal?.entries["target-0"]?.receipts?.length) {
      movedConcurrently = true;
      tokens[0].document.x = 700;
    }
    return res;
  };

  await settleTarget(session, 0, null);
  assert.equal(movedConcurrently, true);
  assert.deepEqual(locked, []);
  assert.deepEqual(writes, []);

  await undoBlast(await openBlast(message), 0);
  assert.deepEqual(locked, []);
  assert.deepEqual(writes, []);
  assert.equal(tokens[0].document.x, 700);
  assert.equal((await (await openBlast(message)).journal.get("target-0")).state, "undone");
});

test("stale blast session pauses instead of rerolling when sealed evidence diverges", async () => {
  const { targets, message } = setup(1);
  const session1 = await start(message, targets);
  const session2 = await openBlast(message);
  const dest = exits(g, targets[0])[0];
  const backend = CONFIG.Canvas.polygonBackends.move;
  blockAfterRoll(backend);
  await assert.rejects(settleTarget(session1, 0, dest), /escape path/);
  backend.testCollision = () => false;

  globalThis.Roll = NoRoll;
  await assert.rejects(settleTarget(session2, 0, dest), /escape path/);
});

test("escape move completes once, rolls back on later failure, restores on Undo without mutating before, and refuses blocked or redirected moves", async () => {
  // 1. Escape move completes once, and Undo returns the token to its exact start without mutating recorded before state.
  {
    const { tokens, targets, message } = setup(1);
    const startPos = { x: tokens[0].document.x, y: tokens[0].document.y };
    const session = await start(message, targets);
    const dest = exits(g, targets[0])[0];
    const scale = g.size / g.square;
    let moveCalls = 0;
    const origMove = tokens[0].document.update.bind(tokens[0].document);
    tokens[0].document.update = async p => {
      moveCalls++;
      return origMove(p);
    };

    const settled = await settleTarget(session, 0, dest);
    assert.equal(settled.state, "complete");
    assert.equal(moveCalls, 1);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, { x: dest.x * scale, y: dest.y * scale });
    assert.deepEqual(session.data.plans["target-0"].before.position, startPos);
    assert.equal(Object.hasOwn(session.data.plans["target-0"].before.position, "_id"), false);
    assert.deepEqual(settled.before.position, startPos);
    assert.equal(Object.hasOwn(settled.before.position, "_id"), false);

    // Calling settleTarget again is a no-op (completes once).
    const second = await settleTarget(await openBlast(message), 0, dest);
    assert.equal(second, undefined);
    assert.equal(moveCalls, 1);

    const reopened = await openBlast(message);
    await undoBlast(reopened, 0);
    assert.equal(moveCalls, 2);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    assert.deepEqual(reopened.data.plans["target-0"].before.position, startPos);
    assert.equal(Object.hasOwn(reopened.data.plans["target-0"].before.position, "_id"), false);
    const undoneEntry = await reopened.journal.get("target-0");
    assert.equal(undoneEntry.state, "undone");
    assert.deepEqual(undoneEntry.before.position, startPos);
    assert.equal(Object.hasOwn(undoneEntry.before.position, "_id"), false);
  }

  // 2. A later step failing rolls the token back to its exact starting position.
  {
    const { tokens, targets, message } = setup(1);
    const startPos = { x: tokens[0].document.x, y: tokens[0].document.y };
    let moveCalls = 0;
    const origMove = tokens[0].document.update.bind(tokens[0].document);
    tokens[0].document.update = async p => {
      moveCalls++;
      return origMove(p);
    };
    tokens[0].actor.update = async patch => {
      patch._id = tokens[0].actor.id;
      throw new Error("damage write failed");
    };
    const session = await start(message, targets);
    const dest = exits(g, targets[0])[0];
    await assert.rejects(settleTarget(session, 0, dest), err => {
      assert.match(err.message, /could not be saved and were rolled back/);
      assert.doesNotMatch(err.message, /escape path/);
      return true;
    });
    assert.equal(moveCalls, 2);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    assert.equal(tokens[0].actor.system.vitality.value, 30);
    const entry = await (await openBlast(message)).journal.get("target-0");
    assert.equal(entry.state, "declined");
    assert.deepEqual(entry.before.position, startPos);
    assert.equal(Object.hasOwn(entry.before.position, "_id"), false);
  }

  // 3. A hook that refuses the move is still refused.
  {
    const { tokens, targets, message, updates } = setup(1);
    const startPos = { x: tokens[0].document.x, y: tokens[0].document.y };
    tokens[0].document.update = async p => {
      p._id = tokens[0].document.id;
      // Hook cancels the move; token stays at startPos.
    };
    const session = await start(message, targets);
    const dest = exits(g, targets[0])[0];
    await assert.rejects(settleTarget(session, 0, dest), /did not reach the chosen square/);
    assert.deepEqual(updates, []);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    assert.equal((await (await openBlast(message)).journal.get("target-0")).state, "declined");
  }

  // 4. A hook that redirects the move to a different square is still refused.
  {
    const { tokens, targets, message, updates } = setup(1);
    const startPos = { x: tokens[0].document.x, y: tokens[0].document.y };
    const session = await start(message, targets);
    const dest = exits(g, targets[0])[0];
    const scale = g.size / g.square;
    const redirected = { x: dest.x * scale, y: dest.y * scale + 200 };
    tokens[0].document.update = async p => {
      p._id = tokens[0].document.id;
      tokens[0].document.x = redirected.x;
      tokens[0].document.y = redirected.y;
    };
    await assert.rejects(settleTarget(session, 0, dest), /did not reach the chosen square/);
    assert.deepEqual(updates, []);
    assert.notDeepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, redirected);
    assert.equal((await (await openBlast(message)).journal.get("target-0")).state, "declined");
  }
});

test("every condition ID that blast effects and typed damage can apply is registered in the system status list", () => {
  const registered = new Set(
    buildSystemStatusEffects(
      CORE_SPECIAL_STATUS_DEFAULTS,
      new Set(CORE_SPECIAL_STATUS_DEFAULTS.map(status => status.id))
    ).map(effect => effect.id)
  );
  assert.equal(registered.has("stun"), false, "legacy stun alias is not a registered status");
  assert.equal(registered.has("paralysis"), false, "legacy paralysis alias is not a registered status");

  const blastConditionIds = ["stunned", "deaf", "blind", "sprawled", "fatigued", "unconscious", "dying", "dead"];
  const typedDamageConditionIds = new Set(["stunned", "deaf", "blind", "nauseated", "unconscious", "fatigued"]);
  for (const rule of Object.values(DAMAGE_TYPES)) {
    for (const injury of rule.injuries ?? []) {
      if (injury.condition) typedDamageConditionIds.add(injury.condition);
    }
  }
  for (const survival of ["suffocation", "smoke", "sleep", "starvation", "thirst", "pressure"]) {
    for (const standard of [false, true]) {
      for (const entry of survivalFailure(survival, { standard, days: 5, depth: 150 }).conditions) {
        typedDamageConditionIds.add(entry.id);
      }
    }
  }

  for (const id of [...blastConditionIds, ...typedDamageConditionIds]) {
    assert.equal(registered.has(id), true, `expected condition ID "${id}" to be registered`);
  }
});

test("explosive, flash, and bang settle, reload, retry, and Undo with real system statuses (with and without escape move)", async t => {
  const originalRoll = globalThis.Roll;
  t.after(() => {
    globalThis.Roll = originalRoll;
  });
  for (const scenario of [
    { type: "explosive", withEscape: true, expectedStatuses: ["stunned"] },
    { type: "explosive", withEscape: false, expectedStatuses: ["stunned"] },
    { type: "bang", withEscape: false, expectedStatuses: ["stunned", "deaf"] },
    { type: "flash", withEscape: false, expectedStatuses: ["blind"] }
  ]) {
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    actor.system.saves.fort.total = -12;
    actor.system.saves.ref.total = scenario.withEscape ? 10 : -10;
    targets[0].cannotMove = !scenario.withEscape;
    const geometry = { ...g, type: scenario.type };
    const session = await openBlast(message, { ...geometry, targets });
    const dest = scenario.withEscape ? exits(geometry, targets[0])[0] : null;
    const startPos = { x: tokens[0].document.x, y: tokens[0].document.y };

    // First attempt fails on write, rolls back cleanly, then retries after reload without rerolling.
    const originalUpdate = actor.update;
    let failOnce = true;
    actor.update = async function (patch) {
      if (failOnce) {
        failOnce = false;
        throw new Error("transient storage error");
      }
      return originalUpdate.call(this, patch);
    };
    await assert.rejects(settleTarget(session, 0, dest), err => {
      assert.match(err.message, /could not be saved and were rolled back/);
      assert.doesNotMatch(err.message, /escape path/);
      return true;
    });
    assert.equal(actor.statuses.size, 0);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);

    // Reload the blast card and retry with NoRoll to prove saved dice are reused.
    globalThis.Roll = NoRoll;
    const reloaded = await openBlast(message);
    const settled = await settleTarget(reloaded, 0, dest);
    assert.equal(settled.state, "complete");
    for (const statusId of scenario.expectedStatuses) {
      assert.equal(actor.statuses.has(statusId), true, `${scenario.type} should apply ${statusId}`);
    }
    if (scenario.withEscape) {
      assert.notDeepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    }

    // Reload again and Undo cleanly.
    await undoBlast(await openBlast(message), 0);
    assert.equal(actor.statuses.size, 0);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    assert.equal(actor.system.vitality.value, 30);
    assert.equal(actor.system.accumulatedDamage.stress, 0);
  }
});

test("legacy saved Blast plans with conditions.stun settle, reload, and Undo", async t => {
  const originalRoll = globalThis.Roll;
  t.after(() => {
    globalThis.Roll = originalRoll;
  });
  const { tokens, targets } = setup(1);
  const actor = tokens[0].actor;
  targets[0].cannotMove = true;

  // Capture a valid plan via normal settle, then undo it and rewrite its saved plan with legacy `conditions.stun`.
  const msgSeed = {
    flags: { spycraft2: { effectiveTotal: 16 } },
    async setFlag(_, key, v) {
      this.flags.spycraft2[key] = v;
    }
  };
  const sSeed = await start(msgSeed, targets);
  await settleTarget(sSeed, 0, null);
  const savedPlan = structuredClone(sSeed.data.plans["target-0"]);
  await undoBlast(await openBlast(msgSeed), 0);

  // Place the legacy plan (with `conditions: { stun: 3 }`) into a fresh session and persist before reload.
  savedPlan.plan.conditions = { stun: 3 };
  const msgLegacy = {
    flags: { spycraft2: { effectiveTotal: 16 } },
    async setFlag(_, key, v) {
      this.flags.spycraft2[key] = v;
    }
  };
  const sLegacy = await start(msgLegacy, targets);
  sLegacy.data.plans["target-0"] = savedPlan;
  await sLegacy.persist();

  globalThis.Roll = NoRoll;
  const reloaded = await openBlast(msgLegacy);
  const entry = await settleTarget(reloaded, 0, null);
  assert.equal(entry.state, "complete");
  assert.equal(actor.statuses.has("stunned"), true);
  assert.equal(actor.effects.find(e => e.id === "stunned")?.toObject().duration?.value, 3);

  await undoBlast(await openBlast(msgLegacy), 0);
  assert.equal(actor.statuses.has("stunned"), false);
  assert.equal(actor.system.vitality.value, 30);
});

test("typed damage resolvers apply registered stunned, blind, deaf, and paralyzed statuses", async t => {
  const originalChatMessage = globalThis.ChatMessage;
  const originalRoll = globalThis.Roll;
  t.after(() => {
    globalThis.ChatMessage = originalChatMessage;
    globalThis.Roll = originalRoll;
  });
  const { tokens } = setup(1);
  const actor = tokens[0].actor;
  actor.name = "Agent";
  actor.isOwner = true;
  actor.system.dr = { total: 0 };
  const posted = [];
  globalThis.ChatMessage = {
    create: async data => {
      posted.push(data.content);
      return data;
    },
    getSpeaker: () => ({})
  };
  globalThis.Roll = class {
    constructor() {
      this.total = 2;
    }
    async evaluate() {
      return this;
    }
  };

  await hazardSaveResolvers.get("explosiveFort")(actor, {}, { dc: 20 }, false, { effectiveTotal: 12 });
  assert.equal(actor.statuses.has("stunned"), true);
  assert.doesNotMatch(posted.at(-1), /could not be applied/);

  actor.effects = [];
  actor.statuses = new Set(["stun"]);
  // Existing legacy `stun` is recognized as alias without failing.
  await hazardSaveResolvers.get("bang")(actor, {}, { dc: 20 }, false, { effectiveTotal: 12 });
  assert.equal(actor.statuses.has("deaf"), true);
  assert.doesNotMatch(posted.at(-1), /could not be applied/);

  await hazardSaveResolvers.get("flash")(actor, {}, { dc: 20 }, false, { effectiveTotal: 12 });
  assert.equal(actor.statuses.has("blind"), true);
  assert.doesNotMatch(posted.at(-1), /could not be applied/);

  await hazardSaveResolvers.get("typedInjury")(
    actor,
    {},
    { label: "Electrical injury", condition: "paralysis", duration: "2d6", where: "exposure", at: 50 },
    false
  );
  assert.equal(actor.statuses.has("paralyzed"), true);
  assert.doesNotMatch(posted.at(-1), /could not be applied/);
});

test("stun and paralysis readers accept both canonical and legacy status IDs", () => {
  const { tokens, targets } = setup(1);
  const actor = tokens[0].actor;
  for (const statusId of ["stunned", "stun", "paralyzed", "paralysis"]) {
    actor.statuses = new Set([statusId]);
    assert.deepEqual(exits(g, targets[0]), [], `exits() should block escape for ${statusId}`);
    assert.equal(
      isInactiveForEngagement({ actor }),
      true,
      `isInactiveForEngagement() should treat ${statusId} as inactive`
    );
  }
  for (const statusId of ["sleep", "sleeping", "asleep", "flat-footed", "flatFooted"]) {
    actor.statuses = new Set([statusId]);
    assert.equal(
      isInactiveForEngagement({ actor }),
      true,
      `isInactiveForEngagement() should treat ${statusId} as inactive`
    );
  }
});

test("unconfigured condition surfaces its real failure reason without blaming target or escape path or leaking hidden names", async () => {
  const { tokens, targets, message } = setup(1);
  tokens[0].document.hidden = true;
  tokens[0].name = "Secret Mole";
  tokens[0].actor.name = "Secret Mole";
  CONFIG.statusEffects = CONFIG.statusEffects.filter(e => e.id !== "stunned");
  const session = await start(message, targets);
  const dest = exits(g, targets[0])[0];
  let caught;
  try {
    await settleTarget(session, 0, dest);
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error);
  assert.match(caught.message, /not configured/);
  assert.doesNotMatch(caught.message, /escape path/);
  assert.doesNotMatch(caught.message, /Secret Mole/);
  assert.equal((await session.journal.get("target-0")).state, "declined");
});

test("special NPC blast dropping below 0 wounds (massive damage and lethal wound loss) settles, retries, and Undoes cleanly", async () => {
  // 1. Massive damage (>= 50) on special NPC with 200 vitality and 12 wounds: failed Reflex and massive Fort save.
  {
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    actor.type = "npc";
    actor.system.npcType = "special";
    actor.system.vitality = { value: 200, max: 200 };
    actor.system.wounds = { value: 12, max: 12 };
    actor.system.saves = { ref: { total: -20 }, fort: { total: -20 }, will: { total: 0 } };
    actor.system.stressThreshold = 100;
    targets[0].damage = 64;
    targets[0].cannotMove = true;
    const geometry = { ...g, rolled: 64 };
    message.flags.spycraft2.effectiveTotal = 64;

    const session = await openBlast(message, { ...geometry, targets });
    const settled = await settleTarget(session, 0, null);
    assert.equal(settled.state, "complete");
    assert.equal(actor.system.vitality.value, 136);
    assert.equal(actor.system.wounds.value, 0);
    assert.equal(actor.statuses.has("unconscious"), true);
    assert.equal(actor.statuses.has("dying"), true);

    await undoBlast(await openBlast(message), 0);
    assert.equal(actor.system.vitality.value, 200);
    assert.equal(actor.system.wounds.value, 12);
    assert.equal(actor.statuses.size, 0);
    assert.equal(actor.flags.spycraft2.nonLethal, undefined);
  }

  // 2. Lethal wound loss taking a special NPC below deathThreshold: settles with wounds 0 and dead condition, then Undoes after reload.
  {
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    actor.type = "npc";
    actor.system.npcType = "special";
    actor.system.vitality = { value: 0, max: 20 };
    actor.system.wounds = { value: 10, max: 10 };
    actor.system.saves = { ref: { total: -20 }, fort: { total: 20 }, will: { total: 0 } };
    actor.system.stressThreshold = 100;
    targets[0].damage = 25;
    targets[0].cannotMove = true;
    const geometry = { ...g, rolled: 25 };
    message.flags.spycraft2.effectiveTotal = 25;

    const session = await openBlast(message, { ...geometry, targets });
    const settled = await settleTarget(session, 0, null);
    assert.equal(settled.state, "complete");
    assert.equal(actor.system.vitality.value, 0);
    assert.equal(actor.system.wounds.value, 0);
    assert.equal(actor.statuses.has("dead"), true);

    await undoBlast(await openBlast(message), 0);
    assert.equal(actor.system.wounds.value, 10);
    assert.equal(actor.statuses.size, 0);
  }

  // 3. Massive damage (>= 50) when deathThreshold >= -9 resolves as dead without stale dying/unconscious conditions.
  {
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    actor.type = "npc";
    actor.system.npcType = "special";
    actor.system.vitality = { value: 200, max: 200 };
    actor.system.wounds = { value: 12, max: 12 };
    actor.system.deathThreshold = -5;
    actor.system.saves = { ref: { total: -20 }, fort: { total: -20 }, will: { total: 0 } };
    actor.system.stressThreshold = 100;
    targets[0].damage = 64;
    targets[0].cannotMove = true;
    const geometry = { ...g, rolled: 64 };
    message.flags.spycraft2.effectiveTotal = 64;

    const session = await openBlast(message, { ...geometry, targets });
    const settled = await settleTarget(session, 0, null);
    assert.equal(settled.state, "complete");
    assert.equal(actor.system.wounds.value, 0);
    assert.equal(actor.statuses.has("dead"), true);
    assert.equal(actor.statuses.has("dying"), false);
    assert.equal(actor.statuses.has("unconscious"), false);
  }
});

test("rollback restores a clamped NPC wound write without overwriting a later concurrent edit", async () => {
  // 1. Clamped write followed by rollback restores original wounds (12), never leaving 0.
  {
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    actor.type = "npc";
    actor.system.npcType = "special";
    actor.system.vitality = { value: 200, max: 200 };
    actor.system.wounds = { value: 12, max: 12 };
    actor.system.saves = { ref: { total: -20 }, fort: { total: -20 }, will: { total: 0 } };
    actor.system.stressThreshold = 100;
    targets[0].damage = 64;
    targets[0].cannotMove = true;
    const geometry = { ...g, rolled: 64 };
    message.flags.spycraft2.effectiveTotal = 64;

    // Seed a valid plan, then inject a legacy unclamped negative wounds patch (-9) to prove rollback handles clamped writes.
    const session = await openBlast(message, { ...geometry, targets });
    await settleTarget(session, 0, null);
    const seeded = structuredClone(session.data.plans["target-0"]);
    await undoBlast(await openBlast(message), 0);

    seeded.plan.patch["system.wounds.value"] = -9;
    const msg2 = {
      flags: { spycraft2: { effectiveTotal: 64 } },
      async setFlag(_, key, v) {
        this.flags.spycraft2[key] = v;
      }
    };
    const s2 = await openBlast(msg2, { ...geometry, targets });
    s2.data.plans["target-0"] = seeded;
    await s2.persist();

    await assert.rejects(settleTarget(await openBlast(msg2), 0, null), /rolled back/);
    assert.equal(actor.system.vitality.value, 200);
    assert.equal(actor.system.wounds.value, 12);
    assert.equal(actor.statuses.size, 0);
  }

  // 2. If someone else edits wounds after the clamped write, rollback preserves their edit.
  {
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    actor.type = "npc";
    actor.system.npcType = "special";
    actor.system.vitality = { value: 200, max: 200 };
    actor.system.wounds = { value: 12, max: 12 };
    actor.system.saves = { ref: { total: -20 }, fort: { total: -20 }, will: { total: 0 } };
    actor.system.stressThreshold = 100;
    targets[0].damage = 64;
    targets[0].cannotMove = true;
    const geometry = { ...g, rolled: 64 };
    message.flags.spycraft2.effectiveTotal = 64;

    const origCreate = actor.createEmbeddedDocuments.bind(actor);
    actor.createEmbeddedDocuments = async (...args) => {
      await origCreate(...args);
      actor.system.wounds.value = 5;
      throw new Error("condition failed after concurrent edit");
    };
    const session = await openBlast(message, { ...geometry, targets });
    await assert.rejects(settleTarget(session, 0, null));
    assert.equal(actor.system.vitality.value, 200);
    assert.equal(actor.system.wounds.value, 5);
  }
});

test("Undo replaces object records exactly with no leftover keys for standard NPC, special NPC, and agent (including retry and reload)", async t => {
  const originalRoll = globalThis.Roll;
  t.after(() => {
    globalThis.Roll = originalRoll;
  });
  // 1. Standard NPC (#834 reproduction): damageTrack initially lacks `ignored`, `scene`, and `last`;
  // blast escapes and adds all three; Undo restores token and exact damageTrack with none left behind.
  {
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    actor.type = "npc";
    actor.system.npcType = "standard";
    actor.system.saves = { ref: { total: 10 }, fort: { total: 10 }, will: { total: 0 } };
    actor.system.damageTrack = { accumulated: 0, failures: 0, state: "active" };
    const startPos = { x: tokens[0].document.x, y: tokens[0].document.y };
    const dest = exits(g, targets[0])[0];

    const session = await start(message, targets);
    // Blocked write once, then retry after reload.
    const origUpdate = actor.update;
    let blockOnce = true;
    actor.update = async function (patch) {
      if (blockOnce) {
        blockOnce = false;
        throw new Error("blocked standard write");
      }
      return origUpdate.call(this, patch);
    };
    await assert.rejects(settleTarget(session, 0, dest), /rolled back/);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    for (const key of ["ignored", "scene", "last"]) {
      assert.equal(Object.hasOwn(actor.system.damageTrack, key), false);
    }

    globalThis.Roll = NoRoll;
    const settled = await settleTarget(await openBlast(message), 0, dest);
    assert.equal(settled.state, "complete");
    assert.notDeepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    assert.ok(actor.system.damageTrack.last);

    await undoBlast(await openBlast(message), 0);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    for (const key of ["ignored", "scene", "last"]) {
      assert.equal(Object.hasOwn(actor.system.damageTrack, key), false, `leftover damageTrack.${key}`);
    }
    assert.deepEqual(actor.system.damageTrack, {
      accumulated: 0,
      failures: 0,
      state: "active"
    });
  }

  // 2. Special NPC: flags.spycraft2.nonLethal initially lacks `stress`; blocked write + retry, direct Undo, and Undo after reload.
  for (const reloadBeforeUndo of [false, true]) {
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    actor.type = "npc";
    actor.system.npcType = "special";
    actor.system.vitality = { value: 40, max: 40 };
    actor.system.wounds = { value: 12, max: 12 };
    actor.system.saves = { ref: { total: 10 }, fort: { total: 10 }, will: { total: 0 } };
    actor.system.stressThreshold = 50;
    actor.flags.spycraft2.nonLethal = { subdual: 2 };
    const startPos = { x: tokens[0].document.x, y: tokens[0].document.y };
    const dest = exits(g, targets[0])[0];

    const session = await start(message, targets);
    const origUpdate = actor.update;
    let blockOnce = true;
    actor.update = async function (patch) {
      if (blockOnce) {
        blockOnce = false;
        throw new Error("blocked special write");
      }
      return origUpdate.call(this, patch);
    };
    await assert.rejects(settleTarget(session, 0, dest), /rolled back/);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    assert.deepEqual(actor.flags.spycraft2.nonLethal, { subdual: 2 });

    globalThis.Roll = NoRoll;
    const settledSession = await openBlast(message);
    await settleTarget(settledSession, 0, dest);
    assert.ok(actor.flags.spycraft2.nonLethal.stress > 0);

    await undoBlast(reloadBeforeUndo ? await openBlast(message) : settledSession, 0);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    assert.equal(Object.hasOwn(actor.flags.spycraft2.nonLethal, "stress"), false);
    assert.deepEqual(actor.flags.spycraft2.nonLethal, { subdual: 2 });
  }

  // 3. Agent: system.accumulatedDamage and flags.spycraft2.damageEvents — blocked write + retry, direct Undo, and Undo after reload.
  for (const reloadBeforeUndo of [false, true]) {
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    const beforeLedger = structuredClone(actor.system.accumulatedDamage);
    const startPos = { x: tokens[0].document.x, y: tokens[0].document.y };
    const dest = exits(g, targets[0])[0];

    const session = await start(message, targets);
    const origUpdate = actor.update;
    let blockOnce = true;
    actor.update = async function (patch) {
      if (blockOnce) {
        blockOnce = false;
        throw new Error("blocked agent write");
      }
      return origUpdate.call(this, patch);
    };
    await assert.rejects(settleTarget(session, 0, dest), /rolled back/);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    assert.deepEqual(actor.system.accumulatedDamage, beforeLedger);
    assert.deepEqual(actor.flags.spycraft2.damageEvents, {});

    globalThis.Roll = NoRoll;
    const settledSession = await openBlast(message);
    await settleTarget(settledSession, 0, dest);
    assert.equal(Object.keys(actor.flags.spycraft2.damageEvents).length, 1);
    assert.ok(actor.system.accumulatedDamage.stress > 0);

    await undoBlast(reloadBeforeUndo ? await openBlast(message) : settledSession, 0);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    assert.deepEqual(actor.system.accumulatedDamage, beforeLedger);
    assert.deepEqual(actor.flags.spycraft2.damageEvents, {});
  }

  // 4. Standard NPC starting with damageTrack: null restores back to null on direct Undo.
  {
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    actor.type = "npc";
    actor.system.npcType = "standard";
    actor.system.saves = { ref: { total: 10 }, fort: { total: 10 }, will: { total: 0 } };
    actor.system.damageTrack = null;
    const startPos = { x: tokens[0].document.x, y: tokens[0].document.y };
    const dest = exits(g, targets[0])[0];

    const session = await start(message, targets);
    await settleTarget(session, 0, dest);
    assert.ok(actor.system.damageTrack?.last);

    await undoBlast(session, 0);
    assert.deepEqual({ x: tokens[0].document.x, y: tokens[0].document.y }, startPos);
    assert.equal(actor.system.damageTrack, null);
  }
});

test("partial rollback and failed Undo log the original error and surface a safe review message", async t => {
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args);
  t.after(() => {
    console.warn = originalWarn;
  });

  // 1. Rollback leaves partial changes when a concurrent edit or failed write prevents full restoration.
  {
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    const origCreate = actor.createEmbeddedDocuments.bind(actor);
    actor.createEmbeddedDocuments = async (...args) => {
      await origCreate(...args);
      actor.system.vitality.value = 17;
      throw new Error("internal db timeout on Actor.secret123");
    };
    const session = await start(message, targets);
    const dest = exits(g, targets[0])[0];
    let caught;
    try {
      await settleTarget(session, 0, dest);
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof Error);
    assert.match(caught.message, /only partly restored.*Review the target/);
    assert.doesNotMatch(caught.message, /rolled back|Actor\.secret123|db timeout/);
    assert.equal((await session.journal.get("target-0")).state, "interrupted");
    assert.ok(warnings.some(args => args.some(arg => arg instanceof Error && /Actor\.secret123/.test(arg.message))));
  }

  // 2. Undo failing with a raw error logs the original error and surfaces a safe review message.
  {
    warnings.length = 0;
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    const session = await start(message, targets);
    await settleTarget(session, 0, exits(g, targets[0])[0]);
    actor.update = async () => {
      throw new Error("raw undo storage failure on Actor.secret456");
    };
    let caught;
    try {
      await undoBlast(await openBlast(message), 0);
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof Error);
    assert.match(caught.message, /only partly restored.*Review the target/);
    assert.doesNotMatch(caught.message, /Actor\.secret456|raw undo storage failure/);
    assert.ok(warnings.some(args => args.some(arg => arg instanceof Error && /Actor\.secret456/.test(arg.message))));
  }
});

test("incomplete restore from a Refusal or failed restore() ends interrupted and blocks double settlement, while full rollback stays declined", async t => {
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args);
  t.after(() => {
    console.warn = originalWarn;
  });

  // 1. Partial patch + Refusal from verifiedAfter (concurrent edit during condition): ends interrupted, does not re-apply damage.
  {
    warnings.length = 0;
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    const origCreate = actor.createEmbeddedDocuments.bind(actor);
    actor.createEmbeddedDocuments = async (...args) => {
      const created = await origCreate(...args);
      actor.system.vitality.value = 17;
      return created;
    };
    const session = await start(message, targets);
    const dest = exits(g, targets[0])[0];
    let caught;
    try {
      await settleTarget(session, 0, dest);
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof Error);
    assert.match(caught.message, /only partly restored.*Review the target/);
    assert.doesNotMatch(caught.message, /rolled back/);
    assert.equal((await session.journal.get("target-0")).state, "interrupted");
    assert.ok(warnings.length > 0);

    // Re-settling must not apply damage a second time.
    const vitalityAfter = actor.system.vitality.value;
    const retry = await settleTarget(await openBlast(message), 0, dest);
    assert.equal(retry, undefined);
    assert.equal(actor.system.vitality.value, vitalityAfter);
  }

  // 2. restore() itself throws pause() after the escape move because the origin square was occupied: ends interrupted, blocks re-settle.
  {
    warnings.length = 0;
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    const originBox = boxOf(tokens[0]);
    const dest = exits(g, targets[0])[0];
    actor.update = async () => {
      // Another token occupies the starting square before rollback tries to move back.
      tokens.push({
        document: {
          uuid: "blocker",
          x: originBox.x * 20,
          y: originBox.y * 20,
          width: 1,
          height: 1,
          elevation: 0
        }
      });
      throw new Error("write failed after move");
    };
    const session = await start(message, targets);
    let caught;
    try {
      await settleTarget(session, 0, dest);
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof Error);
    assert.match(caught.message, /only partly restored.*Review the target/);
    assert.doesNotMatch(caught.message, /rolled back/);
    assert.equal((await session.journal.get("target-0")).state, "interrupted");
    assert.ok(warnings.length > 0);

    // Re-settling must not apply damage again.
    const retry = await settleTarget(await openBlast(message), 0, dest);
    assert.equal(retry, undefined);
  }

  // 3. Full rollback from a Refusal (unconfigured condition) stays declined and retries cleanly once fixed.
  {
    const { tokens, targets, message } = setup(1);
    const actor = tokens[0].actor;
    const savedStatuses = CONFIG.statusEffects;
    CONFIG.statusEffects = savedStatuses.filter(e => e.id !== "stunned");
    const session = await start(message, targets);
    const dest = exits(g, targets[0])[0];
    await assert.rejects(settleTarget(session, 0, dest), /rolled back.*not configured/);
    assert.equal((await session.journal.get("target-0")).state, "declined");
    assert.equal(actor.system.vitality.value, 30);

    CONFIG.statusEffects = savedStatuses;
    const settled = await settleTarget(await openBlast(message), 0, dest);
    assert.equal(settled.state, "complete");
    assert.equal(actor.system.vitality.value, 22);
    assert.equal(actor.statuses.has("stunned"), true);
  }
});
