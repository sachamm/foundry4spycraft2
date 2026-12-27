import { rollPipeline } from "./roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
/** Ambient light, pp.350–351, Table 5.14. Blank means circumstances were not supplied. */
export const AMBIENT_LIGHT = {
  none: {
    get label() {
      return loc`None (pitch black)`;
    },
    visual: null,
    skill: -8,
    defense: 8
  },
  faint: {
    get label() {
      return loc`Faint (moonlit night)`;
    },
    visual: -60,
    skill: -4,
    defense: 4
  },
  dim: {
    get label() {
      return loc`Dim (dawn/dusk)`;
    },
    visual: -30,
    skill: -2,
    defense: 2
  },
  moderate: {
    get label() {
      return loc`Moderate (day)`;
    },
    visual: 0,
    skill: 0,
    defense: 0
  },
  bright: {
    get label() {
      return loc`Bright (floodlights)`;
    },
    visual: 30,
    skill: 1,
    defense: -2
  }
};
export function lowLightVisionSources(system) {
  const sources = (system.classOptionSelections ?? [])
    .filter(s => s.name === "Low-Light Vision" && ["scout", "sniper"].includes(s.classId))
    .map(s => (s.classId === "scout" ? "Scout Huntsman" : "Sniper Perfect Killer"));
  if ((system.originEffects ?? []).some(s => s.name?.toLowerCase() === "low-light vision"))
    sources.push(loc`Test Subject low-light vision`);
  return [...new Set(sources)];
}
export function ambientLightPlan(system, { ambientLight = "", visionCheck = false } = {}) {
  if (!ambientLight) return { specified: false, skillModifier: 0, targetDefenseBonus: 0, notes: [] };
  const row = Object.hasOwn(AMBIENT_LIGHT, ambientLight) ? AMBIENT_LIGHT[ambientLight] : null;
  if (!row) throw new Refusal(loc`Choose a listed ambient-light condition.`);
  const sources = lowLightVisionSources(system),
    ignored = sources.length > 0 && ["faint", "dim"].includes(ambientLight);
  const nightTraining =
    (system.activeFeatNames ?? []).includes("Night Training") && !ignored && ["faint", "dim"].includes(ambientLight);
  const visualDelta = ignored ? 0 : nightTraining ? -Math.floor(Math.abs(row.visual) / 2) : row.visual;
  const blinded = visualDelta === null;
  const skillModifier = visionCheck ? (ignored ? 0 : row.skill) : 0,
    targetDefenseBonus = ignored ? 0 : row.defense;
  return {
    specified: true,
    ambientLight,
    sources,
    ignored,
    skillModifier,
    targetDefenseBonus,
    visualDelta,
    blinded,
    nightTraining,
    notes: [
      loc`Ambient light: ${row.label}.${ignored ? loc` ${sources.join(" / ")} ignores low ambient-light penalties.` : ""}${nightTraining ? loc` Night Training halves the visual-range penalty; tagged-skill and target Defense modifiers remain.` : ""}${visionCheck ? loc` Vision-tag check ${skillModifier >= 0 ? "+" : ""}${skillModifier}.` : ""}${blinded ? loc` No visual range: no check needing eyesight or eye-hand coordination without a specific exception. A Vision tag alone doesn't mean eyesight is needed.` : ""} Target Defense ${targetDefenseBonus >= 0 ? "+" : ""}${targetDefenseBonus} from this light (pp.350–351), on the target's Defense. Other senses and gear count separately.`
    ]
  };
}

export function hasOriginSense(system, name) {
  return (system.originEffects ?? []).some(s => s.name?.trim().toLowerCase() === name.toLowerCase());
}
/** p.448: only the specific named skill uses receive these conditional quality bonuses. */
export function sensorySkillEffects(
  system,
  key,
  check,
  { surprise = false, deafened = false, scentUsable = false } = {}
) {
  deafened = deafened === true || system.conditionContext?.deafened === true;
  const hearing =
    hasOriginSense(system, "Improved hearing") &&
    deafened !== true &&
    surprise === true &&
    ((key === "notice" && check.id === "awareness") || (key === "search" && check.id === "perception"));
  const scent =
    hasOriginSense(system, "Improved scent") && scentUsable === true && key === "survival" && check.id === "tracking";
  return {
    hearing,
    scent,
    deafened: deafened === true,
    bonuses: hearing || scent ? [{ type: "unnamed", value: 6 }] : [],
    notes: hearing
      ? [loc`Improved hearing: +6 to this surprise Awareness/Perception check (p.448).`]
      : scent
        ? [loc`Improved scent: +6 to Tracking while relying on scent (p.448).`]
        : []
  };
}
/** Night Training p.207 removes blindness only when targeting a nearby character and hearing is available. */
export function sensoryTargetPlan(
  system,
  { blinded = false, deafened = false, targetCharacter = false, distanceFeet = null, ambientLight = "" } = {}
) {
  blinded = blinded === true || system.conditionContext?.blinded === true || system.conditionContext?.sleeping === true;
  deafened = deafened === true || system.conditionContext?.deafened === true;
  const distance = Number(distanceFeet),
    known =
      ["number", "string"].includes(typeof distanceFeet) &&
      distanceFeet !== "" &&
      Number.isFinite(distance) &&
      distance >= 0;
  const originallyBlinded = blinded === true || ambientLight === "none",
    nightTrainingException =
      originallyBlinded &&
      (system.activeFeatNames ?? []).includes("Night Training") &&
      deafened !== true &&
      targetCharacter === true &&
      known &&
      distance <= 10;
  return {
    originallyBlinded,
    deafened: deafened === true,
    nightTrainingException,
    blinded: originallyBlinded && !nightTrainingException
  };
}
export function improvedVisionRangePlan(system, penalty, options = {}) {
  const target = sensoryTargetPlan(system, options),
    // An origin's sense or an NPC's Improved Vision quality.
    applies =
      (hasOriginSense(system, "Improved vision") || (system.qualityEffects?.rangePenaltyReduction ?? 0) > 0) &&
      !target.blinded,
    reduction = applies ? Math.min(2, Math.max(0, -penalty)) : 0;
  return {
    rangePenalty: penalty + reduction,
    rangePenaltyBase: penalty,
    improvedVisionReduction: reduction,
    sensoryTarget: target
  };
}
/** Same-named non-legacy abilities do not stack across classes (p.29). */
export function keenSensesSources(system) {
  return [
    ...new Set(
      (system.classOptionSelections ?? [])
        .filter(s => ["scout", "sleuth"].includes(s.classId) && s.name === "Keen Senses")
        .map(s => s.classId)
    )
  ];
}
/** Fixed bases plus earned character range modifiers; environment and gear remain separate. */
export function baseSensoryRanges(system) {
  const wis = system.abilities?.wis?.value ?? 0,
    night = (system.activeFeatNames ?? []).includes("Night Training"),
    keenSources = keenSensesSources(system),
    keenSensesBonus = keenSources.length ? 20 : 0,
    baseVisualIncrement = wis * (hasOriginSense(system, "Improved vision") ? 20 : 10),
    baseHearingIncrement = wis * (hasOriginSense(system, "Improved hearing") ? 10 : 5),
    baseScentRange = wis * (hasOriginSense(system, "Improved scent") ? 10 : night ? 3 : 1);
  return {
    blinded: system.conditionContext?.blinded === true || system.conditionContext?.sleeping === true,
    deafened: system.conditionContext?.deafened === true,
    baseVisualIncrement,
    baseHearingIncrement,
    baseScentRange,
    visualIncrement: baseVisualIncrement + keenSensesBonus,
    hearingIncrement: baseHearingIncrement + keenSensesBonus,
    scentRange: baseScentRange + keenSensesBonus,
    keenSensesBonus,
    keenSources,
    lowLightSources: lowLightVisionSources(system),
    nightTraining: night
  };
}

/** Fog/smoke, Table 5.14 p.351; Firefighter Training p.206 changes only smoke visual range. */
export const FOG_SMOKE = {
  light: {
    get label() {
      return loc`Light`;
    },
    visual: -10,
    skill: -1,
    defense: 1
  },
  moderate: {
    get label() {
      return loc`Moderate`;
    },
    visual: -20,
    skill: -2,
    defense: 2
  },
  dense: {
    get label() {
      return loc`Dense`;
    },
    visual: -40,
    skill: -4,
    defense: 4
  }
};
export function fogSmokePlan(system, { obscurant = "", obscurantDensity = "", visionCheck = false } = {}) {
  if (!obscurant && !obscurantDensity)
    return { specified: false, skillModifier: 0, targetDefenseBonus: 0, visualDelta: 0, notes: [] };
  if (!["fog", "smoke"].includes(obscurant) || !Object.hasOwn(FOG_SMOKE, obscurantDensity))
    throw new Refusal(loc`Choose fog or smoke and its listed density together.`);
  const row = FOG_SMOKE[obscurantDensity],
    firefighter = obscurant === "smoke" && system.activeFeatNames?.includes("Firefighter Training") === true,
    visualDelta = firefighter ? -Math.floor(Math.abs(row.visual) / 2) : row.visual,
    skillModifier = visionCheck ? row.skill : 0;
  return {
    specified: true,
    obscurant,
    obscurantDensity,
    firefighter,
    visualDelta,
    skillModifier,
    targetDefenseBonus: row.defense,
    notes: [
      loc`${row.label} ${obscurant}: visual increment ${visualDelta} ft.${firefighter ? loc` (Firefighter Training halves the smoke range penalty)` : ""}${visionCheck ? loc`; Vision-tag skill ${skillModifier}` : ""}; target Defense +${row.defense}, applied to the target separately from the attack.` +
        " " +
        loc`Firefighter Training doesn't cut the tagged-skill or Defense modifiers (pp.206,351).`
    ]
  };
}

/** Blinded/deafened: p.340 caps and Table 5.14 p.351 tagged-check penalties. */
export function sensorySkillConditionPlan(system, check, options = {}) {
  const deafened = options.deafened === true || system.conditionContext?.deafened === true;
  const blinded =
    options.blinded === true || system.conditionContext?.blinded === true || system.conditionContext?.sleeping === true;
  const target = sensoryTargetPlan(system, { ...options, blinded, deafened, ambientLight: "" });
  const vision = check.tags?.includes("Vision"),
    hearing = check.tags?.includes("Hearing"),
    language = check.tags?.includes("Language");
  const visionAffected = target.blinded && vision,
    hearingAffected = deafened && hearing,
    languageAffected = options.targetDeafened === true && language;
  const capAdjustment = (visionAffected ? -20 : 0) + (hearingAffected ? -10 : 0) + (languageAffected ? -20 : 0),
    skillModifier = (visionAffected ? -8 : 0) + (hearingAffected ? -8 : 0);
  const blockedReasons = [];
  if (target.blinded && options.requiresEyesight === true)
    blockedReasons.push(loc`Blinded: this check requires eyesight or eye-hand coordination (p.351).`);
  if (deafened && options.requiresHearing === true)
    blockedReasons.push(loc`Deafened: this check requires hearing (p.351).`);
  return {
    blinded: target.blinded,
    deafened,
    targetDeafened: options.targetDeafened === true,
    nightTrainingException: target.nightTrainingException,
    capAdjustment,
    skillModifier,
    blockedReason: blockedReasons.join(" "),
    notes: [
      ...(visionAffected ? [loc`Blinded: Vision check −8; result cap −20 (pp.340,351).`] : []),
      ...(hearingAffected ? [loc`Deafened: Hearing check −8; result cap −10 (pp.340,351).`] : []),
      ...(languageAffected ? [loc`Deafened target: Language check result cap −20 (p.340).`] : []),
      ...(target.nightTrainingException
        ? [loc`Night Training: not blinded when targeting this character within 10 ft. while able to hear.`]
        : [])
    ]
  };
}

/** Precipitation (rain/snow), Table 5.14 p.351. Same-kind overlays take max; different kinds add. */
export const PRECIPITATION = {
  lightRain: {
    get label() {
      return loc`Light rain`;
    },
    visual: -10,
    skill: -1,
    defense: 1
  },
  moderateRain: {
    get label() {
      return loc`Moderate rain`;
    },
    visual: -20,
    skill: -2,
    defense: 2
  },
  heavyRain: {
    get label() {
      return loc`Heavy rain`;
    },
    visual: -40,
    skill: -4,
    defense: 4
  },
  lightSnow: {
    get label() {
      return loc`Light snow`;
    },
    visual: -10,
    skill: -1,
    defense: 1
  },
  moderateSnow: {
    get label() {
      return loc`Moderate snow`;
    },
    visual: -20,
    skill: -2,
    defense: 2
  },
  heavySnow: {
    get label() {
      return loc`Heavy snow`;
    },
    visual: -40,
    skill: -4,
    defense: 4
  }
};

/** Storm conditions (blizzard, hurricane, sandstorm, gale), Table 5.14 p.351 — separate kind from rain/snow. */
export const STORM_CONDITIONS = {
  storm: {
    get label() {
      return loc`Storm`;
    },
    visual: -60,
    skill: -4,
    defense: 4
  }
};

/** Underwater visibility clarity and depth, Table 5.14 p.351. */
export const UNDERWATER_VISIBILITY = {
  clear: {
    get label() {
      return loc`Clear water`;
    },
    visual: -10,
    skill: -1,
    defense: 1
  },
  murky: {
    get label() {
      return loc`Murky water`;
    },
    visual: -30,
    skill: -2,
    defense: 2
  },
  deep: {
    get label() {
      return loc`Deep water`;
    },
    visual: -60,
    skill: -4,
    defense: 4
  },
  pitchDark: {
    get label() {
      return loc`Pitch-dark depth`;
    },
    visual: null,
    skill: -8,
    defense: 8
  }
};

/**
 * Blindness starts strictly below 0 ft. effective visual range, never at 0 ft. (Table 5.14, p.351, S4-OB9),
 * unless pitch-dark / explicit blindness applies.
 */
export function isVisuallyBlinded(
  baseVisualIncrement,
  totalVisualDelta,
  { explicitBlinded = false, pitchDark = false } = {}
) {
  if (explicitBlinded || pitchDark) return true;
  if (!Number.isFinite(baseVisualIncrement)) return false;
  return baseVisualIncrement + (Number(totalVisualDelta) || 0) < 0;
}

function bestRowOf(table, values) {
  const list = Array.isArray(values) ? values : values ? [values] : [];
  let best = null;
  let bestKey = "";
  for (const key of list) {
    if (!key || !Object.hasOwn(table, key)) continue;
    const row = table[key];
    if (!best || row.defense > best.defense) {
      best = row;
      bestKey = key;
    }
  }
  return best ? { key: bestKey, row: best } : null;
}

/**
 * Complete Table 5.14 sensory Defense pipeline (p.351, S4-OB9, Decision D ruling 5).
 * - Overlapping obscurants of the same kind take the highest density; different kinds (ambient light, fog/smoke,
 *   rain/snow, storm, underwater) each apply their own Table 5.14 row and add.
 * - Honors Low-Light Vision (ignores faint/dim light), Night Training (halves faint/dim visual penalty; waives
 *   blindness against a heard target within 10 ft.), and Firefighter Training (halves smoke visual penalty).
 * - Decision D ruling 5: when the attacker is Blinded, target Defense takes max(8, environmentalTotal), never their
 *   sum; Blinded also brings vulnerable and half Speed for the blinded character.
 */
export function sensoryDefensePlan(system = {}, options = {}) {
  const ranges = baseSensoryRanges(system);
  const baseVisual = Number.isFinite(options.baseVisualIncrement)
    ? options.baseVisualIncrement
    : ranges.visualIncrement;
  const breakdown = [];
  const notes = [];
  let environmentalDefenseTotal = 0;
  let totalVisualDelta = 0;
  let pitchDark = false;

  // 1. Ambient light (single row; Low-Light Vision ignores faint/dim).
  const lightKey = options.ambientLight ?? "";
  const light = lightKey ? ambientLightPlan(system, { ambientLight: lightKey }) : null;
  if (light?.specified) {
    environmentalDefenseTotal += light.targetDefenseBonus;
    if (light.visualDelta === null) pitchDark = true;
    else totalVisualDelta += light.visualDelta;
    if (light.targetDefenseBonus !== 0) {
      breakdown.push({
        kind: "ambientLight",
        key: lightKey,
        label: AMBIENT_LIGHT[lightKey].label,
        defense: light.targetDefenseBonus
      });
    }
    notes.push(...light.notes);
  }

  // 2. Fog / smoke (same-kind takes max density).
  const fogList = [];
  if (Array.isArray(options.fogSmokes)) fogList.push(...options.fogSmokes);
  else if (options.obscurant && options.obscurantDensity) {
    fogList.push({ obscurant: options.obscurant, obscurantDensity: options.obscurantDensity });
  }
  let bestFog = null;
  for (const entry of fogList) {
    if (!entry?.obscurant || !entry?.obscurantDensity) continue;
    const planned = fogSmokePlan(system, entry);
    if (!planned?.specified) continue;
    if (
      !bestFog ||
      planned.targetDefenseBonus > bestFog.targetDefenseBonus ||
      (planned.targetDefenseBonus === bestFog.targetDefenseBonus && planned.visualDelta < bestFog.visualDelta)
    )
      bestFog = planned;
  }
  if (bestFog?.specified) {
    environmentalDefenseTotal += bestFog.targetDefenseBonus;
    totalVisualDelta += bestFog.visualDelta;
    const obsLabel = bestFog.obscurant === "smoke" ? loc`smoke` : loc`fog`;
    breakdown.push({
      kind: "fogSmoke",
      key: bestFog.obscurantDensity,
      label: `${FOG_SMOKE[bestFog.obscurantDensity].label} ${obsLabel}`,
      defense: bestFog.targetDefenseBonus
    });
    notes.push(...bestFog.notes);
  }

  // 3. Precipitation (rain/snow; same-kind takes max).
  const precip = bestRowOf(PRECIPITATION, options.precipitation);
  if (precip) {
    environmentalDefenseTotal += precip.row.defense;
    totalVisualDelta += precip.row.visual;
    breakdown.push({
      kind: "precipitation",
      key: precip.key,
      label: precip.row.label,
      defense: precip.row.defense
    });
    notes.push(loc`${precip.row.label}: target Defense +${precip.row.defense} (p.351).`);
  }

  // 4. Storm (separate kind from rain/snow per Table 5.14; adds).
  const stormKey = options.storm === true ? "storm" : options.storm || "";
  const storm = bestRowOf(STORM_CONDITIONS, stormKey);
  if (storm) {
    environmentalDefenseTotal += storm.row.defense;
    totalVisualDelta += storm.row.visual;
    breakdown.push({
      kind: "storm",
      key: storm.key,
      label: storm.row.label,
      defense: storm.row.defense
    });
    notes.push(loc`${storm.row.label}: target Defense +${storm.row.defense} (p.351).`);
  }

  // 5. Underwater clarity/depth (same-kind takes max).
  const underwater = bestRowOf(UNDERWATER_VISIBILITY, options.underwater);
  if (underwater) {
    environmentalDefenseTotal += underwater.row.defense;
    if (underwater.row.visual === null) pitchDark = true;
    else totalVisualDelta += underwater.row.visual;
    breakdown.push({
      kind: "underwater",
      key: underwater.key,
      label: underwater.row.label,
      defense: underwater.row.defense
    });
    notes.push(loc`${underwater.row.label}: target Defense +${underwater.row.defense} (p.351).`);
  }

  // 6. Blinded check: evaluate range-induced blindness (< 0 ft.) BEFORE Night Training so Night Training's
  // <= 10 ft. hearing exception waives both pitch-darkness and range-induced blindness (pp.207, 351).
  const rawRangeBlinded = isVisuallyBlinded(baseVisual, totalVisualDelta, { explicitBlinded: false, pitchDark });
  const explicitTarget = sensoryTargetPlan(system, {
    blinded: options.blinded === true || rawRangeBlinded,
    deafened: options.deafened === true,
    targetCharacter: options.targetCharacter === true,
    distanceFeet: options.distanceFeet ?? null,
    ambientLight: pitchDark ? "none" : lightKey
  });
  const blinded = explicitTarget.blinded;

  // When Night Training waives pitch-dark blindness (ambientLight "none" or underwater "pitchDark"), strip the
  // pitch-dark +8 Defense contribution so the waived darkness does not still inflate targetDefenseBonus.
  if (explicitTarget.nightTrainingException && pitchDark) {
    for (let i = breakdown.length - 1; i >= 0; i--) {
      if (
        (breakdown[i].kind === "ambientLight" && breakdown[i].key === "none") ||
        (breakdown[i].kind === "underwater" && breakdown[i].key === "pitchDark")
      ) {
        environmentalDefenseTotal -= breakdown[i].defense;
        breakdown.splice(i, 1);
      }
    }
    environmentalDefenseTotal = Math.max(0, environmentalDefenseTotal);
  }

  // Decision D ruling 5: when Blinded, target Defense takes max(8, environmentalTotal), never their sum.
  const targetDefenseBonus = blinded ? Math.max(8, environmentalDefenseTotal) : environmentalDefenseTotal;
  if (blinded) {
    if (environmentalDefenseTotal < 8) {
      breakdown.push({
        kind: "blinded",
        key: "blinded",
        label: loc`Blinded (greater of +8 or environment)`,
        defense: 8
      });
    }
    if (environmentalDefenseTotal > 0 && targetDefenseBonus === 8) {
      notes.push(
        loc`Blinded: target Defense takes the greater of +8 or environmental modifiers; attacker is vulnerable and moves at half Speed (pp.340, 351).`
      );
    } else if (environmentalDefenseTotal > 0) {
      notes.push(loc`Blinded: attacker is vulnerable and moves at half Speed (pp.340, 351).`);
    } else {
      notes.push(loc`Blinded: target Defense +8; attacker is vulnerable and moves at half Speed (pp.340, 351).`);
    }
  }

  return {
    specified: breakdown.length > 0 || blinded,
    blinded,
    attackerVulnerable: blinded,
    attackerHalfSpeed: blinded,
    nightTrainingException: explicitTarget.nightTrainingException,
    baseVisualIncrement: baseVisual,
    visualDelta: pitchDark ? null : totalVisualDelta,
    effectiveVisualIncrement: pitchDark ? null : baseVisual + totalVisualDelta,
    environmentalDefenseTotal,
    targetDefenseBonus,
    breakdown,
    notes
  };
}

/** Blinded character's targets gain +8 Defense, Table 5.14; separate from attack bonuses. */
export function sensoryAttackConditionPlan(system, options = {}) {
  const target = sensoryTargetPlan(system, { ...options, ambientLight: "" });
  return {
    ...target,
    targetDefenseBonus: target.blinded ? 8 : 0,
    notes: target.blinded
      ? [loc`Blinded: target Defense +8 (pp.340,351); resolve target Defense separately from this attack bonus.`]
      : target.nightTrainingException
        ? [loc`Night Training: not blinded when targeting this character within 10 ft. while able to hear.`]
        : []
  };
}

// Recorded on the posted check as the roll was given them.
rollPipeline.register({
  id: "sensesRecord",
  order: 9740,
  record: ["ambientLight", "fogSmoke", "precipitation", "storm", "underwater", "senses", "sensoryConditions"]
});
