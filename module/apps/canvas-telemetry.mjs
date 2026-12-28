/**
 * Client-local, opt-in on-canvas tactical overlay (Phase 4, W6.3).
 *
 * Shows the actor's own close-quarters range (`system.cqbRange`), Reach, weapon range increments and maximum range,
 * cover, elevation, blocked lines, unknown geometry and visible flanking squares on weapon hover, while a rebindable
 * peek key is held, or during a movement drag (previewing from the destination cell).
 *
 * Strictly client-local and off by default: when off, it creates no canvas objects, registers no tickers or timers,
 * and performs no per-hover work. Never reveals hidden enemies, hidden flank contributors or hidden NPC immunities.
 */
import { readSetting } from "../settings.mjs";
import { loc, locKey } from "../i18n.mjs";
import { actorOutOfFight } from "../rules/condition-context.mjs";
import { cqbRangedWeapon } from "../rules/cqb.mjs";
import { rangedAttackContext, weaponRangeEffects } from "../rules/firearms.mjs";
import { sortedWeapons } from "../rules/item-order.mjs";
import {
  COVER,
  baseReachFeet,
  distanceFeet,
  flankingEligibilityPlan,
  tokenBox,
  tokenReachFeet,
  withinReach
} from "../rules/map.mjs";
import { reachIncreaseFeet } from "../rules/reach.mjs";
import {
  actorToken,
  boxOf,
  coverCheckTokens,
  diagonalRule,
  mapAvailable,
  tokenLevelId,
  tokenParticipant,
  visibleTargetedTokens,
  wallCheck
} from "./map.mjs";
import { tokenSeen } from "./sight.mjs";
import { themeColor } from "./token-movement.mjs";

export const TACTICAL_OVERLAY_SETTING = "tacticalOverlay";
export const TACTICAL_PEEK_KEYBINDING = "tacticalOverlayPeek";

const DEFAULT_PEEK_KEY = [{ key: "KeyT", modifiers: ["Alt"] }];
const MAX_AUTO_TARGETS = 12;
const MAX_FLANK_TARGETS = 6;
const MAX_RING_LABELS = 5;
const EPSILON = 1e-6;

const MELEE_PROFICIENCIES = new Set(["unarmed", "blunt", "exoticBlunt", "edged", "exoticEdged"]);
const FIREARM_PROFICIENCIES = new Set(["handgun", "rifle", "shotgun", "submachineGun", "tactical", "vehicleWeapon"]);

const IMMEDIATE_INVALIDATION_HOOKS = Object.freeze([
  "sightRefresh",
  "createToken",
  "updateToken",
  "deleteToken",
  "targetToken",
  "updateActor",
  "deleteActor",
  "createItem",
  "updateItem",
  "deleteItem",
  "createActiveEffect",
  "updateActiveEffect",
  "deleteActiveEffect",
  "updateUser",
  "createWall",
  "updateWall",
  "deleteWall",
  "createRegion",
  "updateRegion",
  "deleteRegion",
  "createRegionBehavior",
  "updateRegionBehavior",
  "deleteRegionBehavior",
  "createAmbientLight",
  "updateAmbientLight",
  "deleteAmbientLight",
  "updateScene",
  "createCombatant",
  "updateCombatant",
  "deleteCombatant",
  "updateCombat",
  "deleteCombat"
]);

const COALESCED_INVALIDATION_HOOKS = Object.freeze(["refreshToken", "lightingRefresh"]);

/** Whether the client-local tactical overlay setting is enabled. */
export function isTacticalOverlayEnabled() {
  return readSetting(TACTICAL_OVERLAY_SETTING, false) === true;
}

const gridFacts = () => ({
  size: Number(globalThis.canvas?.grid?.size) || 100,
  distance: Number(globalThis.canvas?.grid?.distance ?? globalThis.canvas?.scene?.grid?.distance) || 5
});

const boxCentre = box => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

const sameBox = (a, b) =>
  !!a &&
  !!b &&
  Math.abs(a.x - b.x) < EPSILON &&
  Math.abs(a.y - b.y) < EPSILON &&
  Math.abs(a.width - b.width) < EPSILON &&
  Math.abs(a.height - b.height) < EPSILON &&
  Math.abs((a.elevation ?? 0) - (b.elevation ?? 0)) < EPSILON;

const signedFeet = value => {
  const rounded = Math.round(value);
  return rounded < 0 ? `−${Math.abs(rounded)}` : `+${rounded}`;
};

const toCssHex = num => `#${(Number(num) & 0xffffff).toString(16).padStart(6, "0")}`;

/* -------------------------------------------- */
/*  Cached Theme Palette (zero layout in loops) */
/* -------------------------------------------- */

let cachedPaletteKey = null;
let cachedPalette = null;

function currentThemeKey() {
  const doc = globalThis.document;
  return doc ? `${doc.documentElement?.className ?? ""}|${doc.body?.className ?? ""}` : "headless";
}

/**
 * Warm and cache all canvas overlay colors through `themeColor()`.
 * Called on enable / `canvasReady` and reused during hover and drag without layout reads.
 */
export function warmOverlayPalette() {
  const key = currentThemeKey();
  if (cachedPalette && cachedPaletteKey === key) return cachedPalette;
  cachedPaletteKey = key;
  cachedPalette = {
    action: themeColor("--sc2-action", 0x1d5c5e),
    good: themeColor("--sc2-good", 0x2c6440),
    warn: themeColor("--sc2-warn", 0x8a6410),
    danger: themeColor("--sc2-danger", 0xa3262f),
    ink: themeColor("--sc2-ink", 0x1b2323),
    muted: themeColor("--sc2-ink-muted", 0x56605c),
    bar: themeColor("--sc2-bar", 0x1b2323),
    onBar: themeColor("--sc2-on-bar", 0xf6f2e7)
  };
  return cachedPalette;
}

function getPalette() {
  const key = currentThemeKey();
  if (cachedPalette && cachedPaletteKey === key) return cachedPalette;
  return warmOverlayPalette();
}

/* -------------------------------------------- */
/*  Rules-backed Tactical Calculations          */
/* -------------------------------------------- */

/** Whether this viewer is allowed to inspect tactical telemetry for `token`. */
export function canViewTokenTelemetry(token, { viewerIsGM = globalThis.game?.user?.isGM === true } = {}) {
  if (!token || token.destroyed) return false;
  if (viewerIsGM) return true;
  if (token.document?.hidden === true || !tokenSeen(token)) return false;
  const user = globalThis.game?.user;
  const actor = token.actor;
  if (token.isOwner === true || token.document?.isOwner === true || actor?.isOwner === true) return true;
  if (user && typeof actor?.testUserPermission === "function") {
    return actor.testUserPermission(user, "OBSERVER") === true;
  }
  return false;
}

function primaryWeaponForActor(actor) {
  if (!actor?.items) return null;
  const weapons = sortedWeapons(actor.items).filter(w => w.system?.carried !== false);
  if (!weapons.length) return null;
  const equipped = weapons.filter(w => w.system?.equipped === true);
  if (equipped.length) {
    return (
      equipped.find(w => {
        try {
          return actor.weaponAttack?.(w)?.trained !== false;
        } catch {
          return true;
        }
      }) ?? equipped[0]
    );
  }
  return weapons[0] ?? null;
}

function hoveredMeleeReachFeet(actor, weapon) {
  if (!actor) return 5;
  if (!weapon || weapon.type !== "weapon") return tokenReachFeet(actor);
  const prof = weapon.system?.proficiency ?? "";
  if (prof && !MELEE_PROFICIENCIES.has(prof)) return tokenReachFeet(actor);
  const base = baseReachFeet(actor);
  let bonus = 0;
  try {
    const listed = reachIncreaseFeet(weapon.system?.qualities ?? "");
    if (listed > 0) {
      let trained = true;
      try {
        const preview = actor.weaponAttack?.(weapon);
        if (preview && typeof preview.trained === "boolean") trained = preview.trained;
      } catch {
        trained = true;
      }
      if (trained) bonus = listed;
    }
  } catch {
    bonus = 0;
  }
  return Math.max(5, base + bonus);
}

/**
 * Derive close-quarters range, melee Reach, and weapon range increments / maximum range
 * using the actor's own `system.cqbRange` and the system's existing rules functions.
 */
export function weaponTelemetryProfile(actor, weapon = null) {
  const sys = actor?.system ?? {};
  const rawCqb = Number(sys.cqbRange);
  const cqbRange = Number.isFinite(rawCqb) && rawCqb > 0 ? rawCqb : 30;
  const activeWeapon = weapon ?? primaryWeaponForActor(actor);
  const ranged = !!(activeWeapon?.system && cqbRangedWeapon(activeWeapon.system));
  const reachFeet = activeWeapon && !ranged ? hoveredMeleeReachFeet(actor, activeWeapon) : tokenReachFeet(actor);

  let rangeIncrement = 0;
  let maxIncrements = 0;
  let maximumRange = 0;
  if (ranged && activeWeapon?.system) {
    try {
      const preview = typeof actor?.weaponAttack === "function" ? actor.weaponAttack(activeWeapon) : null;
      if (
        preview &&
        Number.isFinite(Number(preview.rangeIncrement)) &&
        Number(preview.rangeIncrement) > 0 &&
        Number.isFinite(Number(preview.maximumRange)) &&
        Number(preview.maximumRange) > 0
      ) {
        rangeIncrement = Number(preview.rangeIncrement);
        maximumRange = Number(preview.maximumRange);
        maxIncrements = Math.max(1, Math.round(maximumRange / rangeIncrement));
      }
    } catch {
      /* fall through to pure rules calculation */
    }
    if (!(rangeIncrement > 0) || !(maximumRange > 0)) {
      try {
        const firearm = FIREARM_PROFICIENCIES.has(activeWeapon.system.proficiency ?? "");
        const loadPenalty = Number(sys.encumbrance?.throwRange) || 0;
        const effects = weaponRangeEffects(sys, activeWeapon.system, { firearm, loadPenalty });
        const effectiveIncrement =
          sys.encumbrance?.immobile && ["hurled", "exoticHurled"].includes(activeWeapon.system.proficiency)
            ? 0
            : effects.increment;
        if (effectiveIncrement > 0) {
          const ctx = rangedAttackContext(sys, activeWeapon.system, {
            distanceFeet: 1,
            rangeIncrement: effectiveIncrement
          });
          if (Number.isFinite(ctx.rangeIncrement) && ctx.rangeIncrement > 0) {
            rangeIncrement = ctx.rangeIncrement;
            maxIncrements = Number.isFinite(ctx.maxIncrements) && ctx.maxIncrements > 0 ? ctx.maxIncrements : 0;
            maximumRange = Number.isFinite(ctx.maximumRange) && ctx.maximumRange > 0 ? ctx.maximumRange : 0;
          }
        }
      } catch {
        rangeIncrement = 0;
        maxIncrements = 0;
        maximumRange = 0;
      }
    }
  }

  return {
    cqbRange,
    reachFeet,
    ranged,
    weaponId: activeWeapon?.id ?? "",
    weaponName: activeWeapon?.name ?? "",
    rangeIncrement,
    maxIncrements,
    maximumRange
  };
}

const COVER_SHORT_LABEL = {
  quarter: () => loc`1/4 cover (+2 Defense)`,
  half: () => loc`1/2 cover (+4 Defense)`,
  threeQuarters: () => loc`3/4 cover (+6 Defense)`,
  total: () => loc`Total cover (blocked)`,
  unknown: () => loc`Geometry unknown`
};

function candidateFlankBoxes(targetBox, originBox, square, sceneBounds) {
  const w = originBox.width || square;
  const h = originBox.height || square;
  const minX = targetBox.x - w;
  const maxX = targetBox.x + targetBox.width;
  const minY = targetBox.y - h;
  const maxY = targetBox.y + targetBox.height;
  const boxes = [];
  for (let x = minX; x <= maxX + EPSILON; x += square) {
    for (let y = minY; y <= maxY + EPSILON; y += square) {
      const overlapsTarget =
        x < targetBox.x + targetBox.width - EPSILON &&
        targetBox.x < x + w - EPSILON &&
        y < targetBox.y + targetBox.height - EPSILON &&
        targetBox.y < y + h - EPSILON;
      if (overlapsTarget) continue;
      if (sceneBounds) {
        if (
          x < sceneBounds.minX - EPSILON ||
          y < sceneBounds.minY - EPSILON ||
          x + w > sceneBounds.maxX + EPSILON ||
          y + h > sceneBounds.maxY + EPSILON
        )
          continue;
      }
      boxes.push({ x, y, width: w, height: h, elevation: targetBox.elevation ?? 0 });
    }
  }
  return boxes;
}

/**
 * Compute a pure, privacy-safe tactical telemetry snapshot for `token`.
 * Returns `null` if the map is unavailable or the viewer is not permitted to see telemetry for `token`.
 */
export function computeTacticalSnapshot({
  token,
  weapon = null,
  destination = null,
  viewerIsGM = globalThis.game?.user?.isGM === true
} = {}) {
  if (!mapAvailable() || !canViewTokenTelemetry(token, { viewerIsGM })) return null;
  const actor = token.actor;
  const grid = gridFacts();
  const square = grid.distance;
  const diag = diagonalRule();
  const doc = token.document ?? {};
  const originBox =
    destination && Number.isFinite(destination.x) && Number.isFinite(destination.y)
      ? tokenBox(
          {
            x: destination.x,
            y: destination.y,
            width: doc.width ?? 1,
            height: doc.height ?? 1,
            elevation: Number.isFinite(destination.elevation) ? destination.elevation : (doc.elevation ?? 0)
          },
          grid
        )
      : boxOf(token);
  const originLevelId = destination && destination.level !== undefined ? destination.level : tokenLevelId(token);

  const profile = weaponTelemetryProfile(actor, weapon);
  const melee = !profile.ranged;

  const placeables = (globalThis.canvas?.tokens?.placeables ?? []).filter(t => t && t !== token && !t.destroyed);
  // Privacy barrier: for non-GC viewers, hidden or unseen tokens are excluded before any measurement or flanking.
  const visibleTokens = viewerIsGM ? placeables : placeables.filter(t => t.document?.hidden !== true && tokenSeen(t));

  const subjectPart = tokenParticipant(token, {
    explicitReachFeet: profile.reachFeet,
    viewerIsGM,
    boxOverride: originBox
  });
  const otherParts = visibleTokens.map(t => tokenParticipant(t, { viewerIsGM }));
  const partById = new Map(otherParts.map(p => [p.id, p]));

  const visibleTargetSet = new Set(visibleTargetedTokens().filter(t => t && t !== token && visibleTokens.includes(t)));
  let targetTokens;
  if (visibleTargetSet.size > 0) {
    targetTokens = [...visibleTargetSet];
  } else {
    const ownSide = doc.disposition ?? 0;
    targetTokens = visibleTokens
      .filter(t => {
        if (t.document?.hidden === true) return false;
        const side = t.document?.disposition ?? 0;
        if (![-1, 1].includes(ownSide) || ![-1, 1].includes(side) || ownSide * side >= 0) return false;
        if (actorOutOfFight(t.actor) || t.document?.combatant?.isDefeated === true) return false;
        return true;
      })
      .map(t => ({ token: t, dist: distanceFeet(originBox, boxOf(t), { square, diagonal: diag }) }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, MAX_AUTO_TARGETS)
      .map(entry => entry.token);
  }

  const moveWallCheck = (p, q) => wallCheck(boxCentre(p.box), boxCentre(q.box), "move");
  const moveWallBlocked = (p, q) => {
    const res = moveWallCheck(p, q);
    return res.status === "known" ? res.blocked : false;
  };

  const targets = targetTokens.map(target => {
    const targetBox = boxOf(target);
    const targetLevelId = tokenLevelId(target);
    const distance = distanceFeet(originBox, targetBox, { square, diagonal: diag });
    const elevationDelta = (targetBox.elevation ?? 0) - (originBox.elevation ?? 0);
    const levelMismatch = originLevelId != null && targetLevelId != null && originLevelId !== targetLevelId;
    const coverResult = coverCheckTokens(token, target, {
      viewerIsGM,
      attackerBoxOverride: originBox,
      attackerLevelIdOverride: originLevelId
    });
    const coverStatus = coverResult.status === "known" ? "known" : "unknown";
    const coverGrade = coverStatus === "known" ? coverResult.grade : null;
    const coverId = coverStatus === "known" ? (COVER[coverGrade]?.id ?? "none") : "unknown";
    const blocked = coverStatus === "known" && coverGrade === 4;

    const targetPart = partById.get(target.id) ?? tokenParticipant(target, { viewerIsGM });
    const partners = otherParts.filter(p => p.id !== targetPart.id);
    const moveToTarget = moveWallCheck(subjectPart, targetPart);
    const geometryUnknown = coverStatus === "unknown" || moveToTarget.status === "unknown";

    const flankPlan = geometryUnknown
      ? { flanked: false, visibleFlankers: [], immunityBlocked: false, immunityReason: "" }
      : flankingEligibilityPlan({
          attacker: subjectPart,
          target: targetPart,
          partners,
          melee,
          attackerReachFeet: profile.reachFeet,
          attackerCqbFeet: profile.cqbRange,
          attackerLevel: subjectPart.careerLevel,
          square,
          diagonal: diag,
          wallBlocked: moveWallBlocked,
          viewerIsGM
        });

    const inReach = withinReach(originBox, targetBox, profile.reachFeet);
    const withinCqb = distance <= profile.cqbRange;
    const rangeIncrementIndex =
      profile.ranged && profile.rangeIncrement > 0 ? Math.max(1, Math.ceil(distance / profile.rangeIncrement)) : 0;
    const beyondMaxRange = profile.ranged && profile.maximumRange > 0 && distance > profile.maximumRange;

    const lineStyle = geometryUnknown ? "dotted" : blocked ? "heavy-dashed" : coverGrade > 0 ? "dashed" : "solid";

    const displayDistance = Math.round(distance * 10) / 10;
    const parts = [loc`${displayDistance} ft.`];
    if (profile.ranged && profile.rangeIncrement > 0) {
      if (beyondMaxRange) parts.push(loc`Beyond max range`);
      else if (rangeIncrementIndex > 1) parts.push(loc`Range ${rangeIncrementIndex}`);
    } else if (!profile.ranged && !inReach) {
      parts.push(loc`Beyond Reach`);
    }
    if (geometryUnknown) parts.push(COVER_SHORT_LABEL.unknown());
    else if (coverGrade > 0) parts.push(COVER_SHORT_LABEL[coverId]());
    if (elevationDelta !== 0) parts.push(loc`Elevation ${signedFeet(elevationDelta)} ft.`);
    if (levelMismatch) parts.push(loc`Other level`);
    if (flankPlan.flanked) parts.push(loc`Flanking`);
    else if (viewerIsGM && flankPlan.immunityBlocked) parts.push(loc`Immune to flanking`);

    return {
      tokenId: target.id,
      tokenUuid: target.document?.uuid ?? target.uuid ?? "",
      box: targetBox,
      distanceFeet: distance,
      elevationDelta,
      levelMismatch,
      coverStatus,
      coverGrade,
      coverId,
      blocked,
      geometryUnknown,
      withinReach: inReach,
      withinCqb,
      rangeIncrementIndex,
      beyondMaxRange,
      // Only read public-safe fields from flankPlan; never read immunityPrivate/requiresPrivateGCReview.
      flanked: flankPlan.flanked === true,
      flankers: flankPlan.visibleFlankers.map(p => p.id),
      immunityBlocked: viewerIsGM ? flankPlan.immunityBlocked === true : false,
      lineStyle,
      label: parts.join(" · ")
    };
  });

  // Compute visible flanking squares around nearest visible opponents (strictly from viewer-visible partners).
  const pixelsPerFoot = grid.size / grid.distance;
  const rect = globalThis.canvas?.dimensions?.sceneRect;
  const sceneBounds = rect
    ? {
        minX: rect.x / pixelsPerFoot,
        maxX: (rect.x + rect.width) / pixelsPerFoot,
        minY: rect.y / pixelsPerFoot,
        maxY: (rect.y + rect.height) / pixelsPerFoot
      }
    : null;

  const flankingSquares = [];
  const seenSquareKeys = new Set();
  for (const target of targetTokens.slice(0, MAX_FLANK_TARGETS)) {
    const targetPart = partById.get(target.id);
    if (!targetPart) continue;
    const partners = otherParts.filter(p => p.id !== targetPart.id);
    if (!partners.length) continue;
    const candidates = candidateFlankBoxes(targetPart.box, originBox, square, sceneBounds);
    for (const candidateBox of candidates) {
      const candidatePart = { ...subjectPart, box: candidateBox };
      const wallToTarget = moveWallCheck(candidatePart, targetPart);
      if (wallToTarget.status !== "known" || wallToTarget.blocked) continue;
      const plan = flankingEligibilityPlan({
        attacker: candidatePart,
        target: targetPart,
        partners,
        melee: true,
        attackerReachFeet: profile.reachFeet,
        attackerCqbFeet: profile.cqbRange,
        attackerLevel: subjectPart.careerLevel,
        square,
        diagonal: diag,
        wallBlocked: moveWallBlocked,
        viewerIsGM
      });
      if (!plan.flanked) continue;
      const key = `${candidateBox.x}:${candidateBox.y}:${candidateBox.elevation}`;
      if (seenSquareKeys.has(key)) continue;
      seenSquareKeys.add(key);
      flankingSquares.push({
        targetId: target.id,
        box: candidateBox,
        occupied: sameBox(candidateBox, originBox)
      });
    }
  }

  return {
    sceneUuid: globalThis.canvas?.scene?.uuid ?? "",
    tokenId: token.id,
    tokenUuid: token.document?.uuid ?? token.uuid ?? "",
    originBox,
    originLevelId,
    isDragPreview: Boolean(destination),
    grid,
    profile,
    targets,
    flankingSquares
  };
}

/* -------------------------------------------- */
/*  Reusable PIXI Container & Pooled Labels     */
/* -------------------------------------------- */

let container = null;
let graphics = null;
let labelPool = [];
let visibleLabelCount = 0;

function hostLayer() {
  return globalThis.canvas?.controls ?? globalThis.canvas?.interface ?? globalThis.canvas?.stage ?? null;
}

function ensureDisplayObjects() {
  if (container && !container.destroyed && graphics && !graphics.destroyed) return true;
  const PIXI = globalThis.PIXI;
  const host = hostLayer();
  if (!PIXI?.Container || !PIXI?.Graphics || !host?.addChild) return false;
  container = new PIXI.Container();
  container.name = "sc2-tactical-overlay";
  container.eventMode = "none";
  container.interactiveChildren = false;
  graphics = new PIXI.Graphics();
  graphics.eventMode = "none";
  container.addChild(graphics);
  host.addChild(container);
  labelPool = [];
  visibleLabelCount = 0;
  return true;
}

function placePooledLabel(text, x, y, palette) {
  const PIXI = globalThis.PIXI;
  if (!PIXI?.Text || !container) return null;
  let label = labelPool[visibleLabelCount];
  const fill = toCssHex(palette.onBar);
  const stroke = toCssHex(palette.bar);
  if (!label || label.destroyed) {
    const style = PIXI.TextStyle
      ? new PIXI.TextStyle({
          fontFamily: "Signika, sans-serif",
          fontSize: 13,
          fontWeight: "600",
          fill,
          stroke,
          strokeThickness: 3
        })
      : { fontFamily: "Signika, sans-serif", fontSize: 13, fontWeight: "600", fill, stroke, strokeThickness: 3 };
    label = new PIXI.Text(text, style);
    label.eventMode = "none";
    label.anchor?.set?.(0.5, 0.5);
    container.addChild(label);
    labelPool[visibleLabelCount] = label;
  } else {
    if (label.text !== text) label.text = text;
    if (label.style) {
      if (label.style.fill !== fill) label.style.fill = fill;
      if (label.style.stroke !== stroke) label.style.stroke = stroke;
    }
  }
  label.position?.set?.(x, y);
  label.visible = true;
  visibleLabelCount += 1;
  return label;
}

function hideUnusedLabels() {
  for (let i = visibleLabelCount; i < labelPool.length; i++) {
    if (labelPool[i] && !labelPool[i].destroyed) labelPool[i].visible = false;
  }
}

function drawDashedCircle(g, cx, cy, radius, dashPx, gapPx) {
  if (!(radius > 0)) return;
  const circumference = 2 * Math.PI * radius;
  const step = Math.max(4, dashPx + gapPx);
  const segments = Math.max(8, Math.round(circumference / step));
  const arcStep = (2 * Math.PI) / segments;
  const dashArc = arcStep * (dashPx / step);
  for (let i = 0; i < segments; i++) {
    const start = i * arcStep;
    const end = start + dashArc;
    g.moveTo(cx + Math.cos(start) * radius, cy + Math.sin(start) * radius);
    g.lineTo(cx + Math.cos(end) * radius, cy + Math.sin(end) * radius);
  }
}

function drawStyledLine(g, x1, y1, x2, y2, style) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  if (length < EPSILON) return;
  if (style === "solid") {
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    return;
  }
  const ux = dx / length;
  const uy = dy / length;
  const [dash, gap] = style === "dotted" ? [4, 7] : style === "heavy-dashed" ? [14, 8] : [10, 6];
  for (let dist = 0; dist < length; dist += dash + gap) {
    const end = Math.min(length, dist + dash);
    g.moveTo(x1 + ux * dist, y1 + uy * dist);
    g.lineTo(x1 + ux * end, y1 + uy * end);
  }
  if (style === "heavy-dashed") {
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    g.moveTo(mx - 7, my - 7);
    g.lineTo(mx + 7, my + 7);
    g.moveTo(mx + 7, my - 7);
    g.lineTo(mx - 7, my + 7);
  }
}

function drawFlankingSquare(g, x, y, w, h, color, occupied) {
  const corner = Math.min(w, h) * 0.28;
  g.lineStyle(occupied ? 3 : 2, color, occupied ? 0.95 : 0.85);
  g.beginFill(color, occupied ? 0.24 : 0.14);
  g.drawRect(x, y, w, h);
  g.endFill();
  // Non-color cue: corner brackets + diagonal hatch line.
  g.lineStyle(2, color, 0.95);
  g.moveTo(x, y + corner);
  g.lineTo(x, y);
  g.lineTo(x + corner, y);
  g.moveTo(x + w - corner, y);
  g.lineTo(x + w, y);
  g.lineTo(x + w, y + corner);
  g.moveTo(x + w, y + h - corner);
  g.lineTo(x + w, y + h);
  g.lineTo(x + w - corner, y + h);
  g.moveTo(x + corner, y + h);
  g.lineTo(x, y + h);
  g.lineTo(x, y + h - corner);
  g.moveTo(x + w * 0.2, y + h * 0.8);
  g.lineTo(x + w * 0.8, y + h * 0.2);
}

function renderSnapshot(snapshot) {
  if (!snapshot) {
    hideDisplay();
    return;
  }
  if (!ensureDisplayObjects()) return;
  const palette = getPalette();
  const { size, distance } = snapshot.grid;
  const pxPerFoot = size / distance;
  const origin = snapshot.originBox;
  const ox = (origin.x + origin.width / 2) * pxPerFoot;
  const oy = (origin.y + origin.height / 2) * pxPerFoot;
  const baseRadius = (Math.max(origin.width, origin.height) / 2) * pxPerFoot;

  graphics.clear();
  visibleLabelCount = 0;
  container.visible = true;

  // Drag destination footprint outline (non-color cue: double cornered box).
  if (snapshot.isDragPreview) {
    const dx = origin.x * pxPerFoot;
    const dy = origin.y * pxPerFoot;
    const dw = origin.width * pxPerFoot;
    const dh = origin.height * pxPerFoot;
    graphics.lineStyle(2, palette.action, 0.9);
    graphics.beginFill(palette.action, 0.12);
    graphics.drawRect(dx, dy, dw, dh);
    graphics.endFill();
  }

  // Reach ring (solid).
  const reachRadius = baseRadius + snapshot.profile.reachFeet * pxPerFoot;
  graphics.lineStyle(2, palette.good, 0.85);
  graphics.drawCircle(ox, oy, reachRadius);
  placePooledLabel(loc`Reach ${snapshot.profile.reachFeet} ft.`, ox, oy - reachRadius - 10, palette);

  // Close-quarters range ring (dashed) using the actor's own system.cqbRange.
  const cqbRadius = baseRadius + snapshot.profile.cqbRange * pxPerFoot;
  graphics.lineStyle(2, palette.action, 0.85);
  drawDashedCircle(graphics, ox, oy, cqbRadius, 12, 8);
  placePooledLabel(
    loc`CQB ${snapshot.profile.cqbRange} ft.`,
    ox + cqbRadius * 0.71,
    oy - cqbRadius * 0.71 - 10,
    palette
  );

  // Weapon range increments and maximum range (when ranged).
  if (snapshot.profile.ranged && snapshot.profile.rangeIncrement > 0) {
    const inc = snapshot.profile.rangeIncrement;
    const maxR = snapshot.profile.maximumRange;
    const totalIncrements = Math.max(1, snapshot.profile.maxIncrements || (maxR > 0 ? Math.round(maxR / inc) : 1));
    const shownIncrements = Math.min(totalIncrements, MAX_RING_LABELS);
    for (let i = 1; i <= shownIncrements; i++) {
      const feet = i * inc;
      if (maxR > 0 && feet >= maxR) continue;
      const r = baseRadius + feet * pxPerFoot;
      graphics.lineStyle(1.5, palette.warn, 0.75);
      drawDashedCircle(graphics, ox, oy, r, 16, 10);
      placePooledLabel(loc`Range ${i} (${feet} ft.)`, ox, oy + r + 12, palette);
    }
    if (maxR > 0) {
      const maxRadius = baseRadius + maxR * pxPerFoot;
      graphics.lineStyle(2, palette.danger, 0.8);
      drawDashedCircle(graphics, ox, oy, maxRadius, 6, 8);
      placePooledLabel(loc`Max ${maxR} ft.`, ox, oy + maxRadius + 12, palette);
    }
  }

  // Visible flanking squares.
  for (const sq of snapshot.flankingSquares) {
    const sx = sq.box.x * pxPerFoot;
    const sy = sq.box.y * pxPerFoot;
    const sw = sq.box.width * pxPerFoot;
    const sh = sq.box.height * pxPerFoot;
    drawFlankingSquare(graphics, sx, sy, sw, sh, palette.good, sq.occupied);
    placePooledLabel(loc`Flank`, sx + sw / 2, sy + sh / 2, palette);
  }

  // Target sight/cover/elevation/flanking lines.
  for (const target of snapshot.targets) {
    const tx = (target.box.x + target.box.width / 2) * pxPerFoot;
    const ty = (target.box.y + target.box.height / 2) * pxPerFoot;
    const lineColor = target.geometryUnknown
      ? palette.muted
      : target.blocked || target.beyondMaxRange
        ? palette.danger
        : target.coverGrade > 0
          ? palette.warn
          : palette.good;
    graphics.lineStyle(target.blocked ? 3 : 2, lineColor, 0.9);
    drawStyledLine(graphics, ox, oy, tx, ty, target.lineStyle);
    const mx = (ox + tx) / 2;
    const my = (oy + ty) / 2;
    placePooledLabel(target.label, mx, my - 12, palette);
  }

  hideUnusedLabels();
}

function hideDisplay() {
  if (graphics && !graphics.destroyed) graphics.clear();
  visibleLabelCount = 0;
  hideUnusedLabels();
  if (container && !container.destroyed) container.visible = false;
}

/* -------------------------------------------- */
/*  Trigger State, Recompute & Teardown         */
/* -------------------------------------------- */

let peekActive = false;
let weaponHover = null; // { actor, weaponId, token }
let dragPreview = null; // { token, destination }
let activeSnapshot = null;
let activeMode = null;
let rafId = null;

function cancelScheduledRecompute() {
  if (rafId !== null) {
    globalThis.cancelAnimationFrame?.(rafId);
    rafId = null;
  }
}

function resolvePeekToken() {
  const controlled = globalThis.canvas?.tokens?.controlled ?? [];
  if (controlled.length === 1) return controlled[0];
  if (controlled.length > 1) return null;
  const char = globalThis.game?.user?.character;
  return char ? actorToken(char) : null;
}

function resolveActiveRequest() {
  if (!isTacticalOverlayEnabled() || !mapAvailable()) return null;
  // Priority: movement drag > weapon hover > peek key.
  if (dragPreview?.token) {
    if (dragPreview.token.destroyed) {
      dragPreview = null;
    } else {
      return {
        mode: "drag",
        token: dragPreview.token,
        weapon: null,
        destination: dragPreview.destination
      };
    }
  }
  if (weaponHover?.actor) {
    const weapon = weaponHover.weaponId ? (weaponHover.actor.items?.get?.(weaponHover.weaponId) ?? null) : null;
    const token = weaponHover.token && !weaponHover.token.destroyed ? weaponHover.token : actorToken(weaponHover.actor);
    if (!token || (weaponHover.weaponId && !weapon)) {
      weaponHover = null;
    } else {
      return { mode: "weaponHover", token, weapon, destination: null };
    }
  }
  if (peekActive) {
    const token = resolvePeekToken();
    if (token && !token.destroyed) return { mode: "peek", token, weapon: null, destination: null };
  }
  return null;
}

/** Recompute and redraw (or clear) the tactical overlay from live scene state. */
export function recomputeTacticalOverlay({ immediate = true } = {}) {
  if (!immediate && typeof globalThis.requestAnimationFrame === "function") {
    if (rafId !== null) return;
    rafId = globalThis.requestAnimationFrame(() => {
      rafId = null;
      recomputeTacticalOverlay({ immediate: true });
    });
    return;
  }
  cancelScheduledRecompute();
  const req = resolveActiveRequest();
  if (!req) {
    activeMode = null;
    activeSnapshot = null;
    hideDisplay();
    return null;
  }
  const snapshot = computeTacticalSnapshot({
    token: req.token,
    weapon: req.weapon,
    destination: req.destination
  });
  if (!snapshot) {
    activeMode = null;
    activeSnapshot = null;
    hideDisplay();
    return null;
  }
  activeMode = req.mode;
  activeSnapshot = snapshot;
  renderSnapshot(snapshot);
  return snapshot;
}

/** Clear all active triggers and hide the overlay without destroying the reusable PIXI container. */
export function clearTacticalOverlay() {
  cancelScheduledRecompute();
  peekActive = false;
  weaponHover = null;
  dragPreview = null;
  activeMode = null;
  activeSnapshot = null;
  hideDisplay();
}

/** Destroy the PIXI container and pooled labels (on `canvasTearDown` or when setting is disabled). */
export function teardownTacticalOverlay() {
  clearTacticalOverlay();
  if (container) {
    try {
      container.parent?.removeChild?.(container);
      container.destroy?.({ children: true });
    } catch {
      /* canvas already torn down */
    }
  }
  container = null;
  graphics = null;
  labelPool = [];
  visibleLabelCount = 0;
}

/** Activate or clear weapon-hover telemetry. Does nothing when the overlay setting is off. */
export function setWeaponHover(actor, weapon, { token = null } = {}) {
  if (!isTacticalOverlayEnabled()) return null;
  if (!actor || !weapon) {
    clearWeaponHover();
    return null;
  }
  weaponHover = { actor, weaponId: weapon.id ?? "", token: token ?? null };
  return recomputeTacticalOverlay({ immediate: true });
}

/** Clear weapon-hover telemetry. */
export function clearWeaponHover() {
  if (!weaponHover) return;
  weaponHover = null;
  recomputeTacticalOverlay({ immediate: true });
}

/** Activate or update movement-drag destination preview. Does nothing when the overlay setting is off. */
export function setDragPreview(token, destination) {
  if (!isTacticalOverlayEnabled()) return null;
  if (token?.controlled === false) return null;
  if (!token || !destination || !Number.isFinite(destination.x) || !Number.isFinite(destination.y)) {
    clearDragPreview(token);
    return null;
  }
  dragPreview = {
    token,
    destination: {
      x: Number(destination.x),
      y: Number(destination.y),
      elevation: Number.isFinite(Number(destination.elevation)) ? Number(destination.elevation) : undefined,
      level: destination.level
    }
  };
  return recomputeTacticalOverlay({ immediate: true });
}

/** Clear movement-drag destination preview. */
export function clearDragPreview(token = null) {
  if (!dragPreview) return;
  if (token && dragPreview.token !== token) return;
  dragPreview = null;
  recomputeTacticalOverlay({ immediate: true });
}

/** Activate or release hold-to-peek telemetry. Does nothing when the overlay setting is off. */
export function setPeekActive(active) {
  if (!active) {
    if (!peekActive) return null;
    peekActive = false;
    return recomputeTacticalOverlay({ immediate: true });
  }
  if (!isTacticalOverlayEnabled()) return null;
  peekActive = true;
  return recomputeTacticalOverlay({ immediate: true });
}

/** Bind weapon hover/focus delegation on a rendered sheet or HUD root. Zero work when overlay is off. */
export function bindWeaponHover(root, actor, { token = null } = {}) {
  if (!root?.addEventListener || !actor || root.dataset?.sc2TelemetryHoverBound === "true") return;
  if (root.dataset) root.dataset.sc2TelemetryHoverBound = "true";
  const findWeaponElement = target =>
    target?.closest?.(
      '.sc2-weapon[data-item-id], [data-action="rollAttack"][data-item-id], .sc2-token-actions [data-item-id]'
    ) ?? null;
  const enter = event => {
    if (!isTacticalOverlayEnabled()) return;
    const el = findWeaponElement(event.target);
    if (!el) return;
    const itemId = el.dataset?.itemId;
    if (!itemId) return;
    const item = actor.items?.get?.(itemId);
    if (item?.type !== "weapon") return;
    if (weaponHover?.actor === actor && weaponHover.weaponId === itemId) return;
    setWeaponHover(actor, item, { token });
  };
  const leave = event => {
    if (!weaponHover || weaponHover.actor !== actor) return;
    const from = findWeaponElement(event.target);
    if (!from) return;
    const next = findWeaponElement(event.relatedTarget);
    if (next && next.dataset?.itemId === from.dataset?.itemId) return;
    clearWeaponHover();
  };
  root.addEventListener("pointerover", enter);
  root.addEventListener("pointerout", leave);
  root.addEventListener("focusin", enter);
  root.addEventListener("focusout", leave);
  if (root.popover) {
    root.addEventListener("toggle", event => {
      if (event?.newState === "closed" && weaponHover?.actor === actor) clearWeaponHover();
    });
  }
}

/** Read-only diagnostic state (used by tests to verify zero-work-when-off, pooling, and teardown). */
export function getTacticalOverlayState() {
  return {
    active: activeSnapshot !== null,
    mode: activeMode,
    snapshot: activeSnapshot,
    hasContainer: container !== null && !container.destroyed,
    hasGraphics: graphics !== null && !graphics.destroyed,
    container,
    graphics,
    labelPoolSize: labelPool.length,
    visibleLabels: visibleLabelCount
  };
}

/* -------------------------------------------- */
/*  System Registration & Lifecycle Hooks       */
/* -------------------------------------------- */

let installedCleanup = null;

/** Register the client setting, rebindable peek keybinding, and lifecycle/invalidation hooks. */
export function installCanvasTelemetry() {
  if (installedCleanup) return installedCleanup;

  globalThis.game?.settings?.register?.("spycraft2", TACTICAL_OVERLAY_SETTING, {
    name: locKey`Show on-canvas tactical overlay`,
    hint: locKey`Draws close-quarters range, Reach, weapon range, cover, elevation and visible flanking on the map on weapon hover, peek key or movement drag.`,
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
    onChange: value => {
      if (value === true) warmOverlayPalette();
      else teardownTacticalOverlay();
    }
  });

  globalThis.game?.keybindings?.register?.("spycraft2", TACTICAL_PEEK_KEYBINDING, {
    name: locKey`Peek tactical map overlay`,
    hint: locKey`Hold to show the on-canvas tactical overlay for the selected token when the overlay setting is enabled.`,
    editable: DEFAULT_PEEK_KEY,
    restricted: false,
    onDown: context => {
      if (!isTacticalOverlayEnabled()) return false;
      if (context?.isRepeat || context?.event?.repeat) return true;
      setPeekActive(true);
      return true;
    },
    onUp: () => {
      if (!peekActive) return false;
      setPeekActive(false);
      return true;
    }
  });

  const hooks = [];
  const on = (name, fn) => {
    const id = globalThis.Hooks?.on?.(name, fn);
    if (id !== undefined) hooks.push([name, id]);
  };

  on("canvasReady", () => {
    cachedPalette = null;
    cachedPaletteKey = null;
    if (isTacticalOverlayEnabled()) warmOverlayPalette();
  });

  on("canvasTearDown", () => {
    teardownTacticalOverlay();
  });

  on("controlToken", () => {
    if (!activeSnapshot && !peekActive && !weaponHover && !dragPreview) return;
    clearTacticalOverlay();
  });

  on("updateSetting", setting => {
    if (setting?.key === `spycraft2.${TACTICAL_OVERLAY_SETTING}`) {
      if (!isTacticalOverlayEnabled()) teardownTacticalOverlay();
      else warmOverlayPalette();
      return;
    }
    if (setting?.key === "spycraft2.mapMeasure") {
      if (activeSnapshot || peekActive || weaponHover || dragPreview) recomputeTacticalOverlay({ immediate: true });
    }
  });

  on("spycraft2.movementPreview", (token, destination) => {
    if (!isTacticalOverlayEnabled()) return;
    setDragPreview(token, destination);
  });

  on("spycraft2.movementPreviewEnd", token => {
    if (!dragPreview) return;
    clearDragPreview(token);
  });

  on("moveToken", token => {
    if (dragPreview && (!token || dragPreview.token === token || dragPreview.token?.document === token)) {
      clearDragPreview();
    } else if (activeSnapshot || peekActive || weaponHover) {
      recomputeTacticalOverlay({ immediate: true });
    }
  });

  const onInvalidateImmediate = () => {
    if (!activeSnapshot && !peekActive && !weaponHover && !dragPreview) return;
    if (!isTacticalOverlayEnabled()) {
      teardownTacticalOverlay();
      return;
    }
    // Recompute immediately so revoked permissions or newly hidden tokens clear without waiting a frame.
    recomputeTacticalOverlay({ immediate: true });
  };

  const onInvalidateCoalesced = () => {
    if (!activeSnapshot && !peekActive && !weaponHover && !dragPreview) return;
    if (!isTacticalOverlayEnabled()) {
      teardownTacticalOverlay();
      return;
    }
    recomputeTacticalOverlay({ immediate: false });
  };

  for (const name of IMMEDIATE_INVALIDATION_HOOKS) on(name, onInvalidateImmediate);
  for (const name of COALESCED_INVALIDATION_HOOKS) on(name, onInvalidateCoalesced);

  on("closeTokenHUD", () => {
    if (weaponHover?.token) clearWeaponHover();
  });

  on("closeApplicationV2", app => {
    if (weaponHover && app?.document && app.document === weaponHover.actor) clearWeaponHover();
  });

  const onWindowBlur = () => {
    if (peekActive) setPeekActive(false);
  };
  const onVisibilityChange = () => {
    if (peekActive && globalThis.document?.hidden) setPeekActive(false);
  };
  const MODIFIER_CODES = {
    Alt: ["AltLeft", "AltRight"],
    Control: ["ControlLeft", "ControlRight"],
    Shift: ["ShiftLeft", "ShiftRight"],
    Meta: ["MetaLeft", "MetaRight"]
  };
  const onKeyUp = event => {
    if (!peekActive || !event?.code) return;
    const bindings = globalThis.game?.keybindings?.get?.("spycraft2", TACTICAL_PEEK_KEYBINDING) ?? DEFAULT_PEEK_KEY;
    const matchesBoundRelease = bindings.some(
      b => b.key === event.code || (b.modifiers ?? []).some(mod => MODIFIER_CODES[mod]?.includes(event.code))
    );
    if (matchesBoundRelease) setPeekActive(false);
  };
  globalThis.addEventListener?.("blur", onWindowBlur);
  globalThis.addEventListener?.("keyup", onKeyUp);
  globalThis.document?.addEventListener?.("visibilitychange", onVisibilityChange);

  installedCleanup = () => {
    teardownTacticalOverlay();
    for (const [name, id] of hooks) globalThis.Hooks?.off?.(name, id);
    globalThis.removeEventListener?.("blur", onWindowBlur);
    globalThis.removeEventListener?.("keyup", onKeyUp);
    globalThis.document?.removeEventListener?.("visibilitychange", onVisibilityChange);
    installedCleanup = null;
  };
  return installedCleanup;
}
