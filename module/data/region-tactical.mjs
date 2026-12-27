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

/** Strip concealed sources and concealed tags from an evaluation payload before sharing with non-GC clients. */
export function stripConcealedRegionData(payload) {
  if (!payload || typeof payload !== "object") return payload;
  const clone = structuredClone(payload);
  if (Array.isArray(clone.tags)) clone.tags = stripConcealedTags(clone.tags, { viewerIsGM: false });
  if (Array.isArray(clone.sources)) clone.sources = clone.sources.filter(src => !src?.concealed);
  if (Array.isArray(clone.regions)) clone.regions = clone.regions.filter(reg => !reg?.concealed);
  if (Array.isArray(clone.ignoredBarriers)) clone.ignoredBarriers = clone.ignoredBarriers.filter(b => !b?.concealed);
  delete clone.concealedSourceIds;
  clone.hasConcealedSources = false;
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

/** Whether a region applies at the given elevation and v14 Multi-Level `levelId`. */
export function regionMatchesLevelAndElevation(region, elevation = 0, levelId = null) {
  if (!region) return false;
  if (!regionHasLevel(region, levelId)) return false;
  const { bottom, top } = regionElevationBounds(region);
  const el = Number(elevation) || 0;
  return el >= bottom - EPSILON && el <= top + EPSILON;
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

function pointInPolygon(point, vertices) {
  if (vertices.length < 3) return false;
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const xi = vertices[i].x,
      yi = vertices[i].y;
    const xj = vertices[j].x,
      yj = vertices[j].y;
    // Points on boundary edges count as inside/touching.
    if (pointToSegmentDistanceSq(point, vertices[j], vertices[i]) <= EPSILON) return true;
    const intersect = yi > point.y !== yj > point.y && point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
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

function shapePolygons(region) {
  const out = [];
  if (Array.isArray(region?.polygons) && region.polygons.length) {
    for (const poly of region.polygons) {
      const verts = polygonVertices(poly);
      if (verts.length >= 3) out.push({ kind: "polygon", vertices: verts });
    }
    if (out.length) return out;
  }
  for (const shape of region?.shapes ?? []) {
    if (!shape || shape.hole === true) continue;
    if (shape.type === "rectangle" || (Number.isFinite(shape.width) && Number.isFinite(shape.height))) {
      const x = Number(shape.x) || 0,
        y = Number(shape.y) || 0,
        w = Number(shape.width) || 0,
        h = Number(shape.height) || 0;
      if (w > 0 && h > 0) {
        out.push({
          kind: "polygon",
          vertices: [
            { x, y },
            { x: x + w, y },
            { x: x + w, y: y + h },
            { x, y: y + h }
          ]
        });
      }
    } else if (shape.type === "polygon") {
      const verts = polygonVertices(shape.points);
      if (verts.length >= 3) out.push({ kind: "polygon", vertices: verts });
    } else if (shape.type === "circle" || shape.type === "ellipse") {
      const rx = Number(shape.radiusX ?? shape.radius) || 0;
      const ry = Number(shape.radiusY ?? shape.radius) || 0;
      if (rx > 0 && ry > 0) {
        out.push({ kind: "ellipse", x: Number(shape.x) || 0, y: Number(shape.y) || 0, rx, ry });
      }
    }
  }
  return out;
}

function pointInShapes(point, shapes) {
  for (const shape of shapes) {
    if (shape.kind === "polygon") {
      if (pointInPolygon(point, shape.vertices)) return true;
    } else if (shape.kind === "ellipse") {
      const nx = (point.x - shape.x) / shape.rx;
      const ny = (point.y - shape.y) / shape.ry;
      if (nx * nx + ny * ny <= 1 + EPSILON) return true;
    }
  }
  return false;
}

function segmentIntersectsShape(a, b, shape) {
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
    // Transform segment into unit circle space.
    const ax = (a.x - shape.x) / shape.rx,
      ay = (a.y - shape.y) / shape.ry;
    const bx = (b.x - shape.x) / shape.rx,
      by = (b.y - shape.y) / shape.ry;
    return pointToSegmentDistanceSq({ x: 0, y: 0 }, { x: ax, y: ay }, { x: bx, y: by }) <= 1 + EPSILON;
  }
  return false;
}

/**
 * Test whether a pixel point `(x, y)` at `(elevation, levelId)` lies inside a Foundry v14 Region.
 * Uses `region.testPoint()` when available and falls back to explicit polygon/shape geometry.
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
  const shapes = shapePolygons(region);
  return shapes.length ? pointInShapes(pointPx, shapes) : false;
}

/**
 * Test whether a line segment from `fromPx` to `toPx` intersects a Foundry v14 Region (for barrier cover and
 * intervening path obscurants). Checks v14 levels, elevation overlap, exact shape intersection, and falls back
 * to dense `testPoint()` sampling when a region exposes only `testPoint()`.
 */
export function segmentIntersectsRegion(
  region,
  fromPx,
  toPx,
  { fromElevation = 0, toElevation = 0, fromLevelId = null, toLevelId = null, gridSize = 100 } = {}
) {
  if (!region || !fromPx || !toPx) return false;
  if (
    fromLevelId !== null &&
    toLevelId !== null &&
    !regionHasLevel(region, fromLevelId) &&
    !regionHasLevel(region, toLevelId)
  ) {
    return false;
  }
  if (fromLevelId !== null && toLevelId === null && !regionHasLevel(region, fromLevelId)) return false;
  if (toLevelId !== null && fromLevelId === null && !regionHasLevel(region, toLevelId)) return false;

  const { bottom, top } = regionElevationBounds(region);
  const loEl = Math.min(Number(fromElevation) || 0, Number(toElevation) || 0);
  const hiEl = Math.max(Number(fromElevation) || 0, Number(toElevation) || 0);
  if (hiEl < bottom - EPSILON || loEl > top + EPSILON) return false;

  const shapes = shapePolygons(region);
  if (shapes.length) {
    return shapes.some(shape => segmentIntersectsShape(fromPx, toPx, shape));
  }
  if (typeof region.testPoint === "function") {
    const dist = Math.hypot(toPx.x - fromPx.x, toPx.y - fromPx.y);
    const step = Math.max(8, (Number(gridSize) || 100) / 4);
    const samples = Math.max(8, Math.ceil(dist / step));
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const x = fromPx.x + (toPx.x - fromPx.x) * t;
      const y = fromPx.y + (toPx.y - fromPx.y) * t;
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
  const shapes = shapePolygons(region);
  if (shapes.length) {
    for (const shape of shapes) {
      if (shape.kind === "polygon") {
        if (rectVerts.some(v => pointInPolygon(v, shape.vertices))) return true;
        if (shape.vertices.some(v => pointInPolygon(v, rectVerts))) return true;
        for (let i = 0; i < 4; i++) {
          const rNext = rectVerts[(i + 1) % 4];
          for (let j = 0; j < shape.vertices.length; j++) {
            const sNext = shape.vertices[(j + 1) % shape.vertices.length];
            if (segmentsIntersect(rectVerts[i], rNext, shape.vertices[j], sNext)) return true;
          }
        }
      } else if (shape.kind === "ellipse") {
        // Test center + corners + perimeter edges against ellipse.
        const center = { x: expanded.x + expanded.width / 2, y: expanded.y + expanded.height / 2 };
        if (pointInShapes(center, [shape])) return true;
        for (let i = 0; i < 4; i++) {
          if (segmentIntersectsShape(rectVerts[i], rectVerts[(i + 1) % 4], shape)) return true;
        }
      }
    }
    return false;
  }
  if (typeof region.testPoint === "function") {
    // Sample box center, corners, and edge midpoints (expanded by tolerancePx).
    const cx = expanded.x + expanded.width / 2,
      cy = expanded.y + expanded.height / 2;
    const probes = [
      { x: cx, y: cy },
      ...rectVerts,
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
 * Supports `coverMode: "occupant" | "barrier" | "both"` and enforces Decision D ruling 8 (`S5-OB4`, p.345):
 * an attacker directly against a partial-cover barrier may fire over/around it without granting that barrier's
 * cover to the target, EXCEPT for total cover or when the target is also directly against the same barrier.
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
    for (const entry of tacticalBehaviorsOf(region, { viewerIsGM })) {
      const configuredGrade = COVER_GRADE_BY_ID[entry.system.cover ?? ""] ?? 0;
      if (configuredGrade <= 0) continue;
      const mode = COVER_MODES.includes(entry.system.coverMode) ? entry.system.coverMode : "both";
      let occupantGrade = 0;
      let barrierGrade = 0;
      let ignoredByHugging = false;

      if (mode === "occupant" || mode === "both") {
        const inside = regionContainsPoint(region, targetCenterPx, {
          elevation: targetElevation,
          levelId: targetLevelId
        });
        if (inside) occupantGrade = configuredGrade;
      }

      if (mode === "barrier" || mode === "both") {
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
          const override = entry.system.partialBarrierHugging;
          const rulingEnabled =
            override === "allow" ? true : override === "deny" ? false : allowPartialBarrierHugging === true;
          // Decision D ruling 8 (S5-OB4, p.345): applies ONLY to partial cover (< 4), never total cover, and never
          // when the target is also directly against the far side of the same barrier.
          const isPartial = configuredGrade < 4;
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
            ignoredByHugging = true;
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
      } else if (ignoredByHugging && entry.concealed) {
        hasConcealedSources = true;
      }
    }
  }

  return {
    grade: bestGrade,
    id: COVER_ID_BY_GRADE[bestGrade],
    sources,
    ignoredBarriers,
    hasConcealedSources
  };
}

/**
 * Combine wall cover and tactical region cover (`max(wallGrade, regionGrade)` — scenery never adds).
 * Preserves tri-state unknown status when wall collision failed, unless a known region already grants Total cover.
 */
export function combineSceneryCover(wallCover, regionCover) {
  const regGrade = Math.max(0, Math.min(4, Number(regionCover?.grade) || 0));
  if (!wallCover || wallCover.status === "unknown") {
    if (regGrade >= 4) {
      return {
        status: "known",
        grade: 4,
        id: "total",
        wallGrade: null,
        regionGrade: regGrade,
        source: "region",
        reason: "",
        regionSources: regionCover?.sources ?? [],
        ignoredBarriers: regionCover?.ignoredBarriers ?? []
      };
    }
    return {
      status: "unknown",
      grade: null,
      id: "unknown",
      wallGrade: null,
      regionGrade: regGrade,
      source: "unknown",
      reason: wallCover?.reason || "cover-unknown",
      regionSources: regionCover?.sources ?? [],
      ignoredBarriers: regionCover?.ignoredBarriers ?? []
    };
  }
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
  return {
    status: wallCover.status,
    grade,
    id: COVER_ID_BY_GRADE[grade],
    wallGrade,
    regionGrade: regGrade,
    source,
    reason: wallCover.reason || "",
    regionSources: regionCover?.sources ?? [],
    ignoredBarriers: regionCover?.ignoredBarriers ?? []
  };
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

function collectObscurantFromEntry(acc, region, entry, elevation) {
  const { obscurant, obscurantDensity, underwater } = entry.system;
  if (obscurant === "fog" || obscurant === "smoke") {
    const density = obscurantDensity === "heavy" ? "dense" : obscurantDensity;
    if (Object.hasOwn(FOG_SMOKE, density)) {
      const def = FOG_SMOKE[density].defense;
      if (!acc.bestFogSmoke || def > acc.bestFogSmoke.defense) {
        acc.bestFogSmoke = {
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

  if (underwater && Object.hasOwn(UNDERWATER_VISIBILITY, underwater) && isSubmergedAt(entry.system, elevation)) {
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
  return {
    fogSmokes: acc.bestFogSmoke
      ? [{ obscurant: acc.bestFogSmoke.obscurant, obscurantDensity: acc.bestFogSmoke.obscurantDensity }]
      : [],
    obscurant: acc.bestFogSmoke?.obscurant ?? "",
    obscurantDensity: acc.bestFogSmoke?.obscurantDensity ?? "",
    precipitation: acc.bestPrecipitation?.key ?? "",
    storm: acc.storm ? "storm" : "",
    underwater: acc.bestUnderwater?.key ?? "",
    sources: [acc.bestFogSmoke, acc.bestPrecipitation, acc.storm, acc.bestUnderwater].filter(Boolean),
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
    bestFogSmoke: null,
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
        collectObscurantFromEntry(obscurantAcc, region, entry, elevation);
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

  return {
    lighting,
    obscurants,
    terrainMultiplier,
    tags,
    regions: matchedRegions,
    hasConcealedSources: hasConcealedSources || obscurants.hasConcealedSources || lighting.hasConcealedSources
  };
}

/**
 * Evaluate obscurants & underwater across occupied spaces (attacker & target) AND the intervening line of sight.
 * Overlapping same-kind obscurants take highest density; different kinds each apply their own Table 5.14 row and add.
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
    bestFogSmoke: null,
    bestPrecipitation: null,
    storm: null,
    bestUnderwater: null,
    hasConcealedSources: false
  };
  if (!regions?.length || !attackerPointPx || !targetPointPx) return finalizeObscurants(acc);
  const midElevation = ((Number(attackerElevation) || 0) + (Number(targetElevation) || 0)) / 2;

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
    const sampleElevation = touchesTarget ? targetElevation : touchesAttacker ? attackerElevation : midElevation;
    for (const entry of tacticalBehaviorsOf(region, { viewerIsGM })) {
      collectObscurantFromEntry(acc, region, entry, sampleElevation);
    }
  }
  return finalizeObscurants(acc);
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
 * when Foundry v14's native movement ruler already applied region terrain costs).
 */
export function effectiveTerrainStepCost({ distance = 0, nativeCost = null, regionMultiplier = 1 } = {}) {
  const dist = Math.max(0, Number(distance) || 0);
  const mult = Math.max(1, Number(regionMultiplier) || 1);
  const nativeVal = Number.isFinite(Number(nativeCost)) && nativeCost !== null ? Math.max(0, Number(nativeCost)) : dist;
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
 * Memoized lookup of tactical point environment keyed by `(sceneId, cellKey, elevation, levelId, envRevision)`
 * (plus `viewerIsGM` isolation so GM and player views never cross-contaminate).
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
  const elevKey = Math.round((Number(elevation) || 0) * 100) / 100;
  const levelKey = String(levelId ?? "");
  const envRevision = getTacticalEnvironmentRevision(sceneId);
  const cacheKey = `${sceneId}|${cellKey}|${elevKey}|${levelKey}|${envRevision}|${viewerIsGM ? "gm" : "player"}`;

  if (pointEnvCache.has(cacheKey)) {
    return pointEnvCache.get(cacheKey);
  }
  const computed = evaluatePointEnvironment({
    scene,
    regions,
    pointPx,
    elevation: elevKey,
    levelId,
    viewerIsGM
  });
  if (pointEnvCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = pointEnvCache.keys().next().value;
    if (oldest !== undefined) pointEnvCache.delete(oldest);
  }
  pointEnvCache.set(cacheKey, computed);
  return computed;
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

let installedHooksObj = null;

/**
 * Install Foundry hooks that bump `envRevision` on Scene, Region, RegionBehavior, Wall, AmbientLight, and Level
 * create/update/delete, and clear the cache on `canvasReady` / `canvasTearDown`.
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
  hooks.on("canvasReady", () => clearTacticalEnvironmentCache());
  hooks.on("canvasTearDown", () => clearTacticalEnvironmentCache());
}
