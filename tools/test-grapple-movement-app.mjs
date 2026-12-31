import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const messages = new Map();
const actors = new Map();
const scenes = new Map();
const posted = [];
let relayCalls = [];

const makeActor = (uuid, name, statuses = [], extra = {}) => {
  const actor = {
    uuid,
    name,
    isOwner: true,
    statuses: new Set(statuses),
    system: { speed: 30, ...extra },
    testUserPermission: () => true
  };
  actors.set(uuid, actor);
  return actor;
};

const makeToken = (sceneId, id, actor, x, y, { isOwner = true, controlled = false } = {}) => ({
  id,
  uuid: `Scene.${sceneId}.Token.${id}`,
  name: actor.name,
  actor,
  x,
  y,
  width: 1,
  height: 1,
  isOwner,
  object: { controlled }
});

const makeScene = (id, tokens = []) => {
  const scene = {
    id,
    uuid: `Scene.${id}`,
    grid: { type: 1, size: 100, distance: 5, units: "ft", diagonals: 0 },
    dimensions: { sceneX: 0, sceneY: 0, sceneWidth: 2000, sceneHeight: 1400 },
    tokens,
    walls: [],
    async updateEmbeddedDocuments(type, updates) {
      assert.equal(type, "Token");
      for (const u of updates) {
        const t = this.tokens.find(tok => tok.id === u._id);
        if (!t) continue;
        if (u.x !== undefined) Object.assign(t, { x: u.x, y: u.y });
        const moves = ((t.flags ??= {}).spycraft2 ??= {}).grappleMoves ?? {};
        Object.assign(moves, u.flags?.spycraft2?.grappleMoves ?? {});
        for (const k of Object.keys(u)) if (k.startsWith("flags.spycraft2.grappleMoves.-=")) delete moves[k.slice(31)];
        t.flags.spycraft2.grappleMoves = moves;
      }
    }
  };
  scenes.set(scene.uuid, scene);
  return scene;
};

const makeMessage = (id, flags, { isOwner = true, speaker = {} } = {}) => {
  const msg = {
    id,
    uuid: `ChatMessage.${id}`,
    isOwner,
    speaker,
    flags: { spycraft2: structuredClone(flags) },
    async update(patch) {
      for (const [k, v] of Object.entries(patch)) {
        if (k.startsWith("flags.spycraft2.grappleMoved.-=")) {
          const prop = k.slice("flags.spycraft2.grappleMoved.-=".length);
          delete this.flags.spycraft2.grappleMoved?.[prop];
        } else if (k.startsWith("flags.spycraft2.grappleMoved.")) {
          const prop = k.slice("flags.spycraft2.grappleMoved.".length);
          this.flags.spycraft2.grappleMoved ??= {};
          this.flags.spycraft2.grappleMoved[prop] = v;
        }
      }
    }
  };
  messages.set(msg.uuid, msg);
  return msg;
};

globalThis.foundry = {
  utils: { escapeHTML, randomID: () => "id1", deepClone: x => structuredClone(x) }
};
globalThis.CONST = { GRID_DIAGONALS: { EQUIDISTANT: 0, ALTERNATING_1: 2 } };
globalThis.CONFIG = { Canvas: { polygonBackends: {} } };
globalThis.Hooks = { on() {}, once() {}, callAll() {} };
globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.ChatMessage = {
  getSpeaker: ({ actor } = {}) => ({ alias: actor?.name ?? "GC" }),
  create: async data => {
    posted.push(data);
    return data;
  }
};
globalThis.fromUuid = async uuid => messages.get(uuid) ?? actors.get(uuid) ?? scenes.get(uuid) ?? null;
globalThis.game = {
  user: { id: "gm", isGM: true, name: "GC", can: () => true },
  users: {
    get: id => ({ id, name: "Player", isGM: false }),
    activeGM: {
      query: async (_q, payload) => {
        relayCalls.push(payload);
        return { value: true };
      }
    }
  },
  time: { worldTime: 100 },
  settings: { get: () => true },
  i18n: { localize: String }
};
globalThis.canvas = {
  ready: true,
  scene: null,
  tokens: { placeables: [] },
  stage: { on() {}, off() {} },
  interface: {
    grid: { addHighlightLayer() {}, destroyHighlightLayer() {}, highlightPosition() {} }
  }
};

const {
  planGrappleMove,
  undoGrappleMove,
  grappleMovementContributor,
  armGrappleMove,
  disarmGrappleMove,
  grappleMoveOnMap,
  grappleDragIntercept
} = await import("../module/apps/grapple-movement.mjs");
const { handleRelay, askGC } = await import("../module/apps/gc-relay.mjs");

test("ordered benefit eligibility lets Move run before Throw even after Throw cleared Held", async () => {
  const winner = makeActor("Actor.w1", "Skylark");
  // Live loser already lost Held/Pinned because Throw's condition change ran when the card was posted.
  const loser = makeActor("Actor.l1", "Burglar", ["sprawled"]);
  const tW = makeToken("s1", "tw1", winner, 600, 500);
  const tL = makeToken("s1", "tl1", loser, 600, 500);
  const scene = makeScene("s1", [tW, tL]);
  const msg = makeMessage("m1", {
    actorUuid: winner.uuid,
    checkKind: "grappleBenefits",
    grappleBenefits: {
      version: 1,
      winnerUuid: winner.uuid,
      loserUuid: loser.uuid,
      winnerTokenUuid: tW.uuid,
      loserTokenUuid: tL.uuid,
      benefits: ["move", "throw"],
      eligibility: [
        { heldTarget: true, pinnedTarget: false },
        { heldTarget: true, pinnedTarget: false }
      ]
    }
  });
  // Step succeeds using index 0's recorded heldTarget, while Standard Move is refused because pinnedTarget was false.
  const planned = await planGrappleMove({
    messageUuid: msg.uuid,
    key: "benefit-0",
    kind: "step",
    dx: 1,
    dy: 0,
    sceneUuid: scene.uuid
  });
  assert.equal(planned.plan.moves.length, 2);
  await assert.rejects(
    () =>
      planGrappleMove({
        messageUuid: msg.uuid,
        key: "benefit-0",
        kind: "standard",
        dx: 2,
        dy: 0,
        sceneUuid: scene.uuid
      }),
    /pinned/
  );
});

test("a stale Grapple card cannot substitute another linked token for either participant", async () => {
  const agent = makeActor("Actor.stale", "Agent");
  const npc = makeActor("Actor.guard", "Guard");
  const mover = makeToken("stale", "copy", agent, 500, 500, { controlled: true });
  const target = makeToken("stale", "guard", npc, 600, 500);
  const scene = makeScene("stale", [mover, target]);
  const msg = makeMessage("stale", {
    actorUuid: agent.uuid,
    checkKind: "grappleSettle",
    grappleEnter: { version: 1, moverUuid: agent.uuid, targetUuid: npc.uuid }
  });
  const enter = () =>
    planGrappleMove({ messageUuid: msg.uuid, key: "enter", kind: "enter", dx: 0, dy: 0, sceneUuid: scene.uuid });

  // Older cards without recorded tokens can still use the unique copies.
  assert.equal((await enter()).plan.moves[0].uuid, mover.uuid);
  const record = msg.flags.spycraft2.grappleEnter;
  record.moverTokenUuid = "Scene.stale.Token.removed";
  await assert.rejects(enter, /character's token/);
  record.moverTokenUuid = mover.uuid;
  record.targetTokenUuid = mover.uuid;
  await assert.rejects(enter, /opponent's token/);
});

test("multi-token linked actor honors recorded tokenUuid and refuses ambiguous copies", async () => {
  const agent = makeActor("Actor.a2", "Velvet");
  const npc = makeActor("Actor.n2", "Guard");
  const copyFar = makeToken("s2", "far", agent, 100, 100);
  const copyAdj = makeToken("s2", "adj", agent, 500, 500);
  const tNpc = makeToken("s2", "npc", npc, 600, 500);
  const scene = makeScene("s2", [copyFar, copyAdj, tNpc]);

  // With recorded token UUID, the adjacent copy is chosen even though copyFar is first in scene.tokens.
  const msgWithToken = makeMessage("m2", {
    actorUuid: agent.uuid,
    checkKind: "grappleSettle",
    grappleEnter: {
      version: 1,
      moverUuid: agent.uuid,
      targetUuid: npc.uuid,
      moverTokenUuid: copyAdj.uuid,
      targetTokenUuid: tNpc.uuid
    }
  });
  const planned = await planGrappleMove({
    messageUuid: msgWithToken.uuid,
    key: "enter",
    kind: "enter",
    dx: 0,
    dy: 0,
    sceneUuid: scene.uuid
  });
  assert.equal(planned.plan.moves[0].uuid, copyAdj.uuid);

  // Without a recorded token UUID or controlled token, multiple copies refuse instead of silently picking the first.
  const msgAmbiguous = makeMessage("m3", {
    actorUuid: agent.uuid,
    checkKind: "grappleSettle",
    grappleEnter: { version: 1, moverUuid: agent.uuid, targetUuid: npc.uuid }
  });
  await assert.rejects(
    () =>
      planGrappleMove({
        messageUuid: msgAmbiguous.uuid,
        key: "enter",
        kind: "enter",
        dx: 0,
        dy: 0,
        sceneUuid: scene.uuid
      }),
    /Multiple tokens/
  );
});

test("GC card-level Undo restores moved tokens and reopens the card entry", async () => {
  const winner = makeActor("Actor.w3", "Skylark");
  const loser = makeActor("Actor.l3", "Burglar", ["held"]);
  const tW = makeToken("s3", "tw3", winner, 500, 500);
  const tL = makeToken("s3", "tl3", loser, 600, 500);
  const scene = makeScene("s3", [tW, tL]);
  const msg = makeMessage("m4", {
    actorUuid: winner.uuid,
    checkKind: "grappleSettle",
    grappleEnter: {
      version: 1,
      moverUuid: winner.uuid,
      targetUuid: loser.uuid,
      moverTokenUuid: tW.uuid,
      targetTokenUuid: tL.uuid
    }
  });
  // Execute via relay handler as GC.
  const ans = await handleRelay(
    {
      action: "grappleMove",
      userId: "player",
      data: { messageUuid: msg.uuid, key: "enter", kind: "enter", dx: 0, dy: 0, sceneUuid: scene.uuid }
    },
    { user: { id: "player", name: "Player", isGM: false } }
  );
  assert.deepEqual(ans, { value: true });
  assert.deepEqual([tW.x, tW.y], [600, 500]);
  assert.ok(msg.flags.spycraft2.grappleMoved.enter.moves.length === 1);

  // GC sees the Undo button on the card; non-GM does not.
  const gmControls = grappleMovementContributor.chatControls({
    actor: winner,
    message: msg,
    check: msg.flags.spycraft2,
    user: { isGM: true }
  });
  assert.equal(gmControls.length, 1);
  assert.match(gmControls[0].label, /Undo/);
  const playerControls = grappleMovementContributor.chatControls({
    actor: winner,
    message: msg,
    check: msg.flags.spycraft2,
    user: { isGM: false }
  });
  assert.equal(playerControls, null);

  // Running Undo restores the token and reopens the entry.
  const undone = await undoGrappleMove(msg, "enter");
  assert.equal(undone, true);
  assert.deepEqual([tW.x, tW.y], [500, 500]);
  assert.equal(msg.flags.spycraft2.grappleMoved.enter, undefined);
});

test("player moving an owned token from a GC-authored card relays to the GC so the card is marked", async () => {
  relayCalls = [];
  const prevUser = game.user;
  const previous = globalThis.document;
  const classes = {};
  globalThis.document = { documentElement: { classList: { toggle: (name, active) => (classes[name] = active) } } };
  const prevAdd = globalThis.addEventListener;
  const prevRemove = globalThis.removeEventListener;
  const keyListeners = [];
  globalThis.addEventListener = (_ev, fn) => keyListeners.push(fn);
  globalThis.removeEventListener = () => {};
  try {
    game.user = { id: "p1", isGM: false, name: "Player A", can: () => true };
    const actor = makeActor("Actor.p4", "Skylark");
    const t = makeToken("s4", "tp4", actor, 600, 500, { isOwner: true });
    const scene = makeScene("s4", [t]);
    canvas.scene = scene;
    // Card is GC-authored, so message.isOwner is false for the player!
    const msg = makeMessage(
      "m5",
      {
        actorUuid: actor.uuid,
        checkKind: "grappleBenefits",
        grappleBenefits: {
          version: 1,
          winnerUuid: actor.uuid,
          loserUuid: "Actor.other",
          winnerTokenUuid: t.uuid,
          benefits: ["escape"],
          eligibility: [{ heldTarget: false, pinnedTarget: false }]
        }
      },
      { isOwner: false }
    );
    const options = await armGrappleMove(msg, "benefit-0");
    assert.ok(options.length > 0);
    assert.equal(classes["sc2-map-picking"], true);
    // Confirm the selected option via Enter key!
    keyListeners.at(-1)({ key: "Enter", target: null, preventDefault() {}, stopPropagation() {} });
    assert.equal(classes["sc2-map-picking"], false);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(relayCalls.length, 1);
    assert.equal(relayCalls[0].action, "grappleMove");
    assert.equal(relayCalls[0].data.key, "benefit-0");
  } finally {
    disarmGrappleMove();
    globalThis.document = previous;
    game.user = prevUser;
    globalThis.addEventListener = prevAdd;
    globalThis.removeEventListener = prevRemove;
  }
});

test("a card button's movement stays pending until a square is chosen, and says so when cancelled", async () => {
  relayCalls = [];
  const prevUser = game.user;
  const prevAdd = globalThis.addEventListener;
  const prevRemove = globalThis.removeEventListener;
  const keyListeners = [];
  globalThis.addEventListener = (_ev, fn) => keyListeners.push(fn);
  globalThis.removeEventListener = () => {};
  try {
    game.user = { id: "p1", isGM: false, name: "Player A", can: () => true };
    const actor = makeActor("Actor.p6", "Skylark");
    const t = makeToken("s6", "tp6", actor, 600, 500, { isOwner: true });
    canvas.scene = makeScene("s6", [t]);
    const card = (id, isOwner) =>
      makeMessage(
        id,
        {
          actorUuid: actor.uuid,
          checkKind: "grappleBenefits",
          grappleBenefits: {
            version: 1,
            winnerUuid: actor.uuid,
            loserUuid: "Actor.other",
            winnerTokenUuid: t.uuid,
            benefits: ["escape"],
            eligibility: [{ heldTarget: false, pinnedTarget: false }]
          }
        },
        { isOwner }
      );

    // Esc: the button's run ends with a status saying nothing moved.
    let settled = false;
    const cancelled = grappleMoveOnMap(card("m6", false), "benefit-0").then(r => ((settled = true), r));
    await new Promise(r => setTimeout(r, 10));
    assert.equal(settled, false);
    keyListeners.at(-1)({ key: "Escape", target: null, preventDefault() {}, stopPropagation() {} });
    const outcome = await cancelled;
    assert.match(outcome.cardStatus, /Not moved/);
    assert.equal(relayCalls.length, 0);

    // Enter: the run ends only once the movement has been made (here through the GC).
    settled = false;
    const chosen = grappleMoveOnMap(card("m7", false), "benefit-0").then(r => ((settled = true), r));
    await new Promise(r => setTimeout(r, 10));
    assert.equal(settled, false);
    keyListeners.at(-1)({ key: "Enter", target: null, preventDefault() {}, stopPropagation() {} });
    const plan = await chosen;
    assert.equal(plan.kind, "escape");
    assert.equal(relayCalls.length, 1);
  } finally {
    disarmGrappleMove();
    game.user = prevUser;
    globalThis.addEventListener = prevAdd;
    globalThis.removeEventListener = prevRemove;
  }
});

test("while a movement waits for a square, Tab and Enter on a focused button elsewhere keep their usual meaning", async () => {
  relayCalls = [];
  const prevUser = game.user;
  const prevAdd = globalThis.addEventListener;
  const prevRemove = globalThis.removeEventListener;
  const keyListeners = [];
  globalThis.addEventListener = (_ev, fn) => keyListeners.push(fn);
  globalThis.removeEventListener = () => {};
  try {
    game.user = { id: "p1", isGM: false, name: "Player A", can: () => true };
    const actor = makeActor("Actor.p8", "Skylark");
    const t = makeToken("s8", "tp8", actor, 600, 500, { isOwner: true });
    canvas.scene = makeScene("s8", [t]);
    const msg = makeMessage(
      "m8",
      {
        actorUuid: actor.uuid,
        checkKind: "grappleBenefits",
        grappleBenefits: {
          version: 1,
          winnerUuid: actor.uuid,
          loserUuid: "Actor.other",
          winnerTokenUuid: t.uuid,
          benefits: ["escape"],
          eligibility: [{ heldTarget: false, pinnedTarget: false }]
        }
      },
      { isOwner: false }
    );
    assert.ok((await armGrappleMove(msg, "benefit-0")).length > 0);
    // A button in a sheet: its keys are left alone.
    const elsewhere = { tagName: "BUTTON", closest: selector => (selector.startsWith("[data-message-id") ? null : {}) };
    let prevented = 0;
    for (const key of ["Tab", "Enter", " "])
      keyListeners.at(-1)({ key, target: elsewhere, preventDefault: () => prevented++, stopPropagation() {} });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(prevented, 0);
    assert.equal(relayCalls.length, 0);
    // The grapple card's own button keeps focus after the press: Enter there chooses the selected square.
    const onCard = { tagName: "BUTTON", closest: () => ({}) };
    keyListeners.at(-1)({ key: "Enter", target: onCard, preventDefault: () => prevented++, stopPropagation() {} });
    await new Promise(r => setTimeout(r, 20));
    assert.equal(prevented, 1);
    assert.equal(relayCalls.length, 1);
  } finally {
    disarmGrappleMove();
    game.user = prevUser;
    globalThis.addEventListener = prevAdd;
    globalThis.removeEventListener = prevRemove;
  }
});

test("a grapple movement the GC declines posts no chat line and ends the button as not done", async () => {
  relayCalls = [];
  const prevUser = game.user;
  const prevQuery = game.users.activeGM.query;
  const prevAdd = globalThis.addEventListener;
  const prevRemove = globalThis.removeEventListener;
  const keyListeners = [];
  globalThis.addEventListener = (_ev, fn) => keyListeners.push(fn);
  globalThis.removeEventListener = () => {};
  game.users.activeGM.query = async (_q, payload) => {
    relayCalls.push(payload);
    return { error: "The GC declined the request.", state: "declined" };
  };
  try {
    game.user = { id: "p1", isGM: false, name: "Player A", can: () => true };
    const actor = makeActor("Actor.p9", "Skylark");
    const t = makeToken("s9", "tp9", actor, 600, 500, { isOwner: true });
    canvas.scene = makeScene("s9", [t]);
    const msg = makeMessage(
      "m9",
      {
        actorUuid: actor.uuid,
        checkKind: "grappleBenefits",
        grappleBenefits: {
          version: 1,
          winnerUuid: actor.uuid,
          loserUuid: "Actor.other",
          winnerTokenUuid: t.uuid,
          benefits: ["escape"],
          eligibility: [{ heldTarget: false, pinnedTarget: false }]
        }
      },
      { isOwner: false }
    );
    const before = posted.length;
    const pending = grappleMoveOnMap(msg, "benefit-0");
    await new Promise(r => setTimeout(r, 10));
    keyListeners.at(-1)({ key: "Enter", target: null, preventDefault() {}, stopPropagation() {} });
    // The decline is shown as a refusal, so the button's status says "Not done" with the GC's reason.
    assert.equal(await pending, false);
    assert.equal(relayCalls.length, 1);
    assert.equal(posted.length, before);
    assert.equal(msg.flags.spycraft2.grappleMoved?.["benefit-0"], undefined);
  } finally {
    disarmGrappleMove();
    game.users.activeGM.query = prevQuery;
    game.user = prevUser;
    globalThis.addEventListener = prevAdd;
    globalThis.removeEventListener = prevRemove;
  }
});

test("Move brings this grapple's opponent only, and refuses a square the token no longer reaches", async () => {
  const winner = makeActor("Actor.w10", "Skylark");
  const loser = makeActor("Actor.l10", "Burglar", ["held"]);
  const second = makeActor("Actor.l11", "Lookout", ["held"]);
  const bystander = makeActor("Actor.b10", "Clerk");
  const tW = makeToken("s10", "tw10", winner, 500, 500);
  const tL = makeToken("s10", "tl10", loser, 500, 500);
  const t2 = makeToken("s10", "tl11", second, 500, 500);
  const tB = makeToken("s10", "tb10", bystander, 800, 500);
  const scene = makeScene("s10", [tW, tL, t2, tB]);
  const msg = makeMessage("m10", {
    actorUuid: winner.uuid,
    checkKind: "grappleBenefits",
    grappleBenefits: {
      version: 1,
      winnerUuid: winner.uuid,
      loserUuid: loser.uuid,
      winnerTokenUuid: tW.uuid,
      loserTokenUuid: tL.uuid,
      benefits: ["move"],
      eligibility: [{ heldTarget: true, pinnedTarget: false }]
    }
  });
  const request = { messageUuid: msg.uuid, key: "benefit-0", kind: "step", dx: 1, dy: 0, sceneUuid: scene.uuid };
  const planned = await planGrappleMove(request);
  // Another held character in the square may be someone else's opponent (the system keeps no "held by"), so it stays.
  assert.deepEqual(planned.plan.moves.map(m => m.uuid).sort(), [tL.uuid, tW.uuid].sort());
  // The chosen square travels with the request: if the token moved meanwhile, the offset is not rebased.
  await assert.rejects(() => planGrappleMove({ ...request, leadTo: { x: 700, y: 500 } }), /moved after the squares/);
  assert.equal((await planGrappleMove({ ...request, leadTo: { x: 600, y: 500 } })).plan.dx, 1);
});

test("a card entry is applied once even when two requests for it overlap on the GC's client", async () => {
  const prevUser = game.user;
  game.user = { id: "gm", isGM: true, name: "GC", can: () => true };
  try {
    const winner = makeActor("Actor.w12", "Skylark");
    const t = makeToken("s12", "tw12", winner, 600, 500);
    const scene = makeScene("s12", [t]);
    const msg = makeMessage("m12", {
      actorUuid: winner.uuid,
      checkKind: "grappleBenefits",
      grappleBenefits: {
        version: 1,
        winnerUuid: winner.uuid,
        loserUuid: "Actor.other",
        winnerTokenUuid: t.uuid,
        benefits: ["escape"],
        eligibility: [{ heldTarget: false, pinnedTarget: false }]
      }
    });
    const data = { messageUuid: msg.uuid, key: "benefit-0", kind: "escape", dx: 1, dy: 0, sceneUuid: scene.uuid };
    const results = await Promise.allSettled([askGC("grappleMove", data), askGC("grappleMove", { ...data, dx: 2 })]);
    const done = results.filter(r => r.status === "fulfilled").length;
    assert.match(results.find(r => r.status === "rejected")?.reason?.message ?? "", /already been made/);
    assert.equal(done, 1);
    assert.equal(t.x, 700);
  } finally {
    game.user = prevUser;
  }
});

test("a repeat after the tokens moved but the card was never marked marks the card and moves nothing", async () => {
  const winner = makeActor("Actor.w30", "Skylark");
  const t = makeToken("s30", "tw30", winner, 600, 500);
  const scene = makeScene("s30", [t]);
  const msg = makeMessage("m30", {
    actorUuid: winner.uuid,
    checkKind: "grappleBenefits",
    grappleBenefits: {
      version: 1,
      winnerUuid: winner.uuid,
      loserUuid: "Actor.other",
      winnerTokenUuid: t.uuid,
      benefits: ["escape"],
      eligibility: [{ heldTarget: false, pinnedTarget: false }]
    }
  });
  const data = { messageUuid: msg.uuid, key: "benefit-0", kind: "escape", dx: 1, dy: 0, sceneUuid: scene.uuid };
  // The first try stops after the tokens' write: the card's write never lands.
  const update = msg.update;
  msg.update = async () => {
    throw new Error("connection closed");
  };
  await assert.rejects(() => askGC("grappleMove", data));
  msg.update = update;
  assert.equal(t.x, 700);
  assert.equal(msg.flags.spycraft2.grappleMoved, undefined);
  assert.deepEqual(Object.keys(t.flags.spycraft2.grappleMoves), ["m30_benefit-0"]);
  // Another entry moving the same token meanwhile keeps its own record and leaves this one standing.
  await scene.updateEmbeddedDocuments("Token", [
    { _id: t.id, flags: { spycraft2: { grappleMoves: { "other_benefit-0": { kind: "escape", dx: 1, dy: 0 } } } } }
  ]);

  // The repeat moves nothing and marks the card with the first movement. It is settled before any planning: this
  // one names a square the token could never reach from where it now stands.
  await assert.rejects(() => askGC("grappleMove", { ...data, dx: 99 }), /tokens already moved/);
  assert.equal(t.x, 700);
  const mark = msg.flags.spycraft2.grappleMoved["benefit-0"];
  assert.deepEqual(mark.moves, [{ uuid: t.uuid, name: "Skylark", from: { x: 600, y: 500 }, to: { x: 700, y: 500 } }]);
  assert.equal(mark.kind, "escape");
  // Once the card says so, the token's record of this entry has done its work; the other entry's stays.
  assert.deepEqual(Object.keys(t.flags.spycraft2.grappleMoves), ["other_benefit-0"]);
  await assert.rejects(() => askGC("grappleMove", data), /already been made/);

  // Undo puts the token back, and the reopened entry moves it again, leaving no record once the card is marked.
  assert.equal(await undoGrappleMove(msg, "benefit-0"), true);
  assert.equal(t.x, 600);
  await askGC("grappleMove", data);
  assert.equal(t.x, 700);
  assert.deepEqual(Object.keys(t.flags.spycraft2.grappleMoves), ["other_benefit-0"]);

  // The card's own button settles a stopped movement the same way, before it looks for squares.
  delete msg.flags.spycraft2.grappleMoved["benefit-0"];
  t.flags.spycraft2.grappleMoves["m30_benefit-0"] = {
    kind: "escape",
    dx: 1,
    dy: 0,
    from: { x: 600, y: 500 },
    to: { x: 700, y: 500 }
  };
  const prevScene = canvas.scene;
  canvas.scene = scene;
  try {
    assert.equal(await armGrappleMove(msg, "benefit-0"), false);
  } finally {
    canvas.scene = prevScene;
    disarmGrappleMove();
  }
  assert.equal(t.x, 700);
  assert.equal(msg.flags.spycraft2.grappleMoved["benefit-0"].moves[0].to.x, 700);

  // A player who cannot mark the card asks the GC's client to settle it.
  delete msg.flags.spycraft2.grappleMoved["benefit-0"];
  t.flags.spycraft2.grappleMoves["m30_benefit-0"] = {
    kind: "escape",
    dx: 1,
    dy: 0,
    from: { x: 600, y: 500 },
    to: { x: 700, y: 500 }
  };
  const prevUser = game.user;
  game.user = { id: "p1", isGM: false, name: "Player A", can: () => true };
  msg.isOwner = false;
  relayCalls = [];
  canvas.scene = scene;
  try {
    await armGrappleMove(msg, "benefit-0");
  } finally {
    canvas.scene = prevScene;
    disarmGrappleMove();
    game.user = prevUser;
    msg.isOwner = true;
  }
  assert.deepEqual(relayCalls[0].data, { messageUuid: msg.uuid, key: "benefit-0", sceneUuid: scene.uuid });
  assert.equal(t.x, 700);

  // Undo of this entry takes its own record off the token and leaves another entry's alone.
  await assert.rejects(() => askGC("grappleMove", data), /tokens already moved/);
  t.flags.spycraft2.grappleMoves["m30_benefit-0"] = { kind: "escape" };
  assert.equal(await undoGrappleMove(msg, "benefit-0"), true);
  assert.equal(t.x, 600);
  assert.deepEqual(Object.keys(t.flags.spycraft2.grappleMoves), ["other_benefit-0"]);
});

test("buttons and relay requests follow the character who moves, not the card's actor; Undo refuses a token moved since", async () => {
  const prevUser = game.user;
  const prevSync = globalThis.fromUuidSync;
  try {
    const winner = makeActor("Actor.w13", "Skylark");
    const ally = makeActor("Actor.a13", "Velvet");
    ally.isOwner = false;
    globalThis.fromUuidSync = uuid => actors.get(uuid) ?? null;
    const t = makeToken("s13", "tw13", winner, 600, 500);
    makeScene("s13", [t]);
    const check = {
      actorUuid: winner.uuid,
      checkKind: "grappleBenefits",
      grappleBenefits: {
        version: 1,
        winnerUuid: winner.uuid,
        loserUuid: "Actor.other",
        winnerTokenUuid: t.uuid,
        benefits: ["move", "escape"],
        eligibility: [{ heldTarget: true }, { recipientUuid: ally.uuid }]
      }
    };
    const msg = makeMessage("m13", check);
    // The winner's owner gets Move, and also the Escape the winner granted to an ally they do not own.
    const controls = grappleMovementContributor.chatControls({
      actor: winner,
      message: msg,
      check: msg.flags.spycraft2,
      user: { isGM: false }
    });
    assert.equal(controls.length, 2);
    // Someone who owns neither the winner nor the recipient is refused by the relay.
    ally.testUserPermission = () => false;
    winner.testUserPermission = () => false;
    game.user = { id: "gm", isGM: true, name: "GC", can: () => true };
    await assert.rejects(
      () => askGC("grappleMove", { messageUuid: msg.uuid, key: "benefit-1", kind: "escape", dx: 1, dy: 0 }),
      /owner of the character who moves/
    );
    winner.testUserPermission = () => true;

    // Undo leaves a token alone once it has moved again.
    const moved = makeMessage("m14", {
      ...check,
      grappleMoved: {
        "benefit-0": {
          kind: "step",
          sceneUuid: "Scene.s13",
          moves: [{ uuid: t.uuid, name: "Skylark", from: { x: 500, y: 500 }, to: { x: 700, y: 500 } }]
        }
      }
    });
    assert.equal(await undoGrappleMove(moved, "benefit-0"), false);
    assert.deepEqual([t.x, t.y], [600, 500]);
  } finally {
    game.user = prevUser;
    globalThis.fromUuidSync = prevSync;
  }
});

test("while squares are shown, only the user's own drag of the lead token is intercepted, never a scripted update", async () => {
  const prevUser = game.user;
  const prevAdd = globalThis.addEventListener;
  globalThis.addEventListener = () => {};
  try {
    game.user = { id: "gm", isGM: true, name: "GC", can: () => true };
    const actor = makeActor("Actor.p15", "Skylark");
    const t = makeToken("s15", "tp15", actor, 600, 500);
    canvas.scene = makeScene("s15", [t]);
    const msg = makeMessage("m15", {
      actorUuid: actor.uuid,
      checkKind: "grappleBenefits",
      grappleBenefits: {
        version: 1,
        winnerUuid: actor.uuid,
        loserUuid: "Actor.other",
        winnerTokenUuid: t.uuid,
        benefits: ["escape"],
        eligibility: [{ heldTarget: false, pinnedTarget: false }]
      }
    });
    assert.ok((await armGrappleMove(msg, "benefit-0")).length > 0);
    // A relayed or scripted update of the same token is left alone.
    assert.equal(grappleDragIntercept(t, { method: "api", destination: { x: 900, y: 900 } }), undefined);
    // The user's drag off the highlighted squares is refused.
    assert.equal(grappleDragIntercept(t, { method: "dragging", destination: { x: 1500, y: 1300 } }), false);
  } finally {
    disarmGrappleMove();
    game.user = prevUser;
    globalThis.addEventListener = prevAdd;
  }
});

test("GC Undo gives stance movement back only within the same round", async () => {
  const winner = makeActor("Actor.w16", "Skylark");
  const updates = [];
  winner.update = async patch => {
    updates.push(patch);
    winner.system.stanceRoundMovement = patch["system.stanceRoundMovement"];
  };
  const t = makeToken("s16", "tw16", winner, 700, 500);
  makeScene("s16", [t]);
  const mark = key => ({
    kind: "escape",
    sceneUuid: "Scene.s16",
    stance: { actorUuid: winner.uuid, key, feet: 5 },
    moves: [{ uuid: t.uuid, name: "Skylark", from: { x: 600, y: 500 }, to: { x: 700, y: 500 } }]
  });
  const card = (id, key) =>
    makeMessage(id, {
      actorUuid: winner.uuid,
      checkKind: "grappleBenefits",
      grappleBenefits: { version: 1, winnerUuid: winner.uuid, benefits: ["escape"], eligibility: [{}] },
      grappleMoved: { "benefit-0": mark(key) }
    });
  // The round has advanced (combat c1, round 3 now): nothing is given back.
  winner.system.stanceRoundMovement = { version: 1, key: "c1:3", feet: 10 };
  assert.equal(await undoGrappleMove(card("m16", "c1:2"), "benefit-0"), true);
  assert.equal(updates.length, 0);
  // Same round: the 5 ft. is given back.
  t.x = 700;
  assert.equal(await undoGrappleMove(card("m17", "c1:3"), "benefit-0"), true);
  assert.equal(winner.system.stanceRoundMovement.feet, 5);
});

test("a GC-hidden token neither shows as a gap on a player's client nor is named when it blocks", async () => {
  const prevUser = game.user;
  try {
    const actor = makeActor("Actor.p18", "Skylark");
    const t = makeToken("s18", "tp18", actor, 600, 500);
    const ambusher = { ...makeToken("s18", "hid18", makeActor("Actor.h18", "Ambusher"), 700, 500), hidden: true };
    const scene = makeScene("s18", [t, ambusher]);
    const msg = makeMessage("m18", {
      actorUuid: actor.uuid,
      checkKind: "grappleBenefits",
      grappleBenefits: {
        version: 1,
        winnerUuid: actor.uuid,
        loserUuid: "Actor.other",
        winnerTokenUuid: t.uuid,
        benefits: ["escape"],
        eligibility: [{}]
      }
    });
    const request = { messageUuid: msg.uuid, key: "benefit-0", kind: "escape", dx: 1, dy: 0, sceneUuid: scene.uuid };
    game.user = { id: "p1", isGM: false, name: "Player A", can: () => true };
    assert.equal((await planGrappleMove(request)).plan.feet, 5);
    game.user = { id: "gm", isGM: true, name: "GC", can: () => true };
    await assert.rejects(
      () => planGrappleMove(request),
      error => /Another token occupies/.test(error.message) && !/Ambusher/.test(error.message)
    );
  } finally {
    game.user = prevUser;
  }
});

test("a player's own move goes through the GC when the scene holds a token the GC has hidden", async () => {
  relayCalls = [];
  const prevUser = game.user;
  const prevAdd = globalThis.addEventListener;
  const keyListeners = [];
  globalThis.addEventListener = (_ev, fn) => keyListeners.push(fn);
  try {
    game.user = { id: "p1", isGM: false, name: "Player A", can: () => true };
    const actor = makeActor("Actor.p19", "Skylark");
    const t = makeToken("s19", "tp19", actor, 600, 500);
    const ambusher = { ...makeToken("s19", "hid19", makeActor("Actor.h19", "Ambusher"), 700, 500), hidden: true };
    const scene = makeScene("s19", [t, ambusher]);
    canvas.scene = scene;
    const msg = makeMessage("m19", {
      actorUuid: actor.uuid,
      checkKind: "grappleBenefits",
      grappleBenefits: {
        version: 1,
        winnerUuid: actor.uuid,
        loserUuid: "Actor.other",
        winnerTokenUuid: t.uuid,
        benefits: ["escape"],
        eligibility: [{}]
      }
    });
    assert.ok((await armGrappleMove(msg, "benefit-0")).length > 0);
    keyListeners.at(-1)({ key: "Enter", target: null, preventDefault() {}, stopPropagation() {} });
    await new Promise(r => setTimeout(r, 20));
    // The player owns the card and the token, yet the move is the GC's to check: nothing moved here.
    assert.equal(relayCalls.length, 1);
    assert.equal(relayCalls[0].action, "grappleMove");
    assert.deepEqual([t.x, t.y], [600, 500]);
    assert.equal(msg.flags.spycraft2.grappleMoved, undefined);
  } finally {
    disarmGrappleMove();
    game.user = prevUser;
    globalThis.addEventListener = prevAdd;
  }
});

test("pressing a large token to drag it never chooses a square; a click without travel does", async () => {
  const prevStage = canvas.stage;
  const handlers = {};
  canvas.stage = { on: (ev, fn) => (handlers[ev] = fn), off: ev => delete handlers[ev] };
  const pointer = (x, y) => ({ button: 0, getLocalPosition: () => ({ x, y }), stopPropagation() {} });
  try {
    const winner = makeActor("Actor.w20", "Skylark");
    const loser = makeActor("Actor.l20", "Burglar", ["held"]);
    const tW = { ...makeToken("s20", "tw20", winner, 500, 500), width: 2, height: 2 };
    const tL = makeToken("s20", "tl20", loser, 500, 500);
    const scene = makeScene("s20", [tW, tL]);
    canvas.scene = scene;
    const msg = makeMessage("m20", {
      actorUuid: winner.uuid,
      checkKind: "grappleBenefits",
      grappleBenefits: {
        version: 1,
        winnerUuid: winner.uuid,
        loserUuid: loser.uuid,
        winnerTokenUuid: tW.uuid,
        loserTokenUuid: tL.uuid,
        benefits: ["move"],
        eligibility: [{ heldTarget: true, pinnedTarget: false }]
      }
    });
    assert.ok((await armGrappleMove(msg, "benefit-0")).length > 0);
    // Press on the token's centre and drag away: no square is chosen.
    handlers.pointerdown(pointer(600, 600));
    handlers.pointerup(pointer(900, 600));
    await new Promise(r => setTimeout(r, 20));
    assert.deepEqual([tW.x, tW.y], [500, 500]);
    // A plain click on a highlighted square east of the token chooses it.
    handlers.pointerdown(pointer(750, 550));
    handlers.pointerup(pointer(752, 551));
    await new Promise(r => setTimeout(r, 20));
    assert.notDeepEqual([tW.x, tW.y], [500, 500]);
  } finally {
    disarmGrappleMove();
    canvas.stage = prevStage;
  }
});

test("Joining uses the named participant and offers only the adjacent entry", async () => {
  const [a, b, c] = ["joinA", "joinB", "joinC"].map(n => makeActor("Actor." + n, n));
  const tokens = [a, b, c].map((actor, i) => makeToken("joined", actor.name, actor, i ? 600 : 500, 500));
  const scene = makeScene("joined", tokens);
  const check = {
    checkKind: "grappleSettle",
    grappleEnter: {
      joining: true,
      moverUuid: a.uuid,
      targetUuid: b.uuid,
      moverTokenUuid: tokens[0].uuid,
      targetTokenUuid: tokens[1].uuid
    }
  };
  const message = makeMessage("joining", check);
  const priorScene = canvas.scene,
    priorStage = canvas.stage;
  const handlers = {};
  try {
    canvas.scene = scene;
    canvas.stage = { on: (name, fn) => (handlers[name] = fn), off: name => delete handlers[name] };
    await armGrappleMove(message, "enter");
    assert.equal(typeof handlers.pointerdowncapture, "function");
    assert.equal(typeof handlers.pointerupcapture, "function");
    disarmGrappleMove();
    assert.deepEqual(handlers, {});
  } finally {
    disarmGrappleMove();
    canvas.scene = priorScene;
    canvas.stage = priorStage;
  }
  const buttons = grappleMovementContributor.chatControls({ message, check, actor: a, user: game.user });
  assert.match(buttons[0].label, /Join/);
  const { plan } = await planGrappleMove({
    messageUuid: message.uuid,
    key: "enter",
    kind: "enter",
    sceneUuid: scene.uuid
  });
  assert.deepEqual(
    plan.moves.map(m => m.to),
    [{ x: 600, y: 500 }]
  );
});

test("GC departures require an escape, a clear hold, exact tokens and the next Initiative slot", async () => {
  const prior = game.user;
  try {
    game.user = { id: "gc", isGM: true };
    const tokens = ["leader", "early", "late"].map(n => makeToken("exit", n, makeActor("Actor." + n, n), 500, 500));
    const scene = makeScene("exit", tokens);
    const [leader, ...order] = tokens.map(t => ({ token: t.uuid, actor: t.actor.uuid }));
    const message = makeMessage("depart", {
      checkKind: "grappleBenefits",
      grappleBenefits: { winnerUuid: "Actor.freed", benefits: ["escape"] },
      grappleExits: { 0: { leader, order } },
      grappleMoved: {}
    });
    const check = message.flags.spycraft2;
    const plan = i =>
      planGrappleMove({
        messageUuid: message.uuid,
        sceneUuid: scene.uuid,
        key: "exit-0-" + i,
        kind: "exit",
        dx: 1,
        dy: 0
      });
    await assert.rejects(() => plan(0), /Initiative/);
    check.grappleMoved["benefit-0"] = {
      kind: "escape",
      sceneUuid: scene.uuid,
      moves: [{ uuid: "freed", from: { x: 500, y: 500 } }]
    };
    await assert.rejects(() => plan(1), /Initiative/);
    tokens[2].actor.statuses.add("held");
    await assert.rejects(() => plan(0), /holds/);
    tokens[2].actor.statuses.clear();
    assert.equal((await plan(0)).plan.moves[0].uuid, tokens[1].uuid);
    check.grappleMoved["exit-0-0"] = { kind: "exit" };
    assert.equal((await plan(1)).plan.moves[0].uuid, tokens[2].uuid);
    tokens[2].x = 700;
    await assert.rejects(() => plan(1), /participants/);
    game.user = { id: "p", isGM: false };
    await assert.rejects(() => plan(1), /Initiative/);
  } finally {
    game.user = prior;
  }
});

test("A later Pin on this card preserves Second Opponent, an unrelated pin does not", async () => {
  const [winner, first, next] = ["grappler", "first", "next"].map(n => makeActor("Actor." + n, n));
  first.statuses.add("pinned");
  next.type = "npc";
  const tokens = [winner, first, next].map((actor, i) =>
    makeToken("second", actor.name, actor, i === 2 ? 600 : 500, 500)
  );
  const scene = makeScene("second", tokens);
  const msg = makeMessage("second", {
    checkKind: "grappleBenefits",
    grappleBenefits: {
      winnerUuid: winner.uuid,
      loserUuid: first.uuid,
      benefits: ["second", "pin"],
      eligibility: [{ heldTarget: true, pinnedTarget: false }, {}]
    }
  });
  const plan = () =>
    planGrappleMove({ messageUuid: msg.uuid, sceneUuid: scene.uuid, key: "benefit-0", kind: "second", dx: 1, dy: 0 });
  assert.deepEqual(
    (await plan()).plan.moves.map(m => m.uuid),
    [tokens[0].uuid]
  );
  msg.flags.spycraft2.grappleBenefits.benefits.pop();
  await assert.rejects(plan, /unpinned/);
  first.statuses.clear();
  await assert.rejects(plan, /unpinned/);
  first.statuses.add("held");
  assert.equal((await plan()).plan.moves.length, 1);
});

test("Grapple refusal names the current movement blockers before highlighting and on recheck", async () => {
  const actor = makeActor("Actor.blocked", "Mover", [], {
    speed: 0,
    postureMovement: { bonusStep: false },
    conditionContext: { paralyzed: true },
    attributeCollapse: {},
    conditionPenalties: {}
  });
  const scene = makeScene("blocked", [makeToken("blocked", "mover", actor, 500, 500)]);
  const msg = makeMessage("blocked", {
    checkKind: "grappleBenefits",
    grappleBenefits: { winnerUuid: actor.uuid, benefits: ["escape"] }
  });
  const key = "benefit-0";
  const prior = canvas.scene,
    warn = ui.notifications.warn,
    warnings = [];
  try {
    canvas.scene = scene;
    ui.notifications.warn = text => warnings.push(text);
    assert.equal(await armGrappleMove(msg, key), false);
    assert.deepEqual(warnings, ["Cannot move (Paralyzed)."]);
    const plan = () =>
      planGrappleMove({ messageUuid: msg.uuid, sceneUuid: scene.uuid, key, kind: "escape", dx: 1, dy: 0 });
    actor.system.conditionContext = { stunned: true };
    await assert.rejects(plan, /Cannot move \(Stunned\)\./);
    actor.system.postureMovement.sprawled = true;
    await assert.rejects(plan, /Cannot move \(Stunned, Sprawled\)\./);
    actor.system.conditionContext = {};
    actor.system.postureMovement = { bonusStep: true };
    actor.system.speed = 30;
    assert.equal((await plan()).plan.feet, 5);
  } finally {
    disarmGrappleMove();
    canvas.scene = prior;
    ui.notifications.warn = warn;
  }
});
