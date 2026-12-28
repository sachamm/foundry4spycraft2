/**
 * Measuring from the scene: the roll dialogs open with the distance, adjacency and flanking the tokens show, and a
 * blast lists who it reaches. Everything measured is a starting value the player can change; with no scene, no
 * token for the character or no single target, the dialogs open as they always did.
 */
import { readSetting } from "../settings.mjs";
import { actorOutOfFight } from "../rules/condition-context.mjs";
import { refuse } from "../error-notices.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import {
  COVER,
  adjacent,
  blastFootprintCells,
  blastRings,
  blastTargets,
  inLineOfFire,
  coverGrade,
  coverPoints,
  distanceFeet,
  engagedInMelee,
  flankingEligibilityPlan,
  normalizeDiagonalRule,
  occupiedGridDistance,
  tokenBox,
  tokenReachFeet,
  withinReach
} from "../rules/map.mjs";
import { uncannyDodgePlan } from "../rules/save-avoidance.mjs";
import { whirlingStancePlan } from "../rules/whirling-stance.mjs";
import { blastIncrementFeet } from "../rules/combat-actions.mjs";
import { currentCampaignRules } from "../rules/gc/campaign.mjs";
import { sealGCAdjudicationSecret } from "./gc/client-secrets.mjs";
import {
  attachPublicRegionSnapshot,
  combineSceneryCover,
  evaluatePathObscurants,
  evaluateRegionCover,
  evaluateTacticalSensoryDefense,
  getCachedPointEnvironment,
  stripConcealedRegionData,
  stripConcealedTags
} from "../data/region-tactical.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { numberedName } from "./token-labels.mjs";
import { readiedRangedWeapons } from "../rules/readied-weapons.mjs";
import { cqbRangedWeapon } from "../rules/cqb.mjs";
import { tokenSeen } from "./sight.mjs";

const SETTING = "mapMeasure";

/** Register the client setting that turns map measurement off. Call during `init`. */
export function registerMapSettings() {
  game.settings.register("spycraft2", SETTING, {
    name: "SPYCRAFT.Settings.MapMeasure.Name",
    hint: "SPYCRAFT.Settings.MapMeasure.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });
}

function enabled() {
  return readSetting(SETTING, true) !== false;
}

/** Whether there is a scene to measure on. */
export function mapAvailable() {
  return enabled() && !!globalThis.canvas?.ready && !!canvas.scene && canvas.grid?.size > 0;
}

const gridFacts = () => ({
  size: canvas.grid.size,
  distance: canvas.grid.distance ?? canvas.scene.grid?.distance ?? 5
});
export const boxOf = token =>
  tokenBox(
    {
      x: token.document.x,
      y: token.document.y,
      width: token.document.width,
      height: token.document.height,
      elevation: token.document.elevation
    },
    gridFacts()
  );

/** How the scene counts diagonal steps, as the measuring rules name it (defaults to 5/10 alternating, pp.325–326). */
export function diagonalRule(scene = globalThis.canvas?.scene) {
  const rule =
    scene && scene !== globalThis.canvas?.scene
      ? scene.grid?.diagonals
      : (globalThis.canvas?.grid?.diagonals ?? scene?.grid?.diagonals);
  return normalizeDiagonalRule(rule);
}

/** Whether an existing scene still uses non-alternating diagonals without an explicit per-scene GC override. */
export function sceneNeedsDiagonalMigration(scene = globalThis.canvas?.scene) {
  if (!scene || scene.flags?.spycraft2?.diagonalOverride === true) return false;
  const alternating = globalThis.CONST?.GRID_DIAGONALS?.ALTERNATING_1 ?? 4;
  return scene.grid?.diagonals !== alternating;
}

/** One-click GC scene migration to Spycraft 2.0's 5/10 alternating diagonal rule while preserving per-scene overrides. */
export async function migrateSceneDiagonals(scene = globalThis.canvas?.scene, { force = false } = {}) {
  if (!globalThis.game?.user?.isGM || !scene?.update) return false;
  if (!force && scene.flags?.spycraft2?.diagonalOverride === true) return false;
  const alternating = globalThis.CONST?.GRID_DIAGONALS?.ALTERNATING_1 ?? 4;
  if (scene.grid?.diagonals === alternating) return false;
  await scene.update({ "grid.diagonals": alternating });
  return true;
}

/**
 * Resolve a participant's explicit scene token without silently substituting the first token when a linked actor has
 * multiple tokens on the scene.
 */
export function resolveExplicitToken(actor, { tokenUuid = "", tokenId = "", preferControlled = true } = {}) {
  if (!mapAvailable() || !actor) return { status: "unavailable", token: null, reason: "map-unavailable" };
  const tokens = actor.getActiveTokens?.(true) ?? [];
  if (tokenUuid) {
    const matchesActor = token => !actor?.uuid || token.actor?.uuid === actor.uuid || token.actor === actor;
    const exact =
      tokens.find(token => token.document?.uuid === tokenUuid || token.uuid === tokenUuid) ??
      (globalThis.canvas?.tokens?.placeables ?? []).find(
        token => matchesActor(token) && (token.document?.uuid === tokenUuid || token.uuid === tokenUuid)
      ) ??
      null;
    return exact
      ? { status: "known", token: exact, reason: "" }
      : { status: "missing", token: null, reason: "token-not-on-scene" };
  }
  if (tokenId) {
    const matchesActor = token => !actor?.uuid || token.actor?.uuid === actor.uuid || token.actor === actor;
    const exact =
      tokens.find(token => token.id === tokenId || token.document?.id === tokenId) ??
      (globalThis.canvas?.tokens?.placeables ?? []).find(
        token => matchesActor(token) && (token.id === tokenId || token.document?.id === tokenId)
      ) ??
      null;
    return exact
      ? { status: "known", token: exact, reason: "" }
      : { status: "missing", token: null, reason: "token-not-on-scene" };
  }
  if (!tokens.length) return { status: "missing", token: null, reason: "no-token" };
  if (tokens.length === 1) return { status: "known", token: tokens[0], reason: "" };
  if (preferControlled) {
    const controlled = tokens.filter(token => token.controlled);
    if (controlled.length === 1) return { status: "known", token: controlled[0], reason: "" };
  }
  const targeted = tokens.filter(token => globalThis.game?.user?.targets?.has?.(token));
  if (targeted.length === 1) return { status: "known", token: targeted[0], reason: "" };
  return {
    status: "ambiguous",
    token: null,
    reason: "multiple-tokens",
    candidates: tokens.map(token => token.document?.uuid ?? token.id)
  };
}

/** The character's token on this scene: one the user controls if there is one, otherwise the first. */
export function actorToken(actor) {
  if (!mapAvailable() || !actor) return null;
  const tokens = actor.getActiveTokens?.(true) ?? [];
  return tokens.find(token => token.controlled) ?? tokens[0] ?? null;
}

/** The one token the user has targeted, or null when there is none or more than one. */
export function targetedToken() {
  const targets = [...(game.user?.targets ?? [])];
  return targets.length === 1 ? targets[0] : null;
}

/** The targeted tokens this user can actually see now (`tokenSeen()`). */
export function visibleTargetedTokens(targets = globalThis.game?.user?.targets) {
  return [...(targets ?? [])].filter(token => token && tokenSeen(token));
}

/** Whether the user still has a targeted token that has left their sight (never discloses who or why). */
export function hasStaleUnseenTarget(targets = globalThis.game?.user?.targets) {
  return [...(targets ?? [])].some(token => token && !tokenSeen(token));
}

/** Non-disclosing polite status text when a targeted token leaves sight (W2.3a). */
export const staleTargetNoticeText = () => loc`Your target isn't visible to you. Choose another or ask the GC.`;

/**
 * Tri-state collision check between two points in feet.
 * Collision backend errors or missing map/backend return `{ status: "unknown" }` and never silently resolve as clear.
 */
export function wallCheck(from, to, type) {
  if (!mapAvailable()) return { status: "unknown", blocked: null, reason: "map-unavailable" };
  try {
    const backend = globalThis.CONFIG?.Canvas?.polygonBackends?.[type];
    if (!backend || typeof backend.testCollision !== "function") {
      return { status: "unknown", blocked: null, reason: "collision-backend-unavailable" };
    }
    const feet = gridFacts().size / gridFacts().distance,
      a = { x: from.x * feet, y: from.y * feet },
      b = { x: to.x * feet, y: to.y * feet };
    return { status: "known", blocked: !!backend.testCollision(a, b, { type, mode: "any" }), reason: "" };
  } catch (error) {
    return { status: "unknown", blocked: null, reason: error?.message || "collision-error" };
  }
}

/** Whether a wall of this kind stands between two points given in feet. */
function wallBetween(from, to, type) {
  const check = wallCheck(from, to, type);
  return check.status === "known" ? check.blocked : false;
}
const boxCentre = box => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
const tokenUnable = token => actorOutOfFight(token.actor) || token.document?.combatant?.isDefeated === true;
export const tokenLevelId = token =>
  token?.document?.level ?? token?.document?.flags?.spycraft2?.level ?? token?.level ?? null;
const sceneRegions = () => (globalThis.canvas?.scene?.regions ? [...globalThis.canvas.scene.regions] : []);

/**
 * Measure tri-state scenery cover (walls + Foundry v14 tactical Scene Regions) between two explicit tokens.
 * Combines wall and region cover as `max(wallGrade, regionGrade)` (scenery never adds) and never collapses wall
 * collision failures to grade 0 unless a known region already grants Total cover.
 */
export function coverCheckTokens(
  attacker,
  target,
  {
    allowPartialBarrierHugging,
    viewerIsGM = globalThis.game?.user?.isGM === true,
    attackerBoxOverride = null,
    attackerLevelIdOverride = undefined
  } = {}
) {
  const base = {
    attackerTokenUuid: attacker?.document?.uuid ?? attacker?.uuid ?? "",
    targetTokenUuid: target?.document?.uuid ?? target?.uuid ?? "",
    sceneUuid: globalThis.canvas?.scene?.uuid ?? ""
  };
  if (!mapAvailable() || !attacker || !target || attacker === target) {
    return { status: "unknown", grade: null, id: "unknown", reason: "map-unavailable", ...base };
  }
  const grid = gridFacts(),
    a = attackerBoxOverride ?? boxOf(attacker),
    t = boxOf(target),
    centre = boxCentre(a);
  const points = coverPoints(t);
  let blocked = 0;
  let wallCover = null;
  for (const point of points) {
    const res = wallCheck(centre, point, "sight");
    if (res.status !== "known") {
      wallCover = { status: "unknown", grade: null, id: "unknown", reason: res.reason };
      break;
    }
    if (res.blocked) blocked += 1;
  }
  if (!wallCover) {
    const wallGrade = coverGrade(blocked, points.length);
    wallCover = { status: "known", grade: wallGrade, id: COVER[wallGrade].id, reason: "" };
  }
  const regions = sceneRegions();
  const regionCover = regions.length
    ? evaluateRegionCover({
        regions,
        attackerBox: a,
        targetBox: t,
        grid,
        attackerElevation: a.elevation,
        targetElevation: t.elevation,
        attackerLevelId: attackerLevelIdOverride !== undefined ? attackerLevelIdOverride : tokenLevelId(attacker),
        targetLevelId: tokenLevelId(target),
        viewerIsGM,
        ...(allowPartialBarrierHugging !== undefined ? { allowPartialBarrierHugging } : {})
      })
    : { grade: 0, id: "none", sources: [], ignoredBarriers: [], hasConcealedSources: false };
  const combined = combineSceneryCover(wallCover, regionCover);
  return { ...combined, ...base };
}

/**
 * Measure cached Foundry v14 tactical environment (lighting, path/occupied obscurants, terrain, structured tags,
 * and Table 5.14 sensory Defense) between two explicit tokens. Concealed/GM-hidden regions and tags are stripped
 * automatically for non-GC clients.
 */
export function measureTacticalEnvironment(
  attacker,
  target,
  { viewerIsGM = globalThis.game?.user?.isGM === true, approvedLightOverride = "", lightSampler = null } = {}
) {
  if (!mapAvailable() || !attacker || !target) return null;
  const scene = globalThis.canvas.scene;
  const grid = gridFacts();
  const scale = grid.size / grid.distance;
  const a = boxOf(attacker),
    t = boxOf(target);
  const aCentre = boxCentre(a),
    tCentre = boxCentre(t);
  const attackerPointPx = { x: aCentre.x * scale, y: aCentre.y * scale };
  const targetPointPx = { x: tCentre.x * scale, y: tCentre.y * scale };
  const attackerLevelId = tokenLevelId(attacker),
    targetLevelId = tokenLevelId(target);
  const atkEnv = getCachedPointEnvironment({
    scene,
    pointPx: attackerPointPx,
    gridSize: grid.size,
    elevation: a.elevation,
    levelId: attackerLevelId,
    viewerIsGM,
    approvedLightOverride,
    lightSampler
  });
  const tgtEnv = getCachedPointEnvironment({
    scene,
    pointPx: targetPointPx,
    gridSize: grid.size,
    elevation: t.elevation,
    levelId: targetLevelId,
    viewerIsGM,
    approvedLightOverride,
    lightSampler
  });
  const obscurants = evaluatePathObscurants({
    regions: sceneRegions(),
    attackerPointPx,
    targetPointPx,
    attackerElevation: a.elevation,
    targetElevation: t.elevation,
    attackerLevelId,
    targetLevelId,
    gridSize: grid.size,
    viewerIsGM
  });
  const lighting = tgtEnv.lighting.status !== "unknown" ? tgtEnv.lighting : atkEnv.lighting;
  const tags = stripConcealedTags([...(tgtEnv.tags ?? []), ...(atkEnv.tags ?? [])], { viewerIsGM });
  const measuredDistance = distanceFeet(a, t, { square: grid.distance, diagonal: diagonalRule() });
  const targetType = target.actor?.type ?? "";
  const targetCharacter = targetType === "agent" || targetType === "npc";
  const sensoryDefense = evaluateTacticalSensoryDefense(attacker.actor?.system ?? {}, {
    lighting,
    obscurants,
    targetCharacter,
    distanceFeet: measuredDistance
  });
  const hasConcealedSources =
    atkEnv.hasConcealedSources || tgtEnv.hasConcealedSources || obscurants.hasConcealedSources;
  const result = {
    lighting,
    obscurants,
    terrainMultiplier: {
      attacker: atkEnv.terrainMultiplier,
      target: tgtEnv.terrainMultiplier
    },
    tags,
    regions: [...(tgtEnv.regions ?? []), ...(atkEnv.regions ?? [])],
    sensoryDefense,
    hasConcealedSources
  };
  if (viewerIsGM && hasConcealedSources) {
    attachPublicRegionSnapshot(
      result,
      measureTacticalEnvironment(attacker, target, { viewerIsGM: false, approvedLightOverride, lightSampler })
    );
  }
  return result;
}

/** Tri-state wall cover between two actors (p.345), honoring explicit token selection when linked actors repeat. */
export function coverCheck(
  attackerActor,
  targetActor,
  { tokenId = null, attackerTokenUuid = "", targetTokenUuid = "" } = {}
) {
  const base = {
    attackerTokenUuid: attackerTokenUuid || "",
    targetTokenUuid: targetTokenUuid || "",
    sceneUuid: globalThis.canvas?.scene?.uuid ?? ""
  };
  if (!mapAvailable() || !attackerActor || !targetActor) {
    return { status: "unknown", grade: null, id: "unknown", reason: "map-unavailable", ...base };
  }
  const atk = resolveExplicitToken(attackerActor, { tokenUuid: attackerTokenUuid, tokenId: tokenId || "" });
  if (atk.status !== "known") return { status: "unknown", grade: null, id: "unknown", reason: atk.reason, ...base };
  const tgt = resolveExplicitToken(targetActor, { tokenUuid: targetTokenUuid, preferControlled: false });
  if (tgt.status !== "known") {
    return {
      status: "unknown",
      grade: null,
      id: "unknown",
      reason: tgt.reason,
      ...base,
      attackerTokenUuid: atk.token.document?.uuid ?? atk.token.id ?? ""
    };
  }
  return coverCheckTokens(atk.token, tgt.token);
}

function occupiedOffsetsOf(token) {
  try {
    const offsets = token?.document?.getOccupiedGridSpaceOffsets?.();
    if (Array.isArray(offsets) && offsets.length) return offsets.map(o => ({ i: o.i, j: o.j }));
  } catch {
    /* fallback to box coordinates when running without Foundry Grid */
  }
  return null;
}

function participantSnapshot(token, actor = token?.actor) {
  const doc = token?.document ?? {};
  const offsets = occupiedOffsetsOf(token);
  return {
    actorUuid: actor?.uuid ?? "",
    tokenUuid: doc.uuid ?? token?.uuid ?? "",
    combatantUuid: doc.combatant?.uuid ?? "",
    position:
      Number.isFinite(doc.x) && Number.isFinite(doc.y)
        ? { x: doc.x, y: doc.y, width: doc.width, height: doc.height }
        : null,
    elevation: Number(doc.elevation) || 0,
    level: doc.level ?? doc.flags?.spycraft2?.level ?? null,
    ...(offsets ? { occupiedOffsets: offsets } : {})
  };
}

/**
 * Build a versioned canonical `attackContext` snapshot at declaration time (W1.3).
 * Records explicit token/actor/combatant identity, occupied offsets, geometry, environment, modifiers and overrides.
 */
export function buildAttackContext({
  operationId = "",
  revision = 1,
  attackerActor = null,
  targetActor = null,
  attackerToken = null,
  targetToken = null,
  weaponUuid = "",
  action = "",
  environment = {},
  modifiers = [],
  overrides = {}
} = {}) {
  const combat = globalThis.game?.combat ?? null;
  const atk = attackerToken
    ? { status: "known", token: attackerToken }
    : resolveExplicitToken(attackerActor, { preferControlled: true });
  const tgt = targetToken
    ? { status: "known", token: targetToken }
    : resolveExplicitToken(targetActor, { preferControlled: false });
  let geometry = {
    status: "unknown",
    reason: atk.status !== "known" ? atk.reason : tgt.status !== "known" ? tgt.reason : "map-unavailable",
    distanceFeet: null,
    adjacent: null,
    diagonal: diagonalRule(),
    cover: { status: "unknown", grade: null, id: "unknown", reason: "map-unavailable" }
  };
  if (mapAvailable() && atk.status === "known" && tgt.status === "known" && atk.token !== tgt.token) {
    const aBox = boxOf(atk.token),
      tBox = boxOf(tgt.token);
    const aOffsets = occupiedOffsetsOf(atk.token),
      tOffsets = occupiedOffsetsOf(tgt.token);
    const square = gridFacts().distance,
      diag = diagonalRule();
    const dist =
      aOffsets && tOffsets
        ? occupiedGridDistance(
            { offsets: aOffsets, elevation: aBox.elevation },
            { offsets: tOffsets, elevation: tBox.elevation },
            { square, diagonal: diag }
          )
        : distanceFeet(aBox, tBox, { square, diagonal: diag });
    const cover = coverCheckTokens(atk.token, tgt.token, { viewerIsGM: false });
    geometry = {
      status: cover.status === "known" ? "known" : "unknown",
      reason: cover.reason,
      distanceFeet: dist,
      adjacent: adjacent(aBox, tBox),
      diagonal: diag,
      cover
    };
  }
  const approvedLightOverride =
    environment?.lighting?.status === "override" && environment.lighting.ambientLight
      ? environment.lighting.ambientLight
      : "";
  let resolvedEnvironment = environment && Object.keys(environment).length ? stripConcealedRegionData(environment) : {};
  const canMeasurePublic =
    mapAvailable() && atk.status === "known" && tgt.status === "known" && atk.token !== tgt.token;
  if (canMeasurePublic && (!Object.keys(resolvedEnvironment).length || environment?.hasConcealedSources === true)) {
    // Shared attackContext snapshots always recompute public environment when missing or supplied with concealed data (§1.3),
    // while preserving any explicitly approved lighting override.
    resolvedEnvironment =
      measureTacticalEnvironment(atk.token, tgt.token, { viewerIsGM: false, approvedLightOverride }) ?? {};
  }
  return {
    version: 1,
    operationId: String(operationId || globalThis.foundry?.utils?.randomID?.() || `atk-${Date.now()}`),
    revision: Math.max(1, Math.trunc(Number(revision) || 1)),
    combatUuid: combat?.uuid ?? "",
    round: combat?.round ?? null,
    turn: combat?.turn ?? null,
    sceneUuid: globalThis.canvas?.scene?.uuid ?? "",
    attacker: participantSnapshot(atk.token, attackerActor ?? atk.token?.actor),
    target: participantSnapshot(tgt.token, targetActor ?? tgt.token?.actor),
    weaponUuid: String(weaponUuid || ""),
    action: String(action || ""),
    geometry,
    environment: structuredClone(resolvedEnvironment),
    modifiers: structuredClone(modifiers ?? []),
    overrides: structuredClone(overrides ?? {})
  };
}

/**
 * Revalidate a recorded `attackContext` against current live scene geometry before settlement.
 * Returns `{ status: "match" | "drifted" | "unknown", changes, snapshot, current }`.
 */
export function recheckAttackContext(snapshot) {
  if (!snapshot || !mapAvailable()) {
    return { status: "unknown", changes: ["map-unavailable"], snapshot, current: null };
  }
  if (snapshot.sceneUuid && globalThis.canvas?.scene?.uuid && snapshot.sceneUuid !== globalThis.canvas.scene.uuid) {
    return { status: "unknown", changes: ["scene-changed"], snapshot, current: null };
  }
  const tokens = globalThis.canvas?.tokens?.placeables ?? [];
  const findByUuid = uuid => (uuid ? (tokens.find(t => (t.document?.uuid ?? t.uuid) === uuid) ?? null) : null);
  const atkToken = findByUuid(snapshot.attacker?.tokenUuid);
  const tgtToken = findByUuid(snapshot.target?.tokenUuid);
  if (!atkToken || !tgtToken) {
    return { status: "unknown", changes: ["token-missing"], snapshot, current: null };
  }
  const current = buildAttackContext({
    operationId: snapshot.operationId,
    revision: snapshot.revision,
    attackerToken: atkToken,
    targetToken: tgtToken,
    weaponUuid: snapshot.weaponUuid,
    action: snapshot.action
  });
  if (current.geometry.status !== "known") {
    return { status: "unknown", changes: [current.geometry.reason || "geometry-unknown"], snapshot, current };
  }
  const changes = [];
  if (snapshot.geometry?.distanceFeet !== current.geometry.distanceFeet) changes.push("distance");
  if (snapshot.geometry?.adjacent !== current.geometry.adjacent) changes.push("adjacent");
  if (snapshot.geometry?.cover?.grade !== current.geometry.cover?.grade) changes.push("cover");
  if (
    snapshot.attacker?.position?.x !== current.attacker?.position?.x ||
    snapshot.attacker?.position?.y !== current.attacker?.position?.y ||
    JSON.stringify(snapshot.attacker?.occupiedOffsets ?? []) !== JSON.stringify(current.attacker?.occupiedOffsets ?? [])
  )
    changes.push("attacker-position");
  if (
    snapshot.target?.position?.x !== current.target?.position?.x ||
    snapshot.target?.position?.y !== current.target?.position?.y ||
    JSON.stringify(snapshot.target?.occupiedOffsets ?? []) !== JSON.stringify(current.target?.occupiedOffsets ?? [])
  )
    changes.push("target-position");
  if (snapshot.attacker?.elevation !== current.attacker?.elevation) changes.push("attacker-elevation");
  if (snapshot.target?.elevation !== current.target?.elevation) changes.push("target-elevation");
  if (snapshot.attacker?.level !== current.attacker?.level) changes.push("attacker-level");
  if (snapshot.target?.level !== current.target?.level) changes.push("target-level");
  return {
    status: changes.length ? "drifted" : "match",
    changes,
    snapshot,
    current
  };
}

/** Build an engagement/flanking participant descriptor for a canvas token. */
export function tokenParticipant(
  token,
  { explicitReachFeet = null, viewerIsGM = globalThis.game?.user?.isGM === true, boxOverride = null } = {}
) {
  const actor = token?.actor;
  const items = [...(actor?.items ?? [])];
  let ranged = [];
  let weaponReadOk = true;
  try {
    ranged = readiedRangedWeapons(actor?.system, items);
  } catch {
    weaponReadOk = false;
  }
  const hasMeleeWeapon = items.some(
    item =>
      item.type === "weapon" &&
      item.system?.equipped === true &&
      item.system?.carried !== false &&
      !cqbRangedWeapon(item.system ?? {})
  );
  const careerLevel =
    actor?.type === "npc"
      ? (actor?.system?.effectiveThreatLevel ?? actor?.system?.threatLevel ?? null)
      : (actor?.system?.level ?? null);
  let uncanny = { cannotBeFlanked: false };
  if (actor?.system) {
    try {
      uncanny = uncannyDodgePlan(actor.system);
    } catch {
      uncanny = { cannotBeFlanked: false };
    }
  }
  let whirling = { stance: false };
  if (actor?.system) {
    try {
      const whirlingSystem =
        actor.type === "npc"
          ? { ...actor.system, level: Number.isSafeInteger(careerLevel) ? careerLevel : (actor.system.level ?? 1) }
          : actor.system;
      whirling = whirlingStancePlan(whirlingSystem);
    } catch {
      whirling = { stance: false };
    }
  }
  return {
    id: token.id,
    name: numberedName(token.name, token.document),
    token,
    actor,
    box: boxOverride ?? boxOf(token),
    disposition: token.document?.disposition ?? 0,
    hidden: token.document?.hidden === true,
    defeated: tokenUnable(token),
    statuses: actor?.statuses,
    seenByViewer: viewerIsGM ? true : tokenSeen(token),
    reachFeet: tokenReachFeet(actor, { explicitReachFeet }),
    cqbFeet: actor?.system?.cqbRange ?? 30,
    canFlankMelee: weaponReadOk && (hasMeleeWeapon || ranged.length === 0),
    canFlankRanged: weaponReadOk && ranged.length > 0,
    cannotBeFlanked: uncanny.cannotBeFlanked === true,
    whirlingStance: Boolean(whirling.stance),
    careerLevel,
    isNpc: actor?.type === "npc",
    immunityRevealed: token.document?.flags?.spycraft2?.flankingImmunityRevealed === true
  };
}

/** Whether this character's token is engaged in melee on the scene shown (within its own Reach, unobstructed, p.326). */
export function besideOpponent(actor, { reachFeet = null } = {}) {
  try {
    const own = actorToken(actor);
    if (!own) return false;
    const subject = tokenParticipant(own, { explicitReachFeet: reachFeet });
    const others = (globalThis.canvas?.tokens?.placeables ?? [])
      .filter(token => token !== own)
      .map(token => tokenParticipant(token));
    return engagedInMelee(subject, others, {
      wallBlocked: (a, b) => wallBetween(boxCentre(a.box), boxCentre(b.box), "move")
    });
  } catch {
    return false;
  }
}

/** Select the two tokens without changing targets; honor the attack card's speaker token. */
function tokensBetween(attackerActor, targetActor, tokenId) {
  if (!mapAvailable() || !attackerActor || !targetActor) return null;
  const tokens = attackerActor.getActiveTokens?.(true) ?? [];
  const attacker = tokens.find(token => token.id === tokenId) ?? actorToken(attackerActor),
    targets = targetActor.getActiveTokens?.(true) ?? [],
    target = targets.find(token => game.user?.targets?.has?.(token)) ?? targets[0];
  if (!attacker || !target || attacker === target) return null;
  return { attacker, target };
}

/** Wall cover as a grade 0–4, or null when this scene cannot provide a measurement or collision fails (p.345). */
export function coverBetween(
  attackerActor,
  targetActor,
  { tokenId = null, attackerTokenUuid = "", targetTokenUuid = "" } = {}
) {
  const pair = tokensBetween(attackerActor, targetActor, tokenId);
  if (!pair) return null;
  const check =
    attackerTokenUuid || targetTokenUuid
      ? coverCheck(attackerActor, targetActor, { tokenId, attackerTokenUuid, targetTokenUuid })
      : coverCheckTokens(pair.attacker, pair.target);
  return check.status === "known" ? check.grade : null;
}

/** Adjacency to this attacker's speaker token, without changing the player's targets. */
export function adjacentBetween(attackerActor, targetActor, { tokenId = null } = {}) {
  const pair = tokensBetween(attackerActor, targetActor, tokenId);
  return pair ? adjacent(boxOf(pair.attacker), boxOf(pair.target)) : null;
}

/**
 * What the scene shows about an attack by this character on the targeted token.
 * A player is told nothing about a token they cannot see now: a target out of sight is not measured, and others out
 * of sight are left out of the flanking partners, the line of fire and the melee around the two.
 * @returns {object|null} null when it cannot be measured
 */
export function measureAttack(actor, { melee = false, reachFeet = null } = {}, chosen = null) {
  const attacker = actorToken(actor),
    target = chosen ?? targetedToken();
  if (!attacker || !target || attacker === target || !tokenSeen(target)) return null;
  const viewerIsGM = globalThis.game?.user?.isGM === true;
  const a = boxOf(attacker),
    t = boxOf(target),
    square = gridFacts().distance,
    diag = diagonalRule();
  const isAdjacent = adjacent(a, t),
    distance = distanceFeet(a, t, { square, diagonal: diag });
  const cqb = actor.system?.cqbRange ?? 30;
  const atkReach = melee && Number.isFinite(reachFeet) && reachFeet >= 5 ? reachFeet : tokenReachFeet(actor);
  const attackerPart = tokenParticipant(attacker, { explicitReachFeet: atkReach, viewerIsGM });
  const targetPart = tokenParticipant(target, { viewerIsGM });
  const allParts = (canvas.tokens.placeables ?? []).map(token =>
    token === attacker ? attackerPart : token === target ? targetPart : tokenParticipant(token, { viewerIsGM })
  );
  const moveWallBlocked = (p, q) => wallBetween(boxCentre(p.box), boxCentre(q.box), "move");
  const flankPlan = flankingEligibilityPlan({
    attacker: attackerPart,
    target: targetPart,
    partners: allParts.filter(p => p.id !== attackerPart.id && p.id !== targetPart.id),
    melee,
    attackerReachFeet: atkReach,
    attackerCqbFeet: cqb,
    attackerLevel: attackerPart.careerLevel,
    square,
    diagonal: diag,
    wallBlocked: moveWallBlocked,
    viewerIsGM
  });
  const visibleOthersForEngagement = allParts.filter(p => p.seenByViewer && !p.hidden);
  const coverResult = coverCheckTokens(attacker, target),
    cover = coverResult.status === "known" ? coverResult.grade : null;
  const tacticalEnvironment = measureTacticalEnvironment(attacker, target, { viewerIsGM });
  // Other characters standing between the two: the GC rules on the cover they give.
  const between = isAdjacent
    ? []
    : inLineOfFire(
        a,
        t,
        canvas.tokens.placeables
          .filter(token => token !== attacker && token !== target && !token.document.hidden && tokenSeen(token))
          .filter(token => !token.actor?.statuses?.has?.("dead") && !token.actor?.statuses?.has?.("prone"))
          .map(token => ({ id: token.id, name: numberedName(token.name, token.document), box: boxOf(token) }))
      );
  return {
    attackerName: numberedName(attacker.name, attacker.document),
    targetName: numberedName(target.name, target.document),
    targetActorUuid: target.actor?.uuid ?? "",
    distanceFeet: distance,
    melee,
    // CQB Basics waives the penalty for shooting out of melee, CQB Mastery the one for shooting into it (pp.180–181).
    cqbBasics: actor?.system?.activeFeatNames?.includes?.("CQB Basics") === true,
    cqbMastery: actor?.system?.activeFeatNames?.includes?.("CQB Mastery") === true,
    ...(melee ? { reachFeet: atkReach, withinReach: withinReach(a, t, atkReach) } : {}),
    adjacent: isAdjacent,
    // The target's posture, from its token's conditions: it changes a ranged attack from beyond adjacency (p.340).
    // A token on another side is an opponent; within its own Reach, the character is engaged in melee (R-07, Decision D 7).
    targetOpponent: target.document?.disposition !== attacker.document?.disposition,
    engaged: engagedInMelee(attackerPart, visibleOthersForEngagement, { wallBlocked: moveWallBlocked }),
    targetEngaged: engagedInMelee(targetPart, visibleOthersForEngagement, { wallBlocked: moveWallBlocked }),
    targetProne: ["prone"].some(id => target.actor?.statuses?.has?.(id)),
    targetCrouched: ["crouched", "crouching"].some(id => target.actor?.statuses?.has?.(id)),
    flanked: flankPlan.flanked,
    flankers: flankPlan.visibleFlankers.map(p => p.name),
    cover,
    coverStatus: coverResult.status,
    coverId: coverResult.status === "known" ? COVER[cover].id : "unknown",
    coverSource: coverResult.source ?? "wall",
    ignoredBarriers: coverResult.ignoredBarriers ?? [],
    environment: tacticalEnvironment,
    inLine: between.map(row => row.name)
  };
}

/**
 * GM-authoritative flanking assessment for attack resolution (W1.5, S1-OB1/S1-OB6).
 * Detects (a) an unrevealed NPC flanking immunity that negates a player's declared +2 flank (+2 Defense adjustment)
 * and (b) a hidden ally granting flanking that was not declared on the attack (−2 Defense adjustment).
 */
export function flankingResolutionAssessment(
  attackerActor,
  targetActor,
  { melee = true, reachFeet = null, tokenId = null, declaredFlanked = false, flankingBonus = null } = {}
) {
  const none = {
    requiresPrivateGCReview: false,
    immunityBlocksDeclaredFlank: false,
    hiddenGrantsFlank: false,
    defenseAdjustment: 0,
    flankingBonus: 0,
    immunityReason: "",
    hiddenFlankerCount: 0,
    privateFlanked: false
  };
  const pair = tokensBetween(attackerActor, targetActor, tokenId);
  if (!pair) return none;
  const { attacker, target } = pair;
  const square = gridFacts().distance,
    diag = diagonalRule();
  const cqb = attackerActor.system?.cqbRange ?? 30;
  const atkReach = melee && Number.isFinite(reachFeet) && reachFeet >= 5 ? reachFeet : tokenReachFeet(attackerActor);
  const attackerPart = tokenParticipant(attacker, { explicitReachFeet: atkReach, viewerIsGM: true });
  const targetPart = tokenParticipant(target, { viewerIsGM: true });
  const allParts = (globalThis.canvas?.tokens?.placeables ?? []).map(token =>
    token === attacker ? attackerPart : token === target ? targetPart : tokenParticipant(token, { viewerIsGM: true })
  );
  const moveWallBlocked = (p, q) => wallBetween(boxCentre(p.box), boxCentre(q.box), "move");
  const flankPlan = flankingEligibilityPlan({
    attacker: attackerPart,
    target: targetPart,
    partners: allParts.filter(p => p.id !== attackerPart.id && p.id !== targetPart.id),
    melee,
    attackerReachFeet: atkReach,
    attackerCqbFeet: cqb,
    attackerLevel: attackerPart.careerLevel,
    square,
    diagonal: diag,
    wallBlocked: moveWallBlocked,
    viewerIsGM: true
  });
  const bonus = Number.isSafeInteger(flankingBonus) && flankingBonus > 0 ? flankingBonus : melee ? 2 : 1;
  const immunityBlocksDeclaredFlank = declaredFlanked === true && flankPlan.immunityBlocked === true;
  // Only restore undeclared flanking when hidden contributors supply it without a visible flanker; never override
  // a player or GC who deliberately declined a visible flanking bonus.
  const hiddenGrantsFlank =
    declaredFlanked !== true &&
    !flankPlan.flanked &&
    flankPlan.privateFlanked === true &&
    flankPlan.hiddenFlankerCount > 0;
  const defenseAdjustment = immunityBlocksDeclaredFlank ? bonus : hiddenGrantsFlank ? -bonus : 0;
  return {
    requiresPrivateGCReview: immunityBlocksDeclaredFlank || hiddenGrantsFlank,
    immunityBlocksDeclaredFlank,
    hiddenGrantsFlank,
    defenseAdjustment,
    flankingBonus: bonus,
    immunityReason: flankPlan.immunityReason,
    hiddenFlankerCount: flankPlan.hiddenFlankerCount,
    privateFlanked: flankPlan.privateFlanked
  };
}

/**
 * How far the targeted token stands from this character's token, against the Reach of a melee attack (p.327).
 * Null when the scene cannot say: no map, no token, or not exactly one other token targeted.
 * @param {Actor} actor
 * @param {number} reachFeet  the attack's Reach in feet (5 for a Medium character, more with RCH or Dueling Basics)
 */
export function meleeReach(actor, reachFeet = 5, targetActorUuid = "") {
  const attacker = actorToken(actor),
    // A target chosen in a dialog is measured instead of the map's: its token on this scene.
    // The map's own target comes first when it is that actor: a linked actor can have several tokens on the scene.
    mapTarget = targetedToken(),
    named = targetActorUuid
      ? mapTarget?.actor?.uuid === targetActorUuid
        ? mapTarget
        : (globalThis.canvas?.tokens?.placeables ?? []).find(token => token.actor?.uuid === targetActorUuid)
      : null,
    target = targetActorUuid ? named : mapTarget;
  // A player is not told how far off a token out of their sight stands.
  return target && !tokenSeen(target) ? null : meleeReachBetween(attacker, target, reachFeet);
}

/** Measure two explicit tokens without changing the user's selection or targets. */
export function meleeReachBetween(attacker, target, reachFeet = 5) {
  if (!mapAvailable() || !attacker || !target || attacker === target) return null;
  if (
    [attacker, target].some(token => ["x", "y", "width", "height"].some(key => !Number.isFinite(token.document?.[key])))
  )
    return null;
  const a = boxOf(attacker),
    t = boxOf(target);
  return {
    targetName: numberedName(target.name, target.document),
    distanceFeet: distanceFeet(a, t, { square: gridFacts().distance, diagonal: diagonalRule() }),
    reachFeet,
    within: withinReach(a, t, reachFeet)
  };
}

const COVER_LABEL = {
  none: () => loc`no cover from walls`,
  quarter: () => loc`one-quarter cover from walls (+2 Defense)`,
  half: () => loc`one-half cover from walls (+4 Defense)`,
  threeQuarters: () => loc`three-quarters cover from walls (+6 Defense)`,
  total: () => loc`total cover from walls (+8 Defense, and the attack must get through it)`,
  unknown: () => loc`cover not measured from walls (confirm before resolving)`
};

/** The shooting-around-melee parts of the map line, with the penalty the roll will apply. */
function meleeShotNotes(m) {
  if (m.melee) return [];
  const penalty = count =>
    count
      ? loc`−${4 * count} attack, +${2 * count} error range on a ranged attack`
      : loc`no penalty with your CQB feats`;
  const out = m.engaged && !m.cqbBasics ? 1 : 0,
    into = m.targetEngaged && !m.cqbMastery ? 1 : 0;
  if (m.engaged && m.targetEngaged && m.adjacent && m.targetOpponent !== false)
    return [loc`you and ${m.targetName} are in melee with each other (${penalty(out + into)})`];
  return [
    ...(m.engaged ? [loc`you are in melee (${penalty(out)})`] : []),
    ...(m.targetEngaged ? [loc`${m.targetName} is in melee (${penalty(into)})`] : [])
  ];
}

/** One line saying what was measured. */
export function measurementLine(m) {
  return [
    loc`From the map: ${m.distanceFeet} ft. to ${m.targetName}`,
    m.adjacent ? loc`adjacent` : loc`not adjacent`,
    m.flanked ? loc`flanking with ${m.flankers.join(", ")}` : loc`not flanking`,
    COVER_LABEL[m.coverId](),
    ...(m.melee ? [m.withinReach ? loc`within Reach ${m.reachFeet} ft.` : loc`beyond Reach ${m.reachFeet} ft.`] : []),
    // Shooting in or into melee costs −4 attack and +2 error range each (p.328): said here, not only in a fold.
    // Shooting the opponent one is in melee with takes both (p.328). The figures are the ones the roll will apply,
    // with the CQB feats' waivers taken off.
    ...meleeShotNotes(m),
    ...(m.inLine?.length
      ? [loc`in the line of fire: ${m.inLine.join(", ")} (the GC rules on cover from characters)`]
      : [])
  ].join("; ");
}

/**
 * Put what was measured into an open roll dialog: the distance, the flanking and adjacency boxes and the target.
 * Fields the dialog does not have are skipped; fields already filled in are left alone.
 */
export function applyMeasurement(element, m, { overwriteDistance = false } = {}) {
  if (!element || !m) return false;
  const form = element.querySelector?.("form") ?? element;
  const field = name => form.querySelector?.(`[name="${name}"]`);
  const distance = field("distanceFeet");
  // A fresh target uses its current map distance. Later manual corrections stay until another target is chosen.
  if (distance && (overwriteDistance || distance.value === "" || distance.dataset?.sc2Measured === distance.value)) {
    distance.value = String(m.distanceFeet);
    if (distance.dataset) distance.dataset.sc2Measured = distance.value;
  }
  // A posture box the map ticked follows the target; one ticked by hand stays.
  for (const [name, on] of [
    ["targetFlanked", m.flanked === true],
    ["targetProneNonAdjacent", m.targetProne === true && !m.adjacent],
    ["targetCrouchedNonAdjacent", m.targetCrouched === true && !m.adjacent],
    ["targetOpponentConfirmed", m.targetOpponent === true],
    ["firingOutOfMelee", m.engaged === true],
    ["firingIntoMelee", m.targetEngaged === true]
  ]) {
    const box = field(name);
    if (!box || (box.checked && box.dataset?.sc2Measured !== "true")) continue;
    const changed = box.checked !== on;
    box.checked = on;
    if (box.dataset) box.dataset.sc2Measured = on ? "true" : "";
    // Counts and summaries listening on the form update as they would for a tick made by hand.
    if (changed) box.dispatchEvent?.(new Event("change", { bubbles: true }));
  }
  const reach = field("reachAdjacency");
  // Like the distance, an adjacency the map filled in follows the target; one chosen by hand stays.
  if (reach && (!reach.value || reach.dataset?.sc2Measured === reach.value)) {
    reach.value = m.adjacent ? "adjacent" : "nonadjacent";
    if (reach.dataset) reach.dataset.sc2Measured = reach.value;
  }
  const target = field("targetActorUuid");
  if (target && m.targetActorUuid && [...(target.options ?? [])].some(option => option.value === m.targetActorUuid))
    target.value = m.targetActorUuid;
  const holder = form.querySelector?.(".spycraft2-roll-options") ?? form;
  if (holder?.prepend && globalThis.document) {
    form.querySelector?.(".spycraft2-map-measure")?.remove();
    const note = document.createElement("p");
    note.className = "spycraft2-map-measure hint";
    note.textContent = `${measurementLine(m).replace(/\.$/, "")}. ${loc`Change anything the map has wrong.`}`;
    holder.prepend(note);
  }
  return true;
}

/** Take back what the map filled in for a target that is no longer chosen; anything set by hand stays. */
export function clearMeasurement(element) {
  const form = element?.querySelector?.("form") ?? element;
  if (!form?.querySelector) return false;
  form.querySelector(".spycraft2-map-measure")?.remove();
  for (const control of form.querySelectorAll("[data-sc2-measured]")) {
    const measured = control.dataset.sc2Measured;
    if (!measured) continue;
    if (control.type === "checkbox") {
      if (measured === "true") control.checked = false;
    } else if (control.value === measured) control.value = "";
    control.dataset.sc2Measured = "";
    // Counts and summaries listening on the form update as they would for a change made by hand.
    control.dispatchEvent?.(new Event("change", { bubbles: true }));
  }
  return true;
}

/**
 * The opponent an attack in a fight most likely means when none is marked: the only standing combatant of the other
 * side next to this character, the only one standing at all, or, with nobody adjacent, the one clearly nearest.
 * For a player, only opponents whose tokens they can see now count: nobody out of sight is suggested or measured.
 * An optional `filter` enforces per-action eligibility (used by `soleOpposedOpponent()`).
 * @returns {string|null} that character's uuid
 */
export function soleOpponent(actor, combat = globalThis.game?.combat, { filter = null } = {}) {
  if (!combat?.started) return null;
  const own = [...combat.combatants].find(row => row.actor?.uuid === actor?.uuid);
  const side = own?.token?.disposition;
  if (!own || !Number.isFinite(side) || side === 0) return null;
  const grid = { size: globalThis.canvas?.grid?.size, distance: globalThis.canvas?.grid?.distance };
  const diag = diagonalRule();
  const standing = [...combat.combatants].filter(
    row =>
      row !== own &&
      row.actor &&
      !row.defeated &&
      !row.isDefeated &&
      row.hidden !== true &&
      tokenSeen(row.token) &&
      // Down but not yet marked defeated in the tracker: never suggested, still there for a deliberate pick.
      !["unconscious", "dead"].some(status => row.actor.statuses?.has?.(status)) &&
      Number.isFinite(row.token?.disposition) &&
      Math.sign(row.token.disposition) === -Math.sign(side) &&
      (typeof filter !== "function" || filter(row, { own, grid, diagonal: diag }))
  );
  // Next to each other on the map and on the same level: one floor up is not adjacent.
  const near = row => {
    try {
      return adjacent(tokenBox(own.token, grid), tokenBox(row.token, grid));
    } catch {
      return false;
    }
  };
  const beside = standing.filter(near);
  if (beside.length) return beside.length === 1 ? (beside[0].actor?.uuid ?? null) : null;
  if (standing.length === 1) return standing[0].actor?.uuid ?? null;
  // Nobody adjacent: the one opponent clearly nearest, when no other stands as close.
  const measured = standing
    .map(row => {
      try {
        // Measured as the attack dialog measures: the scene's square and its diagonal rule.
        return {
          row,
          feet: distanceFeet(tokenBox(own.token, grid), tokenBox(row.token, grid), {
            square: grid.distance,
            diagonal: diag
          })
        };
      } catch {
        return null;
      }
    })
    .filter(entry => entry && Number.isFinite(entry.feet))
    .sort((a, b) => a.feet - b.feet);
  if (measured.length !== standing.length || !measured.length) return null;
  return measured.length === 1 || measured[0].feet < measured[1].feet ? (measured[0].row.actor?.uuid ?? null) : null;
}

/** A dialog `render` callback that fills in what the scene shows for this character's attack. */
export function measureInto(actor, reach = {}) {
  return (event, dialog) => {
    const element = dialog?.element ?? event?.target;
    const select = element?.querySelector?.('[name="targetActorUuid"]');
    const form = element?.querySelector?.("form") ?? element;
    const doc = element?.ownerDocument ?? globalThis.document;
    const showUnknown = () => {
      if (!reach.melee || !element?.querySelector || element.querySelector(".spycraft2-map-measure")) return;
      if (!doc) return;
      const note = doc.createElement("p");
      note.className = "spycraft2-map-measure hint";
      note.textContent = game.user?.isGM
        ? loc`Map distance and Reach are unavailable. Choose a target with a token to measure from the map, or enter the distance.`
        : loc`Map distance and Reach are unavailable. Choose a target with a token, or confirm the distance with the GC.`;
      (element.querySelector(".spycraft2-roll-options") ?? element).prepend(note);
    };
    const ensureStatusEl = () => {
      if (!element?.querySelector || !doc) return null;
      let el = element.querySelector(".sc2-target-status");
      if (!el && select) {
        el = doc.createElement("p");
        el.className = "hint sc2-target-status";
        el.setAttribute("role", "status");
        el.setAttribute("aria-live", "polite");
        el.hidden = true;
        (select.closest?.("label") ?? select).after(el);
      }
      return el;
    };
    const ensureSuggestionEl = () => {
      if (!element?.querySelector || !doc) return null;
      let el = element.querySelector(".sc2-target-suggestion");
      if (!el && select) {
        el = doc.createElement("div");
        el.className = "sc2-target-suggestion";
        el.hidden = true;
        const anchor = ensureStatusEl() ?? select.closest?.("label") ?? select;
        anchor.after(el);
      }
      return el;
    };
    const announceStale = show => {
      const status = ensureStatusEl();
      if (!status) return;
      if (show) {
        status.textContent = staleTargetNoticeText();
        status.hidden = false;
      } else {
        status.textContent = "";
        status.hidden = true;
      }
    };
    const renderSuggestion = () => {
      const box = ensureSuggestionEl();
      if (!box || !select) return null;
      const visible = visibleTargetedTokens();
      if (visible.length || select.value) {
        box.hidden = true;
        box.replaceChildren();
        return null;
      }
      const only = soleOpponent(actor, globalThis.game?.combat, { filter: reach.eligibilityFilter ?? null });
      const option = only ? [...(select.options ?? [])].find(o => o.value === only) : null;
      if (!only || !option) {
        box.hidden = true;
        box.replaceChildren();
        return null;
      }
      box.replaceChildren();
      const label = doc.createElement("span");
      label.className = "hint";
      label.textContent = loc`Suggested target from the map: ${option.textContent}`;
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "sc2-confirm-suggestion";
      btn.dataset.sc2SuggestTarget = only;
      btn.textContent = loc`Use ${option.textContent}`;
      btn.addEventListener("click", () => {
        select.value = only;
        box.hidden = true;
        announceStale(false);
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      box.append(label, " ", btn);
      box.hidden = false;
      return only;
    };
    const tokenForUuid = uuid => {
      if (!uuid) return null;
      const picked = globalThis.fromUuidSync?.(uuid);
      const active = picked?.getActiveTokens?.(true) ?? [];
      return (
        active.find(t => tokenSeen(t)) ??
        picked?.token?.object ??
        active[0] ??
        (globalThis.canvas?.tokens?.placeables ?? []).find(t => t.actor?.uuid === uuid) ??
        null
      );
    };
    // Track removed options so if a target returns to sight while the dialog stays open, its option is restored
    // (unselected until the player explicitly chooses it again).
    const detachedOptions = new Map();
    const clearOptionSelected = opt => {
      opt.selected = false;
      opt.defaultSelected = false;
      opt.removeAttribute?.("selected");
    };
    const syncOptionVisibility = () => {
      if (!select) return;
      for (const [uuid, opt] of [...detachedOptions.entries()]) {
        const tok = tokenForUuid(uuid);
        if (!tok) {
          detachedOptions.delete(uuid);
          continue;
        }
        if (tokenSeen(tok)) {
          clearOptionSelected(opt);
          if (![...(select.options ?? [])].some(o => o.value === uuid)) select.append?.(opt);
          detachedOptions.delete(uuid);
        }
      }
      // Also surface tokens that were unseen when the dialog opened and have now entered sight (unselected).
      if (doc?.createElement) {
        const existingUuids = new Set([...(select.options ?? [])].map(o => o.value).filter(Boolean));
        for (const tok of globalThis.canvas?.tokens?.placeables ?? []) {
          const uuid = tok?.actor?.uuid;
          if (!uuid || uuid === actor?.uuid || existingUuids.has(uuid) || !tokenSeen(tok)) continue;
          if (!["agent", "npc"].includes(tok.actor?.type)) continue;
          const opt = doc.createElement("option");
          opt.value = uuid;
          opt.textContent = numberedName(tok.name ?? tok.actor.name, tok.document);
          clearOptionSelected(opt);
          select.append?.(opt);
          existingUuids.add(uuid);
        }
      }
      for (const opt of [...(select.options ?? [])]) {
        if (!opt.value) continue;
        const tok = tokenForUuid(opt.value);
        if (tok && !tokenSeen(tok)) {
          clearOptionSelected(opt);
          detachedOptions.set(opt.value, opt);
          opt.remove?.();
        }
      }
    };
    const revalidateTarget = ({ focusOnAmbiguous = false } = {}) => {
      if (!select) return true;
      const currentUuid = select.value;
      const currentToken = currentUuid ? tokenForUuid(currentUuid) : null;
      const selectedLeftSight = !!currentUuid && !!currentToken && !tokenSeen(currentToken);
      const mapTargetLeftSight = hasStaleUnseenTarget();
      syncOptionVisibility();
      if (selectedLeftSight) {
        select.value = "";
        clearMeasurement(element);
      }
      const stale = selectedLeftSight || (mapTargetLeftSight && !select.value);
      announceStale(stale);
      const suggested = renderSuggestion();
      if (stale && !suggested && focusOnAmbiguous) select.focus?.();
      else if (!select.value && !suggested && focusOnAmbiguous && visibleTargetedTokens().length !== 1)
        select.focus?.();
      return !selectedLeftSight;
    };
    try {
      const token = select?.value ? tokenForUuid(select.value) : null;
      const measurement = token && tokenSeen(token) ? measureAttack(actor, reach, token) : null;
      if (measurement) applyMeasurement(element, measurement, { overwriteDistance: true });
      else showUnknown();
    } catch (error) {
      console.warn("Field Agent's Handbook | The map could not be measured for this roll.", error);
    }
    // A target picked from the list is measured too, not only one targeted on the map.
    select?.addEventListener?.("change", () => {
      try {
        const token = select.value ? tokenForUuid(select.value) : null;
        if (token && !tokenSeen(token)) {
          revalidateTarget({ focusOnAmbiguous: true });
          return;
        }
        const measurement = token ? measureAttack(actor, reach, token) : null;
        if (measurement) {
          applyMeasurement(element, measurement, { overwriteDistance: true });
          announceStale(false);
          const box = element?.querySelector?.(".sc2-target-suggestion");
          if (box) box.hidden = true;
        } else {
          clearMeasurement(element);
          announceStale(false);
          showUnknown();
          renderSuggestion();
        }
      } catch (error) {
        console.warn("Field Agent's Handbook | The map could not be measured for this roll.", error);
      }
    });
    // Initial stale-target check and intentional soleOpponent suggestion (never silently auto-selecting).
    try {
      revalidateTarget({ focusOnAmbiguous: true });
    } catch (error) {
      console.warn("Field Agent's Handbook | No target could be suggested for this roll.", error);
    }
    // Revalidate immediately before submission so a target that left sight is never attacked silently.
    form?.addEventListener?.(
      "submit",
      submitEvent => {
        if (!revalidateTarget({ focusOnAmbiguous: true })) {
          submitEvent.preventDefault?.();
          submitEvent.stopImmediatePropagation?.();
        }
      },
      true
    );
    // Live revalidation on target/token/vision updates (coalesced via rAF; guarded against duplicate registration).
    if (globalThis.Hooks?.on && globalThis.Hooks?.off && element?.dataset?.sc2TargetHooksWired !== "true") {
      if (element?.dataset) element.dataset.sc2TargetHooksWired = "true";
      let rafId = null;
      const runRevalidate = () => {
        rafId = null;
        if (element && element.isConnected === false) {
          cleanup();
          return;
        }
        revalidateTarget({ focusOnAmbiguous: false });
      };
      const onLiveChange = () => {
        if (typeof globalThis.requestAnimationFrame === "function") {
          if (rafId !== null) return;
          rafId = globalThis.requestAnimationFrame(runRevalidate);
        } else {
          runRevalidate();
        }
      };
      const hookIds = ["targetToken", "updateToken", "sightRefresh"].map(name => [
        name,
        globalThis.Hooks.on(name, onLiveChange)
      ]);
      const cleanup = () => {
        if (rafId !== null) {
          globalThis.cancelAnimationFrame?.(rafId);
          rafId = null;
        }
        if (element?.dataset) element.dataset.sc2TargetHooksWired = "";
        for (const [name, id] of hookIds) globalThis.Hooks.off(name, id);
      };
      dialog?.addEventListener?.("close", cleanup, { once: true });
    }
  };
}

/* -------------------------------------------- */
/*  Blast                                        */
/* -------------------------------------------- */

/**
 * Everyone a blast of this size reaches around Ground Zero, nearest first, each with its token's actor.
 * Uses the scene's diagonal rule (5/10 alternating by default) and strictly respects recipient visibility (`tokenSeen`)
 * unless `includeUnseen` is requested for GC-local sealing.
 * Null when there is no scene to measure on or no Ground Zero origin is available.
 */
export function blastCaught(
  total,
  increment,
  {
    originToken = null,
    originBox = null,
    shape = "circle",
    direction = null,
    openingRing = 0,
    includeUnseen = false,
    includeHidden = false
  } = {}
) {
  if (!mapAvailable() || !Number.isFinite(total)) return null;
  const zero = originToken ?? (originBox ? null : targetedToken());
  if (!zero && !originBox) return null;
  const origin = originBox ?? boxOf(zero);
  const { distance: square } = gridFacts(),
    diag = diagonalRule();
  const tokens = (canvas.tokens.placeables ?? []).filter(token => {
    if (includeHidden) return true;
    if (token.document.hidden) return false;
    return includeUnseen ? true : tokenSeen(token);
  });
  return blastTargets(
    origin,
    tokens.map(token => ({ id: token.id, name: numberedName(token.name, token.document), box: boxOf(token) })),
    total,
    increment,
    { square, diagonal: diag, shape, direction, openingRing }
  ).map(row => {
    const token = tokens.find(entry => entry.id === row.id);
    const wall =
      token && token !== zero
        ? wallCheck(boxCentre(origin), boxCentre(boxOf(token)), "move")
        : { status: "known", blocked: false };
    return {
      ...row,
      actor: token?.actor ?? null,
      tokenUuid: token?.document?.uuid ?? token?.uuid ?? "",
      visibleToPlayers: !!token && !token.document.hidden && tokenSeen(token),
      // A wall that stops movement between Ground Zero and the character: cover the blast must get through.
      behindWall: wall.status === "known" ? wall.blocked : false,
      wallStatus: wall.status
    };
  });
}

let blastReviewSeq = 0;

/** Outline a blast's alternating-diagonal rings (or 90-degree cone) on this user's view, and ping Ground Zero. */
export function drawBlast(
  zero,
  total,
  increment,
  {
    seconds = 8,
    originBox = null,
    shape = "circle",
    direction = null,
    openingRing = 0,
    preview = null,
    markers = []
  } = {}
) {
  try {
    const rings = blastRings(total);
    if (!rings || !globalThis.PIXI || !canvas.interface) return false;
    const { size, distance } = gridFacts(),
      pixels = size / distance,
      origin = originBox ?? boxOf(zero),
      centre = zero?.center ?? {
        x: (origin.x + origin.width / 2) * pixels,
        y: (origin.y + origin.height / 2) * pixels
      };
    const rect = canvas.dimensions?.sceneRect;
    const bounds = rect
      ? {
          minX: rect.x / pixels,
          maxX: (rect.x + rect.width) / pixels,
          minY: rect.y / pixels,
          maxY: (rect.y + rect.height) / pixels
        }
      : null;
    const cells = blastFootprintCells(origin, total, increment, {
      square: distance,
      diagonal: diagonalRule(),
      shape,
      direction,
      openingRing,
      bounds,
      maxCells: 2500
    });
    const drawing = new globalThis.PIXI.Graphics();
    if (cells.length) {
      for (const cell of cells) {
        const alpha = Math.max(0.25, 0.9 - cell.ring * 0.15);
        drawing.lineStyle(2, 0xff5a1f, alpha);
        drawing.beginFill(0xff5a1f, Math.max(0.04, 0.16 - cell.ring * 0.03));
        drawing.drawRect(cell.x * pixels, cell.y * pixels, size, size);
        drawing.endFill();
      }
    } else {
      // Very large blasts (e.g., 100-ft. bomb increments) exceed the per-cell draw cap: draw crisp ring boundaries.
      const step = Math.max(distance, Number(increment) || distance);
      const baseRadius = (Math.max(origin.width, origin.height) / 2) * pixels;
      for (let ring = 0; ring < rings; ring++) {
        const alpha = Math.max(0.25, 0.9 - ring * 0.15);
        drawing.lineStyle(2, 0xff5a1f, alpha);
        drawing.drawCircle(centre.x, centre.y, baseRadius + ring * step * pixels);
      }
    }
    for (const { box, blocked } of markers) {
      drawing.lineStyle(3, blocked ? 0xe34234 : 0xffcf40, 1);
      drawing.drawRect(box.x * pixels, box.y * pixels, box.width * pixels, box.height * pixels);
    }
    canvas.interface.addChild(drawing);
    if (preview) {
      preview.drawing?.destroy();
      preview.drawing = drawing;
      return true;
    }
    setTimeout(() => {
      try {
        drawing.destroy();
      } catch {
        /* the scene changed first */
      }
    }, seconds * 1000);
    if (!globalThis.game?.user?.isGM) canvas.ping?.(centre);
    return true;
  } catch (error) {
    console.warn("Field Agent's Handbook | The blast could not be drawn.", error);
    return false;
  }
}

/** List everyone visible that a rolled blast reaches around Ground Zero, sealing full exposure GC-locally. */
export async function blastOnMap(message, options = {}) {
  const check = message.flags?.spycraft2,
    total = check?.effectiveTotal ?? message.rolls?.[0]?.total;
  if (!mapAvailable() || !Number.isFinite(total)) return null;
  const zero = options.originToken ?? (options.originBox ? null : targetedToken());
  if (!zero && !options.originBox) return refuse(loc`Target the one token standing at Ground Zero, then try again.`);
  const increment = blastIncrementFeet(check.weaponQualities, currentCampaignRules().effects);
  const isGM = globalThis.game?.user?.isGM === true;
  // The GC's vision cannot prove visibility to every recipient of a replicated card.
  const publicCaught = isGM ? [] : (blastCaught(total, increment, { ...options, originToken: zero }) ?? []);
  let sealed = null;
  if (isGM) {
    // Always seal full exposure uniformly under a unique review ID so re-running Blast never overwrites earlier cards.
    const reviewId = globalThis.foundry?.utils?.randomID?.() ?? `${Date.now()}-${++blastReviewSeq}`;
    const allCaught =
      blastCaught(total, increment, { ...options, originToken: zero, includeUnseen: true, includeHidden: true }) ?? [];
    const zeroUuid = zero?.document?.uuid ?? zero?.uuid ?? "";
    sealed = await sealGCAdjudicationSecret(`blast:${message.id ?? "msg"}:${reviewId}`, {
      messageId: message.id ?? "",
      reviewId,
      originTokenUuid: zeroUuid,
      total,
      increment,
      allTargets: allCaught.map(({ id, name, tokenUuid, ring, damage, behindWall, wallStatus }) => ({
        id,
        name,
        tokenUuid,
        ring,
        damage,
        behindWall,
        wallStatus
      }))
    });
  }
  drawBlast(zero, total, increment, options);
  const esc = globalThis.foundry?.utils?.escapeHTML ?? (v => String(v ?? ""));
  const zeroHidden = isGM || zero?.document?.hidden === true;
  const originLabel = zero && !zeroHidden ? esc(zero.name) : loc`selected square`;
  const wallNote = row =>
    row.wallStatus === "unknown"
      ? ` <i>${loc`(wall cover unmeasured — confirm)`}</i>`
      : row.behindWall
        ? ` <i>${loc`(behind a wall)`}</i>`
        : "";
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: globalThis.fromUuidSync?.(check.actorUuid) }),
    flags: {
      spycraft2: {
        ...(sealed ? { blastSealed: sealed } : {}),
        blastReview: {
          messageId: message.id ?? "",
          originTokenUuid: zeroHidden ? "" : (zero?.document?.uuid ?? zero?.uuid ?? ""),
          total,
          increment,
          gcUnseenCheckRequired: true
        }
      }
    },
    content: [
      loc`Blast of ${total} at ${originLabel}, increment ${increment} ft.:`,
      `<ul>${publicCaught
        .map(
          row =>
            `<li>${row.ring === 0 ? loc`${esc(row.name)} — Ground Zero: ${row.damage}` : loc`${esc(row.name)} — ${row.ring} ${countNoun(row.ring, loc`increment`, loc`increments`)} out: ${row.damage}`}${wallNote(row)}</li>`
        )
        .join("")}</ul>`,
      loc`GC review: confirm hidden or unseen occupants, shape, straight paths and cover; a path through cover needs a failed Damage save (p.343).`
    ]
      .map(line => (line.startsWith("<ul>") ? line : `<p>${line}</p>`))
      .join("")
  });
  return publicCaught;
}

rollPipeline.register({
  id: "blastMapControl",
  kinds: ["damage"],
  order: 9770,
  chatControls({ message, check }) {
    if (!/\bBLS\b/.test(check.weaponQualities ?? "") || !mapAvailable()) return null;
    return [{ label: loc`Blast: who is caught on the map`, run: () => blastOnMap(message) }];
  }
});
