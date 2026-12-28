import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const notices = { info: [], warn: [], error: [] };
const messages = new Map();
let msgCounter = 0;

function installGlobals() {
  notices.info.length = 0;
  notices.warn.length = 0;
  notices.error.length = 0;
  messages.clear();
  msgCounter = 0;
  globalThis.ui = {
    notifications: {
      info: msg => notices.info.push(msg),
      warn: msg => notices.warn.push(msg),
      error: msg => notices.error.push(msg)
    }
  };
  globalThis.foundry = {
    utils: {
      escapeHTML,
      hasProperty: (obj, path) =>
        path.split(".").reduce((cur, k) => (cur && k in cur ? cur[k] : undefined), obj) !== undefined,
      randomID: () => `id-${++msgCounter}`
    }
  };
  globalThis.Hooks = {
    on: () => {},
    once: () => {}
  };
  globalThis.ChatMessage = {
    getWhisperRecipients: () => [{ id: "gm1" }],
    getSpeaker: () => ({ alias: "Test" }),
    create: async data => {
      const id = `msg-${++msgCounter}`;
      const msg = {
        id,
        uuid: `ChatMessage.${id}`,
        author: globalThis.game.user,
        isAuthor: true,
        flags: structuredClone(data.flags ?? {}),
        content: data.content ?? "",
        async update(patch) {
          applyDotPatch(this, patch);
          return this;
        }
      };
      messages.set(id, msg);
      return msg;
    }
  };
}

function applyDotPatch(target, patch) {
  for (const [rawKey, value] of Object.entries(patch ?? {})) {
    const replace = rawKey.startsWith("==");
    const key = replace ? rawKey.slice(2) : rawKey;
    const parts = key.split(".");
    let cur = target;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      if (!cur[part] || typeof cur[part] !== "object") cur[part] = {};
      cur = cur[part];
    }
    const last = parts.at(-1);
    if (last.startsWith("-=")) {
      delete cur[last.slice(2)];
    } else {
      cur[last] = structuredClone(value);
    }
  }
}

function makeActor(id, { isOwner = true, flags = {} } = {}) {
  const actor = {
    id,
    uuid: `Actor.${id}`,
    name: `Agent ${id}`,
    type: "agent",
    isOwner,
    hasPlayerOwner: true,
    statuses: new Set(),
    effects: new Map(),
    system: { abilities: { int: { mod: 1 } }, initiative: { total: 4 } },
    flags: { spycraft2: structuredClone(flags) },
    testUserPermission: () => isOwner,
    getFlag: (scope, key) => actor.flags?.[scope]?.[key],
    async setFlag(scope, key, value) {
      actor.flags[scope] ??= {};
      actor.flags[scope][key] = structuredClone(value);
      return actor;
    },
    async update(patch) {
      applyDotPatch(actor, patch);
      return actor;
    },
    toObject() {
      return { system: structuredClone(actor.system), flags: structuredClone(actor.flags) };
    }
  };
  return actor;
}

function makeCombatant(id, actor, { initiative = 18, isOwner = true, flags = {}, isDefeated = false } = {}) {
  const combatant = {
    id,
    uuid: `Combatant.${id}`,
    name: actor.name,
    actor,
    actorId: actor.id,
    initiative,
    isOwner,
    isDefeated,
    defeated: isDefeated,
    hasPlayerOwner: true,
    flags: { spycraft2: structuredClone(flags) },
    testUserPermission: () => isOwner,
    async update(patch) {
      applyDotPatch(combatant, patch);
      return combatant;
    }
  };
  return combatant;
}

function makeCombat(combatants, { id = "fight-1", started = true, round = 2, turn = 0 } = {}) {
  const map = new Map(combatants.map(c => [c.id, c]));
  const list = [...combatants];
  list.get = key => map.get(key) ?? null;
  const combat = {
    id,
    uuid: `Combat.${id}`,
    started,
    round,
    turn,
    combatants: list,
    turns: combatants,
    get combatant() {
      return this.turns[this.turn] ?? null;
    },
    setupTurns() {},
    async update(patch) {
      applyDotPatch(combat, patch);
      return combat;
    }
  };
  for (const c of combatants) {
    c.parent = combat;
    c.actor.participatingCombat = combat;
  }
  const combats = [combat];
  combats.get = key => (key === combat.id ? combat : null);
  const actors = new Map(combatants.map(c => [c.actor.uuid, c.actor]));
  globalThis.fromUuid = async uuid => actors.get(uuid) ?? null;
  globalThis.fromUuidSync = uuid => actors.get(uuid) ?? null;
  globalThis.game = {
    ready: true,
    user: { id: "gm1", isGM: true },
    users: new Map([["gm1", { id: "gm1", isGM: true, active: true }]]),
    settings: { get: (_, key) => (key === "audioCues" ? false : true), register: () => {} },
    combat,
    combats,
    messages,
    spycraft2: {
      resourceLocks: {
        calls: 0,
        async run(lockedActors, work) {
          this.calls++;
          return work();
        }
      }
    }
  };
  return combat;
}

installGlobals();
const combatMod = await import("../module/apps/gc/combat.mjs");
const { combatStamp } = await import("../module/apps/turn-guard.mjs");
const { applyUndo } = await import("../module/apps/undo.mjs");
const { createAimState, createBraceState } = await import("../module/rules/combat-actions.mjs");
const audioMod = await import("../module/apps/audio-cues.mjs");
const turnCueMod = await import("../module/apps/turn-cue.mjs");
const targetMod = await import("../module/apps/target-response.mjs");

test("clicking pip index 1 with zero spent marks both pips spent, and clicking it again refunds pip 1", async () => {
  installGlobals();
  const actor = makeActor("a1");
  const c1 = makeCombatant("c1", actor, { initiative: 18 });
  const fight = makeCombat([c1]);

  // Click pip index 1 with 0 spent -> marks 2 half actions spent so pip 1 becomes pressed.
  const spent = await combatMod.toggleTrackerPip(c1, 1, combatStamp(actor, c1));
  assert.equal(spent.used, 2);
  let model = combatMod.trackerRowModel(c1, fight);
  assert.equal(model.pips[0].spent, true);
  assert.equal(model.pips[1].spent, true);

  // Click pip index 1 again -> refunds pip 1 so pip 1 becomes unpressed and pip 0 stays spent.
  const refunded = await combatMod.toggleTrackerPip(c1, 1, combatStamp(actor, c1));
  assert.equal(refunded.used, 1);
  model = combatMod.trackerRowModel(c1, fight);
  assert.equal(model.pips[0].spent, true);
  assert.equal(model.pips[1].spent, false);
});

test("toggleTrackerPip runs through queueResources, enforces permissions and stale-turn guards", async () => {
  installGlobals();
  const actor = makeActor("a1");
  const c1 = makeCombatant("c1", actor, { initiative: 18 });
  const other = makeCombatant("c2", makeActor("a2"), { initiative: 14 });
  const fight = makeCombat([c1, other]);

  const stamp = combatStamp(actor, c1);
  const spent = await combatMod.toggleTrackerPip(c1, 0, stamp);
  assert.equal(spent.used, 1);
  assert.equal(game.spycraft2.resourceLocks.calls, 1);
  assert.equal(messages.size, 1, "posts a GC Undo note");

  // Stale stamp (turn moved on) refuses and makes no write.
  fight.turn = 1;
  const staleRes = await combatMod.toggleTrackerPip(c1, 0, stamp);
  assert.equal(staleRes, false);
  assert.equal(c1.flags.spycraft2.actions.used, 1);
  assert.ok(notices.warn.some(w => /turn moved on/i.test(w)));

  // Non-owner is refused.
  fight.turn = 0;
  c1.isOwner = false;
  const unownedRes = await combatMod.toggleTrackerPip(c1, 1, combatStamp(actor, c1));
  assert.equal(unownedRes, false);
  assert.equal(c1.flags.spycraft2.actions.used, 1);
  assert.ok(notices.warn.some(w => /permission/i.test(w)));
});

test("refunding a pip preserves other actions' Aim, Brace, reservations and readiedTriggered receipts", async () => {
  installGlobals();
  const actor = makeActor("a1");
  const aim = createAimState({
    combatId: "fight-1",
    round: 2,
    actionCost: "half",
    actionReceipt: { combatantUuid: "Combatant.c1", firstPip: 1, cost: 1, round: 2, receiptId: "res-aim" }
  });
  const brace = createBraceState({
    combatId: "fight-1",
    round: 2,
    actionCost: "half",
    actionReceipt: { combatantUuid: "Combatant.c1", firstPip: 1, cost: 1, round: 2, receiptId: "res-brace" }
  });
  actor.flags.spycraft2.aim = aim;
  actor.flags.spycraft2.brace = brace;

  const readyReceipt = { round: 2, turn: 0, used: true, lapsed: false, hudAttackId: "hud-atk-9" };
  const c1 = makeCombatant("c1", actor, {
    initiative: 18,
    flags: {
      actions: {
        round: 2,
        used: 2,
        sources: ["Attack", "Aim"],
        reservations: ["res-atk", "res-aim"]
      },
      readiedTriggered: structuredClone(readyReceipt)
    }
  });
  makeCombat([c1]);

  // Refund pip 0 (the Attack). Pip 1 (Aim + Brace) must shift to firstPip 0 and keep its reservation.
  const after = await combatMod.toggleTrackerPip(c1, 0, combatStamp(actor, c1));
  assert.equal(after.used, 1);
  assert.deepEqual(after.sources, ["Aim"]);
  assert.deepEqual(after.reservations, ["res-aim"]);
  assert.equal(actor.flags.spycraft2.aim.actionReceipt.firstPip, 0);
  assert.equal(actor.flags.spycraft2.aim.actionReceipt.receiptId, "res-aim");
  assert.equal(actor.flags.spycraft2.brace.actionReceipt.firstPip, 0);
  assert.deepEqual(c1.flags.spycraft2.readiedTriggered, readyReceipt);
});

test("GC Undo restores a pip refund when unchanged, and never overwrites a later edit or re-applies stale Aim", async () => {
  installGlobals();
  const actor = makeActor("a1");
  const aim = createAimState({
    combatId: "fight-1",
    round: 2,
    actionCost: "half",
    actionReceipt: { combatantUuid: "Combatant.c1", firstPip: 0, cost: 1, round: 2, receiptId: "res-aim" }
  });
  actor.flags.spycraft2.aim = aim;
  const c1 = makeCombatant("c1", actor, {
    initiative: 18,
    flags: {
      actions: { round: 2, used: 1, sources: ["Aim"], reservations: ["res-aim"] }
    }
  });
  makeCombat([c1]);

  // Refund pip 0 -> clears Aim and sets used to 0.
  await combatMod.toggleTrackerPip(c1, 0, combatStamp(actor, c1));
  assert.equal(c1.flags.spycraft2.actions.used, 0);
  assert.equal(actor.flags.spycraft2.aim, null);
  const undoNote = [...messages.values()].at(-1);
  assert.ok(undoNote?.flags?.spycraft2?.undo);

  // Now a LATER edit spends pip 0 on an Attack.
  await c1.update({
    "flags.spycraft2.actions": { round: 2, used: 1, sources: ["Attack"], reservations: ["res-later-atk"] }
  });

  // Undoing the earlier refund must NOT overwrite the later Attack pip AND must NOT re-apply stale Aim.
  await applyUndo(undoNote);
  assert.deepEqual(c1.flags.spycraft2.actions.sources, ["Attack"]);
  assert.deepEqual(c1.flags.spycraft2.actions.reservations, ["res-later-atk"]);
  assert.equal(actor.flags.spycraft2.aim, null);
  assert.ok(notices.warn.some(w => /changed again in the fight since/i.test(w)));
});

test("trackerRowModel reports disabled reasons for Delay, Ready, Trigger readied and hides controls from non-owners", () => {
  installGlobals();
  const a1 = makeActor("a1");
  const a2 = makeActor("a2");
  const a3 = makeActor("a3", { isOwner: false });
  const c1 = makeCombatant("c1", a1, {
    initiative: 18,
    flags: { actions: { round: 2, used: 1, sources: ["Move"] } }
  });
  const c2 = makeCombatant("c2", a2, {
    initiative: 12,
    flags: { readied: { round: 2, trigger: "guard enters" } }
  });
  const c3 = makeCombatant("c3", a3, { initiative: 10, isOwner: false });
  const fight = makeCombat([c1, c2, c3]);

  const m1 = combatMod.trackerRowModel(c1, fight);
  assert.equal(m1.pips.length, 2);
  assert.equal(m1.pips[0].spent, true);
  assert.equal(m1.pips[1].spent, false);
  assert.equal(m1.delay.disabled, true);
  assert.match(m1.delay.reason, /spent an action/i);
  assert.equal(m1.ready.disabled, true);
  assert.match(m1.ready.reason, /full action/i);

  // A Pressed combatant gets 3 half-action pips on its turn.
  c1.flags.spycraft2.fluid = { round: 2, modifiers: [], delayed: 0, pressed: true };
  const m1Pressed = combatMod.trackerRowModel(c1, fight);
  assert.equal(m1Pressed.pips.length, 3);
  assert.equal(m1Pressed.pips[2].spent, false);
  assert.match(m1Pressed.pips[2].tip, /Half action 3/i);
  c1.flags.spycraft2.fluid = { round: 2, modifiers: [], delayed: 0, pressed: false };

  const m2 = combatMod.trackerRowModel(c2, fight);
  assert.equal(m2.pips.length, 0);
  assert.equal(m2.triggerReadied.disabled, false);
  assert.match(m2.triggerReadied.tip, /guard enters/);

  // Non-owner sees no controls.
  const m3 = combatMod.trackerRowModel(c3, fight);
  assert.equal(m3.pips.length, 0);
  assert.equal(m3.delay, null);
  assert.equal(m3.ready, null);
  assert.equal(m3.triggerReadied, null);

  // Triggered readied action disables ordinary pips, Delay and Ready on the interrupted turn.
  c2.flags.spycraft2.readiedTriggered = { round: 2, turn: 0, used: false, lapsed: false };
  const m1DuringReady = combatMod.trackerRowModel(c1, fight);
  assert.equal(m1DuringReady.pips[0].disabled, true);
  assert.match(m1DuringReady.pips[0].reason, /readied half action/i);
  assert.equal(m1DuringReady.delay.disabled, true);
  assert.match(m1DuringReady.delay.reason, /triggered readied/i);
  assert.equal(m1DuringReady.ready.disabled, true);
  assert.match(m1DuringReady.ready.reason, /triggered readied/i);
});

test("trackerDelay, trackerReady and trackerTriggerReadied refuse stale turns", async () => {
  installGlobals();
  const a1 = makeActor("a1");
  const a2 = makeActor("a2");
  const c1 = makeCombatant("c1", a1, { initiative: 18 });
  const c2 = makeCombatant("c2", a2, { initiative: 12, flags: { readied: { round: 2, trigger: "door opens" } } });
  const fight = makeCombat([c1, c2]);

  const stamp1 = combatStamp(a1, c1);
  const stamp2 = combatStamp(a2, c2);
  fight.turn = 1;

  assert.equal(await combatMod.trackerDelay(c1, stamp1, 1), false);
  assert.equal(await combatMod.trackerReady(c1, stamp1), false);
  assert.equal(await combatMod.trackerTriggerReadied(c2, stamp2), false);
  assert.equal(c1.initiative, 18);
  assert.ok(c2.flags.spycraft2.readied, "readied flag untouched on stale trigger");
});

test("triggerReadied emits only the triggered notice to the owner, never a prior ended notice", async () => {
  installGlobals();
  const a1 = makeActor("a1");
  const a2 = makeActor("a2");
  const c1 = makeCombatant("c1", a1, { initiative: 18 });
  const c2 = makeCombatant("c2", a2, { initiative: 20, flags: { readied: { round: 2, trigger: "guard enters" } } });
  const origUpdate = c2.update.bind(c2);
  c2.update = async patch => {
    const res = await origUpdate(patch);
    // Simulate Foundry's updateCombatant broadcast to a non-GM owner client.
    const prevUser = game.user;
    const expanded = {};
    applyDotPatch(expanded, patch);
    game.user = { id: "player1", isGM: false };
    try {
      turnCueMod.announceInitiativeAction(c2, expanded);
    } finally {
      game.user = prevUser;
    }
    return res;
  };
  makeCombat([c1, c2]);

  const result = await combatMod.triggerReadied(c2);
  assert.ok(result);
  assert.equal(c2.flags.spycraft2.readied, null);
  assert.equal(c2.flags.spycraft2.readiedTriggering, false);
  assert.equal(c2.flags.spycraft2.readiedTriggered.used, false);
  assert.equal(notices.info.length, 1);
  assert.match(notices.info[0], /readied action triggered/i);
  assert.doesNotMatch(notices.info[0], /ended/i);
});

test("triggerReadied always clears readiedTriggering if an intermediate update throws, so later Delay notices still fire", async () => {
  installGlobals();
  const a1 = makeActor("a1");
  const a2 = makeActor("a2");
  const c1 = makeCombatant("c1", a1, { initiative: 18 });
  const c2 = makeCombatant("c2", a2, { initiative: 20, flags: { readied: { round: 2, trigger: "guard enters" } } });
  const origUpdate = c2.update.bind(c2);
  let throwOnTriggered = true;
  c2.update = async patch => {
    if (throwOnTriggered && "flags.spycraft2.readiedTriggered" in patch) {
      throwOnTriggered = false;
      throw new Error("Simulated write failure");
    }
    const res = await origUpdate(patch);
    const prevUser = game.user;
    const expanded = {};
    applyDotPatch(expanded, patch);
    game.user = { id: "player1", isGM: false };
    try {
      turnCueMod.announceInitiativeAction(c2, expanded);
    } finally {
      game.user = prevUser;
    }
    return res;
  };
  makeCombat([c1, c2]);

  await assert.rejects(() => combatMod.triggerReadied(c2), /Simulated write failure/);
  assert.equal(c2.flags.spycraft2.readiedTriggering, false, "finally block cleared readiedTriggering");

  // A subsequent Delay still announces to the owner.
  const before = notices.info.length;
  await combatMod.recordFluidEvent(c2, "delay", { times: 2 });
  assert.equal(notices.info.length, before + 1);
  assert.match(notices.info.at(-1), /delayed to Initiative Count 16/i);

  // A fresh Ready (even if readiedTriggering was previously undefined) still announces "readied:" to the owner.
  const fresh = makeCombatant("c3", makeActor("a3"), { initiative: 19 });
  const beforeReady = notices.info.length;
  const prevUser = game.user;
  game.user = { id: "player1", isGM: false };
  try {
    assert.equal(
      turnCueMod.announceInitiativeAction(fresh, {
        flags: { spycraft2: { actions: { round: 2, used: 2 }, readied: { round: 2, trigger: "vault opens" } } }
      }),
      true
    );
  } finally {
    game.user = prevUser;
  }
  assert.equal(notices.info.length, beforeReady + 1);
  assert.match(notices.info.at(-1), /readied: vault opens/i);
});

test("opt-in audio cues are off by default, capped at 120 ms, and respect prefers-reduced-motion", () => {
  installGlobals();
  const calls = [];
  class FakeAudioContext {
    constructor() {
      this.currentTime = 1.0;
      this.state = "running";
      this.destination = {};
    }
    createOscillator() {
      const osc = {
        type: "",
        frequency: {
          setValueAtTime: () => {},
          linearRampToValueAtTime: () => {}
        },
        connect: () => {},
        start: t => (osc.startedAt = t),
        stop: t => {
          osc.stoppedAt = t;
          calls.push({ start: osc.startedAt, stop: osc.stoppedAt, durationMs: Math.round((t - osc.startedAt) * 1000) });
        }
      };
      return osc;
    }
    createGain() {
      return {
        gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
        connect: () => {}
      };
    }
  }

  // Off by default.
  assert.equal(audioMod.audioCuesAllowed({ readSettingFn: (_, fb) => fb }), false);
  assert.equal(audioMod.playAudioCue("turn", { readSettingFn: (_, fb) => fb, AudioContext: FakeAudioContext }), false);
  assert.equal(calls.length, 0);

  // Enabled, normal motion: plays <= 120 ms for both turn and incomingAttack.
  assert.equal(
    audioMod.playAudioCue("turn", {
      readSettingFn: () => true,
      matchMediaFn: () => ({ matches: false }),
      AudioContext: FakeAudioContext
    }),
    true
  );
  assert.equal(
    audioMod.playAudioCue("incomingAttack", {
      readSettingFn: () => true,
      matchMediaFn: () => ({ matches: false }),
      AudioContext: FakeAudioContext
    }),
    true
  );
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.ok(
      call.durationMs > 0 && call.durationMs <= audioMod.MAX_AUDIO_CUE_MS,
      `duration ${call.durationMs}ms <= 120ms`
    );
  }

  // Suspended AudioContext skips scheduling so cues do not pile up on resume.
  let resumed = 0;
  class SuspendedAudioContext extends FakeAudioContext {
    constructor() {
      super();
      this.state = "suspended";
    }
    resume() {
      resumed++;
      return Promise.resolve();
    }
  }
  const callsBeforeSuspended = calls.length;
  assert.equal(
    audioMod.playAudioCue("turn", {
      readSettingFn: () => true,
      matchMediaFn: () => ({ matches: false }),
      AudioContext: SuspendedAudioContext
    }),
    false
  );
  assert.equal(resumed, 1);
  assert.equal(calls.length, callsBeforeSuspended, "no oscillator scheduled while suspended");

  // Reduced motion mutes audio cues even when enabled.
  assert.equal(
    audioMod.playAudioCue("turn", {
      readSettingFn: () => true,
      matchMediaFn: () => ({ matches: true }),
      AudioContext: FakeAudioContext
    }),
    false
  );
  assert.equal(calls.length, 2);

  // Integration with announceTurn and notifyAttackTarget when opted in.
  const prevAudio = globalThis.AudioContext;
  const prevMatch = globalThis.matchMedia;
  globalThis.AudioContext = FakeAudioContext;
  globalThis.matchMedia = () => ({ matches: false });
  try {
    const actor = makeActor("p1");
    const c1 = makeCombatant("c1", actor);
    const fight = makeCombat([c1]);
    game.user = { id: "player1", isGM: false };
    game.settings.get = (_, key) => key === "audioCues" || key === "turnNotice";
    assert.equal(turnCueMod.announceTurn(fight, { turn: 0 }), true);
    assert.equal(calls.length, 3);

    const attacker = makeActor("npc1", { isOwner: false });
    const prevSync = globalThis.fromUuidSync;
    globalThis.fromUuidSync = uuid => (uuid === actor.uuid ? actor : uuid === attacker.uuid ? attacker : null);
    targetMod.notifyAttackTarget(
      {
        id: "atk1",
        whisper: [],
        blind: false,
        flags: {
          spycraft2: {
            checkKind: "attack",
            actorUuid: attacker.uuid,
            attackContext: { targetActorUuid: actor.uuid }
          }
        }
      },
      game.user
    );
    globalThis.fromUuidSync = prevSync;
    assert.equal(calls.length, 4);
  } finally {
    globalThis.AudioContext = prevAudio;
    globalThis.matchMedia = prevMatch;
  }
});
