import { criticalInjuryCostShift } from "./campaign-rules.mjs";
/**
 * Ready-made critical effects for attack checks (pp.329–330).
 *
 * A critical miss (Table 5.4) is bought by the attacker's opponent with 1–4 action dice. Each effect needs the
 * attack's final error range to reach a minimum width, and only one effect applies per error. The labels are our own
 * short summaries; the GC still confirms the effect in the activation dialog.
 *
 * A critical hit depends on the target: a special character with vitality left can take the damage on wounds (1 die)
 * or, when the damage beats Constitution, a Table of Ouch injury (2 dice); one at 0 vitality takes an injury for 1
 * die; a standard character, vehicle or item fails 1–4 extra Damage saves, one die each.
 *
 * This module is pure.
 */
import { countNoun, loc } from "../i18n.mjs";
import { criticalPlan } from "./criticals.mjs";
import { availableThreatBonusPools } from "./bonus-pools.mjs";
import { shakenActionDieCost } from "./shaken.mjs";
import { Refusal } from "../error-notices.mjs";

const MELEE = ["blunt", "exoticBlunt", "edged", "exoticEdged"];
const HURLED = ["hurled", "exoticHurled", "explosives"];

/** The Table 5.4 group an attack belongs to, from the proficiency it was made with. */
export function attackFamily(proficiency) {
  if (proficiency === "unarmed") return "unarmed";
  if (MELEE.includes(proficiency)) return "melee";
  if (HURLED.includes(proficiency)) return "hurled";
  return proficiency ? "firearm" : "";
}

/** Table 5.4: [action dice, minimum error range, id, label getter]. */
const MISSES = {
  unarmed: [
    [1, 1, "sprawl", () => loc`Stumbles and ends up sprawled`],
    [2, 1, "scenery1", () => loc`Thrown into nearby scenery: 1d6 subdual damage`],
    [3, 2, "dazed", () => loc`Dazed: stunned until the end of their Count next round`],
    [4, 3, "scenery2", () => loc`Slammed into scenery: 2d6 subdual damage`]
  ],
  melee: [
    [1, 1, "drop", () => loc`Weapon falls in the attacker's square (half action to pick up)`],
    [2, 1, "stuck", () => loc`Weapon lodged in scenery (full action to free)`],
    [3, 2, "broken", () => loc`Weapon breaks and cannot be used until repaired`],
    [4, 3, "destroyed", () => loc`Weapon ruined, and the blow lands on the attacker`]
  ],
  hurled: [
    [1, 1, "drop", () => loc`Non-explosive weapon falls in the attacker's square (half action to pick up)`],
    [2, 1, "wild", () => loc`Throw goes wild: the GC moves its deviation up to 6 squares`],
    [2, 2, "adjacent", () => loc`Strikes someone next to the target, chosen by the GC (may be the attacker)`],
    [3, 2, "broken", () => loc`Weapon breaks and cannot be used until repaired`],
    [4, 3, "nearby", () => loc`Strikes someone within 30 ft. of the target, chosen by the GC (may be the attacker)`],
    [4, 3, "dropExplosive", () => loc`Explosive falls in the attacker's square (half action to pick up)`]
  ],
  firearm: [
    [1, 1, "dud", () => loc`Dud or misfire: Aim and Brace lost; half action to clear`],
    [2, 1, "jam", () => loc`Jam: Aim and Brace lost; full action to clear`],
    [2, 2, "adjacent", () => loc`Strikes someone next to the target, chosen by the GC (may be the attacker)`],
    [3, 2, "broken", () => loc`Weapon breaks and cannot be used until repaired`],
    [4, 3, "nearby", () => loc`Strikes someone within 30 ft. of the target, chosen by the GC (may be the attacker)`],
    [
      4,
      3,
      "destroyed",
      () => loc`Weapon destroyed; the attacker takes 2d6 lethal and saves (Fort DC 20) or is blinded 1d4 rounds`
    ]
  ]
};

/** Every Table 5.4 row, for tests and reference. */
export const CRITICAL_MISS_TABLE = Object.fromEntries(
  Object.entries(MISSES).map(([family, rows]) => [
    family,
    rows.map(([cost, minimumError, id]) => ({ cost, minimumError, id }))
  ])
);

/**
 * The Table 5.4 effects an opponent may buy for this attack error.
 * @param {object} check  the posted attack check (weaponProficiency, error)
 * @returns {{id: string, cost: number, minimumError: number, label: string}[]}
 */
export function criticalMissChoices(check) {
  if (check?.checkKind !== "attack") return [];
  const family = attackFamily(check.weaponProficiency),
    error = Number(check.error) || 0;
  return (MISSES[family] ?? [])
    .filter(([, minimumError]) => error >= minimumError)
    .map(([cost, minimumError, id, label]) => ({
      id: `miss.${family}.${id}`,
      cost,
      minimumError,
      label: loc`${label()} (Table 5.4)`
    }));
}

/** The critical hit effects (p.329), for every kind of target; the GC picks the one that fits. */
export function criticalHitChoices(check, { injuryCostShift = criticalInjuryCostShift(), targetOnly = false } = {}) {
  if (check?.checkKind !== "attack") return [];
  // Bulletproof (+1) and Gritty (−1, minimum 0) change what a Table of Ouch injury costs (p.406).
  const ouch = base => Math.max(0, base + injuryCostShift),
    shifted = injuryCostShift
      ? loc` (campaign quality ${injuryCostShift > 0 ? "+" : "−"}${Math.abs(injuryCostShift)})`
      : "";
  const choices = [
    { id: "hit.wounds", cost: 1, label: loc`Special character with vitality left: the damage goes to wounds` },
    {
      id: "hit.ouch",
      baseCost: 2,
      cost: ouch(2),
      label: `${loc`Special character with vitality left, damage above Constitution: a Table of Ouch injury`}${shifted}`
    },
    {
      id: "hit.ouchAtZero",
      baseCost: 1,
      cost: ouch(1),
      label: `${loc`Special character at 0 vitality: also a Table of Ouch injury`}${shifted}`
    },
    ...[1, 2, 3, 4].map(n => ({
      id: `hit.saves${n}`,
      cost: n,
      label: loc`Standard character, vehicle or item: automatically fails ${n} ${countNoun(n, loc`more Damage save`, loc`more Damage saves`)}`
    }))
  ];
  if (!targetOnly) return choices;
  const fits = presetForTarget(check, choices);
  if (!fits) return choices;
  return choices.filter(choice =>
    fits.id.startsWith("hit.saves")
      ? choice.id.startsWith("hit.saves")
      : fits.id === "hit.wounds"
        ? ["hit.wounds", "hit.ouch"].includes(choice.id)
        : choice.id === fits.id
  );
}

/** The critical-hit effect that fits the attack's recorded target (p.329), or null when no target is recorded. */
export function presetForTarget(check, hits) {
  // A shot the cover took has the cover, not the person behind it, as its target: nothing is chosen for it.
  if (check.coverAwaiting?.basis?.directHits === 0) {
    const target = check.coverAwaiting.criticalTarget;
    if (target?.standard || target?.characterType === "object")
      return hits.find(choice => choice.id === "hit.saves1") ?? null;
    if (target?.characterType === "special") {
      const actor = globalThis.fromUuidSync?.(target.actorUuid ?? check.coverAwaiting.criticalActorUuid);
      if (actor?.system?.vitality)
        return (
          hits.find(
            choice => choice.id === (Number(actor.system.vitality.value) > 0 ? "hit.wounds" : "hit.ouchAtZero")
          ) ?? null
        );
    }
    return null;
  }
  if (check.attackResolution?.hitsCover && !check.attackResolution.hit) return null;
  let target;
  try {
    // The target the attack was settled against, when Resolve chose another than the one declared.
    const uuid = check.attackResolution?.targetUuid || check.attackContext?.targetActorUuid;
    target = uuid ? globalThis.fromUuidSync?.(uuid) : null;
  } catch {
    target = null;
  }
  const system = target?.system;
  if (!system) return null;
  // A vehicle or an item takes a critical as failed Damage saves, like a standard character (p.329).
  const standard =
    target.type === "vehicle" ||
    (target.type === "npc" &&
      !["special", "villain"].includes(system.npcType) &&
      !system.promoted &&
      !system.animalPartner);
  if (!standard && !["agent", "npc"].includes(target.type)) return null;
  const id = standard ? "hit.saves1" : Number(system.vitality?.value) > 0 ? "hit.wounds" : "hit.ouchAtZero";
  return hits.find(choice => choice.id === id) ?? null;
}

/** The ready-made effects for a result kind ("success" or "failure"). */
export function criticalEffectChoices(check, kind) {
  return kind === "failure" ? criticalMissChoices(check) : criticalHitChoices(check);
}

/** An invalid ordinary count still permits a free effect or eligible bonus dice. */
export function criticalFundingReason(system, check, { message, periods } = {}) {
  if (!check?.threatConfirmed || check.errorConfirmed || Number.isSafeInteger(system?.actionDice?.value ?? 0))
    return "";
  if (availableThreatBonusPools(system, message, periods).some(pool => pool.available > 0)) return "";
  const effects = [
    { baseCost: 1, preset: "" },
    ...criticalHitChoices(check, { targetOnly: true }).map(choice => ({
      baseCost: choice.baseCost ?? choice.cost,
      preset: choice.id
    }))
  ];
  if (
    effects.some(effect => {
      const plan = criticalPlan(system, check, {
        ...effect,
        effect: "Critical effect",
        effectConfirmed: true,
        beforeDamage: true,
        available: Number.MAX_SAFE_INTEGER
      });
      return !plan.blocked && shakenActionDieCost(system, { baseCost: plan.cost }).cost === 0;
    })
  )
    return "";
  return loc`Review the ordinary action-die balance and die type.`;
}

/**
 * Fill a critical activation request from a chosen ready-made effect. The effect text and base cost come from the
 * choice; a text the GC wrote is kept after it.
 */
export function applyCriticalChoice(check, input = {}) {
  if (!input.preset) return input;
  const choice = criticalEffectChoices(check, input.kind).find(c => c.id === input.preset);
  if (!choice) throw new Refusal(loc`That ready-made effect does not apply to this result.`);
  const extra = String(input.effect ?? "").trim();
  return {
    ...input,
    baseCost: choice.baseCost ?? choice.cost,
    effect: extra ? `${choice.label} — ${extra}` : choice.label
  };
}

/**
 * What the GC pays to activate an NPC's critical: the effect's table cost (1 for a skill check), less 1 for laser
 * damage (p.338, only for an NPC allowed to activate attack criticals), plus 1 against a Black Cat's Tough Luck and
 * the extra dice for a Henchman or Mastermind target (pp.447–448), never below 0. Under Bloodbath (p.406) a special
 * character's attack critical costs 1 die less. `sources` names each change, as on an agent's activation.
 */
export function npcCriticalPrice(check, baseCost = 1, { laser = false, bloodbath = false } = {}) {
  const attack = check?.checkKind === "attack";
  const sources = [];
  let adjustment = 0;
  if (attack && bloodbath) {
    adjustment--;
    sources.push(loc`Bloodbath: one-die critical hit included (p.406)`);
  }
  if (attack && laser) {
    adjustment--;
    sources.push(loc`Laser damage –1`);
  }
  if (check?.blackCat?.toughLuck === true) {
    adjustment++;
    sources.push(loc`Tough Luck (Black Cat target) +1`);
  }
  const role = check?.attackContext?.targetRole;
  if (attack && Number.isSafeInteger(role?.extraDiceToActivate) && role.extraDiceToActivate > 0) {
    adjustment += role.extraDiceToActivate;
    sources.push(loc`${role.label} target +${role.extraDiceToActivate}`);
  }
  return { cost: Math.max(0, baseCost + adjustment), baseCost, sources };
}

/** Standard single-target critical hit presets eligible for the 1-click fast path. */
export const STANDARD_CRITICAL_PRESETS = new Set(["hit.wounds", "hit.ouchAtZero", "hit.saves1"]);

/** Explicit tooltip naming the standard critical hit effect and exact die cost for 1-click activation. */
export function quickCriticalHint({
  presetId,
  cost,
  surcharge = 0,
  shakenLabel = "",
  gcDice = false,
  swapped = false
} = {}) {
  const effectLabel =
    presetId === "hit.wounds"
      ? loc`damage goes to wounds`
      : presetId === "hit.ouchAtZero"
        ? loc`Table of Ouch injury`
        : presetId === "hit.saves1"
          ? loc`1 failed Damage save`
          : "";
  if (!effectLabel) return "";
  const noun = gcDice
    ? countNoun(cost, loc`GC action die`, loc`GC action dice`)
    : countNoun(cost, loc`action die`, loc`action dice`);
  const costText = surcharge > 0 ? loc`${cost} ${noun}, ${shakenLabel} +${surcharge}` : loc`${cost} ${noun}`;
  return swapped
    ? loc`Click activates immediately: ${effectLabel} (${costText}). Shift-click to open the dialog.`
    : loc`Shift-click activates immediately: ${effectLabel} (${costText}). Click to open the dialog.`;
}
