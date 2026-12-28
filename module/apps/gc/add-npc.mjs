import { characterName } from "../../rules/token-numbers.mjs";
/**
 * Add NPC to scene: the GC picks an NPC from the world or from the system's NPC compendiums and one or more tokens
 * are placed around the centre of the current view, on free squares, with numbered names. A compendium NPC is
 * imported once; later placements reuse that world actor instead of filling the Actors directory with copies.
 */
import { refuse } from "../../error-notices.mjs";
import { systemDialog } from "../dialog-theme.mjs";
import { esc } from "../../html.mjs";
import { loc } from "../../i18n.mjs";
import { cancellable, cancelButton, formValues, freeCancel, holdUntilValid } from "../dialog-kit.mjs";
import { antagonistRecorded, antagonistRowFor, markAntagonistsFaced, recordAntagonist } from "./mission.mjs";
import { getMission, missionEpoch, teamActors } from "./state.mjs";
import { fightHandoff } from "./missions/plans/fight-handoff.mjs";
import { minionSquad } from "../../rules/npc-qualities.mjs";
import { postUndo } from "../undo.mjs";
import { PICK_CANCELLED, PICK_ESCAPED, cancelPick, pickScenePoint } from "./pick-square.mjs";

const kindLabel = type =>
  ({ standard: loc`standard`, special: loc`special`, villain: loc`special`, animal: loc`animal` })[type] ?? "";

/**
 * The NPCs to choose from, world actors first, then each NPC compendium's, each list by name.
 * @returns {Promise<{uuid: string, name: string, source: string}[]>}
 */
export async function npcChoices({ actors = game.actors, packs = game.packs } = {}) {
  const byName = (a, b) => a.name.localeCompare(b.name);
  const world = [...(actors ?? [])]
    .filter(actor => actor.type === "npc")
    .map(actor => ({
      uuid: actor.uuid,
      name: actor.name,
      source: loc`World`,
      // The reward its build is worth at the mission's Threat Level; a compendium entry has none until imported.
      kind: [
        kindLabel(actor.system?.npcType),
        Number.isFinite(actor.system?.npcBuild?.xp) ? loc`${actor.system.npcBuild.xp} XP` : ""
      ]
        .filter(Boolean)
        .join(", ")
    }))
    .sort(byName);
  const fromPacks = [];
  for (const pack of packs ?? []) {
    if (pack.documentName !== "Actor") continue;
    const index = await pack.getIndex({ fields: ["type", "system.npcType"] });
    const rows = [...index]
      .filter(entry => entry.type === "npc")
      .map(entry => ({
        uuid: entry.uuid ?? `Compendium.${pack.collection}.Actor.${entry._id}`,
        name: entry.name,
        source: pack.title,
        kind: kindLabel(entry.system?.npcType)
      }))
      .sort(byName);
    fromPacks.push(...rows);
  }
  return [...world, ...fromPacks];
}

/**
 * A world actor already imported from this compendium entry, so it can be placed again without a copy. One imported
 * before the GC last changed the entry is out of date and is not reused: the entry is imported afresh.
 */
export function importedCopy(uuid, actors = game.actors, entry = null) {
  const changed = Number(entry?._stats?.modifiedTime) || 0;
  return (
    [...(actors ?? [])].find(
      actor =>
        (actor._stats?.compendiumSource === uuid || actor.flags?.core?.sourceId === uuid) &&
        !(changed && (Number(actor._stats?.createdTime) || 0) < changed)
    ) ?? null
  );
}

/** Corners moved onto the grid in use: a hex or gridless scene is not laid out in squares. */
export function onGrid(corners, grid) {
  if (!grid || grid.isSquare !== false) return corners;
  const snap = point => grid.getTopLeftPoint?.(point) ?? point;
  const seen = new Set();
  return corners.map(snap).filter(point => {
    const key = `${Math.round(point.x)},${Math.round(point.y)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The top-left corner that puts a token of this many grid squares at the centre of the view, on the grid. */
export function viewCentreCorner({ centre, gridSize, width = 1, height = 1, snap = point => point }) {
  return snap({ x: centre.x - (width * gridSize) / 2, y: centre.y - (height * gridSize) / 2 });
}

/**
 * Top-left corners for a number of tokens, starting at the origin square and working outward ring by ring, skipping
 * squares something already stands on. All values are in pixels; the origin is already on the grid.
 * @param {{origin: {x:number,y:number}, count: number, gridSize: number, width?: number, height?: number,
 *   occupied?: {x:number,y:number,width?:number,height?:number}[], bounds?: {x:number,y:number,width:number,
 *   height:number}, blocked?: (point: {x:number,y:number}) => boolean}} facts
 */
export function spreadCorners({
  origin,
  count,
  gridSize,
  width = 1,
  height = 1,
  occupied = [],
  bounds = null,
  blocked = () => false,
  snap = null
}) {
  const stepX = width * gridSize,
    stepY = height * gridSize;
  const taken = occupied.map(token => ({
    x: token.x,
    y: token.y,
    w: (token.width ?? 1) * gridSize,
    h: (token.height ?? 1) * gridSize
  }));
  const free = point =>
    !taken.some(
      box => point.x < box.x + box.w && point.x + stepX > box.x && point.y < box.y + box.h && point.y + stepY > box.y
    );
  const placed = [],
    seen = new Set();
  for (let ring = 0; placed.length < count && ring < 40; ring++)
    for (let dy = -ring; dy <= ring && placed.length < count; dy++)
      for (let dx = -ring; dx <= ring && placed.length < count; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        // On a hex grid a square layout is moved onto the hexes as it is laid out, so two copies never share a hex
        // and the group still comes out at full size.
        const square = { x: origin.x + dx * stepX, y: origin.y + dy * stepY },
          point = ring && snap ? snap(square) : square,
          key = `${Math.round(point.x)},${Math.round(point.y)}`;
        if (snap && seen.has(key)) continue;
        seen.add(key);
        if (point.x < 0 || point.y < 0 || !free(point)) continue;
        // Inside the scene's own rectangle, not its padding, and not behind a wall from the centre of the view.
        if (
          bounds &&
          (point.x < bounds.x ||
            point.y < bounds.y ||
            point.x + stepX > bounds.x + bounds.width ||
            point.y + stepY > bounds.y + bounds.height)
        )
          continue;
        if (ring && blocked(point)) continue;
        placed.push(point);
        taken.push({ x: point.x, y: point.y, w: stepX, h: stepY });
      }
  return placed;
}

/** Whether a wall stands between the first square and another, for spreadCorners; never true without walls. */
function wallBetween(origin, gridSize, width = 1, height = 1) {
  const centre = point => ({ x: point.x + (width * gridSize) / 2, y: point.y + (height * gridSize) / 2 });
  const backend = globalThis.CONFIG?.Canvas?.polygonBackends?.move;
  return point => {
    try {
      return !!backend?.testCollision?.(centre(origin), centre(point), { type: "move", mode: "any" });
    } catch {
      return false;
    }
  };
}

/**
 * Names for new tokens of one NPC. A lone token on a scene with no other keeps the plain name; otherwise each gets
 * the next free number, so the tracker, the map and the chat cards can tell them apart.
 */
export function numberedNames(name, count, existing = []) {
  // A squad's Commander carries a mark after its number, and still counts.
  const pattern = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?: (\\d+))?(?: \\(.+\\))?$`);
  const used = existing.map(other => pattern.exec(other)).filter(Boolean);
  if (count === 1 && !used.length) return [name];
  let next = Math.max(0, ...used.map(match => Number(match[1] ?? 1))) + 1;
  return Array.from({ length: count }, () => `${name} ${next++}`);
}

/** The list is as tall as what it shows, up to ten rows: two matches do not sit in a ten-row box. */
function fitList(list) {
  const rows =
    [...list.options].filter(option => !option.hidden).length +
    [...list.querySelectorAll("optgroup")].filter(group => !group.hidden).length;
  list.size = Math.max(2, Math.min(10, rows));
}

function filterList(dialog) {
  const root = dialog?.element;
  const search = root?.querySelector('[name="search"]'),
    list = root?.querySelector('[name="uuid"]');
  if (!search || !list) return;
  search.addEventListener("input", () => {
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let first = null;
    for (const option of list.options) {
      const shown = words.every(word => option.textContent.toLowerCase().includes(word));
      option.hidden = !shown;
      if (shown && !first) first = option;
    }
    // A source with no match does not leave its heading behind.
    for (const group of list.querySelectorAll("optgroup"))
      group.hidden = [...group.children].every(option => option.hidden);
    // With no match nothing stays selected, so the dialog cannot place an NPC the list no longer shows.
    if (!first) list.value = "";
    else if (list.selectedOptions[0]?.hidden !== false) list.value = first.value;
    fitList(list);
  });
  fitList(list);
  search.focus();
}

const DISPOSITIONS = { hostile: -1, neutral: 0, friendly: 1 };

/**
 * Token data for a placement: where each copy goes, what it is called and how it stands toward the team.
 * @returns {object[]} One creation object per token.
 */
export function placementData(
  prototype,
  { corners, names, disposition = "hostile", hidden = false, commanderIndex = null, preparedKey = null }
) {
  return corners.map((corner, index) => {
    const name =
        index === commanderIndex
          ? loc`${names[index] ?? prototype.name} (Commander)`
          : (names[index] ?? prototype.name),
      // Several copies of one NPC are separate people: each keeps its own damage.
      unlinked = corners.length > 1 || prototype.actorLink === false,
      // An unlinked copy's own sheet and chat cards carry the token's name, so one combatant never shows two names.
      // The squad's Commander is built at Threat Level +2 (p.447); the mark lives on this token's own data.
      delta = {
        ...(unlinked && name !== prototype.name ? { name } : {}),
        ...(index === commanderIndex ? { system: { commander: true } } : {})
      },
      flags = preparedKey
        ? {
            ...(prototype.flags ?? {}),
            spycraft2: { ...(prototype.flags?.spycraft2 ?? {}), preparedAntagonistKey: preparedKey }
          }
        : undefined;
    return {
      ...prototype,
      ...corner,
      name,
      ...(Object.keys(delta).length ? { delta: { ...(prototype.delta ?? {}), ...delta } } : {}),
      ...(flags ? { flags } : {}),
      hidden,
      ...(disposition in DISPOSITIONS ? { disposition: DISPOSITIONS[disposition] } : {}),
      ...(corners.length > 1 ? { actorLink: false } : {}),
      // A numbered name is final: Foundry's own numbering is not added on top.
      ...(names[index] && names[index] !== prototype.name ? { appendNumber: false } : {})
    };
  });
}

/** Put new tokens into the running fight. One of a kind that has already rolled joins on that kind's Count. */
export async function joinFight(combat, tokens) {
  if (!combat || !tokens.length) return [];
  const known = token =>
    combat.combatants.find?.(other => other.actorId === token.actorId && Number.isFinite(other.initiative))
      ?.initiative ?? null;
  return combat.createEmbeddedDocuments(
    "Combatant",
    tokens.map(token => ({
      tokenId: token.id,
      sceneId: token.parent?.id ?? canvas.scene?.id,
      actorId: token.actorId,
      hidden: !!token.hidden,
      ...(known(token) === null ? {} : { initiative: known(token) })
    }))
  );
}

/** Asked right after placing an NPC whose type the mission does not list yet: record it for mission XP? */
export async function recordForXPAfterPlacing(actor, placedNames, confirm = systemDialog.confirm) {
  const answer = await confirm({
    window: { title: loc`Record for XP` },
    content: `<p>${esc(loc`${placedNames.join(", ")} placed. ${characterName(actor)} is not on this mission's antagonist list yet.`)}</p><p>${esc(loc`Record it so it counts toward mission XP?`)}</p>`,
    yes: { label: loc`Record for XP`, default: true },
    no: { label: loc`Not now` },
    rejectClose: false
  });
  return answer === true;
}

/**
 * Compute a ghost formation preview of legal free squares around a hovered or picked scene point.
 * Pure helper usable both for live PIXI previews and commit-time revalidation.
 */
export function computeFormationPreview({
  point,
  count,
  gridSize,
  width = 1,
  height = 1,
  occupied = [],
  bounds = null,
  blocked = () => false,
  grid = null,
  snapped = false
}) {
  const snap = pos => grid?.getTopLeftPoint?.(pos) ?? pos;
  const origin = snapped ? point : snap(point);
  const corners = spreadCorners({
    origin,
    count,
    gridSize,
    width,
    height,
    occupied: occupied.map(token => ({ x: token.x, y: token.y, width: token.width, height: token.height })),
    bounds,
    blocked,
    snap: grid?.isSquare === false ? snap : null
  });
  return {
    origin,
    corners,
    width,
    height,
    gridSize,
    requested: count,
    available: corners.length,
    complete: corners.length >= count && corners.length > 0
  };
}

/**
 * Revalidate that enough legal free squares are available at commit time before any import or write occurs.
 */
export function validateFormationCommit({ corners = [], requested = 1, atCenter = false } = {}) {
  const available = corners.length;
  if (!available)
    return {
      ok: false,
      reason: atCenter
        ? loc`There is no free square near the centre of the view.`
        : loc`There is no free square near that spot.`
    };
  if (available < requested)
    return {
      ok: false,
      reason: atCenter
        ? loc`Only ${available} of ${requested} legal free squares are available near the centre of the view. Pick a more open spot or place fewer copies.`
        : loc`Only ${available} of ${requested} legal free squares are available near that spot. Pick a more open spot or place fewer copies.`
    };
  return { ok: true, reason: "" };
}

/** True when Foundry's core `noCanvas` setting is enabled. */
function isNoCanvas(currentGame = globalThis.game) {
  try {
    return !!currentGame?.settings?.get?.("core", "noCanvas");
  } catch {
    return false;
  }
}

/** True when Foundry is running without a usable canvas (including core `noCanvas` mode). */
function canvasDisabled() {
  return isNoCanvas() || !globalThis.canvas?.ready || !globalThis.canvas?.scene;
}

/** Monotonic counter so a slower async placement request never supersedes a newer one. */
let placementGeneration = 0;
const pendingImports = new Map();

function importForPlacement(game, source) {
  // Overlapping requests for this source share the import until it settles.
  const key = source.uuid;
  if (!pendingImports.has(key)) {
    const pending = importKeepingSidebarTab(() =>
      game.actors.importFromCompendium(game.packs.get(source.pack), source.id, {}, { spycraft2Placing: true })
    ).finally(() => pendingImports.delete(key));
    pendingImports.set(key, pending);
  }
  return pendingImports.get(key);
}

/**
 * Place an NPC (prepared or chosen in dialog) onto the scene.
 * Reads prototype/squad metadata without importing from compendium; previews legal squares while picking;
 * Escape cancels with zero imports, actor creation, token creation, or initiative writes; revalidates legal
 * square count on commit before importing or writing anything.
 */
export async function placeNpcOnScene({
  uuid,
  copies = null,
  disposition = "hostile",
  hidden = false,
  fresh = false,
  join = null,
  combatId = null,
  preparedKey = null,
  mapId = null,
  atCenter = false,
  deps = {}
} = {}) {
  const currentGame = deps.game ?? globalThis.game;
  const currentCanvas = deps.canvas ?? globalThis.canvas;
  const currentUi = deps.ui ?? globalThis.ui;
  const resolveUuid = deps.fromUuid ?? globalThis.fromUuid;
  const pickPointFn = deps.pickScenePoint ?? pickScenePoint;
  const cancelPickFn = deps.cancelPick ?? cancelPick;
  const refuseFn = deps.refuse ?? refuse;
  const postUndoFn = deps.postUndo ?? postUndo;
  const confirmXp = deps.recordForXPAfterPlacing ?? recordForXPAfterPlacing;
  const getMissionFn = deps.getMission ?? getMission;
  const teamActorsFn = deps.teamActors ?? teamActors;
  const joinFightFn = deps.joinFight ?? joinFight;

  if (!currentGame?.user?.isGM) return null;
  if (!uuid) return refuseFn(loc`No NPC is chosen. Clear the search or pick one from the list.`);

  let noCanvas = false;
  try {
    noCanvas = !!currentGame.settings?.get?.("core", "noCanvas");
  } catch {
    // Setting may not be registered in headless tests.
  }
  if (noCanvas) return refuseFn(loc`The map canvas is disabled. Enable the canvas to place tokens.`);

  // Claim placement ownership before any async operation so slower requests cannot supersede newer ones.
  const myGen = ++placementGeneration;
  cancelPickFn();

  if (mapId && currentCanvas?.scene?.id !== mapId) {
    const targetScene = currentGame.scenes?.get?.(mapId);
    if (!targetScene) return refuseFn(loc`That prepared map is no longer in the world.`);
    await targetScene.view?.();
    if (myGen !== placementGeneration) return null;
  }
  if (!currentCanvas?.ready || !currentCanvas?.scene) return refuseFn(loc`View a scene first, then add the NPC to it.`);
  if (mapId && currentCanvas.scene.id !== mapId)
    return refuseFn(loc`Could not open the prepared map. View it first, then place the NPC.`);

  const sceneId = currentCanvas.scene.id;
  const fight = combatId ? (currentGame.combats?.get?.(combatId) ?? null) : (currentGame.combat ?? null);
  const expectedCombatId = combatId ?? fight?.id ?? null;
  const shouldJoin = join === null ? !!fight : !!join;
  const mission = getMissionFn();

  // Read-only lookup for preview dimensions and Minion squad count: never imports from compendium before commit.
  const sourceDoc = await resolveUuid(uuid);
  if (myGen !== placementGeneration) return null;
  if (sourceDoc?.type !== "npc") return refuseFn(loc`That NPC could not be found.`);
  const existingCopy = sourceDoc.pack && !fresh ? importedCopy(uuid, currentGame.actors, sourceDoc) : null;
  const previewSource = existingCopy ?? sourceDoc;
  const squad = previewSource.system?.npcProfile?.enabled
    ? minionSquad(previewSource.system.npcProfile.qualities, teamActorsFn(mission).length)
    : null;
  const typed = Math.trunc(Number(copies)) || 0;
  const count = Math.min(20, Math.max(1, typed || squad?.size || 1));
  const previewWidth = previewSource.prototypeToken?.width ?? 1;
  const previewHeight = previewSource.prototypeToken?.height ?? 1;

  const snap = point => currentCanvas.grid?.getTopLeftPoint?.(point) ?? point;
  let picked = null;
  if (!atCenter) {
    const prompt = loc`Click the spot on the map for ${previewSource.name} (×${count}). Right-drag moves the view; Esc cancels without placing.`;
    picked = await pickPointFn(prompt, {
      snap,
      preview: (point, origin = snap(point)) => {
        const liveScene = currentCanvas?.scene;
        if (!currentCanvas?.ready || !liveScene || liveScene.id !== sceneId) return null;
        return computeFormationPreview({
          point: origin,
          count,
          gridSize: currentCanvas.grid.size,
          width: previewWidth,
          height: previewHeight,
          occupied: [...liveScene.tokens],
          bounds: currentCanvas.dimensions?.sceneRect ?? null,
          blocked: wallBetween(origin, currentCanvas.grid.size, previewWidth, previewHeight),
          grid: currentCanvas.grid,
          snapped: true
        });
      }
    });
    if (picked === PICK_ESCAPED) {
      currentUi?.notifications?.info?.(loc`Placement cancelled. Nothing was added.`);
      return null;
    }
    if (!picked || picked === PICK_CANCELLED) {
      currentUi?.notifications?.info?.(loc`Nothing was placed: the map changed or another NPC placement started.`);
      return null;
    }
  }

  if (myGen !== placementGeneration) return null;
  // Revalidate scene identity and legal free squares against live tokens BEFORE any compendium import or write.
  const scene = currentCanvas?.scene;
  if (!currentCanvas?.ready || !scene || scene.id !== sceneId)
    return refuseFn(loc`The scene changed while placing. Nothing was added.`);

  const origin = atCenter
    ? viewCentreCorner({
        centre: currentCanvas.stage.pivot,
        gridSize: currentCanvas.grid.size,
        width: previewWidth,
        height: previewHeight,
        snap
      })
    : snap(picked);
  const others = [...scene.tokens];
  const formation = computeFormationPreview({
    point: origin,
    count,
    gridSize: currentCanvas.grid.size,
    width: previewWidth,
    height: previewHeight,
    occupied: others,
    bounds: currentCanvas.dimensions?.sceneRect ?? null,
    blocked: wallBetween(origin, currentCanvas.grid.size, previewWidth, previewHeight),
    grid: currentCanvas.grid,
    snapped: true
  });
  const check = validateFormationCommit({ corners: formation.corners, requested: count, atCenter });
  if (!check.ok) return refuseFn(check.reason);

  // Commit phase: reuse existing world copy of a compendium NPC unless a fresh copy was requested.
  let actor = sourceDoc;
  if (actor?.pack)
    actor =
      (fresh ? null : importedCopy(uuid, currentGame.actors, actor)) ?? (await importForPlacement(currentGame, actor));
  if (myGen !== placementGeneration) return null;
  if (actor?.type !== "npc") return refuseFn(loc`That NPC could not be found.`);

  const prototype = await actor.getTokenDocument();
  if (myGen !== placementGeneration) return null;
  // Revalidate scene, live occupancy, and actual token dimensions after async import/getTokenDocument().
  const liveScene = currentCanvas?.scene;
  if (!currentCanvas?.ready || !liveScene || liveScene.id !== sceneId)
    return refuseFn(loc`The scene changed while placing. Nothing was added.`);
  const actualWidth = prototype.width ?? previewWidth;
  const actualHeight = prototype.height ?? previewHeight;
  const liveOrigin = atCenter
    ? viewCentreCorner({
        centre: currentCanvas.stage.pivot,
        gridSize: currentCanvas.grid.size,
        width: actualWidth,
        height: actualHeight,
        snap
      })
    : snap(picked);
  const liveOthers = [...liveScene.tokens];
  const liveFormation = computeFormationPreview({
    point: liveOrigin,
    count,
    gridSize: currentCanvas.grid.size,
    width: actualWidth,
    height: actualHeight,
    occupied: liveOthers,
    bounds: currentCanvas.dimensions?.sceneRect ?? null,
    blocked: wallBetween(liveOrigin, currentCanvas.grid.size, actualWidth, actualHeight),
    grid: currentCanvas.grid,
    snapped: true
  });
  const liveCheck = validateFormationCommit({ corners: liveFormation.corners, requested: count, atCenter });
  if (!liveCheck.ok) return refuseFn(liveCheck.reason);

  const corners = liveFormation.corners;
  const names = numberedNames(
    prototype.name || actor.name,
    corners.length,
    liveOthers.filter(token => token.actorId === actor.id).map(token => token.name)
  );
  // A linked NPC already on the scene would share one health record with the new copy: the copy is its own person.
  const source = prototype.toObject();
  if (source.actorLink && liveOthers.some(token => token.actorId === actor.id)) source.actorLink = false;
  const tokens = await liveScene.createEmbeddedDocuments(
    "Token",
    placementData(source, {
      corners,
      names,
      disposition,
      hidden: !!hidden,
      commanderIndex: squad?.commander && corners.length > 1 ? 0 : null,
      preparedKey
    })
  );
  // Named as the map shows them: the tokens' own names, which can differ from the actor's.
  const placedNames = tokens.map(token => token.name).filter(Boolean);
  // Whole sentences, one after another: each part says one thing the placing did.
  const done = [
    placedNames.length && placedNames.length <= 3
      ? loc`Added ${placedNames.join(", ")} to ${scene.name}.`
      : loc`Added ${tokens.length} copies of ${placedNames[0] ?? characterName(actor)} to ${scene.name}.`
  ];
  if (!typed && squad) done.push(loc`They are a Minion squad the size of the team.`);
  else if (!typed) done.push(loc`How many was left blank, so one was placed.`);
  if (squad?.commander && corners.length > 1)
    done.push(loc`The first token is the squad's Commander, at Threat Level +2.`);
  let joined = false,
    combatants = null,
    recorded = null;
  // GC Console plan 4.3: with a story scene being played, an NPC that walks into the fight is Faced there (the scene
  // gives the reward), so recording it does not pre-set "met".
  const foughtIn = fightHandoff.added ? (fightHandoff.scene?.() ?? null) : null;
  // The mission run the placing happened in: if another starts while the XP question is open, nothing is recorded
  // or marked in it, and Undo names this run.
  const placedInRun = missionEpoch(),
    placedRun = foughtIn ? (fightHandoff.run?.() ?? undefined) : undefined,
    placedPlay = foughtIn ? fightHandoff.play?.(foughtIn) : undefined,
    sameRun = () => missionEpoch() === placedInRun && (!placedRun || fightHandoff.run?.() === placedRun);
  // Read before joining: a combatant joining a running fight is marked by the combat hook at once.
  const rowAtFirst = shouldJoin && fight ? structuredClone(antagonistRowFor(actor) ?? null) : null;
  let notFacedBefore = shouldJoin && fight && foughtIn ? (fightHandoff.notFaced?.([actor], foughtIn) ?? []) : [];
  if (shouldJoin && expectedCombatId) {
    // A fight ended or replaced meanwhile leaves the tokens placed without joining a different fight.
    const liveFight = currentGame.combats?.get?.(expectedCombatId) ?? null;
    const sameActive = currentGame.combat?.id === expectedCombatId;
    combatants = liveFight && sameActive ? await joinFightFn(liveFight, tokens).catch(() => null) : null;
    joined = !!combatants;
    done.push(joined ? loc`They joined the fight.` : loc`The fight has ended, so they did not join it.`);
  }
  // Recording for XP is its own decision, asked once the tokens stand on the map.
  if (
    (mission.name || mission.active) &&
    !antagonistRecorded(actor) &&
    (await confirmXp(actor, placedNames.length ? placedNames : [characterName(actor)])) &&
    sameRun()
  ) {
    // An NPC that walks straight into a fight has been faced.
    recorded = await recordAntagonist(actor, { encountered: joined && !foughtIn });
    const entry = recorded;
    done.push(
      entry?.xp
        ? loc`It counts toward mission XP.`
        : loc`It counts toward mission XP, at 0 XP until you enter its reward.`
    );
  }
  // A type already on the list is faced once it walks into a fight; Undo takes that mark back with the tokens.
  // A row recorded just now did not exist when the fight was joined: read it before the hand-off Faces it.
  if (recorded && joined && foughtIn) notFacedBefore = fightHandoff.notFaced?.([actor], foughtIn) ?? [];
  const wasOpen = !recorded && joined && rowAtFirst && !rowAtFirst.encountered ? rowAtFirst : null;
  // What this placing newly Faces in the story scene, for its Undo: only the keys that turned Faced since.
  let newlyFaced = [];
  if (joined && sameRun()) {
    const viaScene = foughtIn
      ? await Promise.resolve(
          recorded
            ? fightHandoff.added([actor], foughtIn, placedRun, placedPlay)
            : fightHandoff.faced?.([actor], foughtIn, placedRun, placedPlay)
        ).catch(() => 0)
      : 0;
    // No story scene took it (none played, or the write failed): marked met as today, so no XP is lost.
    if (!viaScene && sameRun()) {
      const met = await Promise.resolve(markAntagonistsFaced([actor])).catch(() => null);
      const row = antagonistRowFor(actor);
      const failed = met === null || (row && !row.encountered);
      if (row && (foughtIn || failed))
        currentUi?.notifications?.warn?.(
          !failed
            ? loc`${characterName(actor)} could not be marked Faced in the story scene; it counts as met. Set Faced in All at stake if needed.`
            : foughtIn
              ? loc`${characterName(actor)} could not be marked Faced or met. Set Faced in All at stake.`
              : loc`${characterName(actor)} could not be marked as met. Mark it met under Antagonists.`
        );
    } else if (viaScene && sameRun()) {
      const stillOpen = fightHandoff.notFaced?.([actor], foughtIn) ?? notFacedBefore;
      newlyFaced = notFacedBefore.filter(key => !stillOpen.includes(key));
    }
  }
  currentUi?.notifications?.info?.(done.join(" "));
  // The play of the story scene it was placed in: its Undo leaves the row alone once that story scene was replayed.
  const inPlay = foughtIn ? { sceneId: foughtIn, play: placedPlay } : {};
  // A slip (the wrong NPC, too many) is taken back from the note: the tokens go, and their combatants with them.
  await postUndoFn(
    tokens.length === 1
      ? loc`Placed ${characterName(actor)}`
      : loc`Placed ${tokens.length} copies of ${characterName(actor)}`,
    [],
    {
      // The antagonist row this placing recorded goes too; a row that was there before stays.
      ...(recorded ? { antagonist: { id: recorded.id, entry: null, period: placedInRun, ...inPlay } } : {}),
      // A row that was there before stays, but loses the faced mark this placing gave it.
      // Only when no story scene took the encounter: there, its Faced state below is what Undo takes back.
      ...(wasOpen && !newlyFaced.length && antagonistRowFor(actor)?.encountered
        ? { antagonist: { id: wasOpen.id, entry: wasOpen, period: placedInRun, ...inPlay } }
        : {}),
      // Its Faced state in the story scene goes too (only while it still reads Faced there).
      ...(newlyFaced.length
        ? { storyFaced: { sceneId: foughtIn, keys: newlyFaced, period: placedInRun, run: placedRun, play: placedPlay } }
        : {}),
      placedTokens: {
        scene: scene.id,
        ids: tokens.map(token => token.id),
        combat: joined ? fight.id : null,
        combatants: (combatants ?? []).map(combatant => combatant.id)
      }
    }
  ).catch(() => null);
  return tokens.length === 1 ? tokens[0] : tokens;
}

/**
 * Add NPC to scene: choose an NPC, how many and how it stands, then click the map (or choose Place at center).
 * `uuid`, `copies`, `disposition`, `hidden` and `mapId` fill the dialog in; the GC can change them before placing.
 */
export async function addNpcToScene({
  uuid = null,
  copies = null,
  disposition = "hostile",
  hidden = false,
  mapId = null,
  preparedKey = null
} = {}) {
  if (!game.user.isGM) return null;
  if (isNoCanvas()) return refuse(loc`The map canvas is disabled. Enable the canvas to place tokens.`);
  if (canvasDisabled() && !mapId) return refuse(loc`View a scene first, then add the NPC to it.`);
  const openedSceneId = canvas?.scene?.id ?? null;
  const choices = await npcChoices();
  if (!choices.length) return refuse(loc`There are no NPCs in the world or in the NPC compendiums.`);
  const groups = new Map();
  for (const choice of choices) groups.set(choice.source, [...(groups.get(choice.source) ?? []), choice]);
  const fight = game.combat ?? null;
  const offeredCombatId = fight?.id ?? null;
  const chosenDisposition = ["hostile", "neutral", "friendly", "keep"].includes(disposition) ? disposition : "hostile";
  const input = await cancellable(systemDialog.input, {
    window: { title: loc`Add NPC to scene` },
    position: { width: 560 },
    rejectClose: false,
    ok: { label: loc`Place on the scene` },
    buttons: [
      {
        action: "center",
        label: loc`Place at center`,
        callback: (_event, button) => ({ ...formValues(button.form), atCenter: true })
      },
      cancelButton()
    ],
    render: (_event, dialog) => {
      freeCancel(dialog?.element);
      // An entry with no NPC picked stays open with the reason, so the search and the other choices are kept.
      holdUntilValid(dialog?.element, values =>
        values.uuid ? "" : loc`No NPC is chosen. Clear the search or pick one from the list.`
      );
      return filterList(dialog);
    },
    content: `<div class="spycraft2-roll-options"><label>${loc`Search`} <input name="search" type="search" autocomplete="off" autofocus /></label><label>${loc`NPC`} <select name="uuid" size="10" class="sc2-pick-list">${[
      ...groups
    ]
      .map(
        ([source, rows]) =>
          `<optgroup label="${esc(source)}">${rows.map(row => `<option value="${esc(row.uuid)}"${uuid && row.uuid === uuid ? " selected" : ""}>${esc(row.name)}${row.kind ? ` (${esc(row.kind)})` : ""}</option>`).join("")}</optgroup>`
      )
      .join("")}</select></label>
      <label>${loc`How many`} <input name="copies" type="number" min="1" max="20"${Number.isSafeInteger(copies) && copies >= 1 ? ` value="${Math.min(copies, 20)}"` : ""} placeholder="${esc(loc`1, or a Minion squad`)}" /></label>
      <label>${loc`Stands toward the team as`} <select name="disposition">
        <option value="hostile"${chosenDisposition === "hostile" ? " selected" : ""}>${loc`Hostile`}</option>
        <option value="neutral"${chosenDisposition === "neutral" ? " selected" : ""}>${loc`Neutral`}</option>
        <option value="friendly"${chosenDisposition === "friendly" ? " selected" : ""}>${loc`Friendly`}</option>
        <option value="keep"${chosenDisposition === "keep" ? " selected" : ""} data-detail="${esc(loc`Use the disposition already set on this NPC's token.`)}">${loc`Keep token default`}</option>
      </select></label>
      <label><input type="checkbox" name="hidden"${hidden ? " checked" : ""} /> ${loc`Hidden from the players`}</label>
      <label><input type="checkbox" name="fresh" /> ${loc`A compendium NPC already in this world: import a fresh copy instead of reusing it`}</label>
      ${fight ? `<label><input type="checkbox" name="join" checked /> ${loc`Join the fight on the tracker`}</label>` : ""}
      <p class="hint">${loc`A compendium NPC is imported once and reused after that.`}
      ${loc`Then click a spot on the map (Esc cancels without placing), or use Place at center; tokens fill legal free squares around it, numbered when several.`}
      ${loc`Left blank, a Minion comes as a squad the team's size (twice that with Horde), one of them its Commander if it has that quality (pp.447–448).`}</p></div>`
  });
  if (!input) return null;
  if (!input.uuid) return refuse(loc`No NPC is chosen. Clear the search or pick one from the list.`);
  // The dialog does not block the map: when placing on the viewed scene, it must still be the scene it opened for.
  if (!mapId && (!canvas?.ready || !canvas?.scene || canvas.scene.id !== openedSceneId))
    return refuse(loc`The scene changed while the dialog was open. Nothing was added.`);
  return placeNpcOnScene({
    uuid: input.uuid,
    copies: input.copies,
    disposition: input.disposition,
    hidden: !!input.hidden,
    fresh: !!input.fresh,
    join: offeredCombatId ? !!input.join : false,
    combatId: offeredCombatId,
    preparedKey: uuid && input.uuid === uuid ? preparedKey : null,
    mapId,
    atCenter: !!input.atCenter
  });
}

/**
 * Foundry shows the Actors directory after an import from a compendium. The GC asked from the GC Console (or any other
 * tab) and is working there: the sidebar goes back to the tab it was on.
 */
async function importKeepingSidebarTab(run) {
  const sidebar = globalThis.ui?.sidebar,
    before = sidebar?.tabGroups?.primary;
  try {
    return await run();
  } finally {
    if (before && sidebar?.tabGroups?.primary !== before) sidebar.changeTab?.(before, "primary");
  }
}

/**
 * An NPC dragged from the Actors directory or a compendium onto the GC Console opens Add NPC to map with that NPC
 * chosen, which also lists it on the mission; nothing happens unasked. Wired once per drawn element.
 */
export function wireNpcDrop(element) {
  if (!element || element.dataset.sc2NpcDrop) return;
  element.dataset.sc2NpcDrop = "true";
  const clear = () => element.classList.remove("gc-drop-target");
  element.addEventListener("dragover", event => {
    if (![...(event.dataTransfer?.types ?? [])].includes("text/plain")) return;
    event.preventDefault();
    element.classList.add("gc-drop-target");
  });
  element.addEventListener("dragleave", event => {
    if (!event.relatedTarget || !element.contains(event.relatedTarget)) clear();
  });
  element.addEventListener("drop", async event => {
    clear();
    let data;
    try {
      data = JSON.parse(event.dataTransfer?.getData("text/plain") || "null");
    } catch {
      return;
    }
    if (data?.type !== "Actor" || !data.uuid) return;
    event.preventDefault();
    const actor = await fromUuid(data.uuid);
    if (actor?.type !== "npc") return refuse(loc`Only an NPC can be dropped on the GC Console.`);
    try {
      await addNpcToScene({ uuid: actor.uuid });
    } catch (error) {
      refuse(error.message);
    }
  });
}
