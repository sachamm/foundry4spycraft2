import test from "node:test";
import assert from "node:assert/strict";
import {
  applyPalette,
  scopeFor,
  gradeLabel,
  postureChoices,
  guardActor,
  changePosture
} from "../module/apps/hud-operations.mjs";
import { aimActionCost } from "../module/rules/combat-actions.mjs";
import { combatStamp } from "../module/apps/turn-guard.mjs";

import { applyUndo } from "../module/apps/undo.mjs";
import { mentalLeapRecord, mentalLeapState } from "../module/rules/mental-leap.mjs";

const notes = [];
globalThis.game = { user: { id: "gc", isGM: true }, i18n: { localize: id => id }, combats: [] };
globalThis.ChatMessage = { create: async note => notes.push(note) };
globalThis.CONFIG = {
  statusEffects: [
    "fatigued",
    "exhausted",
    "unconscious",
    "bleeding",
    "prone",
    "sprawled",
    "crouched",
    "shaken-1",
    "shaken-2",
    "shaken-3",
    "shaken-4"
  ].map(id => ({ id, name: id, img: id + ".svg" }))
};
function actor(uuid) {
  return {
    uuid,
    type: "agent",
    isOwner: true,
    system: {},
    items: [],
    effects: [],
    get statuses() {
      return new Set(this.effects.flatMap(e => [...e.statuses]));
    },
    async createEmbeddedDocuments(_, [data]) {
      const effect = {
        ...data,
        id: uuid + this.effects.length,
        statuses: new Set(data.statuses),
        toObject() {
          return structuredClone({
            ...data,
            name: this.name,
            img: this.img,
            flags: this.flags,
            duration: this.duration,
            _id: this.id,
            statuses: [...this.statuses]
          });
        },
        async update(patch) {
          this.statuses = new Set(patch.statuses);
          this.name = patch.name;
          this.img = patch.img;
          if ("flags.spycraft2.-=shakenGrade" in patch) delete this.flags.spycraft2.shakenGrade;
          else this.flags.spycraft2.shakenGrade = patch["flags.spycraft2.shakenGrade"];
        }
      };
      this.effects.push(effect);
      return [effect];
    },
    async deleteEmbeddedDocuments(_, ids) {
      this.effects = this.effects.filter(e => !ids.includes(e.id));
    }
  };
}
test("linked tokens share one timed write and private Undo, synthetic actors keep separate records", async () => {
  const a = actor("Actor.a"),
    b = actor("Scene.s.Token.b.Actor.a"),
    c = actor("Scene.s.Token.c.Actor.a");
  const controlled = [a, a, b, c].map(actor => ({ actor }));
  assert.equal(scopeFor(a, controlled, false).length, 1);
  const scope = scopeFor(a, controlled, true);
  assert.equal(scope.length, 3);
  await applyPalette(scope, { id: "bleeding", active: true, duration: "three" });
  assert.deepEqual(
    notes.map(n => n.flags.spycraft2.undo.entries[0].uuid),
    [a.uuid, b.uuid, c.uuid]
  );
  assert.ok(notes.every(n => n.whisper.join() === "gc"));
  for (const row of scope) assert.equal(row.actor.effects[0].duration.value, 3);
  b.isOwner = false;
  await assert.rejects(applyPalette(scope, { id: "bleeding", active: false }), /permission/);
  assert.ok(a.statuses.has("bleeding"));
  assert.throws(() => scopeFor(a, controlled, true), /own/);
});
test("item provenance survives removal and Shaken steps", async () => {
  const a = actor("Actor.a"),
    scope = scopeFor(a, [], false);
  const item = { id: "grant", origin: "Actor.a.Item.i", statuses: new Set(["bleeding", "shaken-1"]) };
  a.effects.push(item);
  await assert.rejects(applyPalette(scope, { id: "bleeding", active: false }), /originating/);
  await applyPalette(scope, { delta: 1 });
  assert.equal(gradeLabel(a), "Shaken II of IV");
  await applyPalette(scope, { delta: 1 });
  assert.equal(gradeLabel(a), "Shaken III of IV");
  await applyPalette(scope, { delta: -1 });
  await applyPalette(scope, { delta: -1 });
  await assert.rejects(applyPalette(scope, { delta: -1 }), /source/);
  assert.deepEqual(a.effects, [item]);
});
test("GC actions, permissions and stale turns are rechecked after queueing", async () => {
  const a = actor("Actor.a"),
    c = { id: "c", actor: a };
  const collection = item => ({
    get: id => (id === item.id ? item : null),
    *[Symbol.iterator]() {
      yield item;
    }
  });
  const combat = (c.parent = {
    id: "fight",
    started: true,
    combatant: c,
    combatants: collection(c),
    round: 1,
    turn: 0
  });
  game.combats = collection(combat);
  const stamp = combatStamp(a);
  game.user.isGM = false;
  assert.throws(() => guardActor(a, stamp, true), /permission/);
  await assert.rejects(changePosture(a, stamp, { id: "sprawled" }, true), /permission/);
  const pending = applyPalette([{ actor: a, stamp }], { id: "bleeding", active: true });
  combat.turn++;
  await assert.rejects(pending, /turn moved/);
  assert.equal(a.effects.length, 0);
  game.combats = [];
  game.user.isGM = true;
});
test("trained Aim and Rolling Basics use live costs, including a free Stand up with no time left", () => {
  assert.equal(aimActionCost({ trained: false }), "full");
  assert.equal(aimActionCost({ trained: true }), "half");
  const a = actor("Actor.a");
  assert.deepEqual(
    postureChoices(a, null).map(x => x.id),
    ["crouched", "prone"]
  );
  a.effects.push({ statuses: new Set(["sprawled"]) });
  const stamp = { actingId: "c", combatantId: "c", halfActionsLeft: 0 };
  assert.deepEqual(postureChoices(a, stamp), []);
  a.system.activeFeatNames = ["Rolling Basics"];
  assert.equal(postureChoices(a, stamp)[0].cost, "free");
  assert.deepEqual(postureChoices(a, { ...stamp, actingId: "other" }), []);
});
test("mixed timed scope refuses before changing either actor", async () => {
  const a = actor("Actor.bare"),
    b = actor("Actor.timed");
  const scope = scopeFor(a, [{ actor: a }, { actor: b }], true);
  await applyPalette([scope[1]], { id: "bleeding", active: true });
  await assert.rejects(applyPalette(scope, { id: "bleeding", active: true, duration: "three" }), /existing condition/);
  assert.equal(a.effects.length, 0);
  assert.equal(b.effects[0].duration, undefined);
});
test("prone and sprawled allow a lower posture without standing, only Stand up rises", () => {
  for (const id of ["prone", "sprawled"]) {
    const a = actor("Actor.a");
    a.effects.push({ statuses: new Set([id]) });
    const choices = postureChoices(a, null);
    assert.deepEqual(
      choices.map(p => p.id),
      id === "prone" ? ["crouched", "standing"] : ["crouched", "prone", "standing"]
    );
    assert.ok(choices.every(p => p.cost === "half"));
  }
});
test("HUD reserves before publication and refunds a cancelled attack without charging the following turn", async () => {
  const { commitHudAttack } = await import("../module/apps/hud-operations.mjs");
  const a = actor("Actor.attack"),
    c = {
      id: "c",
      actor: a,
      isOwner: true,
      flags: { spycraft2: {} },
      async update(p) {
        if ("flags.spycraft2.readiedTriggered.used" in p) {
          this.flags.spycraft2.readiedTriggered.used = p["flags.spycraft2.readiedTriggered.used"];
          this.flags.spycraft2.readiedTriggered.hudAttackId = p["flags.spycraft2.readiedTriggered.hudAttackId"];
        } else this.flags.spycraft2.actions = p["flags.spycraft2.actions"];
      }
    };
  const collection = item => ({
    get: id => (id === item.id ? item : null),
    *[Symbol.iterator]() {
      yield item;
    }
  });
  const combat =
    (c.parent =
    a.participatingCombat =
      { id: "fight", started: true, combatant: c, combatants: collection(c), round: 1, turn: 0 });
  game.combats = collection(combat);
  try {
    const stamp = combatStamp(a),
      validate = () => guardActor(a, stamp);
    await commitHudAttack(
      a,
      stamp,
      "full",
      async () => {
        assert.equal(c.flags.spycraft2.actions.used, 2);
        return null;
      },
      validate
    );
    assert.equal(combatStamp(a).halfActionsLeft, 2);
    const { spendTurnAction } = await import("../module/apps/gc/combat.mjs");
    await commitHudAttack(
      a,
      stamp,
      "half",
      async () => {
        await spendTurnAction(c, "half", { label: "Move" });
        return null;
      },
      validate
    );
    assert.deepEqual(c.flags.spycraft2.actions, { round: 1, used: 1, sources: ["Move"], reservations: [] });
    c.uuid = "Combat.fight.Combatant.c";
    a.flags = { spycraft2: {} };
    a.getFlag = (_, key) => a.flags.spycraft2[key];
    a.setFlag = async (_, key, value) => {
      a.flags.spycraft2[key] = value;
    };
    const { reconcileAimBraceOnReload } = await import("../module/apps/called-shot.mjs");
    a.unsetFlag = async (_, key) => {
      delete a.flags.spycraft2[key];
    };
    for (const key of ["aim", "brace"]) {
      c.flags.spycraft2.actions = null;
      await commitHudAttack(
        a,
        stamp,
        "half",
        async () => {
          await spendTurnAction(c, "half", { label: key });
          await a.setFlag("spycraft2", key, {
            combatId: combat.id,
            round: 1,
            actionReceipt: { combatantUuid: c.uuid, firstPip: 1, cost: 1 }
          });
          return null;
        },
        validate
      );
      assert.deepEqual(c.flags.spycraft2.actions.sources, [key]);
      assert.equal(a.getFlag("spycraft2", key).actionReceipt.firstPip, 0);
      assert.equal(a.getFlag("spycraft2", key).actionOrigin.firstPip, 0);
      const reload = await reconcileAimBraceOnReload(a, { combat, actionsUsed: c.flags.spycraft2.actions.used });
      assert.equal(reload[key + "Valid"], true);
      assert.ok(a.getFlag("spycraft2", key));
      delete a.flags.spycraft2[key];
    }
    c.flags.spycraft2.actions = null;
    await a.createEmbeddedDocuments("ActiveEffect", [{ statuses: ["flat-footed"], name: "Flat-footed" }]);
    const ff = { source: "standUp", combatId: "fight", round: 0, turn: 0 };
    a.flags.spycraft2.flatFootedSource = ff;
    a.update = async patch => {
      for (const [path, value] of Object.entries(patch)) {
        const key = path.split("flatFootedSource.")[1];
        if (key) (a.flags.spycraft2.flatFootedSource ??= {})[key] = value;
        else a.flags.spycraft2.flatFootedSource = value;
      }
    };
    await commitHudAttack(
      a,
      stamp,
      "half",
      async () => {
        a.system.unrelated = 42;
        return { id: "posted" };
      },
      validate
    );
    assert.equal(a.statuses.has("flat-footed"), false);
    assert.equal(a.flags.spycraft2.flatFootedSource, null);
    const message = {
      ...notes.at(-1),
      author: game.user,
      async update() {
        this.flags.spycraft2.undo.done = true;
      }
    };
    assert.deepEqual(message.flags.spycraft2.undo.entries[0].unset, []);
    const prior = globalThis.fromUuid;
    try {
      globalThis.fromUuid = async () => a;
      await applyUndo(message);
    } finally {
      globalThis.fromUuid = prior;
    }
    assert.equal(a.statuses.has("flat-footed"), true);
    assert.deepEqual(a.flags.spycraft2.flatFootedSource, ff);
    assert.equal(a.system.unrelated, 42);
    assert.equal(combatStamp(a).halfActionsLeft, 2);
    a.effects = [];
    delete a.flags.spycraft2.flatFootedSource;
    for (const first of [0, 1])
      for (const success of [-1, 0, 1]) {
        c.flags.spycraft2.actions = null;
        const posts = [];
        for (let i = 0; i < 2; i++) {
          const started = Promise.withResolvers(),
            done = Promise.withResolvers(),
            turn = combatStamp(a);
          const result = commitHudAttack(
            a,
            turn,
            "half",
            () => {
              started.resolve();
              return done.promise;
            },
            () => guardActor(a, turn)
          );
          await started.promise;
          posts.push({ done, result });
        }
        const ids = c.flags.spycraft2.actions.reservations;
        assert.notEqual(ids[0], ids[1]);
        for (const i of [first, 1 - first]) {
          posts[i].done.resolve(i === success ? { id: "posted" } : null);
          await posts[i].result;
        }
        assert.deepEqual(c.flags.spycraft2.actions.reservations, success < 0 ? [] : [ids[success]]);
        assert.equal(c.flags.spycraft2.actions.used, success < 0 ? 0 : 1);
      }
    c.flags.spycraft2.actions = null;
    const other = { id: "other", actor: { uuid: "Actor.other" } };
    combat.combatant = other;
    c.flags.spycraft2.readiedTriggered = { round: 1, turn: 0, used: false };
    const readied = combatStamp(a);
    await assert.rejects(
      commitHudAttack(
        a,
        readied,
        "half",
        async () => {
          assert.equal(c.flags.spycraft2.readiedTriggered.used, true);
          throw Error("post failed");
        },
        () => guardActor(a, readied)
      ),
      /post failed/
    );
    assert.equal(c.flags.spycraft2.readiedTriggered.used, false);
    assert.equal(c.flags.spycraft2.actions, null);
    delete c.flags.spycraft2.readiedTriggered;
    combat.combatant = c;
    const createEffect = a.createEmbeddedDocuments.bind(a);
    await createEffect("ActiveEffect", [{ statuses: ["prone"], name: "Prone", duration: { value: 3 } }]);
    const original = a.effects[0].toObject();
    a.createEmbeddedDocuments = async (type, rows) => {
      if (rows[0].statuses.includes("crouched")) throw Error("injected");
      return createEffect(type, rows);
    };
    await assert.rejects(changePosture(a, stamp, { id: "crouched", cost: "half", label: "Crouch" }), /injected/);
    assert.deepEqual(
      a.effects.map(e => e.toObject()),
      [original]
    );
    assert.equal(combatStamp(a).halfActionsLeft, 2);
    a.createEmbeddedDocuments = createEffect;
    a.effects = [];
    await commitHudAttack(
      a,
      stamp,
      "half",
      async () => {
        assert.equal(c.flags.spycraft2.actions.used, 1);
        combat.turn++;
        return { id: "posted" };
      },
      validate
    );
    assert.equal(c.flags.spycraft2.actions.used, 1);
    await assert.rejects(
      commitHudAttack(a, stamp, "half", () => assert.fail("stale attack posted"), validate),
      /turn moved/
    );
    const create = a.createEmbeddedDocuments.bind(a);
    a.createEmbeddedDocuments = async (...args) => {
      assert.equal(c.flags.spycraft2.actions.used, 2);
      combat.turn++;
      return create(...args);
    };
    await changePosture(a, combatStamp(a), { id: "crouched", cost: "half", label: "Crouch" });
    assert.ok(a.statuses.has("crouched"));
    assert.equal(c.flags.spycraft2.actions.used, 2);
  } finally {
    game.combats = [];
  }
});

test("chat Undo restores both Shaken step directions on the same timed source and refuses later edits", async t => {
  const a = actor("Actor.step"),
    scope = scopeFor(a, [], false);
  a.effects.get = id => a.effects.find(e => e.id === id);
  const prior = globalThis.fromUuid;
  t.after(() => {
    globalThis.fromUuid = prior;
  });
  globalThis.fromUuid = async uuid => (uuid === a.uuid ? a : null);
  const message = () => ({
    ...notes.at(-1),
    author: game.user,
    async update(patch) {
      this.flags.spycraft2.undo.done = patch["flags.spycraft2.undo.done"];
    }
  });
  await applyPalette(scope, { delta: 1 });
  const creation = message(),
    source = a.effects[0];
  source.duration = { value: 3, units: "rounds" };
  const first = source.toObject();
  await applyPalette(scope, { delta: 1 });
  assert.equal(gradeLabel(a), "Shaken II of IV");
  await assert.rejects(applyUndo(creation), /changed/);
  const up = message();
  await applyUndo(up);
  assert.equal(up.flags.spycraft2.undo.done, true);
  assert.deepEqual(source.toObject(), first);
  assert.equal(gradeLabel(a), "Shaken I of IV");
  const item = { id: "grant", origin: "Actor.step.Item.i", statuses: new Set(["shaken-1"]) };
  a.effects.push(item);
  await applyPalette(scope, { delta: 1 });
  const second = source.toObject();
  await applyPalette(scope, { delta: -1 });
  await applyUndo(message());
  assert.deepEqual(source.toObject(), second);
  assert.equal(a.effects[1], item);
  await applyPalette(scope, { delta: -1 });
  const stale = message();
  await applyPalette(scope, { delta: 1 });
  await assert.rejects(applyUndo(stale), /changed/);
  assert.deepEqual(source.toObject(), second);
  assert.ok(!stale.flags.spycraft2.undo.done);
  source.statuses = new Set(["shaken"]);
  const legacy = source.toObject();
  await applyPalette(scope, { delta: -1 });
  await applyUndo(message());
  assert.deepEqual(source.toObject(), legacy);
});
test("ordinary fatigue, exhaustion and unconsciousness clear while active Mental Leap causes stay protected", async () => {
  const base = {
    classLevels: { schemer: 9 },
    worldTime: 0,
    actionDice: { max: 5, value: 0 },
    usagePeriods: { session: "s" },
    mentalLeaps: []
  };
  const leaps = ["int", "wis"].map(ability => mentalLeapRecord(base, { id: ability, ability }));
  for (const id of ["fatigued", "exhausted", "unconscious"]) {
    const a = actor("Actor." + id),
      scope = scopeFor(a, [], false);
    await applyPalette(scope, { id, active: true });
    a.system.mentalLeapState = mentalLeapState({ ...base, conditionContext: { [id]: true } });
    assert.equal(a.system.mentalLeapState[id], true);
    await applyPalette(scope, { id, active: false });
    assert.ok(!a.statuses.has(id));
    if (id === "fatigued") continue;
    for (const mixed of [false, true]) {
      if (mixed) await applyPalette(scope, { id, active: true });
      a.system.mentalLeapState = mentalLeapState({
        ...base,
        mentalLeaps: leaps,
        worldTime: 61,
        conditionContext: { [id]: mixed }
      });
      assert.equal(a.system.mentalLeapState[id], true);
      await assert.rejects(applyPalette(scope, { id, active: false }), /Mental Leap/);
      assert.equal(a.statuses.has(id), mixed);
    }
  }
});
