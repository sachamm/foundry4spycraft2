import test from "node:test";
import { readFileSync } from "node:fs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
import { attackDamageBasis, newDamageHitLedger, reserveDamageHit } from "../module/rules/attack-damage-hits.mjs";
import assert from "node:assert/strict";
import { systemDialog } from "../module/apps/dialog-theme.mjs";
import {
  pickSquares,
  prepareStrafe,
  resolveStrafe,
  squareFacts,
  validChain,
  strafeRows
} from "../module/apps/fire-squares.mjs";
import { firearmDefaults, rangedAttackContext } from "../module/rules/firearms.mjs";
import { weaponAttack } from "../module/rules/gear.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import {
  recoverFire,
  suppressiveAttack,
  placeFire,
  crossings,
  expired,
  onCommittedMove,
  cleanupFire
} from "../module/apps/suppressive-fire.mjs";
import {
  validateComparison,
  settleRush,
  rushDestinationClear,
  rushMoves,
  rushOutcome
} from "../module/apps/maneuver.mjs";
import { criticalDamageDefaults } from "../module/rules/damage-application.mjs";
import { coverFireOutcome, fireActionPlan } from "../module/rules/combat-actions.mjs";
import { coverFireTargetIssue } from "../module/apps/combat-actions.mjs";

const origin = { i: 0, j: 0 },
  cell = (i, j) => ({ i, j });
test("losing pointer capture cancels a Strafe drag and releases its preview", async t => {
  const previous = globalThis.document;
  t.after(() => (globalThis.document = previous));
  const classes = {};
  globalThis.document = { documentElement: { classList: { toggle: (name, active) => (classes[name] = active) } } };
  const view = new EventTarget();
  view.setPointerCapture = () => {};
  view.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
  let destroyed = 0;
  const ink = {
    clear() {},
    lineStyle() {
      return this;
    },
    beginFill() {
      return this;
    },
    drawRect() {
      return this;
    },
    endFill() {},
    destroy() {
      destroyed++;
    }
  };
  globalThis.PIXI = { Graphics: class {} };
  globalThis.Hooks = { on() {}, off() {} };
  globalThis.window = new EventTarget();
  globalThis.ui = { notifications: { info() {} } };
  globalThis.canvas = {
    grid: { type: 1, distance: 5, getOffset: () => origin, getTopLeftPoint: () => ({ x: 0, y: 0 }) },
    app: { canvas: view, screen: { width: 100, height: 100 } },
    stage: { addChild: () => ink, toLocal: p => p }
  };
  const result = pickSquares({ center: { x: 0, y: 0 } }, 2);
  assert.equal(classes["sc2-map-picking"], true);
  view.dispatchEvent(Object.assign(new Event("pointerdown"), { button: 0, clientX: 10, clientY: 10 }));
  view.dispatchEvent(new Event("lostpointercapture"));
  assert.equal(destroyed, 1);
  assert.equal(await result, null);
  assert.equal(classes["sc2-map-picking"], false);
  ink.clear = () => {
    throw new Error("paint failed");
  };
  await assert.rejects(pickSquares({ center: { x: 0, y: 0 } }, 2), /paint failed/);
  assert.equal(classes["sc2-map-picking"], false);
  window.dispatchEvent(new Event("blur"));
  assert.equal(destroyed, 2);
});
test("ordered Strafe forbids gaps, repeats and collinear depth", () => {
  const a = cell(1, 1),
    b = cell(1, 2);
  assert.ok(validChain(origin, [a, b, cell(1, 3)]));
  for (const cells of [[], [origin], [a, a], [a, b, a], [a, cell(1, 3)], [a, cell(2, 2)]])
    assert.equal(validChain(origin, cells), false);
});
test("empty steps raise Defense and a large target keeps two distinct hits, only one critical", () => {
  const chain = [["A"], [], ["B"], ["B"]].map((targets, i) => ({ targets, offset: cell(i, 2) }));
  const rows = strafeRows(chain, 18, 2, "op", id => (id === "A" ? 17 : 10));
  assert.deepEqual(
    rows.map(r => r.hitIndex),
    [null, 1, 2]
  );
  assert.deepEqual(
    rows.map(r => r.squareIndex),
    [0, 2, 3]
  );
  assert.equal(strafeRows(chain, 18, 1, "op", () => 17)[0].hitIndex, 1);
  const attack = { criticalSuccess: true, attackContext: { strafeChain: chain }, strafeResult: { criticalHit: 2 } };
  assert.deepEqual(
    [1, 2, 3].map(hitIndex => criticalDamageDefaults(attack, "", { hitIndex }).critical),
    [false, true, false]
  );
});
test("the damage ledger accepts separate Strafe squares and freezes the critical choice", () => {
  const strafeChain = [0, 1].map(i => ({ offset: cell(i, 1), targets: ["T"] }));
  const hits = strafeRows(strafeChain, 20, 2, "op", () => 10).map(h => ({ ...h, targetUuid: "B" }));
  const ids = { actorUuid: "A", weaponUuid: "W" };
  const check = {
    ...ids,
    checkKind: "attack",
    successConfirmed: true,
    criticalSuccess: true,
    effectiveTotal: 20,
    attackContext: { strafeChain, fireAction: { action: "strafe" } },
    strafeResult: { total: 20, criticalHit: 2, hits }
  };
  const basis = attackDamageBasis(check, ids);
  const ledger = reserveDamageHit(newDamageHitLedger(basis), basis, "first");
  const next = reserveDamageHit(ledger, basis, "second");
  assert.equal(next.slots[1].index, 2);
  assert.throws(() => reserveDamageHit(next, basis, "third"));
  check.strafeResult.criticalHit = 1;
  assert.throws(() => reserveDamageHit(ledger, attackDamageBasis(check, ids), "second"));
  hits[1].targetTokenUuid = "substitute";
  assert.throws(() => attackDamageBasis(check, ids));
});
test("Cover Fire uses measured half range and a five-point miss", () => {
  globalThis.game = {};
  const a = { uuid: "a", weaponAttack: () => ({ maximumRange: 100 }), token: { disposition: 1 } },
    b = { uuid: "b", token: { disposition: -1 } };
  assert.ok(coverFireTargetIssue(a, {}, b, { distanceFeet: 51 }));
  assert.equal(
    coverFireTargetIssue(a, {}, b, { distanceFeet: 50, targetNotInMelee: true }, { requireFacts: true }),
    ""
  );
  b.token.disposition = 0;
  assert.ok(coverFireTargetIssue(a, {}, b));
  assert.equal(coverFireOutcome(17, 13).finalAttack, false);
  assert.equal(coverFireOutcome(17, 12).finalAttack, true);
  const final = fireActionPlan({ firearm: true }, { action: "suppressiveFinal" });
  assert.equal(final.attack, -4);
  assert.equal(final.shots, 1);
});
const square = { x: 100, y: 100, size: 100, elevationBottom: 0, elevationTop: 5, levels: ["L"] };
const mover = { width: 1, height: 1, level: "L", elevation: 0 };
const path = {
  id: "move",
  origin: { x: 0, y: 100 },
  passed: {
    waypoints: [
      { x: 300, y: 100 },
      { x: 0, y: 100 }
    ]
  }
};
test("committed pass-through and re-entry have stable indices, previews, edge touches and other levels do not count", () => {
  assert.deepEqual(
    crossings(mover, path, square),
    [0, 1].map(crossingIndex => ({ movementId: "move", crossingIndex }))
  );
  for (const movement of [
    { ...path, preview: true },
    { ...path, passed: null }
  ])
    assert.deepEqual(crossings(mover, movement, square), []);
  for (const token of [
    { ...mover, elevation: 5 },
    { ...mover, level: "up" }
  ])
    assert.deepEqual(crossings(token, path, square), []);
  assert.deepEqual(crossings(mover, path, { ...square, y: 0 }), []);
});
test("GC rechecks occupancy and ownership, spends five, deduplicates committed moves, expires after reload", async () => {
  const docs = new Map(),
    scene = {
      tokens: [],
      regions: [],
      async createEmbeddedDocuments(type, [data]) {
        assert.equal(type, "Region");
        const region = {
          ...data,
          uuid: "region",
          delete: async () => {
            scene.regions = [];
            docs.delete("region");
          }
        };
        scene.regions.push(region);
        docs.set("region", region);
        return [region];
      }
    };
  const actor = {
    uuid: "a",
    testUserPermission: u => u.id === "owner",
    weaponAttack: () => ({ maximumRange: 100, firearm: true })
  };
  const t = {
    ...mover,
    uuid: "t",
    parent: scene,
    actor,
    object: { center: { x: 50, y: 50 } },
    disposition: 1,
    x: 0,
    y: 0
  };
  const w = {
    id: "w",
    uuid: "w",
    parent: actor,
    type: "weapon",
    system: { equipped: true, ammo: "15M4", shotsLoaded: 10, shotsSpare: 0 },
    update: async p => {
      w.system.shotsLoaded = p["system.shotsLoaded"];
      for (const [key, value] of Object.entries(p))
        if (key.startsWith("flags.spycraft2.mobAmmoReceipts.")) {
          w.flags ??= { spycraft2: { mobAmmoReceipts: {} } };
          w.flags.spycraft2.mobAmmoReceipts[key.split(".").at(-1)] = value;
        }
    }
  };
  const c = { started: true, id: "c", turns: [{ token: t }], round: 1, turn: 0 };
  const gm = { isGM: true, id: "gm" };
  globalThis.game = {
    user: gm,
    users: Object.assign([gm], { activeGM: gm }),
    combat: c,
    combats: new Map([["c", c]]),
    messages: []
  };
  globalThis.fromUuidSync = id => docs.get(id);
  globalThis.canvas = {
    ready: true,
    scene,
    grid: {
      type: 1,
      size: 100,
      distance: 5,
      getTopLeftPoint: () => ({ x: 100, y: 100 }),
      getCenterPoint: () => ({ x: 150, y: 150 }),
      measurePath: () => ({ distance: 5 })
    },
    dimensions: { sceneRect: { contains: () => true } }
  };
  globalThis.CONFIG = { Canvas: { polygonBackends: { sight: { testCollision: () => false } } } };
  globalThis.ChatMessage = {
    create: async data => {
      const card = {
        ...data,
        author: gm,
        id: "card" + c.round,
        uuid: "card",
        async update(p) {
          for (const [k, v] of Object.entries(p)) this.flags.spycraft2.suppression[k.split(".").at(-1)] = v;
        }
      };
      docs.set("card", card);
      game.messages.push(card);
      return card;
    }
  };
  const enemy = {
    uuid: "b",
    effects: [],
    async createEmbeddedDocuments(type, [data]) {
      this.effects.push({
        ...data,
        delete: async () => {
          this.effects = [];
        }
      });
    }
  };
  const target = { ...mover, uuid: "other", actor: enemy, parent: scene, x: 100, y: 100, disposition: -1 };
  for (const d of [t, w, actor, target, enemy]) docs.set(d.uuid, d);
  scene.tokens = [t, target];
  const data = { tokenUuid: "t", actorUuid: "a", weaponUuid: "w", ammoSourceId: "w", offset: cell(1, 1) };
  await assert.rejects(placeFire(data, gm));
  const owner = { id: "owner" };
  await assert.rejects(placeFire(data, owner), /empty square/);
  assert.equal(w.system.shotsLoaded, 10);
  target.x = 300;
  c.turn = 1;
  await assert.rejects(placeFire(data, owner));
  c.turn = 0;
  await placeFire(data, owner);
  assert.equal(w.system.shotsLoaded, 5);
  const placement = game.messages[0].flags.spycraft2.suppression;
  assert.equal(placement.placement, "paid");
  placement.placement = "pending";
  await onCommittedMove(target, path);
  assert.equal(placement.crossers.length, 0);
  await recoverFire();
  await recoverFire();
  assert.equal(placement.placement, "paid");
  assert.equal(w.system.shotsLoaded, 5);
  assert.equal(enemy.effects.length, 0);
  target.disposition = 1;
  await onCommittedMove(target, path);
  assert.equal(enemy.effects.length, 0);
  target.disposition = -1;
  const invalidRegion = { uuid: "invalid", flags: { spycraft2: { suppression: { ...square, messageUuid: "bad" } } } };
  const bad = {
    author: gm,
    flags: {
      spycraft2: {
        suppression: { ...game.messages[0].flags.spycraft2.suppression, weaponUuid: "missing", regionUuid: "invalid" }
      }
    }
  };
  docs.set("bad", bad);
  docs.set("invalid", invalidRegion);
  scene.regions.unshift(invalidRegion);
  const card = game.messages[0],
    save = card.update;
  card.update = async function (p) {
    if (enemy.effects.length) throw new Error("lost response");
    await save.call(this, p);
  };
  const warn = console.warn;
  try {
    console.warn = () => {};
    await onCommittedMove(target, path);
  } finally {
    console.warn = warn;
    card.update = save;
  }
  assert.equal(card.flags.spycraft2.suppression.crossers[0].effectPending, true);
  await recoverFire();
  assert.equal(card.flags.spycraft2.suppression.crossers[0].effectPending, false);
  await onCommittedMove(target, path);
  const f = game.messages[0].flags.spycraft2.suppression;
  assert.equal(f.crossers.length, 1);
  assert.equal(f.crossers[0].entries.length, 2);
  assert.equal(enemy.effects.length, 1);
  actor.items = new Map([[w.id, w]]);
  actor.system = { resourceUses: {} };
  let used = 1;
  actor.useLimitedAbility = async (key, perform) => {
    assert.equal(key, "finalAttackRound");
    if (used) throw new Error("shared cap");
    actor.system.resourceUses[key] = { epoch: "round", used: ++used };
    try {
      return await perform({ epoch: "round", used: 0 });
    } catch (error) {
      used--;
      throw error;
    }
  };
  await assert.rejects(suppressiveAttack(card, target.uuid), /shared cap/);
  assert.equal(f.crossers[0].used, false);
  used = 0;
  actor.rollAttack = async () => {
    throw new Error("failed before posting");
  };
  await assert.rejects(suppressiveAttack(game.messages[0], target.uuid), /failed before posting/);
  assert.equal(f.crossers[0].used, false);
  actor.rollAttack = async (weapon, opts) => {
    assert.equal(weapon, w);
    assert.equal(opts.fireAction, "suppressiveFinal");
    assert.equal(opts.aimed, false);
    opts.validateAttackContext();
    w.system.shotsLoaded--;
    assert.ok(opts.freeFinalAttack);
    await opts.validateFinalAttack();
    const posted = { uuid: "attack", flags: { spycraft2: { actorUuid: actor.uuid, finalAttack: opts.finalAttack } } };
    game.messages.push(posted);
    return posted;
  };
  w.system.loadedAmmoId = "other";
  await assert.rejects(suppressiveAttack(game.messages[0], target.uuid));
  w.system.loadedAmmoId = "";
  await suppressiveAttack(game.messages[0], target.uuid);
  await assert.rejects(suppressiveAttack(game.messages[0], target.uuid));
  assert.equal(used, 1);
  assert.equal(w.system.shotsLoaded, 4);
  w.system.shotsLoaded = 0;
  await cleanupFire();
  assert.equal(scene.regions.length, 0);
  assert.equal(enemy.effects.length, 1);
  c.round++;
  assert.ok(expired(f, c));
  await cleanupFire();
  assert.equal(enemy.effects.length, 0);
  f.crossers[0].effectPending = true;
  c.round--;
  await recoverFire();
  assert.equal(enemy.effects.length, 0);
  c.round++;
  // A surviving zone and effect still know their source after a chat clear.
  game.scenes = [scene];
  game.actors = [enemy];
  game.messages = [];
  docs.delete("card");
  await scene.createEmbeddedDocuments("Region", [{ flags: { spycraft2: { suppression: { messageUuid: "card" } } } }]);
  await enemy.createEmbeddedDocuments("ActiveEffect", [{ flags: { spycraft2: { suppressionSource: "card" } } }]);
  await recoverFire();
  assert.equal(scene.regions.length, 0);
  assert.equal(enemy.effects.length, 0);
  const unpaid = await ChatMessage.create({
    flags: {
      spycraft2: { suppression: { ...f, ended: false, placement: "pending", crossers: [], regionUuid: "region" } }
    }
  });
  await scene.createEmbeddedDocuments("Region", [
    { flags: { spycraft2: { suppression: { ...square, messageUuid: unpaid.uuid } } } }
  ]);
  await recoverFire();
  await recoverFire();
  assert.equal(unpaid.flags.spycraft2.suppression.placement, "cancelled");
  assert.equal(scene.regions.length, 0);
  assert.equal(w.system.shotsLoaded, 0);
  game.messages = [];
  docs.delete("card");
  c.round++;
  globalThis.ui = { notifications: { info: () => {} } };
  w.system.shotsLoaded = 5;
  await placeFire(data, owner);
  assert.equal(w.system.shotsLoaded, 0);
  await cleanupFire();
  assert.equal(scene.regions.length, 0);
});
test("Bull Rush follows without overlap in either direction and Undo needs free destinations", () => {
  for (const [aw, bw] of [
    [2, 1],
    [1, 2]
  ])
    for (const sign of [-1, 1]) {
      const a = { uuid: "a", x: 300, y: 300, width: aw, height: aw },
        b = { uuid: "b", x: 300 + sign * 300, y: 300, width: bw, height: bw };
      const [first, second] = rushMoves(a, b, { push: 2 }, 100, () => true);
      assert.equal(second.to.x - first.to.x, sign * (sign > 0 ? aw : bw) * 100);
      const scene = { tokens: [a, b] };
      a.parent = b.parent = scene;
      assert.equal(rushDestinationClear(a, b, a, first.from, 100), true);
      scene.tokens.push({ x: 300 + (aw - 1) * 100, y: 300, width: 1, height: 1 });
      assert.equal(rushDestinationClear(a, b, a, first.from, 100), false);
    }
});
test("Strafe rechecks Defense and total after confirmation, and persists a completed miss", async () => {
  const check = {
    actorUuid: "a",
    weaponUuid: "w",
    effectiveTotal: 20,
    attackContext: { strafeChain: [{ offset: cell(1, 1), targets: ["T"] }], strafeStep: 2 }
  };
  const message = {
    uuid: "op",
    flags: { spycraft2: check },
    async update(p) {
      check.strafeResult = p["flags.spycraft2.strafeResult"];
    }
  };
  const a = {
    isOwner: true,
    uuid: "a",
    async confirmCheckOutcome(m, { succeeded }) {
      check.successConfirmed = succeeded;
    }
  };
  const defense = { total: 10 };
  const docs = { a, w: { parent: a }, T: { object: { visible: true }, actor: { uuid: "B", system: { defense } } } };
  globalThis.fromUuidSync = id => docs[id];
  globalThis.game = { user: { isGM: true }, messages: [] };
  globalThis.ui = { notifications: { info: () => {} } };
  globalThis.foundry = { utils: { escapeHTML } };
  const previous = systemDialog.input;
  try {
    systemDialog.input = async () => {
      defense.total = 11;
      return {};
    };
    await assert.rejects(resolveStrafe(message), /changed/);
    systemDialog.input = async () => {
      check.effectiveTotal = 19;
      return {};
    };
    await assert.rejects(resolveStrafe(message), /changed/);
    assert.equal(check.strafeResult, undefined);
    systemDialog.input = async () => ({ cover: "0" });
    defense.total = 30;
    await resolveStrafe(message);
    assert.equal(check.successConfirmed, false);
    defense.total = 1;
    await resolveStrafe(message);
    assert.deepEqual(check.strafeResult.hits, []);
    const reset = () => {
      delete check.strafeResult;
      check.successConfirmed = false;
    };
    reset();
    check.weaponProficiency = "rifle";
    docs.T.actor.system.weaponSpecialist = { proficiencies: ["rifle"], abilities: ["Foibles"] };
    defense.total = 17;
    await resolveStrafe(message);
    assert.deepEqual(check.strafeResult.hits, []);
    reset();
    defense.total = 16;
    systemDialog.input = async () => ({ cover: "1" });
    await resolveStrafe(message);
    assert.deepEqual(check.strafeResult.hits, []);
    reset();
    defense.total = 10;
    systemDialog.input = async () => ({ cover: "0" });
    check.attackContext.strafeChain = [25, 35].map((distance, i) => ({
      distance,
      offset: cell(1, i + 1),
      targets: ["T"]
    }));
    const distances = [];
    a.rollDamage = async (_, opts) => distances.push(opts.distanceFeet);
    systemDialog.input = async () => ({ cover: "4" });
    await assert.rejects(resolveStrafe(message), /total cover/);
    assert.equal(check.strafeResult, undefined);
    assert.deepEqual(distances, []);
    let prompts = 0;
    systemDialog.input = async () => {
      if (++prompts === 2) a.system = { classLevels: { counterterrorist: 2 } };
      return { cover: "1" };
    };
    await assert.rejects(resolveStrafe(message), /changed/);
    assert.equal(check.strafeResult, undefined);
    assert.deepEqual(distances, []);
    let coverPrompts = 0;
    systemDialog.input = async ({ content }) => {
      if (String(content).includes('name="cover"')) coverPrompts++;
      return { cover: "0" };
    };
    await resolveStrafe(message);
    assert.equal(coverPrompts, 1);
    assert.deepEqual(distances, [25, 35]);
    reset();
    const parent = { tokens: [] };
    for (const id of ["T", "U", "V"]) {
      docs[id] = { ...docs.T, id, documentName: "Token", name: "Guard", parent };
      parent.tokens.push(docs[id]);
    }
    check.attackContext.strafeChain[0].targets = ["T", "U"];
    check.attackContext.strafeChain[1].targets = ["V"];
    const labels = [];
    systemDialog.input = async ({ content }) => {
      labels.push(String(content));
      return labels.length % 3 ? { cover: "0" } : null;
    };
    await resolveStrafe(message);
    assert.match(labels[0], /Square 1 — cover for Guard #1/);
    assert.match(labels[1], /Square 1 — cover for Guard #2/);
    assert.match(labels[2], /Square 2 — cover for Guard #3/);
    game.user.isGM = false;
    parent.tokens.unshift({ id: "hidden", name: "Guard", hidden: true });
    await resolveStrafe(message);
    assert.match(labels[3], /Guard \(target 1\)/);
    assert.match(labels[4], /Guard \(target 2\)/);
    assert.doesNotMatch(labels.slice(3).join(""), /Guard #|hidden/);
  } finally {
    systemDialog.input = previous;
  }
});
test("an interrupted Undo resumes from the saved loser after a correction and avoids moving twice", async () => {
  const gm = { id: "gm", isGM: true };
  globalThis.game = { user: gm, users: { activeGM: gm } };
  let writes = 0;
  const scene = {
    tokens: [],
    async updateEmbeddedDocuments(type, moves) {
      writes++;
      for (const move of moves) {
        const t = this.tokens.find(token => token.id === move._id);
        t.x = move.x;
        t.y = move.y;
        t.flags.spycraft2.rushRestored = "op";
      }
    }
  };
  globalThis.canvas = { scene, grid: { size: 100 } };
  const docs = {};
  globalThis.fromUuidSync = id => docs[id];
  const moves = ["A", "B"].map((id, i) => {
    const from = { x: i * 200, y: 0 },
      to = { x: 300 + i * 100, y: 0 };
    const actor = { uuid: id + "-actor", effects: [] };
    const token = {
      id,
      uuid: id,
      ...to,
      actor,
      parent: scene,
      flags: { spycraft2: { rushOrigin: from, rushOperation: "op" } }
    };
    docs[id] = token;
    scene.tokens.push(token);
    return { uuid: id, from, to };
  });
  const saved = { state: "applied", moves, operationId: "op", attack: "a", defense: "d", result: { push: 2 } };
  let fail = true;
  docs.B.actor.effects.push({
    flags: { spycraft2: { conditionOperation: "op" } },
    async delete() {
      if (fail) throw new Error("interrupted");
      docs.B.actor.effects = [];
    }
  });
  function card(id, own, other, total) {
    return (docs[id] = {
      uuid: id,
      flags: {
        spycraft2: {
          actorUuid: own + "-actor",
          effectiveTotal: total,
          maneuver: { own: { uuid: own }, other: { uuid: other } },
          rushGroup: saved
        }
      },
      async update(p) {
        this.flags.spycraft2.rushGroup = p["flags.spycraft2.rushGroup"];
      }
    });
  }
  const a = card("a", "A", "B", 10),
    d = card("d", "B", "A", 15);
  Object.assign(a.flags.spycraft2, { opposed: { messageUuid: "d" }, bullRushAttack: { sizeDifference: 0 } });
  d.flags.spycraft2.bullRushDefense = {};
  const pair = {
    rolls: [a, d].map(c => ({ uuid: c.uuid, total: c.flags.spycraft2.effectiveTotal, dice: 0, criticalCost: 0 }))
  };
  validateComparison(pair, a, d);
  d.flags.spycraft2.effectiveTotal = 10;
  assert.throws(() => validateComparison(pair, a, d));
  const previous = systemDialog.input;
  try {
    systemDialog.input = async () => ({});
    await assert.rejects(settleRush(a, true), /interrupted/);
    fail = false;
    await settleRush(a, true);
    assert.equal(writes, 1);
    assert.equal(docs.B.actor.effects.length, 0);
    assert.equal(a.flags.spycraft2.rushGroup.state, "undone");
  } finally {
    systemDialog.input = previous;
  }
});
test("Bull Rush accounts for Size and both critical directions, and rechecks intermediate steps", () => {
  const a = { effectiveTotal: 20 },
    b = { effectiveTotal: 12 };
  assert.equal(rushOutcome(a, b, 1).push, 4);
  assert.equal(rushOutcome(a, { ...b, criticalFailure: true }, 1).push, 7);
  assert.equal(rushOutcome({ ...a, criticalSuccess: true }, b, 0).push, 6);
  assert.equal(rushOutcome(b, a, 0).back, 1);
  assert.equal(rushOutcome(b, { ...a, criticalSuccess: true }, 0).reeling, true);
  assert.throws(() => rushOutcome(a, b, -2));
  const unsnapped = [
    { uuid: "a", x: 0, y: 0 },
    { uuid: "b", x: 300, y: 50 }
  ];
  assert.deepEqual(rushMoves(...unsnapped, rushOutcome(b, a, 0), 100, () => true)[1].to, { x: 300, y: 50 });
  assert.throws(() => rushMoves(...unsnapped, rushOutcome(a, b, 0), 100, () => true));
  const moves = clear =>
    rushMoves({ uuid: "a", x: 0, y: 0 }, { uuid: "b", x: 200, y: 0 }, rushOutcome(a, b, 0), 100, clear);
  assert.deepEqual(
    moves(() => true).map(m => m.to.x),
    [400, 500]
  );
  for (const x of [100, 200, 300, 400, 500]) assert.throws(() => moves((t, from, to) => to.x !== x));
});

const shippedWeapons = JSON.parse(readFileSync(new URL("../src/data/equipment.json", import.meta.url))).weapons;
function shippedWeaponItem(name, overrides = {}) {
  const row = shippedWeapons.find(w => w.name === name);
  assert.ok(row, `shipped weapon not found: ${name}`);
  const defaults = firearmDefaults(row.sourceTable, row.qualities, row.name);
  const profKey =
    {
      "Submachine gun": "submachineGun",
      Rifle: "rifle",
      "Exotic (Hurled)": "exoticHurled",
      Hurled: "hurled"
    }[row.proficiency] ?? row.proficiency;
  return {
    id: `w-${row.num}`,
    uuid: `Item.w-${row.num}`,
    name: row.name,
    type: "weapon",
    system: {
      equipped: true,
      carried: true,
      range: row.range,
      recoil: row.recoil,
      ammo: row.ammo,
      qualities: row.qualities,
      damage: row.damage,
      errorThreat: row.errorThreat,
      proficiency: profKey,
      ...defaults,
      ...(row.maxRangeIncrements ? { maxRangeIncrements: row.maxRangeIncrements } : {}),
      shotsLoaded: 20,
      shotsSpare: 0,
      ...overrides
    }
  };
}

function realShooterSystem({ str = 14, dex = 16, feats = [] } = {}) {
  return {
    size: "Medium",
    bab: 4,
    abilities: {
      str: { value: str, mod: Math.floor((str - 10) / 2) },
      dex: { value: dex, mod: Math.floor((dex - 10) / 2) }
    },
    proficiencyTotals: {
      submachineGun: { proficient: true },
      rifle: { proficient: true },
      exoticHurled: { proficient: true },
      hurled: { proficient: true }
    },
    activeFeatNames: feats
  };
}

test("unmeasured rangedAttackContext and weaponAttack report range increment and maximum range without penalty or block (#879)", () => {
  const smg = shippedWeaponItem("CZ Skorpion .32 ACP");
  const baseSys = realShooterSystem();
  const quick = weaponAttack(baseSys, smg.system, cfg);
  assert.equal(quick.rangeKnown, false);
  assert.equal(quick.rangePenalty, 0);
  assert.equal(quick.rangeBlocked, false);
  assert.equal(quick.blocked, false);
  assert.equal(quick.rangeIncrement, 20);
  assert.equal(quick.maxIncrements, 10);
  assert.equal(quick.maximumRange, 200);
  assert.match(quick.notes, /Range not measured; this quick roll has no distance modifier\./);

  // Range feats adjust both increment and maximum range even when unmeasured.
  const boosted = weaponAttack(realShooterSystem({ feats: ["Marksmanship Supremacy"] }), smg.system, cfg);
  assert.equal(boosted.rangeKnown, false);
  assert.equal(boosted.rangePenalty, 0);
  assert.equal(boosted.rangeBlocked, false);
  assert.equal(boosted.rangeIncrement, 40);
  assert.equal(boosted.maximumRange, 400);

  // Hurled weapons apply the Strength rule to maxIncrements and maximumRange when unmeasured.
  const atlatl = shippedWeaponItem("Atlatl");
  const hurled = weaponAttack(realShooterSystem({ str: 14 }), atlatl.system, cfg);
  assert.equal(hurled.rangeKnown, false);
  assert.equal(hurled.rangePenalty, 0);
  assert.equal(hurled.rangeBlocked, false);
  assert.equal(hurled.rangeIncrement, 30);
  assert.equal(hurled.maxIncrements, 6);
  assert.equal(hurled.maximumRange, 180);

  // Missing range data never blocks an ordinary quick roll.
  const noRange = weaponAttack(baseSys, { ...smg.system, range: 0 }, cfg);
  assert.equal(noRange.rangeKnown, false);
  assert.equal(noRange.rangeBlocked, false);
  assert.equal(noRange.blocked, false);
  assert.equal(noRange.maximumRange, undefined);

  const noCategory = rangedAttackContext(baseSys, { range: 20, proficiency: "rifle" });
  assert.equal(noCategory.rangeKnown, false);
  assert.equal(noCategory.rangeBlocked, false);
  assert.equal(noCategory.rangeIncrement, 20);
  assert.equal(noCategory.maximumRange, undefined);
});

test("Suppressive Fire, Strafe, and Cover Fire work end-to-end with real weaponAttack and a shipped weapon (#879)", async t => {
  const prevGame = globalThis.game,
    prevCanvas = globalThis.canvas,
    prevConfig = globalThis.CONFIG,
    prevChatMessage = globalThis.ChatMessage,
    prevFromUuid = globalThis.fromUuidSync,
    prevPIXI = globalThis.PIXI,
    prevHooks = globalThis.Hooks,
    prevWindow = globalThis.window,
    prevUi = globalThis.ui;
  t.after(() => {
    globalThis.game = prevGame;
    globalThis.canvas = prevCanvas;
    globalThis.CONFIG = prevConfig;
    globalThis.ChatMessage = prevChatMessage;
    globalThis.fromUuidSync = prevFromUuid;
    globalThis.PIXI = prevPIXI;
    globalThis.Hooks = prevHooks;
    globalThis.window = prevWindow;
    globalThis.ui = prevUi;
  });

  const smg = shippedWeaponItem("CZ Skorpion .32 ACP"); // lightSMG, range 20, maxIncrements 10 => maximumRange 200
  const sys = realShooterSystem();
  const docs = new Map();
  let measuredDist = 50;
  let sightBlocked = false;

  const scene = {
    tokens: [],
    regions: [],
    async createEmbeddedDocuments(type, [data]) {
      const region = {
        ...data,
        uuid: "region-879",
        delete: async () => {
          scene.regions = [];
          docs.delete("region-879");
        }
      };
      scene.regions.push(region);
      docs.set("region-879", region);
      return [region];
    }
  };
  const actor = {
    id: "shooter879",
    uuid: "Actor.shooter879",
    system: sys,
    testUserPermission: () => true,
    weaponAttack: (item, opts = {}) => weaponAttack(sys, item.system, cfg, "agent", opts)
  };
  smg.parent = actor;
  smg.update = async patch => {
    if ("system.shotsLoaded" in patch) smg.system.shotsLoaded = patch["system.shotsLoaded"];
    for (const [k, v] of Object.entries(patch)) {
      if (k.startsWith("flags.spycraft2.mobAmmoReceipts.")) {
        smg.flags ??= { spycraft2: { mobAmmoReceipts: {} } };
        smg.flags.spycraft2.mobAmmoReceipts[k.split(".").at(-1)] = v;
      }
    }
  };

  const tokenDoc = {
    ...mover,
    uuid: "Token.shooter879",
    parent: scene,
    actor,
    object: {
      center: { x: 50, y: 50 },
      actor,
      document: null
    },
    disposition: 1,
    x: 0,
    y: 0
  };
  tokenDoc.object.document = tokenDoc;
  actor.getActiveTokens = () => [tokenDoc.object];

  const enemyActor = {
    id: "enemy879",
    uuid: "Actor.enemy879",
    effects: [],
    async createEmbeddedDocuments(type, [data]) {
      this.effects.push({
        ...data,
        delete: async () => {
          this.effects = [];
        }
      });
    }
  };
  const enemyDoc = {
    ...mover,
    uuid: "Token.enemy879",
    parent: scene,
    actor: enemyActor,
    object: { center: { x: 650, y: 50 }, actor: enemyActor, document: null },
    disposition: -1,
    x: 600,
    y: 0
  };
  enemyDoc.object.document = enemyDoc;
  enemyActor.getActiveTokens = () => [enemyDoc.object];

  const combat = {
    started: true,
    id: "combat-879",
    turns: [
      { token: tokenDoc, actor },
      { token: enemyDoc, actor: enemyActor }
    ],
    round: 1,
    turn: 0
  };
  const gm = { isGM: true, id: "gm-879" };
  globalThis.game = {
    user: gm,
    users: Object.assign([gm], { activeGM: gm }),
    combat,
    combats: new Map([["combat-879", combat]]),
    messages: [],
    settings: { get: (_, key) => (key === "mapMeasure" || key === "countAmmunition" ? true : undefined) }
  };
  globalThis.fromUuidSync = id => docs.get(id);
  globalThis.CONFIG = {
    Canvas: {
      polygonBackends: {
        sight: { testCollision: () => sightBlocked }
      }
    }
  };
  globalThis.canvas = {
    ready: true,
    scene,
    tokens: { placeables: [tokenDoc.object, enemyDoc.object], controlled: [tokenDoc.object] },
    grid: {
      type: 1,
      size: 100,
      distance: 5,
      getOffset: p => ({ i: Math.floor(p.y / 100), j: Math.floor(p.x / 100) }),
      getTopLeftPoint: o => ({ x: o.j * 100, y: o.i * 100 }),
      getCenterPoint: o => ({ x: o.j * 100 + 50, y: o.i * 100 + 50 }),
      measurePath: () => ({ distance: measuredDist })
    },
    dimensions: { sceneRect: { contains: () => true } }
  };
  globalThis.ChatMessage = {
    create: async data => {
      const card = {
        ...data,
        author: gm,
        id: "card-879-" + game.messages.length,
        uuid: "ChatMessage.card879",
        async update(patch) {
          for (const [k, v] of Object.entries(patch)) this.flags.spycraft2.suppression[k.split(".").at(-1)] = v;
        },
        async delete() {
          docs.delete(this.uuid);
        }
      };
      docs.set(card.uuid, card);
      game.messages.push(card);
      return card;
    }
  };
  docs.set(tokenDoc.uuid, tokenDoc);
  docs.set(actor.uuid, actor);
  docs.set(smg.uuid, smg);
  docs.set(enemyDoc.uuid, enemyDoc);
  docs.set(enemyActor.uuid, enemyActor);

  // 1. Suppressive Fire: accepts clear square in range (50 ft. <= 200 ft.), refuses beyond max range (205 ft.) and blocked line.
  measuredDist = 205;
  await assert.rejects(
    placeFire(
      {
        tokenUuid: tokenDoc.uuid,
        actorUuid: actor.uuid,
        weaponUuid: smg.uuid,
        ammoSourceId: smg.id,
        offset: cell(1, 1)
      },
      gm
    ),
    /Choose a square in range/
  );
  measuredDist = 50;
  sightBlocked = true;
  await assert.rejects(
    placeFire(
      {
        tokenUuid: tokenDoc.uuid,
        actorUuid: actor.uuid,
        weaponUuid: smg.uuid,
        ammoSourceId: smg.id,
        offset: cell(1, 1)
      },
      gm
    ),
    /Choose a square in range/
  );
  sightBlocked = false;
  const cardUuid = await placeFire(
    { tokenUuid: tokenDoc.uuid, actorUuid: actor.uuid, weaponUuid: smg.uuid, ammoSourceId: smg.id, offset: cell(1, 1) },
    gm
  );
  assert.equal(cardUuid, "ChatMessage.card879");
  assert.equal(smg.system.shotsLoaded, 15);

  // Zone crossing applies the penalty and expiry cleans it up.
  await onCommittedMove(enemyDoc, {
    id: "m1",
    origin: { x: 0, y: 100 },
    passed: { waypoints: [{ x: 200, y: 100 }] }
  });
  assert.equal(enemyActor.effects.length, 1);
  combat.round = 2;
  assert.equal(expired(docs.get(cardUuid).flags.spycraft2.suppression, combat), true);
  await cleanupFire(docs.get(cardUuid));
  assert.equal(enemyActor.effects.length, 0);

  // 2. Strafe (prepareStrafe + squareFacts): accepts valid square in range, refuses square out of range.
  const view = new EventTarget();
  view.setPointerCapture = () => {};
  view.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 1000 });
  globalThis.PIXI = {
    Graphics: class {
      clear() {}
      lineStyle() {
        return this;
      }
      beginFill() {
        return this;
      }
      drawRect() {
        return this;
      }
      endFill() {}
      destroy() {}
    }
  };
  globalThis.Hooks = { on() {}, off() {} };
  globalThis.window = new EventTarget();
  globalThis.ui = { notifications: { info() {}, warn() {} } };
  globalThis.canvas.app = { canvas: view, screen: { width: 1000, height: 1000 } };
  globalThis.canvas.stage = { addChild: g => g, toLocal: p => p };

  measuredDist = 50;
  const strafePromise = prepareStrafe(actor, smg, {
    fireMode: "auto",
    fireAction: "strafe",
    fireSquares: 2,
    shotsRemaining: smg.system.shotsLoaded
  });
  view.dispatchEvent(Object.assign(new Event("pointerdown"), { button: 0, clientX: 150, clientY: 150 }));
  view.dispatchEvent(Object.assign(new Event("pointermove"), { buttons: 1, clientX: 250, clientY: 150 }));
  view.dispatchEvent(Object.assign(new Event("pointerup"), { button: 0, clientX: 250, clientY: 150 }));
  const strafeReady = await strafePromise;
  assert.equal(strafeReady.strafeChain.length, 2);
  assert.equal(strafeReady.distanceFeet, 50);

  measuredDist = 205;
  assert.throws(() => squareFacts(tokenDoc.object, cell(1, 1), actor.weaponAttack(smg).maximumRange), /in range/);

  // 3. Cover Fire: half-range limit (100 ft. for 200 ft. max range) applies when map measures distance with no typed distanceFeet.
  enemyDoc.x = 2100;
  enemyDoc.object.center = { x: 2150, y: 50 };
  measuredDist = 105;
  assert.match(coverFireTargetIssue(actor, smg, enemyActor), /half the weapon's maximum range: 100 ft\./);
  enemyDoc.x = 2000;
  enemyDoc.object.center = { x: 2050, y: 50 };
  measuredDist = 100;
  assert.equal(coverFireTargetIssue(actor, smg, enemyActor), "");

  // 4. Weapon with no usable range data gives a clear reason (not "Choose a square in range").
  const brokenWeapon = shippedWeaponItem("CZ Skorpion .32 ACP", { range: 0 });
  brokenWeapon.parent = actor;
  brokenWeapon.update = async () => {};
  docs.set(brokenWeapon.uuid, brokenWeapon);
  measuredDist = 15;
  await assert.rejects(
    placeFire(
      {
        tokenUuid: tokenDoc.uuid,
        actorUuid: actor.uuid,
        weaponUuid: brokenWeapon.uuid,
        ammoSourceId: brokenWeapon.id,
        offset: cell(1, 1)
      },
      gm
    ),
    err => {
      assert.match(err.message, /range increment and category/);
      assert.doesNotMatch(err.message, /Choose a square in range/);
      return true;
    }
  );
  await assert.rejects(
    prepareStrafe(actor, brokenWeapon, {
      fireMode: "auto",
      fireAction: "strafe",
      fireSquares: 2,
      shotsRemaining: brokenWeapon.system.shotsLoaded
    }),
    /range increment and category/
  );
  assert.match(coverFireTargetIssue(actor, brokenWeapon, enemyActor), /range increment and category/);
});
