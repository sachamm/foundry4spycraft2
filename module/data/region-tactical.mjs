/**
 * Foundry v14 tactical Scene Regions (`spycraft2.tacticalZone`), barrier/occupant cover (including Decision D
 * ruling 8 / S5-OB4, p.345), weather/lighting/terrain precedence & stacking (Table 5.14, p.351), structured region
 * tags with wire-safe concealed stripping, and multi-level `(sceneId, cellKey, elevation, levelId, envRevision)`
 * cache invalidation.
 */

import { COVER, coverGrade, coverPoints } from "../rules/map.mjs";
import { FOG_SMOKE, PRECIPITATION, UNDERWATER_VISIBILITY, sensoryDefensePlan } from "../rules/senses.mjs";
import { readSetting } from "../settings.mjs";
import { locKey } from "../i18n.mjs";

export const TACTICAL_REGION_TYPE = "spycraft2.tacticalZone";
export const PARTIAL_BARRIER_HUGGING_SETTING = "partialBarrierHugging";

export const COVER_MODES = Object.freeze(["occupant", "barrier", "both"]);
export const COVER_GRADE_BY_ID = Object.freeze({
  "": 0,
  none: 0,
  quarter: 1,
  half: 2,
  threeQuarters: 3,
  total: 4
});
export const COVER_ID_BY_GRADE = Object.freeze(COVER.map(entry => entry.id));
export const OBSCURANT_KINDS = Object.freeze(["", "fog", "smoke", "rain", "snow", "storm"]);
export const OBSCURANT_DENSITIES = Object.freeze(["", "light", "moderate", "dense", "heavy"]);
export const AMBIENT_LIGHT_LEVELS = Object.freeze(["", "none", "faint", "dim", "moderate", "bright"]);
export const UNDERWATER_LEVELS = Object.freeze(["", "clear", "murky", "deep", "pitchDark"]);

const CONCEALED_TAGS = new Set(["concealed", "gm-hidden", "gmhidden", "hidden"]);
const CONCEALED_PREFIXES = ["concealed:", "gm:", "gm-hidden:", "hidden:"];
const EPSILON = 1e-6;
const MAX_CACHE_ENTRIES = 512;

/**
 * WeakMap associating GM-evaluated environment/cover objects with their exact recomputed non-GC public view,
 * ensuring `stripConcealedRegionData()` never leaks concealed tags, lighting, obscurants, or terrain values.
 */
const publicSnapshots = new WeakMap();

/* -------------------------------------------- */
/*  DataModel & Foundry v14 Registration        */
/* -------------------------------------------- */

/**
 * Build the `spycraft2.tacticalZone` RegionBehavior DataModel from Foundry's base classes when `init` runs,
 * keeping this module cleanly importable in Node tests.
 */
export function tacticalZoneDataModel(
  Base = globalThis.foundry?.data?.regionBehaviors?.RegionBehaviorType ??
    globalThis.foundry?.abstract?.TypeDataModel ??
    class {},
  fields = globalThis.foundry?.data?.fields
) {
  return class TacticalZoneRegionBehaviorType extends Base {
    static LOCALIZATION_PREFIXES = ["SPYCRAFT.Region.TacticalZone"];

    static defineSchema() {
      const f = fields ?? globalThis.foundry?.data?.fields;
      if (!f) return {};
      const { ArrayField, BooleanField, NumberField, StringField } = f;
      return {
        cover: new StringField({
          required: true,
          blank: true,
          initial: "",
          choices: ["", "quarter", "half", "threeQuarters", "total"]
        }),
        coverMode: new StringField({
          required: true,
          blank: false,
          initial: "both",
          choices: [...COVER_MODES]
        }),
        partialBarrierHugging: new StringField({
          required: true,
          blank: true,
          initial: "",
          choices: ["", "default", "allow", "deny"]
        }),
        obscurant: new StringField({
          required: true,
          blank: true,
          initial: "",
          choices: [...OBSCURANT_KINDS]
        }),
        obscurantDensity: new StringField({
          required: true,
          blank: true,
          initial: "",
          choices: [...OBSCURANT_DENSITIES]
        }),
        ambientLight: new StringField({
          required: true,
          blank: true,
          initial: "",
          choices: [...AMBIENT_LIGHT_LEVELS]
        }),
        priority: new NumberField({
          required: true,
          nullable: false,
          integer: true,
          initial: 0
        }),
        terrainMultiplier: new NumberField({
          required: true,
          nullable: false,
          min: 1,
          initial: 1
        }),
        underwater: new StringField({
          required: true,
          blank: true,
          initial: "",
          choices: [...UNDERWATER_LEVELS]
        }),
        waterSurfaceElevation: new NumberField({
          required: false,
          nullable: true,
          initial: null
        }),
        tags: new ArrayField(new StringField({ required: true, blank: false }), { initial: [] }),
        concealed: new BooleanField({ required: true, initial: false })
      };
    }
  };
}

/** Register `CONFIG.RegionBehavior.dataModels["spycraft2.tacticalZone"]`, world ruling, and cache hooks. */
export function registerTacticalRegionBehavior() {
  const { CONFIG, game } = globalThis;
  if (CONFIG?.RegionBehavior?.dataModels) {
    CONFIG.RegionBehavior.dataModels[TACTICAL_REGION_TYPE] = tacticalZoneDataModel();
  }
  if (CONFIG?.RegionBehavior?.typeIcons) {
    CONFIG.RegionBehavior.typeIcons[TACTICAL_REGION_TYPE] = "fa-solid fa-layer-group";
  }
  if (CONFIG?.RegionBehavior?.typeLabels) {
    CONFIG.RegionBehavior.typeLabels[TACTICAL_REGION_TYPE] = "SPYCRAFT.Region.TacticalZone.Label";
  }
  if (game?.settings?.register) {
    game.settings.register("spycraft2", PARTIAL_BARRIER_HUGGING_SETTING, {
      name: locKey`Fire over adjacent partial cover`,
      hint: locKey`An attacker directly against a partial-cover barrier may fire past it (p.345). Never applies to total cover or mutual hugging.`,
      scope: "world",
      config: true,
      type: Boolean,
      default: true
    });
  }
  installTacticalEnvironmentHooks();
}

/** Whether Decision D ruling 8 (`S5-OB4`) allows firing over an adjacent partial-cover barrier by default. */
export function defaultPartialBarrierHugging() {
  return readSetting(PARTIAL_BARRIER_HUGGING_SETTING, true) !== false;
}

/* -------------------------------------------- */
/*  Visibility & Wire-Safe Tag Stripping        */
/* -------------------------------------------- */

/** Normalize a raw tag entry (string or `{ kind, value }`) into a trimmed string. */
export function normalizeRegionTag(tag) {
  if (typeof tag === "string") return tag.trim();
  if (tag && typeof tag === "object") {
    const kind = String(tag.kind ?? tag.type ?? "").trim();
    const value = String(tag.value ?? tag.id ?? tag.name ?? "").trim();
    if (kind && value) return `${kind}:${value}`;
    return value || kind;
  }
  return "";
}

/** Whether a region tag is concealed / GM-only and must never leak to non-GC clients. */
export function isConcealedTag(tag) {
  const normalized = normalizeRegionTag(tag).toLowerCase();
  if (!normalized) return false;
  if (CONCEALED_TAGS.has(normalized)) return true;
  return CONCEALED_PREFIXES.some(prefix => normalized.startsWith(prefix));
}

/** Deduplicate and normalize region tags, stripping concealed/GM-hidden tags for non-GC viewers. */
export function stripConcealedTags(tags = [], { viewerIsGM = false } = {}) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(tags) ? tags : []) {
    const tag = normalizeRegionTag(raw);
    if (!tag) continue;
    if (!viewerIsGM && isConcealedTag(tag)) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

/** Whether a region or tactical behavior is concealed / GM-hidden and must stay hidden from non-GC clients. */
export function isBehaviorConcealed(region, behavior) {
  if (!region || !behavior) return false;
  if (region.hidden === true || region.visible === false || region.flags?.spycraft2?.concealed === true) return true;
  if (behavior.system?.concealed === true || behavior.flags?.spycraft2?.concealed === true) return true;
  const tags = behavior.system?.tags;
  // Bare zone-level concealed tags ("concealed", "gm-hidden", "hidden") conceal the entire behavior;
  // prefixed tags (e.g. "gm:note", "concealed:trap") on a public zone are stripped per-tag for non-GC clients.
  if (Array.isArray(tags) && tags.some(tag => CONCEALED_TAGS.has(normalizeRegionTag(tag).toLowerCase()))) return true;
  return false;
}

/** Extract active `spycraft2.tacticalZone` behaviors from a region, enforcing per-recipient confidentiality. */
export function tacticalBehaviorsOf(region, { viewerIsGM = globalThis.game?.user?.isGM === true } = {}) {
  if (!region) return [];
  const raw = region.behaviors ? [...region.behaviors] : [];
  const out = [];
  for (const behavior of raw) {
    if (!behavior || behavior.disabled === true) continue;
    if (behavior.type !== TACTICAL_REGION_TYPE) continue;
    const concealed = isBehaviorConcealed(region, behavior);
    if (!viewerIsGM && concealed) continue;
    out.push({ region, behavior, system: behavior.system ?? {}, concealed });
  }
  return out;
}

/** Associate a GM-evaluated result object with its exact recomputed non-GC public snapshot. */
export function attachPublicRegionSnapshot(result, publicView) {
  if (result && typeof result === "object" && publicView && typeof publicView === "object") {
    publicSnapshots.set(result, publicView);
  }
  return result;
}

function sanitizeObscurantsObject(obsc) {
  if (!obsc || typeof obsc !== "object") return obsc;
  if (publicSnapshots.has(obsc)) return structuredClone(publicSnapshots.get(obsc));
  const sources = Array.isArray(obsc.sources) ? obsc.sources.filter(s => !s?.concealed) : [];
  if (!obsc.hasConcealedSources && sources.length === (obsc.sources?.length ?? 0)) {
    return structuredClone(obsc);
  }
  const fogCandidates = sources.filter(s => s?.obscurant === "fog" || s?.obscurant === "smoke");
  const maxFogDef = fogCandidates.reduce((best, s) => Math.max(best, Number(s?.defense) || 0), 0);
  const topFogs = fogCandidates.filter(s => (Number(s?.defense) || 0) === maxFogDef);
  const primaryFog = topFogs.find(s => s.obscurant === "fog") ?? topFogs[0] ?? null;
  const precip = sources.find(s => s?.kind === "rain" || s?.kind === "snow") ?? null;
  const storm = sources.find(s => s?.key === "storm") ?? null;
  const water = sources.find(s => Object.hasOwn(UNDERWATER_VISIBILITY, s?.key ?? "")) ?? null;
  return {
    fogSmokes: topFogs.map(s => ({ obscurant: s.obscurant, obscurantDensity: s.obscurantDensity })),
    obscurant: primaryFog?.obscurant ?? "",
    obscurantDensity: primaryFog?.obscurantDensity ?? "",
    precipitation: precip?.key ?? "",
    storm: storm ? "storm" : "",
    underwater: water?.key ?? "",
    sources: structuredClone(sources),
    hasConcealedSources: false
  };
}

function sanitizeLightingObject(lighting) {
  if (!lighting || typeof lighting !== "object") return lighting;
  if (publicSnapshots.has(lighting)) return structuredClone(publicSnapshots.get(lighting));
  if (!lighting.hasConcealedSources && !(lighting.regions ?? []).some(r => r?.concealed)) {
    return structuredClone(lighting);
  }
  const visibleRegions = (lighting.regions ?? []).filter(r => !r?.concealed);
  if (visibleRegions.length) return resolveLightingEnvironment({ lightRegions: visibleRegions });
  return {
    status: "unknown",
    source: "gc-confirmation",
    ambientLight: "",
    priority: null,
    regions: [],
    conflictValues: [],
    hasConcealedSources: false
  };
}

/**
 * Strip concealed sources, derived values, and concealed tags from an evaluation payload before sharing with
 * non-GC clients. When a GM-evaluated object carries an attached public snapshot, returns that exact recomputed
 * non-GC view; otherwise deep-sanitizes nested lighting, obscurants, regions, sources, terrain, and tags.
 */
export function stripConcealedRegionData(payload) {
  if (!payload || typeof payload !== "object") return payload;
  if (publicSnapshots.has(payload)) {
    return structuredClone(publicSnapshots.get(payload));
  }
  // Standalone lighting payload without WeakMap snapshot (e.g. cloned/serialized).
  if ("ambientLight" in payload && "conflictValues" in payload && !("obscurants" in payload)) {
    return sanitizeLightingObject(payload);
  }
  // Standalone obscurant payload without WeakMap snapshot (e.g. cloned/serialized).
  if ("fogSmokes" in payload && "obscurant" in payload && !("lighting" in payload)) {
    return sanitizeObscurantsObject(payload);
  }
  // Combined scenery cover payload (`combineSceneryCover` / `coverCheckTokens`) without WeakMap snapshot.
  if ("regionSources" in payload && "wallGrade" in payload) {
    const visibleSources = Array.isArray(payload.regionSources) ? payload.regionSources.filter(s => !s?.concealed) : [];
    const visibleIgnored = Array.isArray(payload.ignoredBarriers)
      ? payload.ignoredBarriers.filter(b => !b?.concealed)
      : [];
    const visibleRegGrade = visibleSources.reduce((best, s) => Math.max(best, Number(s?.grade) || 0), 0);
    const wallCover =
      payload.wallGrade === null || payload.wallGrade === undefined
        ? { status: "unknown", grade: null, id: "unknown", reason: payload.reason || "cover-unknown" }
        : {
            status: payload.status === "overridden" ? "overridden" : "known",
            grade: Number(payload.wallGrade) || 0,
            id: COVER_ID_BY_GRADE[Number(payload.wallGrade) || 0] ?? "none",
            reason: payload.reason || ""
          };
    const recomputed = combineSceneryCover(wallCover, {
      grade: visibleRegGrade,
      id: COVER_ID_BY_GRADE[visibleRegGrade] ?? "none",
      sources: visibleSources,
      ignoredBarriers: visibleIgnored,
      hasConcealedSources: false
    });
    return {
      ...recomputed,
      ...(payload.attackerTokenUuid !== undefined ? { attackerTokenUuid: payload.attackerTokenUuid } : {}),
      ...(payload.targetTokenUuid !== undefined ? { targetTokenUuid: payload.targetTokenUuid } : {}),
      ...(payload.sceneUuid !== undefined ? { sceneUuid: payload.sceneUuid } : {})
    };
  }
  const clone = structuredClone(payload);
  if (clone.lighting) clone.lighting = sanitizeLightingObject(payload.lighting);
  if (clone.obscurants) clone.obscurants = sanitizeObscurantsObject(payload.obscurants);
  if (Array.isArray(clone.sources)) clone.sources = clone.sources.filter(src => !src?.concealed);
  if (Array.isArray(clone.regions)) clone.regions = clone.regions.filter(reg => !reg?.concealed);
  if (Array.isArray(clone.ignoredBarriers)) clone.ignoredBarriers = clone.ignoredBarriers.filter(b => !b?.concealed);
  // Standalone cover payload without WeakMap snapshot: recompute grade/id from visible sources only.
  if ("grade" in clone && "id" in clone && Array.isArray(clone.sources) && payload.hasConcealedSources) {
    const visibleGrade = clone.sources.reduce((best, s) => Math.max(best, Number(s?.grade) || 0), 0);
    clone.grade = visibleGrade;
    clone.id = COVER_ID_BY_GRADE[visibleGrade] ?? "none";
  }
  if (Array.isArray(clone.tags)) {
    // When a detached/cloned payload had concealed sources, tag provenance is unavailable: drop tags rather than
    // leaking ordinary tags (e.g. "hazard:pit") originating from a concealed region.
    clone.tags = payload.hasConcealedSources ? [] : stripConcealedTags(clone.tags, { viewerIsGM: false });
  }
  if (payload.hasConcealedSources) {
    if (typeof clone.terrainMultiplier === "number") clone.terrainMultiplier = 1;
    else if (clone.terrainMultiplier && typeof clone.terrainMultiplier === "object") {
      clone.terrainMultiplier = { attacker: 1, target: 1 };
    }
    if (clone.sensoryDefense) {
      clone.sensoryDefense = evaluateTacticalSensoryDefense(
        {},
        { lighting: clone.lighting, obscurants: clone.obscurants }
      );
    }
  }
  delete clone.concealedSourceIds;
  if ("hasConcealedSources" in clone) clone.hasConcealedSources = false;
  return clone;
}

/* -------------------------------------------- */
/*  Multi-Level, Elevation & 2D Shape Geometry  */
/* -------------------------------------------- */

function regionElevationBounds(region) {
  const bottom = region?.elevation?.bottom;
  const top = region?.elevation?.top;
  return {
    bottom: Number.isFinite(Number(bottom)) && bottom !== null && bottom !== "" ? Number(bottom) : -Infinity,
    top: Number.isFinite(Number(top)) && top !== null && top !== "" ? Number(top) : Infinity
  };
}

function regionHasLevel(region, levelId) {
  if (levelId === undefined || levelId === null || levelId === "") return true;
  const levels = region?.levels;
  if (!levels) return true;
  if (levels instanceof Set) return levels.size === 0 || levels.has(levelId);
  if (Array.isArray(levels)) return levels.length === 0 || levels.includes(levelId);
  return true;
}

function segmentMatchesLevels(region, fromLevelId, toLevelId) {
  if (fromLevelId !== null && toLevelId !== null) {
    return regionHasLevel(region, fromLevelId) || regionHasLevel(region, toLevelId);
  }
  if (fromLevelId !== null) return regionHasLevel(region, fromLevelId);
  if (toLevelId !== null) return regionHasLevel(region, toLevelId);
  return true;
}

/** Whether a region applies at the given elevation and v14 Multi-Level `levelId`. */
export function regionMatchesLevelAndElevation(region, elevation = 0, levelId = null) {
  if (!region) return false;
  if (!regionHasLevel(region, levelId)) return false;
  const { bottom, top } = regionElevationBounds(region);
  const el = Number(elevation) || 0;
  return el >= bottom - EPSILON && el <= top + EPSILON;
}

/**
 * Clip a 3D segment `[fromPx @ fromElevation -> toPx @ toElevation]` to the parameter interval `[tMin, tMax]`
 * where the interpolated elevation lies within `[bottom, top]`. Returns null if the segment never enters the band.
 */
function clipSegmentToElevation(fromPx, toPx, fromElevation, toElevation, bottom, top) {
  const e0 = Number(fromElevation) || 0;
  const e1 = Number(toElevation) || 0;
  const dE = e1 - e0;
  let tMin = 0;
  let tMax = 1;
  if (Math.abs(dE) <= EPSILON) {
    if (e0 < bottom - EPSILON || e0 > top + EPSILON) return null;
  } else {
    const tLow = Number.isFinite(bottom) ? (bottom - e0) / dE : dE > 0 ? -Infinity : Infinity;
    const tHigh = Number.isFinite(top) ? (top - e0) / dE : dE > 0 ? Infinity : -Infinity;
    tMin = Math.max(0, Math.min(tLow, tHigh));
    tMax = Math.min(1, Math.max(tLow, tHigh));
    if (tMin > tMax + EPSILON) return null;
  }
  return {
    tMin,
    tMax,
    from: {
      x: fromPx.x + (toPx.x - fromPx.x) * tMin,
      y: fromPx.y + (toPx.y - fromPx.y) * tMin
    },
    to: {
      x: fromPx.x + (toPx.x - fromPx.x) * tMax,
      y: fromPx.y + (toPx.y - fromPx.y) * tMax
    }
  };
}

function rotatePoint(pt, cx, cy, degrees) {
  if (!Number.isFinite(degrees) || Math.abs(degrees) <= EPSILON) return pt;
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = pt.x - cx;
  const dy = pt.y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

function polygonVertices(poly) {
  if (!poly) return [];
  const pts = Array.isArray(poly) ? poly : Array.isArray(poly.points) ? poly.points : [];
  if (!pts.length) return [];
  if (typeof pts[0] === "number") {
    const out = [];
    for (let i = 0; i + 1 < pts.length; i += 2) out.push({ x: pts[i], y: pts[i + 1] });
    return out;
  }
  return pts.filter(p => Number.isFinite(p?.x) && Number.isFinite(p?.y));
}

function pointToSegmentDistanceSq(p, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= EPSILON) return (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx,
    projY = a.y + t * dy;
  return (p.x - projX) ** 2 + (p.y - projY) ** 2;
}

function pointInPolygon(point, vertices, { includeBoundary = true } = {}) {
  if (vertices.length < 3) return false;
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const xi = vertices[i].x,
      yi = vertices[i].y;
    const xj = vertices[j].x,
      yj = vertices[j].y;
    if (pointToSegmentDistanceSq(point, vertices[j], vertices[i]) <= EPSILON) return includeBoundary;
    const intersect = yi > point.y !== yj > point.y && point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function orientation(a, b, c) {
  const v = (b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y);
  if (Math.abs(v) <= EPSILON) return 0;
  return v > 0 ? 1 : 2;
}

function onSegment(a, b, c) {
  return (
    b.x <= Math.max(a.x, c.x) + EPSILON &&
    b.x >= Math.min(a.x, c.x) - EPSILON &&
    b.y <= Math.max(a.y, c.y) + EPSILON &&
    b.y >= Math.min(a.y, c.y) - EPSILON
  );
}

function segmentsIntersect(a1, a2, b1, b2) {
  const o1 = orientation(a1, a2, b1),
    o2 = orientation(a1, a2, b2),
    o3 = orientation(b1, b2, a1),
    o4 = orientation(b1, b2, a2);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a1, b1, a2)) return true;
  if (o2 === 0 && onSegment(a1, b2, a2)) return true;
  if (o3 === 0 && onSegment(b1, a1, b2)) return true;
  if (o4 === 0 && onSegment(b1, a2, b2)) return true;
  return false;
}

function segmentIntersectionT(a1, a2, b1, b2) {
  const rX = a2.x - a1.x,
    rY = a2.y - a1.y;
  const sX = b2.x - b1.x,
    sY = b2.y - b1.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) <= EPSILON) return null;
  const qpx = b1.x - a1.x,
    qpy = b1.y - a1.y;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  if (t >= -EPSILON && t <= 1 + EPSILON && u >= -EPSILON && u <= 1 + EPSILON) {
    return Math.max(0, Math.min(1, t));
  }
  return null;
}

function buildSingleShape(shape) {
  if (!shape) return null;
  const rotation = Number(shape.rotation) || 0;
  if (shape.type === "rectangle" || (Number.isFinite(shape.width) && Number.isFinite(shape.height))) {
    const x = Number(shape.x) || 0,
      y = Number(shape.y) || 0,
      w = Number(shape.width) || 0,
      h = Number(shape.height) || 0;
    if (w <= 0 || h <= 0) return null;
    const cx = x + w / 2,
      cy = y + h / 2;
    const corners = [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h }
    ].map(pt => rotatePoint(pt, cx, cy, rotation));
    return { kind: "polygon", vertices: corners };
  }
  if (shape.type === "polygon") {
    const verts = polygonVertices(shape.points);
    if (verts.length < 3) return null;
    return { kind: "polygon", vertices: verts };
  }
  if (shape.type === "circle" || shape.type === "ellipse") {
    const rx = Number(shape.radiusX ?? shape.radius) || 0;
    const ry = Number(shape.radiusY ?? shape.radius) || 0;
    if (rx <= 0 || ry <= 0) return null;
    return { kind: "ellipse", x: Number(shape.x) || 0, y: Number(shape.y) || 0, rx, ry, rotation };
  }
  return null;
}

function collectPolygonTreeComponents(node, components) {
  if (!node) return;
  const poly = node.polygon ?? (Array.isArray(node.points) ? node.points : null);
  if (poly && node.isHole !== true) {
    const verts = polygonVertices(poly);
    if (verts.length >= 3) {
      const immediateHoles = [];
      for (const child of node.children ?? []) {
        if (child?.isHole === true) {
          const hPoly = child.polygon ?? (Array.isArray(child.points) ? child.points : null);
          const hVerts = hPoly ? polygonVertices(hPoly) : [];
          if (hVerts.length >= 3) immediateHoles.push({ kind: "polygon", vertices: hVerts });
          // Solid islands nested inside a hole become their own independent solid components.
          for (const grandChild of child.children ?? []) {
            collectPolygonTreeComponents(grandChild, components);
          }
        } else {
          collectPolygonTreeComponents(child, components);
        }
      }
      components.push({ solid: { kind: "polygon", vertices: verts }, holes: immediateHoles });
      return;
    }
  }
  for (const child of node.children ?? []) {
    collectPolygonTreeComponents(child, components);
  }
}

/**
 * Partition a region's geometry into `{ components: [{ solid, holes }] }` preserving rotation, hole cutouts,
 * and nested solid islands inside polygon-tree holes.
 * Prefers Foundry v14's `region.polygonTree` (`node.isHole`), then `region.shapes` (`hole` + `rotation`),
 * and falls back to `region.polygons` when neither is present.
 */
function regionGeometry(region) {
  const components = [];
  if (region?.polygonTree) {
    collectPolygonTreeComponents(region.polygonTree, components);
    if (components.length) return { components };
  }
  const solids = [];
  const holes = [];
  if (Array.isArray(region?.shapes) && region.shapes.length) {
    for (const shape of region.shapes) {
      const built = buildSingleShape(shape);
      if (!built) continue;
      if (shape.hole === true) holes.push(built);
      else solids.push(built);
    }
    if (solids.length) return { components: solids.map(solid => ({ solid, holes })) };
  }
  if (Array.isArray(region?.polygons) && region.polygons.length) {
    for (const poly of region.polygons) {
      const verts = polygonVertices(poly);
      if (verts.length < 3) continue;
      if (poly.isHole === true || poly.positive === false || poly.hole === true) {
        holes.push({ kind: "polygon", vertices: verts });
      } else {
        solids.push({ kind: "polygon", vertices: verts });
      }
    }
  }
  return { components: solids.map(solid => ({ solid, holes })) };
}

function pointInSingleShape(point, shape, { includeBoundary = true } = {}) {
  if (shape.kind === "polygon") return pointInPolygon(point, shape.vertices, { includeBoundary });
  if (shape.kind === "ellipse") {
    const local = rotatePoint(point, shape.x, shape.y, -(shape.rotation || 0));
    const nx = (local.x - shape.x) / shape.rx;
    const ny = (local.y - shape.y) / shape.ry;
    const val = nx * nx + ny * ny;
    return includeBoundary ? val <= 1 + EPSILON : val < 1 - EPSILON;
  }
  return false;
}

function pointInGeometry(point, { solids, holes }) {
  if (!solids.some(s => pointInSingleShape(point, s, { includeBoundary: true }))) return false;
  if (holes.some(h => pointInSingleShape(point, h, { includeBoundary: false }))) return false;
  return true;
}

function pointInComponents(point, components) {
  return components.some(({ solid, holes }) => pointInGeometry(point, { solids: [solid], holes }));
}

function segmentIntersectsSingleShape(a, b, shape) {
  if (shape.kind === "polygon") {
    const verts = shape.vertices;
    if (pointInPolygon(a, verts) || pointInPolygon(b, verts)) return true;
    for (let i = 0; i < verts.length; i++) {
      const next = verts[(i + 1) % verts.length];
      if (segmentsIntersect(a, b, verts[i], next)) return true;
    }
    return false;
  }
  if (shape.kind === "ellipse") {
    const la = rotatePoint(a, shape.x, shape.y, -(shape.rotation || 0));
    const lb = rotatePoint(b, shape.x, shape.y, -(shape.rotation || 0));
    const ax = (la.x - shape.x) / shape.rx,
      ay = (la.y - shape.y) / shape.ry;
    const bx = (lb.x - shape.x) / shape.rx,
      by = (lb.y - shape.y) / shape.ry;
    return pointToSegmentDistanceSq({ x: 0, y: 0 }, { x: ax, y: ay }, { x: bx, y: by }) <= 1 + EPSILON;
  }
  return false;
}

function collectShapeCutParameters(a, b, shape, params) {
  if (shape.kind === "polygon") {
    const verts = shape.vertices;
    for (let i = 0; i < verts.length; i++) {
      const t = segmentIntersectionT(a, b, verts[i], verts[(i + 1) % verts.length]);
      if (t !== null) params.push(t);
    }
  } else if (shape.kind === "ellipse") {
    const la = rotatePoint(a, shape.x, shape.y, -(shape.rotation || 0));
    const lb = rotatePoint(b, shape.x, shape.y, -(shape.rotation || 0));
    const ax = (la.x - shape.x) / shape.rx,
      ay = (la.y - shape.y) / shape.ry;
    const dx = (lb.x - la.x) / shape.rx,
      dy = (lb.y - la.y) / shape.ry;
    const A = dx * dx + dy * dy;
    if (A > EPSILON) {
      const B = 2 * (ax * dx + ay * dy);
      const C = ax * ax + ay * ay - 1;
      const disc = B * B - 4 * A * C;
      if (disc >= 0) {
        const root = Math.sqrt(disc);
        for (const t of [(-B - root) / (2 * A), (-B + root) / (2 * A)]) {
          if (t >= 0 && t <= 1) params.push(t);
        }
      }
    }
  }
}

/** Test whether segment `[a, b]` intersects `solid` outside of `holes` (excluding zero-thickness hole boundaries). */
function segmentIntersectsSolidMinusHoles(a, b, solid, holes) {
  if (!segmentIntersectsSingleShape(a, b, solid)) return false;
  if (!holes.length) return true;
  if (Math.hypot(b.x - a.x, b.y - a.y) <= EPSILON) {
    return pointInGeometry(a, { solids: [solid], holes });
  }
  const params = [0, 1];
  collectShapeCutParameters(a, b, solid, params);
  for (const h of holes) collectShapeCutParameters(a, b, h, params);
  params.sort((u, v) => u - v);
  const geom = { solids: [solid], holes };
  for (let i = 0; i + 1 < params.length; i++) {
    if (params[i + 1] - params[i] <= EPSILON) continue;
    const mid = (params[i] + params[i + 1]) / 2;
    const midPt = { x: a.x + (b.x - a.x) * mid, y: a.y + (b.y - a.y) * mid };
    if (pointInGeometry(midPt, geom)) return true;
  }
  return false;
}

/** Test whether bounding box `boxPx` touches/overlaps `solid` outside of `holes`. */
function boxTouchesSolidMinusHoles(boxPx, solid, holes, tolerancePx = 2) {
  const expanded = {
    x: boxPx.x - tolerancePx,
    y: boxPx.y - tolerancePx,
    width: boxPx.width + tolerancePx * 2,
    height: boxPx.height + tolerancePx * 2
  };
  const rectVerts = [
    { x: expanded.x, y: expanded.y },
    { x: expanded.x + expanded.width, y: expanded.y },
    { x: expanded.x + expanded.width, y: expanded.y + expanded.height },
    { x: expanded.x, y: expanded.y + expanded.height }
  ];
  const geom = { solids: [solid], holes };
  const center = { x: expanded.x + expanded.width / 2, y: expanded.y + expanded.height / 2 };
  if (pointInGeometry(center, geom)) return true;
  if (rectVerts.some(v => pointInGeometry(v, geom))) return true;
  if (solid.kind === "polygon" && solid.vertices.some(v => pointInPolygon(v, rectVerts) && pointInGeometry(v, geom))) {
    return true;
  }
  if (solid.kind === "ellipse") {
    const ellipseProbes = [
      { x: solid.x, y: solid.y },
      rotatePoint({ x: solid.x + solid.rx, y: solid.y }, solid.x, solid.y, solid.rotation || 0),
      rotatePoint({ x: solid.x - solid.rx, y: solid.y }, solid.x, solid.y, solid.rotation || 0),
      rotatePoint({ x: solid.x, y: solid.y + solid.ry }, solid.x, solid.y, solid.rotation || 0),
      rotatePoint({ x: solid.x, y: solid.y - solid.ry }, solid.x, solid.y, solid.rotation || 0)
    ];
    if (ellipseProbes.some(pt => pointInPolygon(pt, rectVerts) && pointInGeometry(pt, geom))) {
      return true;
    }
  }
  for (let i = 0; i < 4; i++) {
    if (segmentIntersectsSolidMinusHoles(rectVerts[i], rectVerts[(i + 1) % 4], solid, holes)) return true;
  }
  return false;
}

/**
 * Test whether a pixel point `(x, y)` at `(elevation, levelId)` lies inside a Foundry v14 Region.
 * Uses `region.testPoint()` when available and falls back to explicit polygon/shape geometry (with rotation & holes).
 */
export function regionContainsPoint(region, pointPx, { elevation = 0, levelId = null } = {}) {
  if (!region || !pointPx || !Number.isFinite(pointPx.x) || !Number.isFinite(pointPx.y)) return false;
  if (!regionMatchesLevelAndElevation(region, elevation, levelId)) return false;
  if (typeof region.testPoint === "function") {
    try {
      return Boolean(region.testPoint({ x: pointPx.x, y: pointPx.y, elevation }, elevation));
    } catch {
      /* fall through to shape test */
    }
  }
  const geom = regionGeometry(region);
  return geom.components.length ? pointInComponents(pointPx, geom.components) : false;
}

/**
 * Test whether a 3D line segment from `fromPx` to `toPx` intersects a Foundry v14 Region (for barrier cover and
 * intervening path obscurants). Clips sloped segments to the region's elevation band (and optional `maxElevation`)
 * before testing 2D geometry (respecting rotation and holes), falling back to dense `testPoint()` sampling.
 */
export function segmentIntersectsRegion(
  region,
  fromPx,
  toPx,
  {
    fromElevation = 0,
    toElevation = 0,
    fromLevelId = null,
    toLevelId = null,
    gridSize = 100,
    maxElevation = Infinity
  } = {}
) {
  if (!region || !fromPx || !toPx) return false;
  if (!segmentMatchesLevels(region, fromLevelId, toLevelId)) return false;

  const bounds = regionElevationBounds(region);
  const top = Math.min(bounds.top, Number.isFinite(maxElevation) ? maxElevation : Infinity);
  if (bounds.bottom > top + EPSILON) return false;
  const clipped = clipSegmentToElevation(fromPx, toPx, fromElevation, toElevation, bounds.bottom, top);
  if (!clipped) return false;

  const geom = regionGeometry(region);
  if (geom.components.length) {
    return geom.components.some(({ solid, holes }) =>
      segmentIntersectsSolidMinusHoles(clipped.from, clipped.to, solid, holes)
    );
  }
  if (typeof region.testPoint === "function") {
    const dist = Math.hypot(clipped.to.x - clipped.from.x, clipped.to.y - clipped.from.y);
    const step = Math.max(8, (Number(gridSize) || 100) / 4);
    const samples = Math.max(8, Math.ceil(dist / step));
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      const t = clipped.tMin + (clipped.tMax - clipped.tMin) * u;
      const x = clipped.from.x + (clipped.to.x - clipped.from.x) * u;
      const y = clipped.from.y + (clipped.to.y - clipped.from.y) * u;
      const el = (Number(fromElevation) || 0) + ((Number(toElevation) || 0) - (Number(fromElevation) || 0)) * t;
      if (regionContainsPoint(region, { x, y }, { elevation: el, levelId: t < 0.5 ? fromLevelId : toLevelId })) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Whether a token's bounding box (in pixels) is directly against (touching or overlapping) a barrier region
 * at the token's elevation and level. Used for Decision D ruling 8 (`S5-OB4`, p.345).
 */
export function boxTouchesRegion(boxPx, region, { elevation = 0, levelId = null, tolerancePx = 2 } = {}) {
  if (!boxPx || !region) return false;
  if (!regionMatchesLevelAndElevation(region, elevation, levelId)) return false;
  const geom = regionGeometry(region);
  if (geom.components.length) {
    return geom.components.some(({ solid, holes }) => boxTouchesSolidMinusHoles(boxPx, solid, holes, tolerancePx));
  }
  if (typeof region.testPoint === "function") {
    const expanded = {
      x: boxPx.x - tolerancePx,
      y: boxPx.y - tolerancePx,
      width: boxPx.width + tolerancePx * 2,
      height: boxPx.height + tolerancePx * 2
    };
    const cx = expanded.x + expanded.width / 2,
      cy = expanded.y + expanded.height / 2;
    const probes = [
      { x: cx, y: cy },
      { x: expanded.x, y: expanded.y },
      { x: expanded.x + expanded.width, y: expanded.y },
      { x: expanded.x + expanded.width, y: expanded.y + expanded.height },
      { x: expanded.x, y: expanded.y + expanded.height },
      { x: cx, y: expanded.y },
      { x: cx, y: expanded.y + expanded.height },
      { x: expanded.x, y: cy },
      { x: expanded.x + expanded.width, y: cy }
    ];
    return probes.some(pt => regionContainsPoint(region, pt, { elevation, levelId }));
  }
  return false;
}

/* -------------------------------------------- */
/*  Cover Evaluation & Decision D Ruling 8      */
/* -------------------------------------------- */

function feetBoxToPx(box, grid) {
  const scale = (Number(grid?.size) || 100) / (Number(grid?.distance) || 5);
  return {
    x: box.x * scale,
    y: box.y * scale,
    width: box.width * scale,
    height: box.height * scale
  };
}

/**
 * Evaluate cover from Foundry v14 tactical Scene Regions between `attackerBox` and `targetBox` (in feet).
 * Supports `coverMode: "occupant" | "barrier" | "both"` and enforces Decision D ruling 8 (`S5-OB4`, p.345)
 * per barrier component: hugging one partial-cover barrier never suppresses a separate barrier component,
 * never applies to total cover, and never applies when the target also hugs the same barrier component.
 */
export function evaluateRegionCover({
  regions = [],
  attackerBox,
  targetBox,
  grid = { size: 100, distance: 5 },
  attackerElevation = attackerBox?.elevation ?? 0,
  targetElevation = targetBox?.elevation ?? 0,
  attackerLevelId = null,
  targetLevelId = null,
  viewerIsGM = globalThis.game?.user?.isGM === true,
  allowPartialBarrierHugging = defaultPartialBarrierHugging()
} = {}) {
  const empty = {
    grade: 0,
    id: "none",
    sources: [],
    ignoredBarriers: [],
    hasConcealedSources: false
  };
  if (!attackerBox || !targetBox || !regions?.length) return empty;
  const scale = (Number(grid?.size) || 100) / (Number(grid?.distance) || 5);
  const attackerBoxPx = feetBoxToPx(attackerBox, grid);
  const targetBoxPx = feetBoxToPx(targetBox, grid);
  const attackerCenterPx = {
    x: attackerBoxPx.x + attackerBoxPx.width / 2,
    y: attackerBoxPx.y + attackerBoxPx.height / 2
  };
  const targetCenterPx = {
    x: targetBoxPx.x + targetBoxPx.width / 2,
    y: targetBoxPx.y + targetBoxPx.height / 2
  };
  const targetPointsPx = coverPoints(targetBox).map(pt => ({ x: pt.x * scale, y: pt.y * scale }));

  let bestGrade = 0;
  const sources = [];
  const ignoredBarriers = [];
  let hasConcealedSources = false;

  for (const region of regions) {
    const geom = regionGeometry(region);
    const bounds = regionElevationBounds(region);
    for (const entry of tacticalBehaviorsOf(region, { viewerIsGM })) {
      const configuredGrade = COVER_GRADE_BY_ID[entry.system.cover ?? ""] ?? 0;
      if (configuredGrade <= 0) continue;
      const mode = COVER_MODES.includes(entry.system.coverMode) ? entry.system.coverMode : "both";
      let occupantGrade = 0;
      let barrierGrade = 0;
      let ignoredAnyComponent = false;

      if (mode === "occupant" || mode === "both") {
        const inside = regionContainsPoint(region, targetCenterPx, {
          elevation: targetElevation,
          levelId: targetLevelId
        });
        if (inside) occupantGrade = configuredGrade;
      }

      if (mode === "barrier" || mode === "both") {
        const override = entry.system.partialBarrierHugging;
        const rulingEnabled =
          override === "allow" ? true : override === "deny" ? false : allowPartialBarrierHugging === true;
        const isPartial = configuredGrade < 4;

        if (geom.components.length > 0) {
          // Evaluate Decision D ruling 8 per solid component so hugging one shape never suppresses a distant shape.
          const activeComponents = [];
          for (const component of geom.components) {
            const { solid, holes } = component;
            const attackerHugging =
              isPartial &&
              rulingEnabled &&
              regionMatchesLevelAndElevation(region, attackerElevation, attackerLevelId) &&
              boxTouchesSolidMinusHoles(attackerBoxPx, solid, holes);
            const targetHugging =
              attackerHugging &&
              regionMatchesLevelAndElevation(region, targetElevation, targetLevelId) &&
              boxTouchesSolidMinusHoles(targetBoxPx, solid, holes);
            if (attackerHugging && !targetHugging) {
              // Check if any ray actually crosses this hugged component before recording it as ignored.
              const componentCrossed = targetPointsPx.some(pt => {
                const clipped = clipSegmentToElevation(
                  attackerCenterPx,
                  pt,
                  attackerElevation,
                  targetElevation,
                  bounds.bottom,
                  bounds.top
                );
                return clipped && segmentIntersectsSolidMinusHoles(clipped.from, clipped.to, solid, holes);
              });
              if (componentCrossed) {
                ignoredAnyComponent = true;
                ignoredBarriers.push({
                  regionId: region.id ?? "",
                  regionName: region.name ?? "",
                  behaviorId: entry.behavior.id ?? "",
                  cover: COVER_ID_BY_GRADE[configuredGrade],
                  reason: "partial-barrier-hugging",
                  concealed: entry.concealed
                });
              }
            } else {
              activeComponents.push(component);
            }
          }
          if (activeComponents.length) {
            const levelOk = segmentMatchesLevels(region, attackerLevelId, targetLevelId);
            let blocked = 0;
            if (levelOk) {
              for (const pt of targetPointsPx) {
                const clipped = clipSegmentToElevation(
                  attackerCenterPx,
                  pt,
                  attackerElevation,
                  targetElevation,
                  bounds.bottom,
                  bounds.top
                );
                if (
                  clipped &&
                  activeComponents.some(({ solid, holes }) =>
                    segmentIntersectsSolidMinusHoles(clipped.from, clipped.to, solid, holes)
                  )
                ) {
                  blocked += 1;
                }
              }
            }
            barrierGrade = Math.min(configuredGrade, coverGrade(blocked, targetPointsPx.length));
          }
        } else {
          // Fallback for regions exposing only `testPoint()` without explicit shape arrays.
          let blocked = 0;
          for (const pt of targetPointsPx) {
            if (
              segmentIntersectsRegion(region, attackerCenterPx, pt, {
                fromElevation: attackerElevation,
                toElevation: targetElevation,
                fromLevelId: attackerLevelId,
                toLevelId: targetLevelId,
                gridSize: grid.size
              })
            ) {
              blocked += 1;
            }
          }
          const rawBarrierGrade = Math.min(configuredGrade, coverGrade(blocked, targetPointsPx.length));
          if (rawBarrierGrade > 0) {
            const attackerHugging =
              isPartial &&
              rulingEnabled &&
              boxTouchesRegion(attackerBoxPx, region, {
                elevation: attackerElevation,
                levelId: attackerLevelId
              });
            const targetHugging =
              attackerHugging &&
              boxTouchesRegion(targetBoxPx, region, {
                elevation: targetElevation,
                levelId: targetLevelId
              });
            if (attackerHugging && !targetHugging) {
              ignoredAnyComponent = true;
              ignoredBarriers.push({
                regionId: region.id ?? "",
                regionName: region.name ?? "",
                behaviorId: entry.behavior.id ?? "",
                cover: COVER_ID_BY_GRADE[configuredGrade],
                reason: "partial-barrier-hugging",
                concealed: entry.concealed
              });
            } else {
              barrierGrade = rawBarrierGrade;
            }
          }
        }
      }

      const appliedGrade = Math.max(occupantGrade, barrierGrade);
      if (appliedGrade > 0) {
        if (entry.concealed) hasConcealedSources = true;
        if (appliedGrade > bestGrade) bestGrade = appliedGrade;
        sources.push({
          regionId: region.id ?? "",
          regionName: region.name ?? "",
          behaviorId: entry.behavior.id ?? "",
          mode: occupantGrade >= barrierGrade && occupantGrade > 0 ? "occupant" : "barrier",
          grade: appliedGrade,
          id: COVER_ID_BY_GRADE[appliedGrade],
          concealed: entry.concealed
        });
      } else if (ignoredAnyComponent && entry.concealed) {
        hasConcealedSources = true;
      }
    }
  }

  const result = {
    grade: bestGrade,
    id: COVER_ID_BY_GRADE[bestGrade],
    sources,
    ignoredBarriers,
    hasConcealedSources
  };
  if (viewerIsGM && hasConcealedSources) {
    attachPublicRegionSnapshot(
      result,
      evaluateRegionCover({
        regions,
        attackerBox,
        targetBox,
        grid,
        attackerElevation,
        targetElevation,
        attackerLevelId,
        targetLevelId,
        viewerIsGM: false,
        allowPartialBarrierHugging
      })
    );
  }
  return result;
}

/**
 * Combine wall cover and tactical region cover (`max(wallGrade, regionGrade)` — scenery never adds).
 * Preserves tri-state unknown status when wall collision failed, unless a known region already grants Total cover.
 */
export function combineSceneryCover(wallCover, regionCover) {
  const regGrade = Math.max(0, Math.min(4, Number(regionCover?.grade) || 0));
  const hasConcealedSources =
    regionCover?.hasConcealedSources === true ||
    (regionCover?.sources ?? []).some(s => s?.concealed) ||
    (regionCover?.ignoredBarriers ?? []).some(b => b?.concealed);
  let result;
  if (!wallCover || wallCover.status === "unknown") {
    if (regGrade >= 4) {
      result = {
        status: "known",
        grade: 4,
        id: "total",
        wallGrade: null,
        regionGrade: regGrade,
        source: "region",
        reason: "",
        regionSources: regionCover?.sources ?? [],
        ignoredBarriers: regionCover?.ignoredBarriers ?? [],
        hasConcealedSources
      };
    } else {
      result = {
        status: "unknown",
        grade: null,
        id: "unknown",
        wallGrade: null,
        regionGrade: regGrade,
        source: "unknown",
        reason: wallCover?.reason || "cover-unknown",
        regionSources: regionCover?.sources ?? [],
        ignoredBarriers: regionCover?.ignoredBarriers ?? [],
        hasConcealedSources
      };
    }
  } else {
    const wallGrade = Math.max(0, Math.min(4, Number(wallCover.grade) || 0));
    const grade = Math.max(wallGrade, regGrade);
    const source =
      grade === 0
        ? "none"
        : wallGrade > 0 && regGrade > 0
          ? wallGrade >= regGrade
            ? "wall+region"
            : "region+wall"
          : regGrade > 0
            ? "region"
            : "wall";
    result = {
      status: wallCover.status,
      grade,
      id: COVER_ID_BY_GRADE[grade],
      wallGrade,
      regionGrade: regGrade,
      source,
      reason: wallCover.reason || "",
      regionSources: regionCover?.sources ?? [],
      ignoredBarriers: regionCover?.ignoredBarriers ?? [],
      hasConcealedSources
    };
  }
  if (hasConcealedSources) {
    attachPublicRegionSnapshot(result, combineSceneryCover(wallCover, stripConcealedRegionData(regionCover)));
  }
  return result;
}

/* -------------------------------------------- */
/*  Obscurant, Underwater, Lighting & Terrain   */
/* -------------------------------------------- */

function mapPrecipitationKey(kind, density) {
  const normDensity = density === "dense" ? "heavy" : density;
  if (!["light", "moderate", "heavy"].includes(normDensity)) return "";
  if (kind === "rain") return `${normDensity}Rain`;
  if (kind === "snow") return `${normDensity}Snow`;
  return "";
}

function isSubmergedAt(system, elevation) {
  if (!system?.underwater) return false;
  if (system.waterSurfaceElevation === null || system.waterSurfaceElevation === undefined) return true;
  const surface = Number(system.waterSurfaceElevation);
  if (!Number.isFinite(surface)) return true;
  return (Number(elevation) || 0) <= surface + EPSILON;
}

function collectObscurantFromEntry(acc, region, entry, { submerged = false } = {}) {
  const { obscurant, obscurantDensity, underwater } = entry.system;
  if (obscurant === "fog" || obscurant === "smoke") {
    const density = obscurantDensity === "heavy" ? "dense" : obscurantDensity;
    if (Object.hasOwn(FOG_SMOKE, density)) {
      const def = FOG_SMOKE[density].defense;
      const slot = obscurant === "fog" ? "bestFog" : "bestSmoke";
      if (!acc[slot] || def > acc[slot].defense) {
        acc[slot] = {
          obscurant,
          obscurantDensity: density,
          defense: def,
          regionId: region.id ?? "",
          regionName: region.name ?? "",
          concealed: entry.concealed
        };
      }
      if (entry.concealed) acc.hasConcealedSources = true;
    }
  } else if (obscurant === "rain" || obscurant === "snow") {
    const key = mapPrecipitationKey(obscurant, obscurantDensity);
    if (key && Object.hasOwn(PRECIPITATION, key)) {
      const def = PRECIPITATION[key].defense;
      if (!acc.bestPrecipitation || def > acc.bestPrecipitation.defense) {
        acc.bestPrecipitation = {
          key,
          kind: obscurant,
          density: obscurantDensity,
          defense: def,
          regionId: region.id ?? "",
          regionName: region.name ?? "",
          concealed: entry.concealed
        };
      }
      if (entry.concealed) acc.hasConcealedSources = true;
    }
  } else if (obscurant === "storm") {
    if (!acc.storm) {
      acc.storm = {
        key: "storm",
        defense: 4,
        regionId: region.id ?? "",
        regionName: region.name ?? "",
        concealed: entry.concealed
      };
    }
    if (entry.concealed) acc.hasConcealedSources = true;
  }

  if (submerged && underwater && Object.hasOwn(UNDERWATER_VISIBILITY, underwater)) {
    const def = UNDERWATER_VISIBILITY[underwater].defense;
    if (!acc.bestUnderwater || def > acc.bestUnderwater.defense) {
      acc.bestUnderwater = {
        key: underwater,
        defense: def,
        waterSurfaceElevation: entry.system.waterSurfaceElevation ?? null,
        regionId: region.id ?? "",
        regionName: region.name ?? "",
        concealed: entry.concealed
      };
    }
    if (entry.concealed) acc.hasConcealedSources = true;
  }
}

function finalizeObscurants(acc) {
  // Preserve both fog and smoke candidates when their Defense tie so `sensoryDefensePlan()` can break the tie
  // using actor-specific penalties (e.g., Firefighter Training halves smoke visual penalty but not fog).
  const fogCandidates = [acc.bestFog, acc.bestSmoke].filter(Boolean);
  const maxFogDef = fogCandidates.reduce((best, s) => Math.max(best, s.defense), 0);
  const topFogs = fogCandidates.filter(s => s.defense === maxFogDef);
  const primaryFog = topFogs.find(s => s.obscurant === "fog") ?? topFogs[0] ?? null;
  return {
    fogSmokes: topFogs.map(s => ({ obscurant: s.obscurant, obscurantDensity: s.obscurantDensity })),
    obscurant: primaryFog?.obscurant ?? "",
    obscurantDensity: primaryFog?.obscurantDensity ?? "",
    precipitation: acc.bestPrecipitation?.key ?? "",
    storm: acc.storm ? "storm" : "",
    underwater: acc.bestUnderwater?.key ?? "",
    sources: [...topFogs, acc.bestPrecipitation, acc.storm, acc.bestUnderwater].filter(Boolean),
    hasConcealedSources: acc.hasConcealedSources
  };
}

/**
 * Sample scene lighting at a point using Foundry v14 lighting APIs (`testInsideDarkness`, `testInsideLight`,
 * `getDarknessLevel`) when configured. Returns `{ configured, ambientLight, source }`.
 */
export function sampleSceneLighting(scene, pointPx, { elevation = 0, levelId = null, lightSampler = null } = {}) {
  const sampler = lightSampler ?? globalThis.canvas?.effects ?? globalThis.canvas?.lighting ?? null;
  const pt = { x: pointPx.x, y: pointPx.y, elevation, level: levelId };

  if (typeof sampler?.testInsideDarkness === "function") {
    try {
      if (sampler.testInsideDarkness(pt, elevation)) {
        return { configured: true, ambientLight: "none", source: "scene-darkness" };
      }
    } catch {
      /* ignore unavailable backend */
    }
  }
  if (typeof sampler?.testInsideLight === "function") {
    try {
      const inside = sampler.testInsideLight(pt, elevation);
      if (inside) {
        const bright = typeof inside === "object" ? inside.bright === true || inside.luminosity >= 0.75 : false;
        return { configured: true, ambientLight: bright ? "bright" : "moderate", source: "scene-light" };
      }
    } catch {
      /* ignore unavailable backend */
    }
  }

  let darkness = null;
  if (typeof sampler?.getDarknessLevel === "function") {
    try {
      const val = sampler.getDarknessLevel(pt, elevation);
      if (Number.isFinite(val)) darkness = val;
    } catch {
      /* ignore */
    }
  } else if (typeof globalThis.canvas?.environment?.getDarknessLevel === "function") {
    try {
      const val = globalThis.canvas.environment.getDarknessLevel(pt, elevation);
      if (Number.isFinite(val)) darkness = val;
    } catch {
      /* ignore */
    }
  } else if (Number.isFinite(scene?.environment?.darknessLevel)) {
    darkness = scene.environment.darknessLevel;
  }

  if (Number.isFinite(darkness)) {
    const ambientLight = darkness >= 0.9 ? "none" : darkness >= 0.65 ? "faint" : darkness >= 0.35 ? "dim" : "moderate";
    return { configured: true, ambientLight, source: "scene-darkness-level", darknessLevel: darkness };
  }
  return { configured: false, ambientLight: "", source: "none" };
}

/**
 * Resolve ambient light precedence (W2.1b):
 *   approved roll override > explicit applicable GC Region (by priority; equal-priority conflict stays unresolved)
 *   > configured elevated scene-light sample > GC confirmation.
 */
export function resolveLightingEnvironment({
  approvedOverride = "",
  lightRegions = [],
  scene = null,
  pointPx = null,
  elevation = 0,
  levelId = null,
  lightSampler = null
} = {}) {
  if (approvedOverride && AMBIENT_LIGHT_LEVELS.includes(approvedOverride)) {
    return {
      status: "override",
      source: "override",
      ambientLight: approvedOverride,
      priority: null,
      regions: [],
      conflictValues: [],
      hasConcealedSources: false
    };
  }

  const validRegions = (lightRegions ?? []).filter(
    entry => entry?.ambientLight && AMBIENT_LIGHT_LEVELS.includes(entry.ambientLight)
  );
  if (validRegions.length) {
    const maxPriority = Math.max(...validRegions.map(entry => Number(entry.priority) || 0));
    const top = validRegions.filter(entry => (Number(entry.priority) || 0) === maxPriority);
    const distinct = [...new Set(top.map(entry => entry.ambientLight))];
    const hasConcealedSources = top.some(entry => entry.concealed === true);
    if (distinct.length > 1) {
      return {
        status: "conflict",
        source: "region-conflict",
        ambientLight: "",
        priority: maxPriority,
        regions: top,
        conflictValues: distinct,
        hasConcealedSources
      };
    }
    return {
      status: "known",
      source: "region",
      ambientLight: distinct[0],
      priority: maxPriority,
      regions: top,
      conflictValues: [],
      hasConcealedSources
    };
  }

  if (pointPx) {
    const sampled = sampleSceneLighting(scene, pointPx, { elevation, levelId, lightSampler });
    if (sampled.configured && sampled.ambientLight) {
      return {
        status: "known",
        source: sampled.source,
        ambientLight: sampled.ambientLight,
        priority: null,
        regions: [],
        conflictValues: [],
        hasConcealedSources: false
      };
    }
  }

  return {
    status: "unknown",
    source: "gc-confirmation",
    ambientLight: "",
    priority: null,
    regions: [],
    conflictValues: [],
    hasConcealedSources: false
  };
}

/**
 * Evaluate all tactical region effects at a single point `(pointPx, elevation, levelId)`.
 * Computes obscurants, underwater, lighting, terrain multiplier (`max`), tags (stripped for non-GC), and provenance.
 */
export function evaluatePointEnvironment({
  scene = globalThis.canvas?.scene ?? null,
  regions = null,
  pointPx,
  elevation = 0,
  levelId = null,
  viewerIsGM = globalThis.game?.user?.isGM === true,
  approvedLightOverride = "",
  lightSampler = null
} = {}) {
  const regionList = regions ?? (scene?.regions ? [...scene.regions] : []);
  const obscurantAcc = {
    bestFog: null,
    bestSmoke: null,
    bestPrecipitation: null,
    storm: null,
    bestUnderwater: null,
    hasConcealedSources: false
  };
  const lightRegions = [];
  const rawTags = [];
  const matchedRegions = [];
  let terrainMultiplier = 1;
  let hasConcealedSources = false;

  if (pointPx && Number.isFinite(pointPx.x) && Number.isFinite(pointPx.y)) {
    for (const region of regionList) {
      if (!regionContainsPoint(region, pointPx, { elevation, levelId })) continue;
      for (const entry of tacticalBehaviorsOf(region, { viewerIsGM })) {
        if (entry.concealed) hasConcealedSources = true;
        matchedRegions.push({
          regionId: region.id ?? "",
          regionName: region.name ?? "",
          behaviorId: entry.behavior.id ?? "",
          concealed: entry.concealed
        });
        collectObscurantFromEntry(obscurantAcc, region, entry, {
          submerged: isSubmergedAt(entry.system, elevation)
        });
        if (entry.system.ambientLight) {
          lightRegions.push({
            regionId: region.id ?? "",
            regionName: region.name ?? "",
            behaviorId: entry.behavior.id ?? "",
            ambientLight: entry.system.ambientLight,
            priority: Number(entry.system.priority) || 0,
            concealed: entry.concealed
          });
        }
        const mult = Number(entry.system.terrainMultiplier);
        if (Number.isFinite(mult) && mult > terrainMultiplier) terrainMultiplier = mult;
        if (Array.isArray(entry.system.tags)) rawTags.push(...entry.system.tags);
      }
    }
  }

  const obscurants = finalizeObscurants(obscurantAcc);
  const lighting = resolveLightingEnvironment({
    approvedOverride: approvedLightOverride,
    lightRegions,
    scene,
    pointPx,
    elevation,
    levelId,
    lightSampler
  });
  const tags = stripConcealedTags(rawTags, { viewerIsGM });
  const anyConcealed = hasConcealedSources || obscurants.hasConcealedSources || lighting.hasConcealedSources;

  const result = {
    lighting,
    obscurants,
    terrainMultiplier,
    tags,
    regions: matchedRegions,
    hasConcealedSources: anyConcealed
  };

  // Attach the exact recomputed non-GC snapshot so `stripConcealedRegionData(gmEnv)` matches player view identically.
  if (viewerIsGM && (anyConcealed || rawTags.some(t => isConcealedTag(t)))) {
    const publicView = evaluatePointEnvironment({
      scene,
      regions: regionList,
      pointPx,
      elevation,
      levelId,
      viewerIsGM: false,
      approvedLightOverride,
      lightSampler
    });
    attachPublicRegionSnapshot(result, publicView);
    attachPublicRegionSnapshot(result.lighting, publicView.lighting);
    attachPublicRegionSnapshot(result.obscurants, publicView.obscurants);
  }
  return result;
}

/**
 * Evaluate obscurants & underwater across occupied spaces (attacker & target) AND the intervening line of sight.
 * Symmetric across attack direction: evaluates both occupied endpoints and the actual submerged portion of the
 * intersecting path. Same-kind obscurants take highest density; different kinds add.
 */
export function evaluatePathObscurants({
  regions = [],
  attackerPointPx,
  targetPointPx,
  attackerElevation = 0,
  targetElevation = 0,
  attackerLevelId = null,
  targetLevelId = null,
  gridSize = 100,
  viewerIsGM = globalThis.game?.user?.isGM === true
} = {}) {
  const acc = {
    bestFog: null,
    bestSmoke: null,
    bestPrecipitation: null,
    storm: null,
    bestUnderwater: null,
    hasConcealedSources: false
  };
  if (!regions?.length || !attackerPointPx || !targetPointPx) return finalizeObscurants(acc);

  for (const region of regions) {
    const touchesAttacker = regionContainsPoint(region, attackerPointPx, {
      elevation: attackerElevation,
      levelId: attackerLevelId
    });
    const touchesTarget = regionContainsPoint(region, targetPointPx, {
      elevation: targetElevation,
      levelId: targetLevelId
    });
    const crossesPath =
      touchesAttacker ||
      touchesTarget ||
      segmentIntersectsRegion(region, attackerPointPx, targetPointPx, {
        fromElevation: attackerElevation,
        toElevation: targetElevation,
        fromLevelId: attackerLevelId,
        toLevelId: targetLevelId,
        gridSize
      });
    if (!crossesPath) continue;
    for (const entry of tacticalBehaviorsOf(region, { viewerIsGM })) {
      let submerged = false;
      if (entry.system.underwater) {
        if (
          (touchesAttacker && isSubmergedAt(entry.system, attackerElevation)) ||
          (touchesTarget && isSubmergedAt(entry.system, targetElevation))
        ) {
          submerged = true;
        } else {
          const surface = entry.system.waterSurfaceElevation;
          const maxEl =
            surface !== null && surface !== undefined && Number.isFinite(Number(surface)) ? Number(surface) : Infinity;
          submerged = segmentIntersectsRegion(region, attackerPointPx, targetPointPx, {
            fromElevation: attackerElevation,
            toElevation: targetElevation,
            fromLevelId: attackerLevelId,
            toLevelId: targetLevelId,
            gridSize,
            maxElevation: maxEl
          });
        }
      }
      collectObscurantFromEntry(acc, region, entry, { submerged });
    }
  }
  const result = finalizeObscurants(acc);
  if (viewerIsGM && result.hasConcealedSources) {
    attachPublicRegionSnapshot(
      result,
      evaluatePathObscurants({
        regions,
        attackerPointPx,
        targetPointPx,
        attackerElevation,
        targetElevation,
        attackerLevelId,
        targetLevelId,
        gridSize,
        viewerIsGM: false
      })
    );
  }
  return result;
}

/**
 * Build a full `sensoryDefensePlan()` result combining resolved lighting and path/occupied obscurants.
 */
export function evaluateTacticalSensoryDefense(actorSystem, { lighting, obscurants, ...extra } = {}) {
  return sensoryDefensePlan(actorSystem ?? {}, {
    ambientLight: lighting?.status === "known" || lighting?.status === "override" ? lighting.ambientLight : "",
    fogSmokes: obscurants?.fogSmokes ?? [],
    precipitation: obscurants?.precipitation ?? "",
    storm: obscurants?.storm ?? "",
    underwater: obscurants?.underwater ?? "",
    ...extra
  });
}

/**
 * Compute effective terrain movement cost for a step, ensuring terrain cost is applied **once** (never double-multiplied
 * when Foundry v14's native movement ruler already applied region terrain costs) while preserving discounted or
 * zero-cost native movement whenever no tactical multiplier (> 1) applies.
 */
export function effectiveTerrainStepCost({ distance = 0, nativeCost = null, regionMultiplier = 1 } = {}) {
  const dist = Math.max(0, Number(distance) || 0);
  const mult = Math.max(1, Number(regionMultiplier) || 1);
  const hasNative = nativeCost !== null && nativeCost !== undefined && Number.isFinite(Number(nativeCost));
  const nativeVal = hasNative ? Math.max(0, Number(nativeCost)) : dist;
  if (mult <= 1 + EPSILON) return nativeVal;
  return Math.max(nativeVal, dist * mult);
}

/* -------------------------------------------- */
/*  Multi-Level Cache & Hook Invalidation       */
/* -------------------------------------------- */

const sceneRevisions = new Map();
const pointEnvCache = new Map();
let globalRevision = 0;

/** Current environment revision for `sceneId`. */
export function getTacticalEnvironmentRevision(sceneId = "") {
  const key = String(sceneId ?? "");
  return sceneRevisions.get(key) ?? globalRevision;
}

/** Bump `envRevision` for `sceneId` (or all scenes when omitted) and evict stale cache entries. */
export function bumpTacticalEnvironmentRevision(sceneId = null) {
  if (sceneId === null || sceneId === undefined || sceneId === "") {
    globalRevision += 1;
    sceneRevisions.clear();
    pointEnvCache.clear();
    return globalRevision;
  }
  const key = String(sceneId);
  const next = (sceneRevisions.get(key) ?? globalRevision) + 1;
  sceneRevisions.set(key, next);
  const prefix = `${key}|`;
  for (const cacheKey of pointEnvCache.keys()) {
    if (cacheKey.startsWith(prefix)) pointEnvCache.delete(cacheKey);
  }
  return next;
}

/** Clear all cached tactical environment entries (e.g., on `canvasTearDown` or in tests). */
export function clearTacticalEnvironmentCache() {
  pointEnvCache.clear();
}

/** Number of currently memoized point-environment entries (for diagnostics & tests). */
export function tacticalEnvironmentCacheSize() {
  return pointEnvCache.size;
}

/** Compute the canonical cell key `"col,row"` for a pixel coordinate and grid size. */
export function tacticalCellKey(pointPx, gridSize = 100) {
  const size = Number(gridSize) > 0 ? Number(gridSize) : 100;
  const col = Math.floor((Number(pointPx?.x) || 0) / size);
  const row = Math.floor((Number(pointPx?.y) || 0) / size);
  return `${col},${row}`;
}

/**
 * Memoized lookup of tactical point environment keyed by `(sceneId, cellKey, pointPx, elevation, levelId, envRevision)`
 * (plus `viewerIsGM` isolation so GM and player views never cross-contaminate, and sub-cell boundary positions remain
 * order-independent).
 */
export function getCachedPointEnvironment({
  scene = globalThis.canvas?.scene ?? null,
  regions = null,
  pointPx,
  gridSize = globalThis.canvas?.grid?.size ?? 100,
  elevation = 0,
  levelId = null,
  viewerIsGM = globalThis.game?.user?.isGM === true,
  approvedLightOverride = "",
  lightSampler = null
} = {}) {
  // Approved roll overrides and custom lightSamplers bypass the shared scene cache.
  if (approvedLightOverride || lightSampler) {
    return evaluatePointEnvironment({
      scene,
      regions,
      pointPx,
      elevation,
      levelId,
      viewerIsGM,
      approvedLightOverride,
      lightSampler
    });
  }
  const sceneId = String(scene?.id ?? "");
  const cellKey = tacticalCellKey(pointPx, gridSize);
  const pxKey = `${Number(pointPx?.x) || 0},${Number(pointPx?.y) || 0}`;
  const elev = Number(elevation) || 0;
  const levelKey = String(levelId ?? "");
  const envRevision = getTacticalEnvironmentRevision(sceneId);
  const cacheKey = `${sceneId}|${cellKey}|${pxKey}|${elev}|${levelKey}|${envRevision}|${viewerIsGM ? "gm" : "player"}`;

  if (pointEnvCache.has(cacheKey)) {
    return structuredClone(pointEnvCache.get(cacheKey));
  }
  const computed = evaluatePointEnvironment({
    scene,
    regions,
    pointPx,
    elevation: elev,
    levelId,
    viewerIsGM
  });
  if (pointEnvCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = pointEnvCache.keys().next().value;
    if (oldest !== undefined) pointEnvCache.delete(oldest);
  }
  pointEnvCache.set(cacheKey, computed);
  return structuredClone(computed);
}

const INVALIDATION_HOOKS = Object.freeze([
  "createScene",
  "updateScene",
  "deleteScene",
  "createRegion",
  "updateRegion",
  "deleteRegion",
  "createRegionBehavior",
  "updateRegionBehavior",
  "deleteRegionBehavior",
  "createWall",
  "updateWall",
  "deleteWall",
  "createAmbientLight",
  "updateAmbientLight",
  "deleteAmbientLight",
  "createLevel",
  "updateLevel",
  "deleteLevel"
]);

function sceneIdOfDocument(doc) {
  if (!doc) return null;
  if (doc.documentName === "Scene") return doc.id ?? null;
  if (doc.parent?.documentName === "Scene") return doc.parent.id ?? null;
  if (doc.parent?.parent?.documentName === "Scene") return doc.parent.parent.id ?? null;
  return doc.parent?.id ?? doc.scene?.id ?? doc.id ?? null;
}

function tokenHasLight(doc, changed = null) {
  if (changed && (Object.hasOwn(changed, "light") || Object.keys(changed).some(k => k.startsWith("light.")))) {
    return true;
  }
  const light = doc?.light;
  return Boolean(light && (Number(light.bright) > 0 || Number(light.dim) > 0));
}

let installedHooksObj = null;

/**
 * Install Foundry hooks that bump `envRevision` on Scene, Region, RegionBehavior, Wall, AmbientLight, Level,
 * and light-emitting Token create/update/delete, and clear the cache on `canvasReady` / `canvasTearDown`.
 */
export function installTacticalEnvironmentHooks() {
  const hooks = globalThis.Hooks;
  if (!hooks?.on || installedHooksObj === hooks) return;
  installedHooksObj = hooks;
  for (const event of INVALIDATION_HOOKS) {
    hooks.on(event, doc => {
      bumpTacticalEnvironmentRevision(sceneIdOfDocument(doc));
    });
  }
  for (const event of ["createToken", "updateToken", "deleteToken"]) {
    hooks.on(event, (doc, changed) => {
      if (tokenHasLight(doc, event === "updateToken" ? changed : null)) {
        bumpTacticalEnvironmentRevision(sceneIdOfDocument(doc));
      }
    });
  }
  hooks.on("canvasReady", () => clearTacticalEnvironmentCache());
  hooks.on("canvasTearDown", () => clearTacticalEnvironmentCache());
}
