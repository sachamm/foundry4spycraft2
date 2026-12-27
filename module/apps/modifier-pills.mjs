/** Precedence-safe Modifier Pill Strip for roll dialogs (W2.2(b)). Kept browser-lightweight for `uiModuleUrl()`. */
import { loc } from "../i18n.mjs";

export const SOURCE_PRECEDENCE = Object.freeze({
  unknown: 0,
  sheet: 1,
  map: 2,
  region: 3,
  gcRuling: 4,
  human: 5
});

export const COVER_GRADE_BY_ID = Object.freeze({
  "": 0,
  none: 0,
  quarter: 1,
  half: 2,
  threeQuarters: 3,
  total: 4
});

export const COVER_ID_BY_GRADE = Object.freeze(["none", "quarter", "half", "threeQuarters", "total"]);

const COVER_EFFECT_BY_GRADE = Object.freeze([
  "",
  "+2 Defense",
  "+4 Defense",
  "+6 Defense",
  "+8 Defense, penetration required"
]);

const COVER_LABEL_BY_GRADE = Object.freeze([
  "No cover",
  "Quarter cover",
  "Half cover",
  "Three-quarters cover",
  "Total cover"
]);

const OBSCURANT_RANK = Object.freeze({
  "": 0,
  none: 0,
  light: 1,
  moderate: 2,
  dense: 3,
  heavy: 3,
  clear: 1,
  murky: 2,
  deep: 3,
  pitchDark: 4
});

const OBSCURANT_MAX_RANK = Object.freeze({
  fogSmoke: 3,
  precipitation: 3,
  storm: 3,
  underwater: 4
});

const OBSCURANT_DEFENSE = Object.freeze({
  fogSmoke: { light: 1, moderate: 2, dense: 4, heavy: 4 },
  precipitation: { light: 1, moderate: 2, dense: 4, heavy: 4 },
  storm: { light: 2, moderate: 4, dense: 4, heavy: 4 },
  underwater: { clear: 0, murky: 2, deep: 4, pitchDark: 8 }
});

const MAX_TERRAIN_MULTIPLIER = 4;

/** Group an obscurant kind into its W2.1(b) stacking bucket (same-kind takes max; different kinds add). */
export function obscurantBucket(kind = "") {
  const k = String(kind ?? "").toLowerCase();
  if (k === "fog" || k === "smoke") return "fogSmoke";
  if (k === "rain" || k === "snow") return "precipitation";
  if (k === "storm") return "storm";
  if (k === "underwater") return "underwater";
  return k || "fogSmoke";
}

function sourceNames(list) {
  return [...new Set(list.map(item => String(item ?? "").trim()).filter(Boolean))];
}

/** Precedence: human (GC-approved if mandatory/GC ruling) > gcRuling > region > map > sheet > unknown. */
export function resolveModifierPrecedence(
  candidates = [],
  { isGM = false, gcApproved = false, mandatory = false, hasGCRuling = false } = {}
) {
  const valid = (Array.isArray(candidates) ? candidates : []).filter(
    c => c && typeof c === "object" && !c.concealed && Object.hasOwn(SOURCE_PRECEDENCE, c.source ?? "unknown")
  );
  if (!valid.length) {
    return {
      resolved: { source: "unknown", active: false, unknown: true, value: "", effect: "", label: "" },
      blockedByGCApproval: false,
      pendingHumanEdit: null
    };
  }
  const effectiveMandatory = mandatory || valid.some(c => c.mandatory === true);
  const effectiveGCRuling = hasGCRuling || valid.some(c => c.source === "gcRuling");
  const sorted = [...valid].sort(
    (a, b) => (SOURCE_PRECEDENCE[b.source ?? "unknown"] ?? 0) - (SOURCE_PRECEDENCE[a.source ?? "unknown"] ?? 0)
  );
  const top = sorted[0];
  if (top.source === "human" && (effectiveMandatory || effectiveGCRuling) && !isGM && !gcApproved) {
    const fallback = sorted.find(c => c.source !== "human") ?? {
      source: "unknown",
      active: false,
      unknown: true,
      value: "",
      effect: "",
      label: top.label ?? ""
    };
    return {
      resolved: { ...fallback, mandatory: effectiveMandatory },
      blockedByGCApproval: true,
      pendingHumanEdit: top
    };
  }
  return {
    resolved: { ...top, mandatory: effectiveMandatory && top.source !== "human" },
    blockedByGCApproval: false,
    pendingHumanEdit: null
  };
}

/** Combine Region and map cover, obscurants, and terrain per W2.1(b) & W2.2(b); concealed sources are ignored. */
export function combineEnvironmentModifiers({
  wallCover = null,
  regionCover = null,
  mapObscurants = [],
  regionObscurants = [],
  mapTerrain = null,
  regionTerrain = null
} = {}) {
  const pills = [];

  // 1. Cover: max(wallGrade, regionGrade)
  if (wallCover || regionCover) {
    const wallUnknown = wallCover?.status === "unknown" || wallCover?.id === "unknown";
    const regConcealed = regionCover?.concealed === true;
    const regHasConcealed = regionCover?.hasConcealedSources === true;
    const regSources = regConcealed
      ? []
      : (Array.isArray(regionCover?.sources) ? regionCover.sources : []).filter(s => !s?.concealed);
    const regionUnknown = !regConcealed && (regionCover?.status === "unknown" || regionCover?.id === "unknown");
    const wallGrade =
      wallCover && !wallUnknown
        ? Number.isInteger(wallCover.grade)
          ? wallCover.grade
          : (COVER_GRADE_BY_ID[wallCover.id] ?? 0)
        : 0;
    const regionGrade =
      !regConcealed && regionCover && !regionUnknown
        ? regHasConcealed
          ? regSources.reduce((best, s) => Math.max(best, Number(s.grade) || 0), 0)
          : Number.isInteger(regionCover.grade)
            ? regionCover.grade
            : regSources.reduce((best, s) => Math.max(best, Number(s.grade) || 0), 0)
        : 0;
    const maxKnownGrade = Math.max(wallGrade, regionGrade);
    const anyUnknown = wallUnknown || regionUnknown;
    const staysUnknown = anyUnknown && maxKnownGrade < 4;
    const sources = sourceNames([
      wallCover && (wallGrade > 0 || wallUnknown) ? wallCover.sourceLabel || loc`Wall` : "",
      ...(regSources.length
        ? regSources.map(s => s.name || s.sourceLabel || loc`Region`)
        : !regConcealed && !regHasConcealed && regionCover && (regionGrade > 0 || regionUnknown)
          ? [regionCover.sourceLabel || loc`Region`]
          : [])
    ]);
    const sourceKind = regionGrade >= wallGrade && regionGrade > 0 ? "region" : wallGrade > 0 ? "map" : "unknown";
    const mk = extra => ({
      id: "cover",
      kind: "cover",
      field: "coverOverride",
      active: true,
      affectsTotal: true,
      sources,
      ...extra
    });
    if (staysUnknown) {
      const minKnownId = maxKnownGrade > 0 ? (COVER_ID_BY_GRADE[maxKnownGrade] ?? "none") : "none";
      pills.push(
        mk({
          fieldValue: minKnownId,
          inactiveValue: minKnownId,
          label: loc`? Cover not measured`,
          effect:
            maxKnownGrade > 0
              ? loc`at least ${COVER_LABEL_BY_GRADE[maxKnownGrade]}; confirm`
              : loc`confirm before quick roll`,
          source: "unknown",
          sourceLabel: sources.join(" & ") || loc`Map`,
          value: "unknown",
          grade: maxKnownGrade > 0 ? maxKnownGrade : null,
          unknown: true,
          blocksOneClick: true
        })
      );
    } else if (maxKnownGrade > 0) {
      const id = COVER_ID_BY_GRADE[maxKnownGrade] ?? "none";
      pills.push(
        mk({
          fieldValue: id,
          inactiveValue: "none",
          label: COVER_LABEL_BY_GRADE[maxKnownGrade],
          effect: COVER_EFFECT_BY_GRADE[maxKnownGrade],
          source: sourceKind,
          sourceLabel: sources.join(" & ") || (sourceKind === "region" ? loc`Region` : loc`Map`),
          value: id,
          grade: maxKnownGrade,
          unknown: false,
          blocksOneClick: false
        })
      );
    }
  }

  // 2. Obscurants: same-kind max, different kinds add
  const allObscurants = [
    ...(Array.isArray(mapObscurants) ? mapObscurants.map(o => ({ ...o, _origin: "map" })) : []),
    ...(Array.isArray(regionObscurants) ? regionObscurants.map(o => ({ ...o, _origin: "region" })) : [])
  ].filter(o => o && !o.concealed && (o.kind || o.obscurant || o.status === "unknown"));

  const byBucket = new Map();
  for (const entry of allObscurants) {
    const kind = entry.kind || entry.obscurant || "fog";
    const bucket = obscurantBucket(kind);
    const list = byBucket.get(bucket) ?? [];
    list.push({ ...entry, kind, bucket });
    byBucket.set(bucket, list);
  }
  for (const [bucket, entries] of byBucket.entries()) {
    const maxRankAllowed = OBSCURANT_MAX_RANK[bucket] ?? 3;
    let bestRank = 0;
    let bestEntry = null;
    let anyUnknown = false;
    const names = [];
    for (const entry of entries) {
      const unknown = entry.status === "unknown" || entry.density === "unknown";
      if (unknown) {
        anyUnknown = true;
        names.push(entry.sourceLabel || (entry._origin === "region" ? loc`Region` : loc`Map`));
        continue;
      }
      const density = entry.density || entry.obscurantDensity || "";
      const rank = OBSCURANT_RANK[density] ?? 0;
      if (rank > 0) names.push(entry.sourceLabel || (entry._origin === "region" ? loc`Region` : loc`Map`));
      if (rank > bestRank || (rank === bestRank && entry._origin === "region")) {
        bestRank = rank;
        bestEntry = { ...entry, density };
      }
    }
    const sources = sourceNames(names);
    const staysUnknown = anyUnknown && bestRank < maxRankAllowed;
    if (staysUnknown) {
      pills.push({
        id: `obscurant:${bucket}`,
        kind: "obscurant",
        bucket,
        label: loc`? ${bucket === "underwater" ? loc`Underwater visibility` : loc`Obscurant`} not measured`,
        effect: loc`confirm before quick roll`,
        source: "unknown",
        sourceLabel: sources.length ? sources.join(" & ") : loc`Map`,
        sources,
        value: "unknown",
        active: true,
        unknown: true,
        blocksOneClick: true,
        affectsTotal: true
      });
    } else if (bestEntry && bestRank > 0) {
      const def = OBSCURANT_DEFENSE[bucket]?.[bestEntry.density] ?? 0;
      const source = bestEntry._origin === "region" ? "region" : "map";
      const fieldName =
        bucket === "fogSmoke"
          ? "obscurantDensity"
          : bucket === "underwater"
            ? "underwater"
            : bucket === "precipitation"
              ? "precipitation"
              : "storm";
      const precipKey =
        bucket === "precipitation"
          ? bestEntry.key || `${bestEntry.density}${bestEntry.kind[0].toUpperCase()}${bestEntry.kind.slice(1)}`
          : "";
      pills.push({
        id: `obscurant:${bucket}`,
        kind: "obscurant",
        bucket,
        label: `${bestEntry.density} ${bestEntry.kind}`,
        effect: def ? loc`+${def} Defense` : loc`sensory condition`,
        source,
        sourceLabel: sources.length ? sources.join(" & ") : source === "region" ? loc`Region` : loc`Map`,
        sources,
        value: `${bestEntry.kind}:${bestEntry.density}`,
        field: fieldName,
        fieldValue:
          bucket === "underwater"
            ? true
            : bucket === "storm"
              ? "storm"
              : bucket === "precipitation"
                ? precipKey
                : bestEntry.density,
        inactiveValue: "",
        ...(bucket === "fogSmoke" ? { companionField: { name: "obscurant", value: bestEntry.kind } } : {}),
        defenseBonus: def,
        active: true,
        unknown: false,
        blocksOneClick: false,
        affectsTotal: def > 0 || bucket === "underwater"
      });
    }
  }

  // 3. Terrain: max(mapMultiplier, regionMultiplier)
  if (mapTerrain || regionTerrain) {
    const mapU = mapTerrain?.status === "unknown";
    const regU = regionTerrain?.status === "unknown" && !regionTerrain?.concealed;
    const mapM = !mapU && mapTerrain ? Number(mapTerrain.multiplier) || 1 : 1;
    const regM = !regU && regionTerrain && !regionTerrain.concealed ? Number(regionTerrain.multiplier) || 1 : 1;
    const best = Math.max(mapM, regM);
    const sources = sourceNames([
      mapTerrain && (mapM > 1 || mapU) ? mapTerrain.sourceLabel || loc`Map` : "",
      regionTerrain && !regionTerrain.concealed && (regM > 1 || regU) ? regionTerrain.sourceLabel || loc`Region` : ""
    ]);
    const source = regM >= mapM ? "region" : "map";
    if ((mapU || regU) && best < MAX_TERRAIN_MULTIPLIER) {
      pills.push({
        id: "terrain",
        kind: "terrain",
        label: loc`? Terrain not measured`,
        effect: loc`confirm before quick roll`,
        source: "unknown",
        sourceLabel: sources.join(" & ") || loc`Map`,
        sources,
        value: "unknown",
        active: true,
        unknown: true,
        blocksOneClick: true,
        affectsTotal: true
      });
    } else if (best > 1) {
      pills.push({
        id: "terrain",
        kind: "terrain",
        label: loc`Difficult terrain (×${best})`,
        effect: loc`×${best} movement cost`,
        source,
        sourceLabel: sources.join(" & ") || (source === "region" ? loc`Region` : loc`Map`),
        sources,
        value: best,
        active: true,
        unknown: false,
        blocksOneClick: false,
        affectsTotal: true
      });
    }
  }

  return pills;
}

/** Build the accessible name of a modifier pill, always including source and effect. */
export function pillAccessibleName(pill) {
  const parts = [pill.label];
  if (pill.effect) parts.push(`(${pill.effect})`);
  if (pill.unknown) {
    parts.push(`— ${loc`unknown`}`);
  } else if (pill.sourceLabel || pill.source) {
    parts.push(`— ${pill.sourceLabel || pill.source}`);
  }
  if (pill.changed) parts.push(`[${loc`Changed`}]`);
  if (pill.pendingApproval) parts.push(`[${loc`GC approval requested`}]`);
  return parts.join(" ");
}

/** Derive initial modifier pills from sheet, map, and non-concealed W2.1 tactical regions. */
export function buildDialogPills({
  kind = "attack",
  actor = null,
  measured = null,
  environment = null,
  cover = null,
  aimActive = false,
  braceActive = false,
  vehicleMountedVerified = false
} = {}) {
  const pills = [];
  const statuses = actor?.statuses ?? new Set();
  const hasStatus = (...ids) => ids.some(id => statuses?.has?.(id));
  const cond = actor?.system?.conditionContext ?? {};

  // Combine Region + Map environment modifiers via W2.1(b).
  const wallCover =
    cover ??
    (measured
      ? {
          status: measured.coverStatus ?? (measured.coverId === "unknown" ? "unknown" : "known"),
          grade: measured.cover,
          id: measured.coverId,
          sourceLabel: loc`Wall`
        }
      : null);
  const envPills = combineEnvironmentModifiers({
    wallCover: kind === "attack" || kind === "save" ? wallCover : null,
    regionCover: kind === "attack" || kind === "save" ? (environment?.cover ?? null) : null,
    mapObscurants: environment?.mapObscurants ?? [],
    regionObscurants: (environment?.obscurants?.sources ?? []).filter(s => !s?.concealed),
    mapTerrain: kind === "skill" ? (environment?.mapTerrain ?? null) : null,
    regionTerrain:
      kind === "skill" && Number(environment?.terrainMultiplier?.attacker ?? environment?.terrainMultiplier) > 1
        ? {
            status: "known",
            multiplier: Number(environment?.terrainMultiplier?.attacker ?? environment?.terrainMultiplier),
            sourceLabel: loc`Region`
          }
        : null
  });
  const targetKey = String(measured?.targetTokenUuid || measured?.targetActorUuid || "");
  for (const p of envPills) p.targetKey = targetKey;
  pills.push(...envPills);

  const add = (id, label, effect, source, sourceLabel, opts = {}) =>
    pills.push({
      id,
      field: id,
      label,
      effect,
      source,
      sourceLabel,
      value: true,
      active: true,
      affectsTotal: true,
      ...opts
    });

  // Ambient light from Region/Map (non-concealed only)
  const lighting = environment?.lighting;
  if (lighting && !lighting.hasConcealedSources) {
    if (lighting.status === "unknown" && lighting.conflictValues?.length > 1) {
      add("ambientLight", loc`? Light conflict`, loc`confirm before quick roll`, "unknown", loc`Regions`, {
        value: "unknown",
        unknown: true,
        blocksOneClick: true
      });
    } else if (lighting.ambientLight && lighting.ambientLight !== "moderate") {
      const fromReg = lighting.source === "region";
      add(
        "ambientLight",
        loc`Light: ${lighting.ambientLight}`,
        loc`sensory modifier`,
        fromReg ? "region" : "map",
        fromReg ? loc`Region` : loc`Scene light`,
        {
          fieldValue: lighting.ambientLight,
          value: lighting.ambientLight,
          unknown: false,
          blocksOneClick: false
        }
      );
    }
  }

  // Mandatory sheet conditions
  if (hasStatus("blind", "blinded") || cond.blinded)
    add(
      "blinded",
      loc`Blinded`,
      kind === "attack" ? loc`target +8 Defense` : loc`visual checks affected`,
      "sheet",
      loc`Sheet condition`,
      { mandatory: true }
    );
  if (hasStatus("deaf", "deafened") || cond.deafened)
    add("deafened", loc`Deafened`, loc`hearing checks affected`, "sheet", loc`Sheet condition`, { mandatory: true });
  if (kind === "skill" && (hasStatus("bound") || cond.bound))
    add("bound", loc`Bound`, loc`restraint penalties`, "sheet", loc`Sheet condition`, { mandatory: true });
  if (kind === "skill" && actor?.participatingCombat?.started)
    add("inCombat", loc`In combat`, loc`Take 10/20 off by default`, "map", loc`Active combat`, {
      mandatory: true,
      affectsTotal: false
    });

  // Attack-specific map/state pills
  if (kind === "attack") {
    if (measured?.flanked)
      add("targetFlanked", loc`Flanking`, measured.melee ? loc`+2 attack` : loc`+1 attack`, "map", loc`Map`);
    if (measured?.engaged && !measured?.melee)
      add("firingOutOfMelee", loc`Firing out of melee`, loc`−4 attack, +2 error`, "map", loc`Map`, { mandatory: true });
    if (measured?.targetEngaged && !measured?.melee)
      add("firingIntoMelee", loc`Firing into melee`, loc`−4 attack, +2 error`, "map", loc`Map`, { mandatory: true });
    if (measured?.targetProne && !measured?.adjacent && !measured?.melee)
      add("targetProneNonAdjacent", loc`Target prone`, loc`−2 ranged attack`, "map", loc`Map`, { mandatory: true });
    if (measured?.targetCrouched && !measured?.adjacent && !measured?.melee)
      add("targetCrouchedNonAdjacent", loc`Target crouched`, loc`−1 ranged attack`, "map", loc`Map`, {
        mandatory: true
      });
    if (aimActive) add("aimed", loc`Aim`, loc`active Aim bonus`, "sheet", loc`Taken Aim`);
    if (braceActive) add("braced", loc`Brace`, loc`active Brace bonus`, "sheet", loc`Taken Brace`);
    if (vehicleMountedVerified)
      add("vehicleMounted", loc`Vehicle-mounted`, loc`verified mount & gunner`, "sheet", loc`Vehicle mount`, {
        affectsTotal: false
      });
  }

  // Save-specific sheet pills
  if (kind === "save") {
    if (hasStatus("flatFooted", "flat-footed") || cond.flatFooted)
      add("flatFooted", loc`Flat-footed`, loc`Evasion restricted`, "sheet", loc`Sheet condition`, { mandatory: true });
    if (hasStatus("baffled") || cond.baffled)
      add("resistingBaffled", loc`Baffled`, loc`+8 resisting Baffled`, "sheet", loc`Sheet condition`, {
        active: false,
        affectsTotal: false,
        mandatory: false
      });
    if ((hasStatus("underwater") || cond.underwater) && !pills.some(p => p.id === "obscurant:underwater"))
      add("underwater", loc`Underwater`, loc`Reflex save affected`, "sheet", loc`Sheet condition`, { mandatory: true });
    if (braceActive) {
      const pen = actor?.system?.activeFeatNames?.includes("Marksmanship Basics") ? -1 : -4;
      add("braced", loc`Braced`, loc`${pen} Reflex save`, "sheet", loc`Taken Brace`, { mandatory: true });
    }
  }

  // Damage-specific pills
  if (kind === "damage") {
    if (measured?.flanked) add("targetFlanked", loc`Flanking`, loc`Sneak Attack eligible`, "map", loc`Map`);
    if (measured?.targetHelpless)
      add("targetHelpless", loc`Target helpless`, loc`Sneak Attack eligible`, "sheet", loc`Target condition`);
    if (measured?.targetVulnerable)
      add("targetVulnerable", loc`Target vulnerable`, loc`Sneak Attack eligible`, "sheet", loc`Target condition`);
    if (braceActive) add("braced", loc`Braced`, loc`Brace damage bonus`, "sheet", loc`Taken Brace`);
  }

  return pills;
}

/** Mount Modifier Pill Strip (Tab order: primary -> pills -> special circumstances -> footer). */
export function installModifierPillStrip(
  root,
  {
    pills = [],
    isGM = globalThis.game?.user?.isGM === true,
    maxVisible = null,
    onRequestGCApproval = null,
    onChange = null
  } = {}
) {
  const form = root?.querySelector?.("form") ?? root;
  const holder = form?.querySelector?.(".spycraft2-roll-options") ?? form;
  if (!holder) return null;
  const doc = holder.ownerDocument ?? globalThis.document;
  if (!doc) return null;

  let slot = holder.querySelector("[data-sc2-pill-strip]");
  if (!slot) {
    slot = doc.createElement("div");
    slot.className = "sc2-modifier-pills-slot";
    slot.dataset.sc2PillStrip = "true";
    // Place right after primary quick block and before special circumstances / <details>.
    const quick = holder.querySelector(".sc2-attack-quick, .sc2-skill-quick");
    const firstDetails = [...holder.children].find(el => el.tagName === "DETAILS");
    if (quick) quick.after(slot);
    else if (firstDetails) holder.insertBefore(slot, firstDetails);
    else holder.prepend(slot);
  }
  slot.replaceChildren();

  const strip = doc.createElement("div");
  strip.className = "sc2-modifier-pills";
  strip.setAttribute("role", "group");
  strip.setAttribute("aria-label", loc`Derived modifiers`);

  const list = doc.createElement("div");
  list.className = "sc2-pill-row";

  const live = doc.createElement("span");
  live.className = "sc2-visually-hidden sc2-pill-live";
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");

  const resetBtn = doc.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "sc2-quiet-action sc2-pill-reset";
  resetBtn.dataset.action = "resetToMeasured";
  resetBtn.textContent = loc`Reset to measured`;
  resetBtn.hidden = true;

  strip.append(list, resetBtn, live);
  slot.append(strip);

  const state = new Map();
  let expanded = false;
  let approvalGen = 0;
  let syncingFromPill = false;

  const normalizePill = p => ({
    id: String(p.id),
    field: p.field ?? "",
    fieldValue: p.fieldValue,
    inactiveValue: p.inactiveValue ?? "",
    companionField: p.companionField ?? null,
    targetKey: String(p.targetKey ?? ""),
    label: String(p.label ?? p.id),
    effect: String(p.effect ?? ""),
    source: p.source ?? "unknown",
    sourceLabel: String(p.sourceLabel ?? p.source ?? ""),
    sources: Array.isArray(p.sources) ? [...p.sources] : [],
    value: p.value,
    active: p.active !== false,
    unknown: p.unknown === true || p.source === "unknown",
    blocksOneClick: p.blocksOneClick === true || p.unknown === true,
    mandatory: p.mandatory === true,
    hasGCRuling: p.source === "gcRuling" || p.hasGCRuling === true,
    affectsTotal: p.affectsTotal === true,
    changed: p.changed === true,
    humanEdited: false,
    humanActive: null,
    humanConfirmed: false,
    pendingApproval: false
  });

  const measuredState = new Map();
  for (const raw of pills) {
    if (!raw || raw.concealed) continue;
    const item = normalizePill(raw);
    measuredState.set(item.id, { ...item });
    state.set(item.id, item);
  }

  const announce = message => {
    if (!message) return;
    live.textContent = "";
    live.textContent = message;
  };

  const syncField = item => {
    if (!item.field) return;
    const escaped = globalThis.CSS?.escape?.(item.field) ?? item.field;
    let control = form.querySelector?.(`[name="${escaped}"]`);
    const needsHidden = item.active || item.humanEdited || item.humanConfirmed;
    if (!control) {
      if (!needsHidden) return;
      control = doc.createElement("input");
      control.type = "hidden";
      control.name = item.field;
      control.dataset.sc2PillHidden = "true";
      strip.append(control);
    }
    if (control.disabled) return;
    if (control.dataset?.sc2PillHidden === "true" && !needsHidden) {
      control.remove();
      return;
    }
    const effectiveActive = item.humanEdited ? item.humanActive : item.active;
    // Record an explicit approved override for mandatory sheet conditions so roll rules do not re-apply them.
    if (item.mandatory && ["blinded", "deafened", "bound"].includes(item.field)) {
      const ovName = `override_${item.field}`;
      let ov = strip.querySelector?.(`input[name="${ovName}"]`);
      if (item.humanEdited && !effectiveActive) {
        if (!ov) {
          ov = doc.createElement("input");
          ov.type = "hidden";
          ov.name = ovName;
          strip.append(ov);
        }
        ov.value = "off";
      } else if (ov) {
        ov.remove();
      }
    }
    const effectiveValue = effectiveActive
      ? item.humanEdited && item.humanValue !== undefined
        ? item.humanValue
        : (item.fieldValue ?? item.value ?? "")
      : (item.inactiveValue ?? "");
    syncingFromPill = true;
    try {
      if (control.type === "checkbox") {
        if (control.checked !== Boolean(effectiveActive)) {
          control.checked = Boolean(effectiveActive);
          control.dispatchEvent?.(new Event("change", { bubbles: true }));
        }
      } else if (control.tagName === "SELECT" || control.tagName === "INPUT") {
        const targetVal = String(effectiveValue);
        if (control.tagName === "SELECT" && targetVal && ![...control.options].some(opt => opt.value === targetVal))
          return;
        if (String(control.value) !== targetVal) {
          control.value = targetVal;
          control.dispatchEvent?.(new Event("change", { bubbles: true }));
        }
      }
      if (item.companionField?.name) {
        const compEsc = globalThis.CSS?.escape?.(item.companionField.name) ?? item.companionField.name;
        const comp = form.querySelector?.(`[name="${compEsc}"]`);
        if (comp && !comp.disabled) {
          const compVal = effectiveActive ? String(item.companionField.value ?? "") : "";
          if (String(comp.value) !== compVal) {
            comp.value = compVal;
            comp.dispatchEvent?.(new Event("change", { bubbles: true }));
          }
        }
      }
    } finally {
      syncingFromPill = false;
    }
  };

  const orderedPills = () =>
    [...state.values()].sort((a, b) => {
      const score = p => (p.unknown ? 4 : 0) + (p.changed ? 3 : 0) + (p.affectsTotal ? 2 : 0) + (p.mandatory ? 1 : 0);
      return score(b) - score(a);
    });

  const applyRowCap = buttons => {
    list.querySelector(".sc2-pill-more")?.remove();
    if (!buttons.length) return;
    for (const btn of buttons) btn.hidden = false;
    const hiddenButtons = [];
    if (Number.isInteger(maxVisible) && maxVisible > 0) {
      let visibleCount = 0;
      for (const btn of buttons) {
        const mustShow =
          btn.dataset.affectsTotal === "true" || btn.dataset.unknown === "true" || btn.dataset.changed === "true";
        if (expanded || mustShow || visibleCount < maxVisible) {
          visibleCount += 1;
        } else {
          btn.hidden = true;
          hiddenButtons.push(btn);
        }
      }
    } else if (buttons.length > 1) {
      const firstTop = buttons[0].offsetTop;
      if (Number.isFinite(firstTop) && buttons.some(b => b.offsetTop > firstTop)) {
        for (const btn of buttons) {
          const mustShow =
            btn.dataset.affectsTotal === "true" || btn.dataset.unknown === "true" || btn.dataset.changed === "true";
          if (!expanded && !mustShow && btn.offsetTop > firstTop) {
            btn.hidden = true;
            hiddenButtons.push(btn);
          }
        }
      }
    }
    if (hiddenButtons.length || expanded) {
      const more = doc.createElement("button");
      more.type = "button";
      more.className = "sc2-pill-more";
      more.setAttribute("aria-expanded", expanded ? "true" : "false");
      more.textContent = expanded ? loc`Show fewer` : loc`+${hiddenButtons.length} more`;
      more.addEventListener("click", () => {
        expanded = !expanded;
        render();
      });
      list.append(more);
    }
  };

  const render = () => {
    const activeEl = doc.activeElement;
    const focusedPillId = activeEl?.dataset?.pillId ?? null;
    const focusedMore = activeEl?.classList?.contains?.("sc2-pill-more") === true;
    list.replaceChildren();
    const items = orderedPills();
    strip.hidden = items.length === 0;
    const buttons = [];
    let anyEditedOrChanged = false;
    for (const item of items) {
      if (item.humanEdited || item.changed) anyEditedOrChanged = true;
      const effectiveActive = item.humanEdited ? item.humanActive : item.active;
      const effectiveUnknown = item.unknown && !item.humanConfirmed;
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "sc2-modifier-pill";
      btn.dataset.pillId = item.id;
      btn.dataset.source = item.humanEdited ? "human" : item.source;
      btn.dataset.affectsTotal = String(item.affectsTotal);
      if (effectiveUnknown) btn.dataset.unknown = "true";
      if (item.changed) btn.dataset.changed = "true";
      if (item.mandatory) btn.dataset.mandatory = "true";
      if (item.pendingApproval) btn.dataset.pendingApproval = "true";
      btn.setAttribute("aria-pressed", effectiveUnknown ? "mixed" : effectiveActive ? "true" : "false");
      btn.setAttribute(
        "aria-label",
        pillAccessibleName({
          ...item,
          unknown: effectiveUnknown,
          sourceLabel: item.humanEdited ? loc`Edited` : item.sourceLabel
        })
      );
      const text = doc.createElement("span");
      text.className = "sc2-pill-label";
      text.textContent = item.effect && !effectiveUnknown ? `${item.label} (${item.effect})` : item.label;
      btn.append(text);
      if (item.changed) {
        const badge = doc.createElement("span");
        badge.className = "sc2-pill-changed";
        badge.textContent = loc`Changed`;
        btn.append(badge);
      }
      btn.addEventListener("click", () => {
        if (effectiveUnknown) {
          item.humanConfirmed = true;
          item.humanEdited = true;
          item.humanActive = true;
          item.blocksOneClick = false;
          syncField(item);
          render();
          onChange?.({ pill: item, state: getState() });
          return;
        }
        const nextActive = !effectiveActive;
        const result = resolveModifierPrecedence(
          [
            {
              source: item.source,
              active: item.active,
              value: item.value,
              label: item.label,
              mandatory: item.mandatory
            },
            { source: "human", active: nextActive, value: nextActive ? item.value : "", label: item.label }
          ],
          { isGM, mandatory: item.mandatory, hasGCRuling: item.hasGCRuling }
        );
        if (result.blockedByGCApproval) {
          item.pendingApproval = true;
          item.pendingRequestedActive = nextActive;
          item.pendingGeneration = approvalGen;
          render();
          const reason = loc`GC approval requested to override ${item.label}.`;
          announce(reason);
          onRequestGCApproval?.({ pill: { ...item }, reason, requestedActive: nextActive, generation: approvalGen });
          return;
        }
        item.humanEdited = true;
        item.humanActive = nextActive;
        item.pendingApproval = false;
        syncField(item);
        render();
        onChange?.({ pill: item, state: getState() });
      });
      list.append(btn);
      buttons.push(btn);
    }
    resetBtn.hidden = !anyEditedOrChanged;
    applyRowCap(buttons);
    if (focusedPillId) {
      const nextBtn = list.querySelector?.(
        `button[data-pill-id="${globalThis.CSS?.escape?.(focusedPillId) ?? focusedPillId}"]`
      );
      if (nextBtn && !nextBtn.hidden) nextBtn.focus?.();
    } else if (focusedMore) {
      list.querySelector?.("button.sc2-pill-more")?.focus?.();
    }
  };

  const getState = () =>
    [...state.values()].map(item => ({
      ...item,
      effectiveActive: item.humanEdited ? item.humanActive : item.active,
      effectiveUnknown: item.unknown && !item.humanConfirmed
    }));

  const resetToMeasured = () => {
    approvalGen += 1;
    for (const [id, item] of state.entries()) {
      const measured = measuredState.get(id);
      if (measured) {
        Object.assign(item, {
          ...measured,
          changed: false,
          humanEdited: false,
          humanActive: null,
          humanConfirmed: false,
          pendingApproval: false
        });
        syncField(item);
      }
    }
    render();
    announce(loc`Modifiers reset to measured values.`);
    onChange?.({ reset: true, state: getState() });
  };

  resetBtn.addEventListener("click", () => resetToMeasured());
  form.addEventListener?.("sc2:reset-to-measured", () => resetToMeasured());

  // Bidirectional sync: direct form edits update pills and enforce mandatory GC approval.
  form.addEventListener?.("change", event => {
    if (syncingFromPill) return;
    const target = event?.target;
    if (!target?.name || target.dataset?.sc2PillHidden === "true") return;
    const item = [...state.values()].find(p => p.field === target.name);
    if (!item) return;
    const nextActive = target.type === "checkbox" ? Boolean(target.checked) : Boolean(target.value);
    const nextValue = target.type === "checkbox" ? Boolean(target.checked) : String(target.value ?? "");
    const currentEffective = item.humanEdited ? item.humanActive : item.active;
    const currentValue = item.humanEdited
      ? (item.humanValue ?? item.humanActive)
      : target.type === "checkbox"
        ? Boolean(item.active)
        : String(item.fieldValue ?? item.value ?? "");
    if (nextActive === currentEffective && nextValue === currentValue) return;
    const res = resolveModifierPrecedence(
      [
        { source: item.source, active: item.active, value: item.value, label: item.label, mandatory: item.mandatory },
        { source: "human", active: nextActive, value: nextValue, label: item.label }
      ],
      { isGM, mandatory: item.mandatory, hasGCRuling: item.hasGCRuling }
    );
    if (res.blockedByGCApproval) {
      syncField(item);
      item.pendingApproval = true;
      item.pendingRequestedActive = nextActive;
      item.pendingGeneration = approvalGen;
      render();
      const reason = loc`GC approval requested to override ${item.label}.`;
      announce(reason);
      onRequestGCApproval?.({ pill: { ...item }, reason, requestedActive: nextActive, generation: approvalGen });
      return;
    }
    item.humanEdited = true;
    item.humanActive = nextActive;
    item.humanValue = nextValue;
    item.pendingApproval = false;
    render();
    onChange?.({ pill: item, state: getState() });
  });

  // Initial sync so bound form controls match initial derived pills on mount.
  for (const item of state.values()) syncField(item);

  /** Update live sources while open: mark Changed, preserve human edits, announce once. */
  const updateLiveSources = (nextPills = []) => {
    const incoming = new Map();
    for (const raw of nextPills) {
      if (!raw || raw.concealed) continue;
      const item = normalizePill(raw);
      incoming.set(item.id, item);
    }
    const changedLabels = [];
    for (const [id, next] of incoming.entries()) {
      const prevMeasured = measuredState.get(id);
      const current = state.get(id);
      const differed =
        !prevMeasured ||
        prevMeasured.active !== next.active ||
        prevMeasured.value !== next.value ||
        prevMeasured.fieldValue !== next.fieldValue ||
        prevMeasured.targetKey !== next.targetKey ||
        prevMeasured.unknown !== next.unknown ||
        prevMeasured.source !== next.source;
      measuredState.set(id, { ...next });
      if (!current) {
        const added = { ...next, changed: true };
        state.set(id, added);
        syncField(added);
        changedLabels.push(next.label);
      } else if (differed) {
        current.changed = true;
        current.field = next.field;
        current.fieldValue = next.fieldValue;
        current.inactiveValue = next.inactiveValue;
        current.companionField = next.companionField;
        current.targetKey = next.targetKey;
        current.source = next.source;
        current.sourceLabel = next.sourceLabel;
        current.label = next.label;
        current.effect = next.effect;
        current.value = next.value;
        current.active = next.active;
        current.unknown = next.unknown;
        current.blocksOneClick = next.blocksOneClick;
        // A changed unknown measurement requires fresh confirmation rather than reusing a prior confirmation.
        if (next.unknown) {
          current.humanConfirmed = false;
          current.humanEdited = false;
          current.humanActive = null;
          current.humanValue = undefined;
        }
        // Preserve human edits! Only sync the form field if the user has not edited this pill.
        if (!current.humanEdited) syncField(current);
        changedLabels.push(next.label);
      }
    }
    for (const [id, current] of state.entries()) {
      if (!incoming.has(id) && measuredState.get(id)?.active !== false) {
        const removed = { ...current, active: false, unknown: false, blocksOneClick: false };
        measuredState.set(id, removed);
        current.active = false;
        current.unknown = false;
        current.blocksOneClick = false;
        current.pendingApproval = false;
        current.changed = true;
        if (!current.humanEdited) syncField(current);
        changedLabels.push(current.label);
      }
    }
    if (changedLabels.length) {
      approvalGen += 1;
      render();
      announce(loc`Live modifiers changed: ${changedLabels.join(", ")}.`);
    }
    return changedLabels;
  };

  render();

  return {
    element: strip,
    getState,
    updateLiveSources,
    resetToMeasured,
    blocksOneClick: () => [...state.values()].some(p => p.active && p.unknown && !p.humanConfirmed),
    approveOverride: (pillId, { requestedActive, generation } = {}) => {
      const item = state.get(pillId);
      if (!item || !item.pendingApproval) return false;
      if (generation !== undefined && generation !== approvalGen) return false;
      const targetActive =
        typeof requestedActive === "boolean"
          ? requestedActive
          : typeof item.pendingRequestedActive === "boolean"
            ? item.pendingRequestedActive
            : !item.active;
      item.humanEdited = true;
      item.humanActive = targetActive;
      item.pendingApproval = false;
      syncField(item);
      render();
      onChange?.({ pill: item, state: getState() });
      return true;
    },
    rejectOverride: (pillId, { generation, reason = "" } = {}) => {
      const item = state.get(pillId);
      if (!item || !item.pendingApproval) return false;
      if (generation !== undefined && generation !== approvalGen) return false;
      item.pendingApproval = false;
      render();
      announce(reason || loc`Override for ${item.label} was not approved.`);
      return true;
    }
  };
}
