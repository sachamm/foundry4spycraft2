// A Dramatic Conflict's hidden picks never enter the record every client receives, and the Play strip is built from
// the player-readable part alone (#531 P5).
import test from "node:test";
import assert from "node:assert/strict";
import {
  conflictSealed,
  holdsSecret,
  joinConflict,
  publicConflict,
  splitConflict
} from "../module/rules/gc/conflict-secrets.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const base = (extra = {}) => ({
  version: 1,
  type: "chase",
  name: "Rooftop pursuit",
  round: 2,
  step: "strategies",
  lead: 5,
  predator: { name: "Hunter", actorUuid: "Actor.p", ratings: { Speed: 3 }, feats: ["Hold Out"], strategy: null },
  prey: { name: "Runner", actorUuid: null, ratings: {}, feats: [], strategy: null },
  winner: null,
  history: [],
  carry: {},
  ...extra
});
let tokens = 0;
const newToken = () => `token-${++tokens}`;

test("an unrevealed pick is split out of the shared record and joined back for the GC who keeps it", () => {
  const conflict = base();
  conflict.predator.strategy = "redline";
  conflict.instinct = { round: 2, side: "prey", guess: "redline", penalty: 2 };
  const { shared, secret } = splitConflict(conflict, { userId: "gm1", newToken });
  const wire = JSON.stringify(shared);
  assert.ok(!wire.includes("redline"), "no pick or guess is in what every client receives");
  assert.equal(shared.predator.strategy, null);
  assert.equal(shared.instinct, null);
  assert.deepEqual(shared.sealed, {
    by: "gm1",
    token: secret.token,
    round: 2,
    predator: true,
    prey: false,
    instinct: true
  });
  assert.deepEqual(joinConflict(shared, secret), conflict, "the keeping GC reads the conflict whole");
  assert.equal(JSON.stringify(joinConflict(shared, secret)), JSON.stringify(conflict), "in the same key order");
  // Another GC, or a stale copy, reads it with nothing chosen and without the bookkeeping mark.
  const blind = joinConflict(shared, null);
  assert.equal(blind.predator.strategy, null);
  assert.equal("sealed" in blind, false);
  assert.equal(joinConflict(shared, { ...secret, token: "other" }).predator.strategy, null);
  assert.equal(joinConflict(shared, { ...secret, round: 1 }).predator.strategy, null);
  assert.equal(holdsSecret(shared, secret), true);
  assert.equal(holdsSecret(shared, null), false);
  assert.equal(holdsSecret(base(), null), true, "nothing hidden, nothing to hold");
});

test("the token is kept while the picks are unchanged, and nothing is held back once revealed", () => {
  const conflict = base();
  conflict.prey.strategy = "vanish";
  const first = splitConflict(conflict, { userId: "gm1", newToken });
  const again = splitConflict(joinConflict(first.shared, first.secret), {
    userId: "gm1",
    held: first.secret,
    newToken
  });
  assert.equal(again.secret.token, first.secret.token);
  const changed = splitConflict(
    { ...conflict, predator: { ...conflict.predator, strategy: "redline" } },
    { userId: "gm1", held: first.secret, newToken }
  );
  assert.notEqual(changed.secret.token, first.secret.token);
  // Both chosen: the round reveals them, so the record is whole again and the browser keeps nothing.
  const revealed = base({ step: "check" });
  revealed.predator.strategy = "redline";
  revealed.prey.strategy = "vanish";
  const open = splitConflict({ ...revealed, sealed: first.shared.sealed }, { userId: "gm1", newToken });
  assert.equal(open.secret, null);
  assert.equal(open.shared.predator.strategy, "redline");
  assert.equal("sealed" in open.shared, false);
  assert.equal(conflictSealed(revealed), false);
  assert.equal(conflictSealed(base({ winner: "prey" })), false, "an ended conflict hides nothing");
  // An instinct guess from an earlier round is no longer a secret.
  const old = splitConflict(base({ instinct: { round: 1, side: "prey", guess: "redline", penalty: 1 } }), {
    userId: "gm1",
    newToken
  });
  assert.equal(old.secret, null);
  assert.equal(old.shared.instinct.guess, "redline");
});

test("a save by a GC who could not read another GC's picks leaves their mark in place", () => {
  const conflict = base();
  conflict.predator.strategy = "redline";
  const kept = splitConflict(conflict, { userId: "gm1", newToken });
  const blind = joinConflict(kept.shared, null);
  const saved = splitConflict({ ...blind, lead: 6 }, { userId: "gm2", foreign: kept.shared.sealed, newToken });
  assert.equal(saved.secret, null);
  assert.deepEqual(saved.shared.sealed, kept.shared.sealed);
  assert.equal(saved.shared.lead, 6);
  assert.deepEqual(joinConflict(saved.shared, kept.secret).predator.strategy, "redline", "gm1 still reads its pick");
  // Choosing there starts the round's picks again under the new keeper.
  const taken = splitConflict(
    { ...blind, prey: { ...blind.prey, strategy: "vanish" } },
    { userId: "gm2", foreign: kept.shared.sealed, newToken }
  );
  assert.equal(taken.shared.sealed.by, "gm2");
  assert.deepEqual([taken.shared.sealed.predator, taken.shared.sealed.prey], [false, true]);
  // A mark from an earlier round is not carried on.
  const later = splitConflict({ ...blind, round: 3 }, { userId: "gm2", foreign: kept.shared.sealed, newToken });
  assert.equal("sealed" in later.shared, false);
});

test("the player-readable record carries only the whitelisted fields", () => {
  const conflict = base();
  conflict.predator.strategy = "redline";
  const { shared } = splitConflict(conflict, { userId: "gm1", newToken });
  const view = publicConflict(shared);
  assert.deepEqual(Object.keys(view).sort(), [
    "lead",
    "name",
    "predator",
    "predatorStrategySubmitted",
    "prey",
    "preyStrategySubmitted",
    "round",
    "step",
    "type",
    "winner"
  ]);
  assert.deepEqual(view.predator, { name: "Hunter", actorUuid: "Actor.p" });
  assert.deepEqual([view.predatorStrategySubmitted, view.preyStrategySubmitted], [true, false]);
  assert.ok(!/redline|ratings|feats|Speed|Hold Out|token/.test(JSON.stringify(view)));
  // A chase names its vehicles or runners on the chase record.
  const chase = publicConflict(base({ chase: { predator: "Actor.car", prey: "Actor.bike", room: "close" } }));
  assert.equal(chase.prey.actorUuid, "Actor.bike");
  assert.equal(chase.predator.actorUuid, "Actor.p", "a side's own link comes first");
  // A world saved before picks were kept apart still reads as chosen, never as the pick.
  const legacy = publicConflict(base({ prey: { name: "Runner", strategy: "vanish" } }));
  assert.equal(legacy.preyStrategySubmitted, true);
  assert.ok(!JSON.stringify(legacy).includes("vanish"));
  assert.deepEqual(publicConflict().predator, { name: "", actorUuid: null });
});

test("the store keeps picks in the GC's browser and out of the world setting", async () => {
  const before = { game: globalThis.game, foundry: globalThis.foundry, Hooks: globalThis.Hooks };
  const world = new Map(),
    browser = new Map();
  const queries = [];
  const gm1 = { id: "gm1", isGM: true, active: true },
    gm2 = { id: "gm2", isGM: true, active: true };
  const settingsFor = store => ({
    get: (_scope, key) => structuredClone((key === "conflictSecrets" ? store : world).get(key) ?? {}),
    set: async (_scope, key, value) => void (key === "conflictSecrets" ? store : world).set(key, structuredClone(value))
  });
  try {
    globalThis.foundry = { utils: { randomID: newToken } };
    globalThis.Hooks = undefined;
    const users = { get: id => [gm1, gm2].find(user => user.id === id), activeGM: gm1 };
    globalThis.game = { user: gm1, users, settings: settingsFor(browser) };
    const state = await import("../module/apps/gc/state.mjs");
    const conflict = base();
    await state.saveConflict("c1", conflict);
    await state.saveConflict("c1", { ...conflict, predator: { ...conflict.predator, strategy: "redline" } });
    assert.ok(!JSON.stringify([...world]).includes("redline"), "the world setting never holds the pick");
    assert.equal(browser.get("conflictSecrets")[""].c1.predator, "redline");
    assert.equal(state.getConflicts().c1.predator.strategy, "redline");
    assert.equal(state.publicConflicts().c1.predatorStrategySubmitted, true);
    assert.equal(state.conflictPicksUnread("c1"), false);
    // A second GC reads it blind until the keeper answers, on a query sent to that GC alone.
    const other = new Map();
    gm1.query = async (name, data) => {
      queries.push([name, data]);
      globalThis.game = { user: gm1, users, settings: settingsFor(browser) };
      const answer = state.answerSecretsQuery(data, { user: gm2 });
      globalThis.game = { user: gm2, users, settings: settingsFor(other) };
      return answer;
    };
    globalThis.game = { user: gm2, users, settings: settingsFor(other) };
    assert.equal(state.getConflicts().c1.predator.strategy, null);
    assert.equal(state.conflictPicksUnread("c1"), true);
    assert.equal(await state.syncConflictSecrets("c1"), true);
    assert.deepEqual(queries, [[state.SECRETS_QUERY, { id: "c1" }]]);
    assert.equal(state.getConflicts().c1.predator.strategy, "redline");
    assert.equal(state.conflictPicksUnread("c1"), false);
    // A player is told nothing, whoever asks.
    assert.equal(state.answerSecretsQuery({ id: "c1" }, { user: { id: "p1", isGM: false } }), null);
    globalThis.game = { user: { id: "p1", isGM: false }, users, settings: settingsFor(browser) };
    assert.equal(state.answerSecretsQuery({ id: "c1" }, { user: gm2 }), null, "a player's client answers nothing");
    assert.equal(state.getConflicts().c1.predator.strategy, null, "and reads no pick even from a shared browser");
    assert.equal(await state.syncConflictSecrets(), false);
    // The second pick reveals both: the record is whole, and the browser is emptied.
    globalThis.game = { user: gm1, users, settings: settingsFor(browser) };
    const whole = state.getConflicts().c1;
    await state.saveConflict("c1", { ...whole, step: "check", prey: { ...whole.prey, strategy: "vanish" } });
    assert.equal(world.get("conflicts").c1.predator.strategy, "redline");
    assert.deepEqual(browser.get("conflictSecrets"), {});
    // A shared save that fails loses nothing: the picks it would have replaced or revealed are still read.
    await state.saveConflict("c2", { ...base(), predator: { ...base().predator, strategy: "redline" } });
    const good = settingsFor(browser),
      failing = {
        ...good,
        set: async (scope, key, value) => {
          if (key === "conflicts") throw new Error("offline");
          return good.set(scope, key, value);
        }
      };
    globalThis.game = { user: gm1, users, settings: failing };
    const sealedC2 = state.getConflicts().c2;
    await assert.rejects(
      state.saveConflict("c2", { ...sealedC2, step: "check", prey: { ...sealedC2.prey, strategy: "vanish" } }),
      /offline/
    );
    assert.equal(state.getConflicts().c2.predator.strategy, "redline", "a failed reveal keeps the first pick");
    await assert.rejects(
      state.saveConflict("c2", { ...sealedC2, predator: { ...sealedC2.predator, strategy: "ram" } }),
      /offline/
    );
    assert.equal(state.getConflicts().c2.predator.strategy, "redline", "a failed change keeps the earlier pick");
    globalThis.game = { user: gm1, users, settings: good };
    await state.saveConflict("c2", { ...sealedC2, predator: { ...sealedC2.predator, strategy: "ram" } });
    assert.equal(state.getConflicts().c2.predator.strategy, "ram");
    assert.equal(
      "prior" in browser.get("conflictSecrets")[""].c2,
      false,
      "nothing older is kept once the save is through"
    );
    // An answer from another GC that arrives late does not undo a pick recorded here meanwhile.
    const late = new Map();
    globalThis.game = { user: gm2, users, settings: settingsFor(late) };
    await state.saveConflict("c3", base());
    let release;
    gm1.query = () => new Promise(resolve => (release = resolve));
    const reading = state.syncConflictSecrets("c2");
    await Promise.resolve();
    await state.saveConflict("c3", { ...base(), prey: { ...base().prey, strategy: "vanish" } });
    release(structuredClone(browser.get("conflictSecrets")[""].c2));
    assert.equal(await reading, true);
    assert.equal(state.getConflicts().c3.prey.strategy, "vanish", "the pick made while asking is kept");
    assert.equal(state.getConflicts().c2.predator.strategy, "ram", "and the answer is kept beside it");
    await state.saveConflicts({ c2: null, c3: null });
    globalThis.game = { user: gm1, users, settings: settingsFor(browser) };
    await game.settings.set("spycraft2", "conflictSecrets", {});
    // A world saved before picks were kept apart is cleaned by the lead GC.
    world.set("conflicts", { old: { ...base(), prey: { name: "Runner", strategy: "vanish" } } });
    assert.equal(await state.syncConflictSecrets(), true);
    assert.equal(world.get("conflicts").old.prey.strategy, null);
    assert.equal(state.getConflicts().old.prey.strategy, "vanish");
    await state.saveConflict("old", null);
    assert.deepEqual(world.get("conflicts"), {});
  } finally {
    Object.assign(globalThis, before);
  }
});

test("picks are filed per world: saving in one world leaves another world's picks in the same browser alone", async () => {
  const before = { game: globalThis.game, foundry: globalThis.foundry, Hooks: globalThis.Hooks };
  const browser = new Map(),
    worlds = { a: new Map(), b: new Map() };
  const gm = { id: "gm1", isGM: true, active: true },
    users = { get: () => gm, activeGM: gm };
  const enter = id => {
    const store = key => (key === "conflictSecrets" ? browser : worlds[id]);
    globalThis.game = {
      user: gm,
      users,
      world: { id },
      settings: {
        get: (_scope, key) => structuredClone(store(key).get(key) ?? {}),
        set: async (_scope, key, value) => void store(key).set(key, structuredClone(value))
      }
    };
  };
  try {
    globalThis.foundry = { utils: { randomID: newToken } };
    globalThis.Hooks = undefined;
    const state = await import("../module/apps/gc/state.mjs");
    enter("a");
    await state.saveConflict("c1", { ...base(), predator: { ...base().predator, strategy: "redline" } });
    enter("b");
    assert.equal(state.getConflicts().c1, undefined);
    await state.saveConflict("c1", base());
    await state.saveConflict("c1", { ...base(), prey: { ...base().prey, strategy: "vanish" } });
    assert.deepEqual(Object.keys(browser.get("conflictSecrets")).sort(), ["a", "b"]);
    await state.saveConflict("c1", null);
    assert.deepEqual(Object.keys(browser.get("conflictSecrets")), ["a"]);
    enter("a");
    assert.equal(state.getConflicts().c1.predator.strategy, "redline", "the first world still reads its pick");
    assert.equal(state.conflictPicksUnread("c1"), false);
  } finally {
    Object.assign(globalThis, before);
  }
});

test("the Play strip shows an owned agent's running conflict, its state, and the seduction guardrail", async () => {
  const before = { game: globalThis.game, fromUuidSync: globalThis.fromUuidSync };
  try {
    globalThis.game = { user: { id: "p1", isGM: false }, settings: { get: () => ({}) } };
    globalThis.fromUuidSync = uuid =>
      uuid === "Actor.car" ? { type: "vehicle", system: { driver: "Actor.a" } } : { type: "agent", system: {} };
    const { conflictStrips } = await import("../module/apps/conflict-strip.mjs");
    const agent = { uuid: "Actor.a", type: "agent", isOwner: true };
    const view = (extra = {}) =>
      publicConflict({ ...base(), prey: { name: "Runner", actorUuid: "Actor.a", strategy: null }, ...extra });
    const user = { id: "p1", isGM: false };
    const [pending] = conflictStrips(agent, { user, conflicts: { c1: view() }, promptOpen: false });
    assert.match(pending.heading, /Rooftop pursuit · Chase · round 2 · Lead 5 · you are the Prey/);
    assert.match(pending.status, /^Pending: choose your Strategy/);
    assert.deepEqual([pending.canAsk, pending.sent, pending.safety], [true, false, ""]);
    assert.match(pending.cue, /Predator wins at Lead 0, Prey at Lead 10/);
    // The prompt is on screen: no second one is asked for.
    const [open] = conflictStrips(agent, { user, conflicts: { c1: view() }, promptOpen: true });
    assert.deepEqual([open.canAsk, open.promptOpen], [false, true]);
    // Sent: said with a mark and words, and the button is gone.
    const sentView = { ...view(), preyStrategySubmitted: true };
    // Two conflicts, one prompt open: only that conflict reads as open; the other keeps its way back.
    const two = conflictStrips(agent, { user, conflicts: { c1: view(), c2: view() }, promptOpen: id => id === "c2" });
    assert.deepEqual(
      two.map(strip => [strip.id, strip.side, strip.promptOpen, strip.canAsk]),
      [
        ["c1", "prey", false, true],
        ["c2", "prey", true, false]
      ]
    );
    // One player with a character on each side: the other side's open prompt leaves this side its own way back.
    const both = { c1: view({ predator: { name: "Hunter", actorUuid: "Actor.b" } }) },
      predatorOpen = (id, side) => side === "predator";
    const hunter = { uuid: "Actor.b", type: "agent", isOwner: true };
    assert.deepEqual(
      [agent, hunter].map(own => {
        const [strip] = conflictStrips(own, { user, conflicts: both, promptOpen: predatorOpen });
        return [strip.side, strip.promptOpen, strip.canAsk];
      }),
      [
        ["prey", false, true],
        ["predator", true, false]
      ]
    );
    const { answerStrategyQuery, strategyPromptOpen } = await import("../module/apps/conflict-choice.mjs");
    assert.deepEqual([strategyPromptOpen(), strategyPromptOpen("c2")], [false, false]);
    assert.equal(typeof answerStrategyQuery, "function");
    const [sent] = conflictStrips(agent, { user, conflicts: { c1: sentView }, promptOpen: false });
    assert.match(sent.status, /^✓ Strategy sent/);
    assert.equal(sent.canAsk, false);
    // Revealed, a GC looking on, a vehicle the agent drives, and the seduction line.
    const [revealed] = conflictStrips(agent, { user, conflicts: { c1: view({ step: "check" }) } });
    assert.match(revealed.status, /Strategies revealed/);
    assert.equal(conflictStrips(agent, { user: { isGM: true }, conflicts: { c1: view() } })[0].canAsk, false);
    const driving = publicConflict({ ...base(), predator: { name: "Car", actorUuid: "Actor.car" } });
    assert.match(conflictStrips(agent, { user, conflicts: { c2: driving } })[0].heading, /you are the Predator/);
    const [seduction] = conflictStrips(agent, { user, conflicts: { c3: view({ type: "seduction" }) } });
    assert.match(seduction.safety, /Consenting adults only; dice never decide consent/);
    // Hidden: an ended conflict, one the agent is not in, a sheet the user does not own, an NPC.
    assert.deepEqual(conflictStrips(agent, { user, conflicts: { c1: view({ winner: "prey" }) } }), []);
    assert.deepEqual(conflictStrips({ ...agent, uuid: "Actor.z" }, { user, conflicts: { c1: view() } }), []);
    assert.deepEqual(conflictStrips({ ...agent, isOwner: false }, { user, conflicts: { c1: view() } }), []);
    assert.deepEqual(conflictStrips({ ...agent, type: "npc" }, { user, conflicts: { c1: view() } }), []);
  } finally {
    Object.assign(globalThis, before);
  }
});

test("Roll Initiative rolls for the sheet's own combatant, joins when allowed, and otherwise narrates", async () => {
  const before = {
    game: globalThis.game,
    Roll: globalThis.Roll,
    ChatMessage: globalThis.ChatMessage,
    Combatant: globalThis.Combatant,
    foundry: globalThis.foundry
  };
  const posted = [];
  try {
    globalThis.foundry = { utils: { escapeHTML } };
    globalThis.Roll = class {
      async evaluate() {
        return this;
      }
      async toMessage(data) {
        posted.push(data.flavor);
      }
    };
    globalThis.ChatMessage = { getSpeaker: () => ({}) };
    let mayCreate = true;
    globalThis.Combatant = {
      implementation: class {
        canUserModify() {
          return mayCreate;
        }
      }
    };
    globalThis.game = { user: { id: "p1" } };
    const { initiativeCombatants, rollSheetInitiative } = await import("../module/apps/sheet-initiative.mjs");
    const agent = { uuid: "Actor.a", id: "a", name: "Agent", system: { initiative: { total: 3 } } };
    const copy = { uuid: "Scene.s1.Token.t9.Actor.a" };
    const rolled = [],
      created = [];
    const combat = rows => ({
      scene: { id: "s1" },
      combatants: rows,
      rollInitiative: async ids => rolled.push(ids),
      createEmbeddedDocuments: async (_type, data) => {
        created.push(...data);
        return data.map(entry => ({ id: `new-${entry.tokenId}` }));
      }
    });
    // One combatant: rolled for it alone, never for every token of the actor.
    const mine = { id: "c1", actor: agent, tokenId: "t1", name: "Agent" };
    const fight = combat([mine, { id: "c2", actor: copy, tokenId: "t9", name: "Copy" }]);
    await rollSheetInitiative(agent, { combat: fight });
    assert.deepEqual(rolled.pop(), ["c1"]);
    assert.deepEqual(
      initiativeCombatants(copy, fight, { id: "t9", actorLink: false }).map(entry => entry.id),
      ["c2"],
      "an unlinked token's sheet takes its own combatant"
    );
    // Two tokens of the same linked actor: the player says which.
    const twin = { id: "c3", actor: agent, tokenId: "t2", name: "Agent 2" };
    await rollSheetInitiative(agent, { combat: combat([mine, twin]), choose: async (_actor, rows) => rows[1] });
    assert.deepEqual(rolled.pop(), ["c3"]);
    assert.equal(await rollSheetInitiative(agent, { combat: combat([mine, twin]), choose: async () => null }), null);
    // Not in the fight: joins with the one token on its scene when this user may add a combatant.
    const token = { id: "t1", actorId: "a", parent: { id: "s1" } };
    const here = { ...agent, getActiveTokens: () => [token] };
    await rollSheetInitiative(here, { combat: combat([]) });
    assert.deepEqual(created.pop(), { actorId: "a", tokenId: "t1", sceneId: "s1" });
    assert.deepEqual(rolled.pop(), ["new-t1"]);
    // An unlinked copy on the scene is never joined from the world actor's sheet, however often it is pressed.
    const loose = { id: "t9", actorId: "a", actorLink: false, parent: { id: "s1" } };
    const made = created.length;
    await rollSheetInitiative({ ...agent, getActiveTokens: () => [loose] }, { combat: combat([]) });
    assert.equal(created.length, made, "no combatant is added for the copy");
    assert.match(posted.pop(), /turn order is unchanged/);
    // Not allowed to join, on another scene, or no fight at all: a roll in chat, and the tracker is untouched.
    mayCreate = false;
    await rollSheetInitiative(here, { combat: combat([]) });
    assert.match(posted.pop(), /ask the GC to add this character/);
    await rollSheetInitiative({ ...agent, getActiveTokens: () => [] }, { combat: combat([]) });
    assert.match(posted.pop(), /turn order is unchanged/);
    await rollSheetInitiative(agent, { combat: null });
    assert.match(posted.pop(), /No fight is tracked/);
    assert.deepEqual([rolled.length, created.length], [0, 0]);
  } finally {
    Object.assign(globalThis, before);
  }
});
