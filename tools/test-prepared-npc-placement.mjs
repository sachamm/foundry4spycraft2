/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * W5.3 Prepared NPC Placement (Place ×N), ghost formation preview, legal-square revalidation on commit,
 * compendium reuse & squad preservation, zero-side-effect Escape cancellation, explicit Place at center,
 * and noCanvas safety.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createEnvironment } from "./lib/hbs-harness.mjs";
import { mission } from "./lib/missions-story-fixture.mjs";
import {
  playPanel,
  preparedAntagonistRows,
  tokenMatchesPrepared
} from "../module/apps/gc/missions/console/play/play-view.mjs";
import { PLAN_OPS } from "../module/apps/gc/missions/console/prep/plan.mjs";
import { computeFormationPreview, placeNpcOnScene, validateFormationCommit } from "../module/apps/gc/add-npc.mjs";
import { PICK_CANCELLED, PICK_ESCAPED, pickPoint } from "../module/apps/gc/pick-square.mjs";

const TEMPLATES = "systems/spycraft2/templates/apps/gc/missions/play";
const env = createEnvironment();

/** Build a lightweight Foundry harness for placeNpcOnScene tests. */
function makePlacementHarness({
  sceneId = "m2",
  tokens = [],
  bounds = { x: 0, y: 0, width: 500, height: 500 },
  noCanvas = false,
  canvasReady = true,
  actors = [],
  packs = new Map(),
  combat = null,
  fromUuidMap = new Map(),
  teamSize = 3
} = {}) {
  const calls = {
    imports: [],
    createdTokens: [],
    createdCombatants: [],
    refusals: [],
    infos: [],
    undos: [],
    viewedScenes: []
  };
  const sceneTokens = [...tokens];
  const scene = {
    id: sceneId,
    name: "Harbor warehouse",
    tokens: sceneTokens,
    async view() {
      calls.viewedScenes.push(sceneId);
      currentCanvas.scene = scene;
      currentCanvas.ready = !noCanvas;
    },
    async createEmbeddedDocuments(type, data) {
      assert.equal(type, "Token");
      calls.createdTokens.push(data);
      const created = data.map((entry, index) => ({
        id: `tok-${sceneTokens.length + index + 1}`,
        parent: scene,
        ...entry
      }));
      sceneTokens.push(...created);
      return created;
    }
  };
  const worldActors = [...actors];
  worldActors.importFromCompendium = async (pack, id) => {
    calls.imports.push({ pack: pack?.collection ?? pack, id });
    const src = fromUuidMap.get(`Compendium.${pack?.collection ?? pack}.Actor.${id}`);
    const imported = {
      id: `world-${id}`,
      uuid: `Actor.world-${id}`,
      name: src.name,
      type: "npc",
      system: structuredClone(src.system ?? {}),
      prototypeToken: structuredClone(src.prototypeToken ?? { name: src.name, width: 1, height: 1 }),
      _stats: { compendiumSource: src.uuid, createdTime: Date.now() },
      async getTokenDocument() {
        return {
          ...this.prototypeToken,
          actorId: this.id,
          toObject: () => ({ ...this.prototypeToken, actorId: this.id })
        };
      }
    };
    worldActors.push(imported);
    return imported;
  };
  const currentCombat = combat
    ? {
        id: combat.id ?? "c1",
        combatants: combat.combatants ?? [],
        async createEmbeddedDocuments(type, data) {
          assert.equal(type, "Combatant");
          calls.createdCombatants.push(data);
          return data.map((entry, idx) => ({ id: `cmb-${idx + 1}`, ...entry }));
        }
      }
    : null;
  const currentCanvas = {
    ready: canvasReady && !noCanvas,
    scene: noCanvas ? null : scene,
    grid: {
      size: 100,
      isSquare: true,
      getTopLeftPoint: ({ x, y }) => ({ x: Math.floor(x / 100) * 100, y: Math.floor(y / 100) * 100 })
    },
    dimensions: { sceneRect: bounds },
    stage: { pivot: { x: 250, y: 250 } }
  };
  const currentGame = {
    user: { isGM: true },
    actors: worldActors,
    packs,
    scenes: new Map([[sceneId, scene]]),
    combat: currentCombat,
    combats: currentCombat ? new Map([[currentCombat.id, currentCombat]]) : new Map(),
    settings: {
      get: (ns, key) => (ns === "core" && key === "noCanvas" ? noCanvas : null)
    }
  };
  const currentUi = {
    notifications: {
      info: msg => calls.infos.push(msg),
      warn: msg => calls.refusals.push(msg)
    }
  };
  const deps = {
    game: currentGame,
    canvas: currentCanvas,
    ui: currentUi,
    fromUuid: async uuid => fromUuidMap.get(uuid) ?? null,
    refuse: msg => {
      calls.refusals.push(msg);
      return null;
    },
    postUndo: async (label, changes, extra) => calls.undos.push({ label, extra }),
    recordForXPAfterPlacing: async () => false,
    getMission: () => ({ name: "", active: false }),
    teamActors: () => Array.from({ length: teamSize }, (_, idx) => ({ id: `pc-${idx + 1}` }))
  };
  return { calls, scene, sceneTokens, worldActors, currentCanvas, currentGame, deps };
}

function makeNpcDoc({
  id = "guard1",
  uuid = "Compendium.spycraft2.npcs.Actor.guard1",
  pack = "spycraft2.npcs",
  name = "Dock guard",
  width = 1,
  height = 1,
  qualities = [],
  createdTime = 1000,
  modifiedTime = 500
} = {}) {
  return {
    id,
    uuid,
    pack,
    name,
    type: "npc",
    system: qualities.length ? { npcProfile: { enabled: true, qualities } } : {},
    prototypeToken: { name, width, height, actorLink: false },
    _stats: { ...(pack ? { modifiedTime } : { compendiumSource: uuid, createdTime }) },
    async getTokenDocument() {
      return {
        ...this.prototypeToken,
        actorId: this.id,
        toObject: () => ({ ...this.prototypeToken, actorId: this.id })
      };
    }
  };
}

test("prepared antagonist fidelity: preserves UUID, planned count, map, disposition, and hidden through Prep and Play", () => {
  const base = mission();
  base.antagonists = [
    { id: "guard", name: "Dock guard", uuid: "Compendium.spycraft2.npcs.Actor.guard1", xp: 20 },
    {
      id: "notary",
      name: "The Notary",
      uuid: "Scene.m2.Token.t99.Actor.notary1",
      typeKey: "Actor.notaryBase",
      full: true
    }
  ];
  // Prep listInStoryScene preserves disposition, hidden, and map alongside place.
  const change = PLAN_OPS.listInStoryScene.apply(
    { record: base },
    {
      id: "a2",
      list: "antagonists",
      key: "guard",
      listed: true,
      place: 4,
      disposition: "neutral",
      hidden: true,
      map: "m2"
    }
  );
  const record = { ...base, ...change.record };
  const savedListing = record.storyScenes.a2.antagonists.find(row => row.key === "guard");
  assert.equal(savedListing.place, 4);
  assert.equal(savedListing.disposition, "neutral");
  assert.equal(savedListing.hidden, true);
  assert.equal(savedListing.map, "m2");
  // Removal Undo payload preserves disposition, hidden, and map so Undo restores the full listing.
  const removed = PLAN_OPS.listInStoryScene.apply(
    { record },
    { id: "a2", list: "antagonists", key: "guard", listed: false }
  );
  assert.equal(removed.result.disposition, "neutral");
  assert.equal(removed.result.hidden, true);
  assert.equal(removed.result.map, "m2");
  const restored = PLAN_OPS.listInStoryScene.apply(
    { record: { ...record, ...removed.record } },
    { id: "a2", list: "antagonists", key: "guard", listed: true, undo: true, ...removed.result }
  );
  const restoredListing = restored.record.storyScenes.a2.antagonists.find(row => row.key === "guard");
  assert.equal(restoredListing.place, 4);
  assert.equal(restoredListing.disposition, "neutral");
  assert.equal(restoredListing.hidden, true);
  assert.equal(restoredListing.map, "m2");

  const rows = preparedAntagonistRows(record, record.storyScenes.a2, {
    placed: new Set(),
    scenes: new Map([["m2", { id: "m2" }]])
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].mapId, "m2");
  assert.equal(rows[0].mapMissing, false);
  assert.deepEqual(rows[0], {
    key: "guard",
    name: "Dock guard",
    uuid: "Compendium.spycraft2.npcs.Actor.guard1",
    count: 4,
    planned: 4,
    remaining: 4,
    mapId: "m2",
    mapMissing: false,
    disposition: "neutral",
    hidden: true
  });
  // Unlinked token row resolves to its base typeKey UUID.
  assert.equal(rows[1].uuid, "Actor.notaryBase");
  assert.equal(rows[1].mapId, "m2");
  assert.equal(rows[1].disposition, "hostile");
  assert.equal(rows[1].hidden, false);

  // Already placed compendium copy filters out the prepared row.
  const filtered = preparedAntagonistRows(record, record.storyScenes.a2, {
    placed: new Set(["Compendium.spycraft2.npcs.Actor.guard1"])
  });
  assert.deepEqual(
    filtered.map(r => r.key),
    ["notary"]
  );

  // Play panel renders direct Place ×4, At center, and Options… preserving all metadata.
  const panel = playPanel(record, {
    sceneState: { storySceneId: "a2" },
    primary: { action: "nextStoryScene" },
    map: { id: "m2", name: "Harbor warehouse", viewing: true, active: false },
    notPlaced: rows,
    canvasReady: true
  });
  assert.equal(panel.notPlacedRows.length, 2);
  assert.equal(panel.notPlacedRows[0].placeLabel, "Place ×4");
  assert.equal(panel.notPlacedRows[0].canPlace, true);

  const html = env.render(
    `${TEMPLATES}/play.hbs`,
    { ...panel, stakeHtml: "", t: {}, combatHtml: "", clock: { steps: [] }, conflicts: [], open: {} },
    { root: { ...panel, t: {} } }
  );
  assert.match(html, /data-action="placePreparedNpc"/);
  assert.match(html, /data-uuid="Compendium\.spycraft2\.npcs\.Actor\.guard1"/);
  assert.match(html, /data-count="4"/);
  assert.match(html, /data-map-id="m2"/);
  assert.match(html, /data-disposition="neutral"/);
  assert.match(html, /data-hidden="true"/);
  assert.match(html, />Place ×4<\/button>/);
  assert.match(html, /data-action="placePreparedNpcCenter"/);
  assert.match(html, /data-action="placePreparedNpcOptions"/);
});

test("computeFormationPreview & validateFormationCommit detect free squares and insufficient legal count", () => {
  const preview = computeFormationPreview({
    point: { x: 145, y: 120 },
    count: 3,
    gridSize: 100,
    occupied: [{ x: 100, y: 100, width: 1, height: 1 }],
    bounds: { x: 0, y: 0, width: 300, height: 300 },
    grid: {
      isSquare: true,
      getTopLeftPoint: ({ x, y }) => ({ x: Math.floor(x / 100) * 100, y: Math.floor(y / 100) * 100 })
    }
  });
  assert.deepEqual(preview.origin, { x: 100, y: 100 });
  assert.equal(preview.available, 3);
  assert.equal(preview.complete, true);
  assert.equal(validateFormationCommit(preview).ok, true);

  // Confined 2×1 bounds with 1 occupied square leaves only 1 free square for a ×3 request.
  const cramped = computeFormationPreview({
    point: { x: 0, y: 0 },
    count: 3,
    gridSize: 100,
    occupied: [{ x: 100, y: 0, width: 1, height: 1 }],
    bounds: { x: 0, y: 0, width: 200, height: 100 }
  });
  assert.equal(cramped.available, 1);
  assert.equal(cramped.complete, false);
  const verdict = validateFormationCommit({ corners: cramped.corners, requested: 3 });
  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /Only 1 of 3 legal free squares/);
});

test("zero-side-effect Escape: cancels cleanly with zero imports, actors, tokens, or initiative writes", async () => {
  const npc = makeNpcDoc();
  const harness = makePlacementHarness({
    packs: new Map([["spycraft2.npcs", { collection: "spycraft2.npcs" }]]),
    fromUuidMap: new Map([[npc.uuid, npc]]),
    combat: { id: "c1", combatants: [] }
  });
  let previewCalled = 0;
  const result = await placeNpcOnScene({
    uuid: npc.uuid,
    copies: 3,
    disposition: "hostile",
    hidden: true,
    deps: {
      ...harness.deps,
      pickScenePoint: async (_prompt, { preview }) => {
        const state = preview({ x: 120, y: 120 });
        previewCalled += 1;
        assert.equal(state.available, 3);
        assert.equal(state.complete, true);
        return PICK_ESCAPED;
      }
    }
  });
  assert.equal(result, null);
  assert.equal(previewCalled, 1);
  assert.equal(harness.calls.imports.length, 0, "no compendium import on Escape");
  assert.equal(harness.worldActors.length, 0, "no world actor created on Escape");
  assert.equal(harness.calls.createdTokens.length, 0, "no tokens created on Escape");
  assert.equal(harness.calls.createdCombatants.length, 0, "no combatant/initiative writes on Escape");
  assert.equal(harness.calls.undos.length, 0, "no Undo card posted on Escape");
  assert.match(harness.calls.infos[0], /Placement cancelled/);
});

test("commit-time revalidation blocks placement when free squares shrink before commit (zero side effects)", async () => {
  const npc = makeNpcDoc();
  const harness = makePlacementHarness({
    bounds: { x: 0, y: 0, width: 200, height: 100 },
    packs: new Map([["spycraft2.npcs", { collection: "spycraft2.npcs" }]]),
    fromUuidMap: new Map([[npc.uuid, npc]]),
    combat: { id: "c1", combatants: [] }
  });
  const result = await placeNpcOnScene({
    uuid: npc.uuid,
    copies: 2,
    deps: {
      ...harness.deps,
      pickScenePoint: async (_prompt, { preview }) => {
        // At hover time both squares are free.
        assert.equal(preview({ x: 0, y: 0 }).complete, true);
        // Another token moves onto (100, 0) right before commit.
        harness.sceneTokens.push({ id: "blocker", x: 100, y: 0, width: 1, height: 1 });
        return { x: 0, y: 0 };
      }
    }
  });
  assert.equal(result, null);
  assert.equal(harness.calls.imports.length, 0, "no compendium import when commit revalidation fails");
  assert.equal(harness.calls.createdTokens.length, 0, "no tokens created when commit revalidation fails");
  assert.equal(harness.calls.createdCombatants.length, 0, "no combatant writes when commit revalidation fails");
  assert.match(harness.calls.refusals[0], /Only 1 of 2 legal free squares/);
});

test("compendium reuse, Minion squad + Commander preservation, and explicit Place at center", async () => {
  const compNpc = makeNpcDoc({
    id: "minion1",
    uuid: "Compendium.spycraft2.npcs.Actor.minion1",
    name: "Henchman",
    qualities: [{ id: "minion" }, { id: "commander" }],
    modifiedTime: 500
  });
  const existingWorldCopy = makeNpcDoc({
    id: "world-minion1",
    uuid: "Actor.world-minion1",
    pack: null,
    name: "Henchman",
    qualities: [{ id: "minion" }, { id: "commander" }],
    createdTime: 2000
  });
  existingWorldCopy._stats = { compendiumSource: compNpc.uuid, createdTime: 2000 };

  const harness = makePlacementHarness({
    actors: [existingWorldCopy],
    packs: new Map([["spycraft2.npcs", { collection: "spycraft2.npcs" }]]),
    fromUuidMap: new Map([[compNpc.uuid, compNpc]]),
    combat: { id: "c1", combatants: [] },
    teamSize: 3
  });
  let pickCalled = false;
  // Explicit Place at center with blank copies → Minion squad of team size (3) with Commander, reusing world copy.
  const placed = await placeNpcOnScene({
    uuid: compNpc.uuid,
    copies: null,
    disposition: "neutral",
    hidden: true,
    atCenter: true,
    deps: {
      ...harness.deps,
      pickScenePoint: async () => {
        pickCalled = true;
        return { x: 0, y: 0 };
      }
    }
  });
  assert.equal(pickCalled, false, "Place at center skips square picking");
  assert.equal(harness.calls.imports.length, 0, "reuses existing up-to-date world actor");
  assert.equal(placed.length, 3, "places Minion squad equal to team size");
  assert.equal(harness.calls.createdTokens[0][0].name, "Henchman 1 (Commander)");
  assert.equal(harness.calls.createdTokens[0][0].delta.system.commander, true);
  assert.equal(harness.calls.createdTokens[0][0].disposition, 0, "neutral disposition preserved");
  assert.equal(harness.calls.createdTokens[0][0].hidden, true, "hidden state preserved");
  assert.equal(harness.calls.createdCombatants[0].length, 3, "joins running combat");
});

test("noCanvas safety: disables Play controls with reason and refuses direct placement cleanly", async () => {
  const base = mission();
  const panel = playPanel(base, {
    sceneState: { storySceneId: "a2" },
    notPlaced: [
      {
        key: "guard",
        name: "Dock guard",
        uuid: "Actor.g1",
        count: 2,
        mapId: "m2",
        disposition: "hostile",
        hidden: false
      }
    ],
    canvasReady: false,
    canvasDisabledReason: "The map canvas is disabled. Enable the canvas to place tokens."
  });
  assert.equal(panel.notPlacedRows[0].canPlace, false);
  assert.match(panel.notPlacedRows[0].placeTooltip, /canvas is disabled/);

  const npc = makeNpcDoc({ pack: null, uuid: "Actor.g1" });
  const harness = makePlacementHarness({
    noCanvas: true,
    fromUuidMap: new Map([[npc.uuid, npc]])
  });
  const result = await placeNpcOnScene({
    uuid: npc.uuid,
    copies: 2,
    atCenter: true,
    deps: harness.deps
  });
  assert.equal(result, null);
  assert.equal(harness.calls.createdTokens.length, 0);
  assert.match(harness.calls.refusals[0], /canvas is disabled/);
});

test("destination-map occupancy, deleted prepared map, and unlinked token identity are preserved", () => {
  const base = mission();
  base.antagonists = [
    { id: "guardB", name: "Guard B", uuid: "Actor.gB" },
    { id: "guardMissing", name: "Missing Map Guard", uuid: "Actor.gM" },
    { id: "unlinked1", name: "Thug A", uuid: "Scene.m2.Token.t1.Actor.baseThug", typeKey: "Actor.baseThug" },
    { id: "unlinked2", name: "Thug B", uuid: "Scene.m2.Token.t2.Actor.baseThug", typeKey: "Actor.baseThug" }
  ];
  base.storyScenes.a2.maps = ["m1", "m2"];
  base.storyScenes.a2.antagonists = [
    { key: "guardB", place: 2, map: "m2" },
    { key: "guardMissing", place: 1, map: "mDeleted" },
    { key: "unlinked1", place: 1, map: "m2" },
    { key: "unlinked2", place: 1, map: "m2" }
  ];
  const scenes = new Map([
    ["m1", { id: "m1" }],
    ["m2", { id: "m2" }]
  ]);
  // Guard B is on m1 (viewed) but NOT on m2 (its prepared map), and only unlinked1's token is on m2.
  const placedByMap = {
    m1: new Set(["Actor.gB", "gB"]),
    m2: new Set(["Scene.m2.Token.t1.Actor.baseThug", "Actor.baseThug", "baseThug"])
  };
  const rows = preparedAntagonistRows(base, base.storyScenes.a2, {
    placedForMap: id => placedByMap[id] ?? new Set(),
    scenes
  });
  // Guard B remains available for m2; guardMissing keeps its deleted mapId & mapMissing=true; unlinked2 stays!
  assert.deepEqual(
    rows.map(r => [r.key, r.mapId, r.mapMissing]),
    [
      ["guardB", "m2", false],
      ["guardMissing", "mDeleted", true],
      ["unlinked2", "m2", false]
    ]
  );
  // Conversely, when Guard B IS on m2, it is filtered out even if m1 has nothing.
  placedByMap.m2.add("Actor.gB");
  const afterPlacedOnB = preparedAntagonistRows(base, base.storyScenes.a2, {
    placedForMap: id => placedByMap[id] ?? new Set(),
    scenes
  });
  assert.equal(
    afterPlacedOnB.some(r => r.key === "guardB"),
    false
  );
  // Deleted prepared map disables Play row with an explanatory tooltip rather than redirecting to m1.
  const panel = playPanel(base, {
    sceneState: { storySceneId: "a2" },
    notPlaced: rows,
    canvasReady: true
  });
  const missingRow = panel.notPlacedRows.find(r => r.key === "guardMissing");
  assert.equal(missingRow.canPlace, false);
  assert.match(missingRow.placeTooltip, /no longer in the world/);
});

test("post-import revalidation catches blockers introduced during import and footprint growth", async () => {
  const npc = makeNpcDoc({ id: "big1", uuid: "Compendium.spycraft2.npcs.Actor.big1", width: 1, height: 1 });
  const harness = makePlacementHarness({
    bounds: { x: 0, y: 0, width: 200, height: 100 },
    packs: new Map([["spycraft2.npcs", { collection: "spycraft2.npcs" }]]),
    fromUuidMap: new Map([[npc.uuid, npc]]),
    combat: { id: "c1", combatants: [] }
  });
  // During import, a blocker arrives on the second square.
  const origImport = harness.worldActors.importFromCompendium;
  harness.worldActors.importFromCompendium = async (pack, id) => {
    harness.sceneTokens.push({ id: "late-blocker", x: 100, y: 0, width: 1, height: 1 });
    return origImport(pack, id);
  };
  const blockedResult = await placeNpcOnScene({
    uuid: npc.uuid,
    copies: 2,
    atCenter: true,
    deps: harness.deps
  });
  assert.equal(blockedResult, null);
  assert.equal(harness.calls.createdTokens.length, 0, "no token created when blocker appears during import");
  assert.match(harness.calls.refusals[0], /Only 1 of 2 legal free squares/);

  // Changed footprint: preview was 1×1, actual token doc is 2×2 which doesn't fit 200×100 bounds.
  const tallNpc = makeNpcDoc({ id: "tall1", uuid: "Actor.tall1", pack: null, width: 1, height: 1 });
  tallNpc.getTokenDocument = async () => ({
    name: "Tall",
    width: 2,
    height: 2,
    actorId: "tall1",
    toObject: () => ({ name: "Tall", width: 2, height: 2, actorId: "tall1" })
  });
  const h2 = makePlacementHarness({
    bounds: { x: 0, y: 0, width: 200, height: 100 },
    fromUuidMap: new Map([[tallNpc.uuid, tallNpc]])
  });
  const tallResult = await placeNpcOnScene({ uuid: tallNpc.uuid, copies: 1, atCenter: true, deps: h2.deps });
  assert.equal(tallResult, null);
  assert.equal(h2.calls.createdTokens.length, 0, "no token created when actual footprint exceeds bounds");
});

test("Place at center cancels any active interactive picker so later clicks do not double-place", async () => {
  const root = { listeners: {} };
  root.addEventListener = (type, fn) => (root.listeners[type] = [...(root.listeners[type] ?? []), fn]);
  root.removeEventListener = (type, fn) => (root.listeners[type] = (root.listeners[type] ?? []).filter(f => f !== fn));
  const board = { id: "board" };
  const waiting = pickPoint({ board, root, toCanvas: p => p });

  const npc = makeNpcDoc({ pack: null, uuid: "Actor.center1" });
  const harness = makePlacementHarness({ fromUuidMap: new Map([[npc.uuid, npc]]) });
  const placed = await placeNpcOnScene({ uuid: npc.uuid, copies: 1, atCenter: true, deps: harness.deps });
  assert.ok(placed);
  assert.equal(await waiting, PICK_CANCELLED, "active interactive pick cancelled by center placement");
  assert.equal(root.listeners.pointerdown.length, 0, "no lingering pointerdown listener");
});

test("preparedKey clears only the placed unlinked row, batches >20 planned counts, and guards combat/race drift", async () => {
  const base = mission();
  base.antagonists = [
    { id: "u1", name: "Thug A", uuid: "Scene.m2.Token.t1.Actor.baseThug", typeKey: "Actor.baseThug" },
    { id: "u2", name: "Thug B", uuid: "Scene.m2.Token.t2.Actor.baseThug", typeKey: "Actor.baseThug" },
    { id: "mob", name: "Swarm", uuid: "Actor.swarm" }
  ];
  base.storyScenes.a2.maps = ["m2"];
  base.storyScenes.a2.antagonists = [
    { key: "u1", place: 1, map: "m2" },
    { key: "u2", place: 1, map: "m2" },
    { key: "mob", place: 25, map: "m2" }
  ];
  const scenes = new Map([["m2", { id: "m2" }]]);
  // Placing u1 with preparedKey="u1" stamps flags.spycraft2.preparedAntagonistKey and clears only u1.
  const thugDoc = makeNpcDoc({ id: "baseThug", uuid: "Actor.baseThug", pack: null, name: "Thug" });
  const h1 = makePlacementHarness({ fromUuidMap: new Map([[thugDoc.uuid, thugDoc]]) });
  const placedU1 = await placeNpcOnScene({
    uuid: thugDoc.uuid,
    copies: 1,
    preparedKey: "u1",
    atCenter: true,
    deps: h1.deps
  });
  assert.equal(placedU1.flags?.spycraft2?.preparedAntagonistKey, "u1");
  const afterU1 = preparedAntagonistRows(base, base.storyScenes.a2, {
    placedCountForMap: (_mapId, { preparedKey }) =>
      h1.sceneTokens.filter(t => t.flags?.spycraft2?.preparedAntagonistKey === preparedKey).length,
    scenes
  });
  assert.deepEqual(
    afterU1.map(r => [r.key, r.count, r.remaining]),
    [
      ["u2", 1, 1],
      ["mob", 20, 25]
    ]
  );
  // After 20 Swarm tokens are placed, 5 remain instead of losing the remaining copies.
  const after20 = preparedAntagonistRows(base, base.storyScenes.a2, {
    placedCountForMap: (_mapId, { preparedKey }) => (preparedKey === "mob" ? 20 : 1),
    scenes
  });
  assert.deepEqual(
    after20.map(r => [r.key, r.count, r.remaining]),
    [["mob", 5, 5]]
  );

  // Deleted default map disables placement consistently.
  const missingDefault = preparedAntagonistRows(base, base.storyScenes.a2, { scenes: new Map() });
  assert.equal(missingDefault[0].mapMissing, true);

  // Slower async placement request is discarded when a newer placement completes first.
  const slowNpc = makeNpcDoc({ id: "slow", uuid: "Actor.slow", pack: null, name: "Slow" });
  const fastNpc = makeNpcDoc({ id: "fast", uuid: "Actor.fast", pack: null, name: "Fast" });
  let releaseSlow;
  const slowGate = new Promise(resolve => (releaseSlow = resolve));
  const raceHarness = makePlacementHarness({
    fromUuidMap: new Map([
      [slowNpc.uuid, slowNpc],
      [fastNpc.uuid, fastNpc]
    ])
  });
  const slowReq = placeNpcOnScene({
    uuid: slowNpc.uuid,
    copies: 1,
    deps: {
      ...raceHarness.deps,
      fromUuid: async uuid => {
        if (uuid === slowNpc.uuid) await slowGate;
        return uuid === slowNpc.uuid ? slowNpc : fastNpc;
      },
      pickScenePoint: async () => {
        throw new Error("superseded request must not start a picker");
      }
    }
  });
  const fastRes = await placeNpcOnScene({ uuid: fastNpc.uuid, copies: 1, atCenter: true, deps: raceHarness.deps });
  assert.ok(fastRes);
  releaseSlow();
  assert.equal(await slowReq, null, "superseded slower request exits cleanly");

  // Combat replacement guard: tokens do not join a different combat than the one offered.
  const combatB = {
    id: "combatB",
    combatants: [],
    async createEmbeddedDocuments() {
      throw new Error("must not join replaced combat B");
    }
  };
  const combatHarness = makePlacementHarness({
    fromUuidMap: new Map([[fastNpc.uuid, fastNpc]]),
    combat: combatB
  });
  combatHarness.currentGame.combats.set("combatA", {
    id: "combatA",
    combatants: [],
    async createEmbeddedDocuments() {
      throw new Error("combatA is no longer active");
    }
  });
  const unjoined = await placeNpcOnScene({
    uuid: fastNpc.uuid,
    copies: 1,
    join: true,
    combatId: "combatA",
    atCenter: true,
    deps: combatHarness.deps
  });
  assert.ok(unjoined);
  assert.equal(combatHarness.calls.createdCombatants.length, 0, "did not join replaced combat");

  // Direct Place ×N (no explicit combatId) also guards against active combat changing mid-pick.
  const directCombatA = {
    id: "directA",
    combatants: [],
    async createEmbeddedDocuments() {
      throw new Error("must not join inactive directA");
    }
  };
  const directCombatB = {
    id: "directB",
    combatants: [],
    async createEmbeddedDocuments() {
      throw new Error("must not join newly active directB");
    }
  };
  const directHarness = makePlacementHarness({
    fromUuidMap: new Map([[fastNpc.uuid, fastNpc]]),
    combat: directCombatA
  });
  directHarness.currentGame.combats.set("directB", directCombatB);
  const directPlaced = await placeNpcOnScene({
    uuid: fastNpc.uuid,
    copies: 1,
    deps: {
      ...directHarness.deps,
      pickScenePoint: async () => {
        directHarness.currentGame.combat = directCombatB;
        return { x: 0, y: 0 };
      }
    }
  });
  assert.ok(directPlaced);
  assert.equal(directHarness.calls.createdCombatants.length, 0, "direct pick does not join replaced combat");

  // tokenMatchesPrepared: stamped tokens match exclusively their own preparedKey, never another row sharing the actor.
  const stampedToken = {
    actorId: "baseThug",
    actor: { uuid: "Actor.baseThug", _stats: { compendiumSource: "Compendium.spycraft2.npcs.Actor.thug" } },
    flags: { spycraft2: { preparedAntagonistKey: "rowA" } }
  };
  assert.equal(
    tokenMatchesPrepared(stampedToken, { presenceUuid: "Actor.baseThug", preparedKey: "rowA", isWorldActorRow: true }),
    true
  );
  assert.equal(
    tokenMatchesPrepared(stampedToken, { presenceUuid: "Actor.baseThug", preparedKey: "rowB", isWorldActorRow: true }),
    false
  );
  const unstampedToken = { actorId: "baseThug", actor: { uuid: "Actor.baseThug" } };
  assert.equal(
    tokenMatchesPrepared(unstampedToken, {
      presenceUuid: "Actor.baseThug",
      preparedKey: "rowB",
      isWorldActorRow: true
    }),
    true
  );
});
test("hex preview and commit keep the clicked hex even when its corner belongs to another hex", async () => {
  const npc = makeNpcDoc({ pack: null, uuid: "Actor.guard1" });
  const h = makePlacementHarness({ fromUuidMap: new Map([[npc.uuid, npc]]) });
  h.currentCanvas.grid.isSquare = false;
  h.currentCanvas.grid.getTopLeftPoint = ({ x, y }) => ({ x: x - 50, y: y - 50 });
  h.deps.pickScenePoint = async (_, { preview }) => {
    const point = { x: 150, y: 150 };
    assert.deepEqual(preview(point).corners, [{ x: 100, y: 100 }]);
    return point;
  };
  await placeNpcOnScene({ uuid: npc.uuid, deps: h.deps });
  const [{ x, y }] = h.calls.createdTokens[0];
  assert.deepEqual({ x, y }, { x: 100, y: 100 });
});

for (const phase of ["importFromCompendium", "getTokenDocument"]) {
  test("overlapping center placements during " + phase + " commit only the latest request", async () => {
    const npc = phase === "getTokenDocument" ? makeNpcDoc({ pack: null, uuid: "Actor.guard1" }) : makeNpcDoc({});
    const h = makePlacementHarness({
      fromUuidMap: new Map([[npc.uuid, npc]]),
      packs: new Map([[npc.pack, { collection: npc.pack }]])
    });
    const target = npc.pack ? h.worldActors : npc;
    const run = target[phase].bind(target);
    const started = Promise.withResolvers(),
      release = Promise.withResolvers();
    target[phase] = async (...args) => {
      started.resolve();
      await release.promise;
      return run(...args);
    };
    const place = () => placeNpcOnScene({ uuid: npc.uuid, atCenter: true, deps: h.deps });
    const first = place();
    await started.promise;
    const second = place();
    await new Promise(resolve => setImmediate(resolve));
    release.resolve();
    assert.equal(await first, null);
    await second;
    assert.equal(h.calls.createdTokens.length, 1);
    assert.equal(h.calls.imports.length, npc.pack ? 1 : 0);
  });
}
