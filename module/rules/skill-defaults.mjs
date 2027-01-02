/**
 * Canonical skill defaults, contextual dual-attribute rules, improvised checks, and pure 6-attribute skill math.
 * Shared across Play chips, check menus, Skills tab, Token HUD, Hotbar, GC requests, and the skill roll dialog.
 */
import { loc } from "../i18n.mjs";
import { ALL_ABILITIES, skillTotalForAbility } from "./skill-ability-total.mjs";
import { skillGearDefault, parseGearTags } from "./skill-gear.mjs";
import { stoneColdSkillPlan } from "./stone-cold.mjs";

export { ALL_ABILITIES, skillTotalForAbility };

/**
 * Curated usual check per skill (fixed — never drifts after a one-off roll).
 * Science picks the first owned focus discipline in catalog order ("" here signals focus-driven lookup).
 */
export const CURATED_DEFAULT_CHECK = Object.freeze({
  acrobatics: "balance",
  analysis: "examine-media",
  athletics: "climb",
  blend: "stealth",
  bluff: "deception",
  bureaucracy: "bribe",
  computers: "optimize",
  cultures: "communication",
  drive: "maneuver",
  electronics: "repair",
  falsify: "disguise",
  impress: "persuasion",
  intimidate: "coercion",
  investigation: "canvass-area",
  manipulate: "harassment",
  mechanics: "repair",
  medicine: "first-aid",
  networking: "contact",
  notice: "awareness",
  profession: "accomplishment",
  resolve: "concentration",
  science: "",
  search: "perception",
  security: "disable",
  senseMotive: "detect-lie",
  sleightOfHand: "conceal-action",
  sneak: "hide",
  streetwise: "haggle",
  survival: "tracking",
  tactics: "ambush"
});

/**
 * Contextual attribute selection rules for all 10 dual-attribute base checks (pp.117–164).
 * Never default to "pick higher bonus": each check chooses its attribute from table circumstances.
 */
export const DUAL_ATTRIBUTE_CONTEXTS = Object.freeze({
  "athletics:sports": Object.freeze({
    page: 117,
    question: () => loc`What kind of Sports check?`,
    choices: Object.freeze([
      Object.freeze({ id: "speed", ability: "str", label: () => loc`Speed-oriented` }),
      Object.freeze({ id: "endurance", ability: "con", label: () => loc`Endurance-oriented` })
    ])
  }),
  "blend:stealth": Object.freeze({
    page: 118,
    question: () => loc`How many people are in the 30-ft. square?`,
    choices: Object.freeze([
      Object.freeze({ id: "sparse", ability: "dex", label: () => loc`Fewer than 10` }),
      Object.freeze({ id: "crowd", ability: "cha", label: () => loc`10 or more` })
    ])
  }),
  "intimidate:coercion": Object.freeze({
    page: 134,
    question: () => loc`How are you coercing the target?`,
    choices: Object.freeze([
      Object.freeze({ id: "physical", ability: "str", label: () => loc`Physical threat` }),
      Object.freeze({ id: "calculated", ability: "wis", label: () => loc`Calculated or implied threat` })
    ])
  }),
  "intimidate:domination": Object.freeze({
    page: 134,
    question: () => loc`How are you dominating the target?`,
    choices: Object.freeze([
      Object.freeze({ id: "physical", ability: "str", label: () => loc`Physical intimidation` }),
      Object.freeze({ id: "psychological", ability: "wis", label: () => loc`Psychological intimidation` })
    ])
  }),
  "manipulate:harassment": Object.freeze({
    page: 138,
    question: () => loc`How are you confronting the target?`,
    choices: Object.freeze([
      Object.freeze({ id: "remote", ability: "wis", label: () => loc`Remote` }),
      Object.freeze({ id: "in-person", ability: "cha", label: () => loc`In person` })
    ])
  }),
  "manipulate:slander": Object.freeze({
    page: 138,
    question: () => loc`What approach does this Slander use?`,
    choices: Object.freeze([
      Object.freeze({ id: "deception", ability: "wis", label: () => loc`Deception` }),
      Object.freeze({ id: "anger", ability: "cha", label: () => loc`Overt anger` })
    ])
  }),
  "networking:endorsement": Object.freeze({
    page: 144,
    question: () => loc`What approach does this Endorsement use?`,
    choices: Object.freeze([
      Object.freeze({ id: "trickery", ability: "wis", label: () => loc`Trickery` }),
      Object.freeze({ id: "emotion", ability: "cha", label: () => loc`Exploiting emotions` })
    ])
  }),
  "networking:mediation": Object.freeze({
    page: 145,
    question: () => loc`What approach does this Mediation use?`,
    choices: Object.freeze([
      Object.freeze({ id: "trickery", ability: "wis", label: () => loc`Trickery` }),
      Object.freeze({ id: "conciliatory", ability: "cha", label: () => loc`Conciliatory negotiation` })
    ])
  }),
  "sneak:hide": Object.freeze({
    page: 161,
    question: () => loc`How many people are in the 30-ft. square?`,
    choices: Object.freeze([
      Object.freeze({ id: "sparse", ability: "dex", label: () => loc`Fewer than 10` }),
      Object.freeze({ id: "crowd", ability: "cha", label: () => loc`10 or more` })
    ])
  }),
  "streetwise:gambling": Object.freeze({
    page: 163,
    question: () => loc`What kind of game?`,
    choices: Object.freeze([
      Object.freeze({ id: "house", ability: "wis", label: () => loc`House game` }),
      Object.freeze({ id: "competitive", ability: "cha", label: () => loc`Competitive game` })
    ])
  })
});

/** Four checks whose printed base error depends on another check, code, or forensic mystery (pp.103–105). */
export const VARIABLE_ERROR_CHECKS = Object.freeze({
  "analysis:decipher": Object.freeze({
    page: 103,
    sourceLabel: () => loc`Code Challenge error range`
  }),
  "bureaucracy:bribe": Object.freeze({
    page: 103,
    sourceLabel: () => loc`Replaced check’s error range`
  }),
  "streetwise:bribe": Object.freeze({
    page: 105,
    sourceLabel: () => loc`Replaced check’s error range`
  }),
  "falsify:cover-up": Object.freeze({
    page: 104,
    sourceLabel: () => loc`Forensic mystery error range`
  })
});

/** Checks whose printed mode is "Active or Secret" depending on the underlying procedure. */
export const ACTIVE_OR_SECRET_CHECKS = Object.freeze({
  "science:chemistry": Object.freeze({
    question: () => loc`Which Chemistry operation?`,
    choices: Object.freeze([
      Object.freeze({ id: "active", mode: "Active", label: () => loc`Build, Modify, Optimize, or Repair (Active)` }),
      Object.freeze({ id: "secret", mode: "Secret", label: () => loc`Disable or Sabotage (Secret)` })
    ])
  }),
  "science:fabrication": Object.freeze({
    question: () => loc`Which Fabrication operation?`,
    choices: Object.freeze([
      Object.freeze({ id: "active", mode: "Active", label: () => loc`Build, Modify, Optimize, or Repair (Active)` }),
      Object.freeze({ id: "secret", mode: "Secret", label: () => loc`Disable or Sabotage (Secret)` })
    ])
  })
});

/** Whether a gear requirement is consumable or task-specific and must not be cached across scene checks. */
export function isConsumableGearRequirement(requirement) {
  const norm = String(requirement ?? "")
    .trim()
    .toLowerCase();
  return !norm || /^upgrade\b/.test(norm) || /^per\b/.test(norm);
}

/** Normalized key for scene-scoped gear requirement memory. */
export function gearRequirementKey(requirement) {
  return String(requirement ?? "")
    .trim()
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/\s+/g, " ");
}

/** Synthetic undefined/improvised check entry (Spycraft 2.0 p.87). */
export function improvisedSkillCheck(skill = null) {
  const abilities =
    Array.isArray(skill?.abilities) && skill.abilities.length ? [...skill.abilities] : [...ALL_ABILITIES];
  return {
    id: "general",
    name: loc`General / improvised check`,
    attributes: abilities,
    mode: "Active",
    tags: "",
    error: 1,
    time: loc`Varies`,
    page: 87,
    synergies: [],
    improvised: true
  };
}

/** Ordered list of focus names owned by this actor for a focus skill. */
export function ownedFocusNames(system, key) {
  const stored = system?.focusTotals?.[key] ?? system?.focuses?.[key] ?? [];
  return (Array.isArray(stored) ? stored : Object.keys(stored ?? {}))
    .map(focus => String(focus?.name ?? focus ?? "").trim())
    .filter(Boolean);
}

/** Clean base check name without trailing "Check" suffix for focus matching. */
function focusMatchName(check) {
  return String(check?.name ?? "")
    .replace(/\s+Check$/i, "")
    .trim()
    .toLowerCase();
}

/**
 * Fixed canonical usual check for a skill (never mutates after a roll).
 * Returns `null` for Science when the character owns zero Science focuses (prompting discipline choice).
 */
export function usualCheckForSkill(system, key, checks = []) {
  const list = (checks ?? []).filter(c => c && !c.improvised);
  if (!list.length) return null;
  if (key === "science") {
    const owned = ownedFocusNames(system, "science").map(n => n.toLowerCase());
    if (!owned.length) return null;
    return list.find(c => owned.includes(focusMatchName(c))) ?? null;
  }
  const curatedId = CURATED_DEFAULT_CHECK[key];
  if (curatedId) {
    const found = list.find(c => c.id === curatedId);
    if (found) return found;
  }
  return list.find(c => c.role !== "defender" && !c.operatorKind) ?? list[0];
}

/** Whether a check requires naming an opposing participant (combat maneuvers and opposed responses). */
export const needsOpponent = check => check?.role === "attacker" || check?.role === "defender";

/** Lookup helper for dual-attribute contextual rule. */
export function dualAttributeContext(skillKey, checkId) {
  return DUAL_ATTRIBUTE_CONTEXTS[`${skillKey}:${checkId}`] ?? null;
}

/** Lookup helper for variable base error check metadata. */
export function variableErrorSpec(skillKey, checkId) {
  return VARIABLE_ERROR_CHECKS[`${skillKey}:${checkId}`] ?? null;
}

/** Lookup helper for Active-or-Secret check metadata. */
export function activeOrSecretSpec(skillKey, checkId) {
  return ACTIVE_OR_SECRET_CHECKS[`${skillKey}:${checkId}`] ?? null;
}

/**
 * Unified default resolver shared by Play chips, check menus, Skills tab, Token HUD, Hotbar, GC requests, and dialog.
 * Invariant: quick-rolling with no unresolved questions produces the exact same plan as an untouched dialog + Roll.
 */
export function resolveSkillDefaults({
  system,
  items = [],
  checks = [],
  skillKey,
  explicitCheck = "",
  initialCheck = "",
  explicitAbility = "",
  explicitFocus = "",
  focusAnswered = false,
  explicitMode = "",
  explicitBaseError = null,
  explicitGearStatuses = null,
  explicitOpponent = null,
  opponentAnswered = false,
  opponentDeferred = false,
  quick = false,
  sceneGearMemory = null,
  targets = [],
  actorUuid = "",
  tokenSeenFn = null
} = {}) {
  const skill = system?.skillTotals?.[skillKey];
  if (!skill) return null;
  const quickAssumptions = [];
  const unresolved = [];

  // 1. Check selection precedence: explicit -> initialCheck (GC request / trigger) -> fixed curated usual check.
  const requestedId = explicitCheck || initialCheck || "";
  let check = requestedId
    ? (checks.find(c => c.id === requestedId) ?? null)
    : usualCheckForSkill(system, skillKey, checks);
  if (!check && !requestedId) {
    // Science with 0 owned focuses: needs discipline choice rather than silently picking Chemistry.
    return {
      check: null,
      ability: skill.ability ?? skill.abilities?.[0] ?? "int",
      focus: "",
      gear: null,
      opponent: null,
      unresolved: [{ kind: "discipline", skillKey }],
      microQuestion: null,
      quickCanRoll: false,
      openMenuInstead: true,
      quickAssumptions
    };
  }
  if (!check) return null;

  // 2. Attribute resolution (explicit wins; dual-attribute checks ask context rather than picking higher bonus).
  const dual = !check.improvised ? dualAttributeContext(skillKey, check.id) : null;
  let ability = explicitAbility || "";
  if (!ability) {
    if (dual && quick) {
      unresolved.push({
        kind: "dualAbility",
        skillKey,
        checkId: check.id,
        question: dual.question(),
        choices: dual.choices.map(choice => ({
          id: choice.id,
          ability: choice.ability,
          label: choice.label(),
          total: skillTotalForAbility(system, skillKey, choice.ability)?.total ?? null
        }))
      });
    }
    ability = check.attributes?.[0] ?? skill.ability ?? skill.abilities?.[0] ?? "int";
  }

  // 3. Focus resolution (explicit -> Science check name match -> sole owned focus suggestion -> ask if 2+ owned).
  const ownedFocuses = skill.focus ? ownedFocusNames(system, skillKey) : [];
  let focus = String(explicitFocus ?? "").trim();
  if (focusAnswered && !focus && skill.focus) {
    quickAssumptions.push(loc`Focus: none (half ranks)`);
  } else if (!focus && skill.focus) {
    const checkFocusMatch = ownedFocuses.find(f => f.toLowerCase() === focusMatchName(check));
    if (checkFocusMatch) {
      focus = checkFocusMatch;
    } else if (skillKey === "science" && !check.improvised) {
      // Science check names ARE the discipline; if unowned, do not pick an unrelated owned focus.
      focus = "";
    } else if (ownedFocuses.length === 1) {
      focus = ownedFocuses[0];
      quickAssumptions.push(loc`Focus: ${focus}`);
    } else if (ownedFocuses.length >= 2 && quick) {
      unresolved.push({
        kind: "focus",
        skillKey,
        checkId: check.id,
        question: loc`Which ${skill.name} focus applies?`,
        ownedFocuses
      });
    }
  }

  // 4. Active-or-Secret mode resolution (Chemistry / Fabrication).
  const modeSpec = activeOrSecretSpec(skillKey, check.id);
  const resolvedMode = explicitMode || (modeSpec ? "" : check.mode);
  if (modeSpec && !resolvedMode && quick) {
    unresolved.push({
      kind: "mode",
      skillKey,
      checkId: check.id,
      question: modeSpec.question(),
      choices: modeSpec.choices.map(c => ({ id: c.id, mode: c.mode, label: c.label() }))
    });
  }

  // 5. Per-requirement gear resolution (including Stone Cold waiver + requirement-scoped scene memory).
  const stoneCold = stoneColdSkillPlan(system, skillKey, check);
  const effectiveGearCheck = stoneCold?.waived ? { ...check, tags: stoneCold.tagsAfter ?? [] } : check;
  const gear = skillGearDefault(effectiveGearCheck, items, {
    system,
    sceneMemory: sceneGearMemory,
    explicitStatuses: explicitGearStatuses
  });
  if (gear.required) {
    if (gear.gearItem && gear.quickCanRoll) {
      quickAssumptions.push(loc`Used ${gear.gearItem.name}`);
    } else if (gear.fromThisScene && gear.quickCanRoll) {
      quickAssumptions.push(
        gear.gearStatus === "available"
          ? loc`Required gear available (this scene)`
          : loc`Missing required gear (this scene)`
      );
    } else if (quick && !gear.quickCanRoll) {
      // Ordered dependent handling: ask mandatory Gear Only requirements before ordinary Gear requirements.
      const pending = [...(gear.requirementsDetail ?? [])].filter(
        req => req.status === "unknown" || req.status === "nonPortable"
      );
      pending.sort((a, b) => Number(b.only) - Number(a.only));
      if (pending.length) {
        const first = pending[0];
        unresolved.push({
          kind: first.status === "nonPortable" ? "gearLocation" : "gear",
          dependentFirst: pending.length > 1 && first.only,
          skillKey,
          checkId: check.id,
          requirement: first.requirement,
          requirementKey: gearRequirementKey(first.requirement),
          only: first.only,
          consumable: isConsumableGearRequirement(first.requirement),
          itemId: first.itemId ?? "",
          itemName: first.itemName ?? "",
          kitLocation: first.kitLocation ?? "",
          remainingCount: pending.length - 1
        });
      }
    }
  }

  // 6. Variable base error resolution (Decipher, Bribe, Cover Up).
  const varError = variableErrorSpec(skillKey, check.id);
  const hasExplicitBaseError =
    explicitBaseError !== null &&
    explicitBaseError !== undefined &&
    explicitBaseError !== "" &&
    (explicitBaseError === "pending" || Number.isFinite(Number(explicitBaseError)));
  if (varError && !hasExplicitBaseError && quick) {
    unresolved.push({
      kind: "variableError",
      skillKey,
      checkId: check.id,
      page: varError.page,
      question: loc`Set base error range for ${check.name}`,
      sourceLabel: varError.sourceLabel()
    });
  }

  // 7. Opposed maneuver opponent auto-bind from a single visible target (Style Guide Principle 5).
  let opponent = null;
  if (needsOpponent(check) && quick) {
    const isVisibleTarget = t => {
      if (!t?.actor || (actorUuid && t.actor.uuid === actorUuid)) return false;
      if (typeof tokenSeenFn === "function") return tokenSeenFn(t) === true;
      if (t.document?.hidden === true || t.hidden === true || t.visible === false) return false;
      return true;
    };
    const visibleTargets = [...(targets ?? [])].filter(isVisibleTarget);
    if (explicitOpponent && (explicitOpponent.uuid || explicitOpponent.name)) {
      const matchingLive = explicitOpponent.uuid
        ? [...(targets ?? [])].find(t => t?.actor?.uuid === explicitOpponent.uuid)
        : null;
      if (matchingLive && !isVisibleTarget(matchingLive)) {
        unresolved.push({
          kind: "opponent",
          skillKey,
          checkId: check.id,
          question: loc`Who is the opponent for ${check.name}?`,
          targets: visibleTargets.map(t => ({
            uuid: t.actor.uuid,
            name: t.document?.name ?? t.name ?? t.actor.name ?? ""
          }))
        });
      } else {
        opponent = {
          uuid: explicitOpponent.uuid || "",
          name: explicitOpponent.name || ""
        };
        if (opponent.name) quickAssumptions.push(loc`Opponent: ${opponent.name}`);
      }
    } else if (opponentDeferred || opponentAnswered) {
      quickAssumptions.push(loc`Opponent pending`);
    } else if (visibleTargets.length === 1) {
      const target = visibleTargets[0];
      opponent = {
        uuid: target.actor.uuid,
        name: target.document?.name ?? target.name ?? target.actor.name ?? ""
      };
      if (opponent.name) quickAssumptions.push(loc`Targeted ${opponent.name}`);
    } else {
      unresolved.push({
        kind: "opponent",
        skillKey,
        checkId: check.id,
        question: loc`Who is the opponent for ${check.name}?`,
        targets: visibleTargets.map(t => ({
          uuid: t.actor.uuid,
          name: t.document?.name ?? t.name ?? t.actor.name ?? ""
        }))
      });
    }
  }

  const microQuestion =
    unresolved.length === 1
      ? unresolved[0]
      : unresolved.length > 1 && unresolved[0]?.dependentFirst
        ? unresolved[0]
        : null;

  return {
    check,
    ability,
    focus,
    resolvedMode,
    gear,
    opponent,
    unresolved,
    microQuestion,
    quickCanRoll: unresolved.length === 0,
    openMenuInstead: false,
    quickAssumptions,
    hasGearTag: parseGearTags(effectiveGearCheck).length > 0
  };
}
