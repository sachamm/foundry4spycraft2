/**
 * An attack settled against its target, and its damage taken by that target (pp.328–333).
 *
 * Pure rules: what a result does against a Defense, what a weapon's printed damage says about its kind and
 * armor-piercing value, and what a hit does to a special character's vitality and wounds. The Foundry side is in
 * module/apps/damage-application.mjs.
 */
import { campaignRules } from "./campaign-rules.mjs";

import { autofireHits, burstHits } from "./combat-actions.mjs";
import { accumulatedDamagePlan } from "./accumulated-damage.mjs";
import { loc } from "../i18n.mjs";
import { characterName } from "./token-numbers.mjs";
import { canUserSeeTarget, targetNameVisibleToAllPlayers } from "./target-visibility.mjs";
import { specialistDRIncrement } from "./weapon-specialist.mjs";
import { armorTrainingDRForAttack } from "./armor-training.mjs";
import { injuryThresholds } from "./gc/campaign.mjs";
import { campaignStressDamage, campaignStressPolicy } from "./campaign-combat.mjs";
import { DAMAGE_TYPES } from "./damage-types.mjs";
import { damageResistancePlan, subdualTypeSource } from "./resistances.mjs";
import { Refusal } from "../error-notices.mjs";

const whole = value => Number.isSafeInteger(value) && value >= 0;
const int = value => Math.trunc(Number(value) || 0);

/** Shared by damage cards, the target's response and the Console, including after reload. */
export const applyDamageLabel = (amount, target, { request = false } = {}) =>
  request
    ? loc`Ask GC: apply to ${target} (${amount} before defenses)`
    : loc`Apply to ${target} (${amount} before defenses)`;

/** The target's checked total already includes its exact cover bonus. */
export function checkedDefenseInput(check, targetUuid = check?.attackContext?.targetActorUuid) {
  const reported = check?.incomingDefense;
  if (!targetUuid || reported?.targetUuid !== targetUuid || !whole(reported.total)) return null;
  const grade = reported.cover ?? 0;
  const bonus = reported.coverBonus ?? grade * 2;
  if (reported.sensoryDefenseBonus != null && !Number.isSafeInteger(reported.sensoryDefenseBonus)) return null;
  const sensoryBonus = Number.isSafeInteger(reported.sensoryDefenseBonus) ? reported.sensoryDefenseBonus : 0;
  if (
    !whole(grade) ||
    grade > 4 ||
    !whole(bonus) ||
    bonus > grade * 2 ||
    reported.total < bonus ||
    reported.total - bonus - sensoryBonus < 0
  )
    return null;
  return {
    targetUuid,
    defense: reported.total - bonus - sensoryBonus,
    cover: grade,
    coverBonus: bonus,
    ...(Number.isSafeInteger(reported.sensoryDefenseBonus) ? { sensoryDefense: sensoryBonus } : {}),
    ...(Array.isArray(reported.includedModifierIds) ? { includedModifierIds: [...reported.includedModifierIds] } : {})
  };
}

/**
 * An attack result against a Defense: equal or higher hits. A natural 20 does not hit by itself and a natural 1
 * does not miss by itself (pp.329–330).
 * @param {object} facts { total, defense, fireAction: the attack's declared fire action or null, feats }
 * @returns {{hit: boolean, margin: number, hits: number}} hits counts the shots of a Burst or Autofire that land
 */
export function attackOutcome({ total, defense, fireAction = null, feats = [] } = {}) {
  if (!Number.isFinite(total)) throw new Refusal(loc`This attack has no result to compare.`);
  if (!Number.isSafeInteger(defense) || defense < 0) throw new Refusal(loc`Enter the target's Defense, 0 or more.`);
  const margin = total - defense,
    hit = margin >= 0 || total >= 75;
  let hits = hit ? 1 : 0;
  if (hit && fireAction?.action === "burst") hits = Math.max(1, burstHits(total, defense));
  else if (hit && fireAction?.action === "twoShotBurst") hits = Math.max(1, burstHits(total, defense, 2));
  else if (hit && fireAction?.action === "autofire")
    hits = Math.max(
      Number.isSafeInteger(fireAction.volleys) && fireAction.volleys > 0 ? 1 : 0,
      autofireHits(total, defense, fireAction.volleys, {
        perPoints: feats.includes("Autofire Supremacy") ? 3 : 4
      })
    );
  return { hit, margin, hits };
}

/**
 * What a printed damage entry and quality list say about a hit, as starting values for the GC to correct.
 * @returns {{kind: "lethal"|"subdual", type: string, armorPiercing: number, blast: boolean}}
 */
export function damageProfile(damageText = "", qualities = "") {
  const text = String(damageText ?? ""),
    tags = String(qualities ?? "");
  const type = /\b(?:flash\s*(?:&|and)\s*bang|bang\s*(?:&|and)\s*flash)\b/i.test(text)
    ? "flashBang"
    : [...Object.keys(DAMAGE_TYPES), "fire"].find(word => new RegExp(`\\b${word}\\b`, "i").test(text));
  const piercing = text.match(/AP\s*\(?\s*(\d+)/i) ?? tags.match(/\bAP\s*\(?\s*(\d+)/);
  return {
    kind:
      DAMAGE_TYPES[type]?.damage === "subdual" || /\bsub(dual)?\b/i.test(text)
        ? "subdual"
        : /\bstress\b/i.test(text)
          ? "stress"
          : "lethal",
    type: type ?? "",
    armorPiercing: Math.max(DAMAGE_TYPES[type]?.minimumArmorPiercing ?? 0, piercing ? Number(piercing[1]) : 0),
    blast: /\bBLS\b/.test(tags)
  };
}

/**
 * An attack already settled as a miss against a Defense kept from players. The miss has described the outcome, which
 * ends boosting (p.61); a later boost would only show the player where the hidden Defense lies.
 */
export function hiddenMissSettled(check) {
  const r = check?.attackResolution;
  return check?.checkKind === "attack" && !!r?.defenseHidden && r.hit === false;
}

/** Why a player can no longer boost a hidden-Defense miss. */
export const hiddenMissBoostReason = () =>
  loc`The miss is settled against a hidden Defense, so boosting has ended (p.61).`;

/** The note an attack card carries once it has been settled against a Defense. */
export function attackResolutionNote(check, options = {}) {
  const text = settledNote(check, options),
    by = byHandText(check);
  return text && by ? `${text} ${by}` : text;
}
/** Who set the Defense or the cover by hand when a player settled the attack, or "". */
export function byHandText(check) {
  const by = check?.attackResolution?.byHand;
  if (!by) return "";
  const what = by.defense && by.cover ? loc`the Defense and the cover` : by.defense ? loc`the Defense` : loc`the cover`;
  const detail = [
    by.defense && Number.isSafeInteger(by.defenseValue) && !check.attackResolution.defenseHidden
      ? loc`Defense ${by.defenseValue}.`
      : "",
    by.cover && by.coverLabel
      ? loc`Cover chosen: ${by.coverLabel}; map showed ${by.mapCoverLabel || loc`Not measured`}.`
      : ""
  ]
    .filter(Boolean)
    .join(" ");
  return [loc`${by.userName} set ${what} by hand.`, detail].filter(Boolean).join(" ");
}
function resolutionTargetName(check, { forViewer = false, user = globalThis.game?.user } = {}) {
  const r = check?.attackResolution;
  if (!r) return "";
  const uuid = r.targetUuid || "";
  const tokenUuid = r.targetTokenUuid || check?.attackContext?.target?.tokenUuid || "";
  if (uuid) {
    let actor;
    try {
      actor = globalThis.fromUuidSync?.(uuid) ?? null;
    } catch {
      actor = null;
    }
    if (forViewer) {
      if (actor) return canUserSeeTarget(actor, { user, tokenUuid }) ? characterName(actor) || r.targetName || "" : "";
      return user?.isGM ? r.targetName || "" : "";
    }
    if (actor) return targetNameVisibleToAllPlayers(actor, { tokenUuid }) ? r.targetName || characterName(actor) : "";
    return r.targetName || "";
  }
  return r.targetName || "";
}
function settledNote(check, options = {}) {
  const r = check?.attackResolution;
  if (!r) return "";
  const targetName = resolutionTargetName(check, options);
  if (r.defenseHidden) {
    const who = targetName || loc`the target`;
    // The cover took it: said in words, with the Defense and the margin still unseen.
    if (!r.hit && r.coverStopped) return loc`Against ${who}: the cover stopped the shot (the GC's ruling).`;
    if (!r.hit && r.hitsCover) return loc`Against ${who}: the shot hits the cover.`;
    if (!r.hit) return loc`Against ${who}: a miss.`;
    return r.hits > 1 ? loc`Against ${who}: a hit; ${r.hits} shots hit.` : loc`Against ${who}: a hit.`;
  }
  const base = targetName ? loc`${targetName}'s Defense ${r.defense}` : loc`Defense ${r.defense}`;
  const against = r.cover
    ? r.cover.measured
      ? loc`${base} (with ${String(r.cover.label ?? "").toLowerCase()} cover from the map, +${r.cover.bonus})`
      : loc`${base} (with ${r.cover.label} cover, +${r.cover.bonus})`
    : base;
  const note = r.specialistDodge ? " " + loc`Foibles adds 1 dodge to this Defense (p.49).` : "";
  if (r.hit && check.effectiveTotal >= 75 && r.margin < 0)
    return loc`Against ${against}: Triumph; the attack still hits despite the higher Defense.` + note;
  if (!r.hit && r.coverStopped) return loc`Against ${against}: the cover stopped the shot (the GC's ruling).` + note;
  if (!r.hit && r.hitsCover)
    return (
      (r.margin < 0
        ? loc`Against ${against}: short by ${-r.margin} with the cover counted, so the cover takes the shot.`
        : loc`Against ${against}: the shot hits the cover first.`) + note
    );
  if (!r.hit) return loc`Against ${against}: a miss by ${-r.margin}.` + note;
  return (
    (r.hits > 1
      ? loc`Against ${against}: a hit by ${r.margin}; ${r.hits} shots hit.`
      : loc`Against ${against}: a hit by ${r.margin}.`) + note
  );
}

/** Damage after damage reduction, which armor-piercing lowers first (p.332). */
export function reducedDamage({ damage, dr = 0, armorPiercing = 0, armorPiercingAll = false } = {}) {
  if (!whole(damage)) throw new Refusal(loc`Enter the damage as a whole number, 0 or more.`);
  if (!whole(dr) || !whole(armorPiercing))
    throw new Refusal(loc`Enter damage reduction and armor-piercing as whole numbers.`);
  const effectiveDR = armorPiercingAll ? 0 : Math.max(0, dr - armorPiercing),
    net = Math.max(0, damage - effectiveDR);
  return { damage, dr: effectiveDR, net, stopped: damage > 0 && net === 0 };
}

/** The ready-made critical effects that buy a Table of Ouch injury instead of wounds (p.329). */
const OUCH_PRESETS = new Set(["hit.ouch", "hit.ouchAtZero"]);

/**
 * What an activated critical hit sets when one of its damage cards is applied.
 * - Its size is the effect bought (its base cost), not the dice paid: discounts and a Shaken surcharge change the price,
 *   not the effect. A standard NPC fails that many more Damage saves (pp.329, 332).
 * - A Table of Ouch effect replaces the wounds effect, so the damage is applied normally and the injury is rolled.
 * - Only the first shot of a Burst or Autofire is critical (pp.354-355); once one card has applied it as a critical
 *   hit, the attack's other cards default to normal hits.
 * @param {object|null} attack       the attack card's flags.spycraft2
 * @param {string} [damageMessageId] the damage card being applied
 * @returns {{critical: boolean, criticalDice: number, ouch: boolean, laterShot: boolean}}
 */
export function criticalDamageDefaults(attack, damageMessageId = "", { hitIndex = null, targetUuid = null } = {}) {
  const none = { critical: false, criticalDice: 0, ouch: false, laterShot: false };
  if (attack?.criticalSuccess !== true) return none;
  if (attack.attackContext?.strafeChain && (!hitIndex || attack.strafeResult?.criticalHit !== hitIndex))
    return { ...none, laterShot: true };
  const scope = attack.coverCriticalScope ?? attack.criticalActivation?.scope;
  if (scope?.kind === "cover" && (!targetUuid || targetUuid !== scope.actorUuid)) return none;
  const activation = attack.criticalActivation ?? {},
    dice = Math.max(1, Math.trunc(Number(activation.baseCost ?? activation.cost) || 1)),
    taken = attack.criticalShotApplied?.damageMessageId;
  if (
    !attack.attackContext?.strafeChain &&
    (Number(attack.attackResolution?.hits) || 1) > 1 &&
    (Number.isSafeInteger(hitIndex) ? hitIndex > 1 : taken && taken !== damageMessageId)
  )
    return { ...none, laterShot: true };
  if (OUCH_PRESETS.has(activation.preset)) return { ...none, ouch: true };
  return { critical: true, criticalDice: dice, ouch: false, laterShot: false };
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", "#039": "'", nbsp: " " };
/**
 * A damage report's lines as plain text, at most 12 lines of 400 characters, for keeping on the damage card itself.
 * Tags are dropped and entities read back, so the card can show them as text and nothing in them is run as markup.
 */
export function reportText(lines) {
  return (Array.isArray(lines) ? lines : [])
    .filter(line => typeof line === "string")
    .map(line =>
      line
        .replace(/<[^>]*>/g, "")
        .replace(/&(amp|lt|gt|quot|#0?39|nbsp);/g, (_, key) => ENTITIES[key])
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 400)
    )
    .filter(Boolean)
    .slice(0, 12);
}

/** Whether a damage record's report is fit to show: plain strings within the limits reportText keeps to. */
export const validReport = report =>
  report === undefined ||
  (Array.isArray(report) &&
    report.length <= 12 &&
    report.every(line => typeof line === "string" && line.length <= 400));

/**
 * Every "damage applied" record on a damage card. Records used to be one array, rewritten whole on each apply, so two
 * close applies could drop one; new records are keyed under damageAppliedBy, and old cards keep their array.
 * @param {object} check  the card's flags.spycraft2
 */
export function appliedDamageEntries(check = {}) {
  const keyed = check?.damageAppliedBy && typeof check.damageAppliedBy === "object" ? check.damageAppliedBy : {};
  return [...(Array.isArray(check?.damageApplied) ? check.damageApplied : []), ...Object.values(keyed)];
}

/**
 * An old card's "damage applied" array without its newest record for one target, or null when it holds none. Old
 * cards kept every record in one array; Undo of such an application frees the card this way.
 * @param {object} check       the card's flags.spycraft2
 * @param {string} targetUuid
 */
export function withoutLegacyDamageMark(check = {}, targetUuid) {
  const list = Array.isArray(check?.damageApplied) ? check.damageApplied : [];
  const index = list.findLastIndex(entry => entry?.targetUuid === targetUuid);
  return index < 0 || typeof targetUuid !== "string" ? null : list.filter((_, at) => at !== index);
}

/**
 * The condition a wound total puts a special character in (p.331), or "" while above 0.
 * @param {number} wounds
 * @param {number} [death]  the wound total at which this character dies: -10, or another value for its Size (p.349)
 */
export function woundState(wounds, death = -10) {
  const threshold = Number.isSafeInteger(death) && death < 0 ? death : -10;
  if (wounds <= -25) return "destroyed";
  if (wounds <= threshold) return "dead";
  if (wounds <= -1) return "dying";
  if (wounds === 0) return "unconscious";
  return "";
}

/**
 * Lethal damage on a special character (p.331): vitality first, wounds once vitality is gone, and straight to
 * wounds for a critical hit while vitality remains.
 * @param {object} facts  { vitality, wounds, woundsMax }
 * @param {object} hit    { damage, dr, armorPiercing, armorPiercingAll, critical }
 */
export function lethalHitPlan(facts = {}, hit = {}, campaignEffects = campaignRules()) {
  const thresholds = hit.injuryBand
    ? { criticalInjuryMin: hit.injuryBand.min, massiveDamage: hit.injuryBand.massive }
    : injuryThresholds(campaignEffects);
  const vitality = Math.max(0, int(facts.vitality)),
    wounds = int(facts.wounds),
    woundsMax = int(facts.woundsMax),
    death = facts.deathThreshold;
  const reduced = reducedDamage(hit),
    net = reduced.net;
  const toWounds = hit.critical === true && vitality > 0,
    vitalityLoss = toWounds ? 0 : Math.min(vitality, net),
    woundLoss = net - vitalityLoss;
  const after = { vitality: vitality - vitalityLoss, wounds: wounds - woundLoss };
  // Fatigue comes once: when vitality first reaches 0 or wounds first drop below their maximum.
  const wasWorn = vitality === 0 || wounds < woundsMax,
    isWorn = after.vitality === 0 || after.wounds < woundsMax;
  const before = woundState(wounds, death),
    state = woundLoss > 0 || before ? woundState(after.wounds, death) : "";
  return {
    ...reduced,
    critical: toWounds,
    vitalityLoss,
    woundLoss,
    vitality: after.vitality,
    wounds: after.wounds,
    fatigued: net > 0 && !wasWorn && isWorn,
    state,
    stateChanged: state !== before,
    // DR that stops a hit still bruises: 1 point of subdual damage (p.332).
    bruise: reduced.stopped ? 1 : 0,
    // One hit of 25 or more calls for a Fortitude save against a critical injury; 50 or more also threatens –9 wounds.
    massive:
      net >= thresholds.criticalInjuryMin
        ? {
            dc: Math.floor(net / 2),
            min: thresholds.criticalInjuryMin,
            threshold: thresholds.massiveDamage,
            toMinusNine: net >= thresholds.massiveDamage,
            ...(!hit.injuryBand && (thresholds.criticalInjuryMin !== 25 || thresholds.massiveDamage !== 50)
              ? { thresholds }
              : {})
          }
        : null
  };
}

/** The lines that report a lethal hit on a special character. */
export function lethalHitLines(name, plan) {
  const lines = [];
  if (plan.stopped) lines.push(loc`${name}: damage reduction ${plan.dr} stops all ${plan.damage} damage.`);
  else
    lines.push(
      plan.dr
        ? loc`${name} takes ${plan.net} damage (${plan.damage} less damage reduction ${plan.dr}).`
        : loc`${name} takes ${plan.net} damage.`
    );
  if (plan.critical) lines.push(loc`Critical hit: the damage goes to wounds.`);
  if (plan.vitalityLoss) lines.push(loc`Vitality –${plan.vitalityLoss}, now ${plan.vitality}.`);
  if (plan.woundLoss) lines.push(loc`Wounds –${plan.woundLoss}, now ${plan.wounds}.`);
  if (plan.fatigued) lines.push(loc`Becomes fatigued.`);
  if (plan.stateChanged && plan.state === "unconscious") lines.push(loc`At 0 wounds: unconscious.`);
  if (plan.stateChanged && plan.state === "dying") lines.push(loc`Below 0 wounds: unconscious and dying.`);
  if (plan.stateChanged && plan.state === "dead") lines.push(loc`At –10 wounds or lower: dead.`);
  if (plan.stateChanged && plan.state === "destroyed") lines.push(loc`At –25 wounds or lower: the body is destroyed.`);
  const thresholds = plan.massive?.thresholds ?? injuryThresholds();
  if (plan.massive)
    lines.push(
      plan.massive.toMinusNine
        ? loc`A hit of ${thresholds.massiveDamage} or more: Fortitude save DC ${plan.massive.dc}; on a failure roll a critical injury and wounds drop to –9 (p.331).`
        : loc`A hit of ${thresholds.criticalInjuryMin} or more: Fortitude save DC ${plan.massive.dc}; on a failure roll a critical injury (p.331).`
    );
  return lines;
}

/** Which DR column an attack uses: armor lists one value against melee and another against everything else. */
export function drForAttack(system = {}, attackKind = "other", weaponProficiency = "") {
  if (weaponProficiency && typeof weaponProficiency === "object")
    weaponProficiency = weaponProficiency.proficiency ?? "";
  const extra = specialistDRIncrement(system, attackKind, weaponProficiency);
  const listed = system.armorDRByAttack?.[attackKind];
  if (whole(listed)) return listed + extra;
  const melee = ["unarmed", "meleeWeapon"].includes(attackKind);
  const fromArmor = melee ? system.dr?.melee : system.dr?.other;
  if (whole(fromArmor)) return fromArmor + extra;
  return (whole(system.qualityEffects?.damageReduction) ? system.qualityEffects.damageReduction : 0) + extra;
}

/** The same total as application uses, with parts that add up even on a legacy actor. */
export function damageReductionBreakdown(system = {}, attackKind = "other", proficiency = "") {
  const total = drForAttack(system, attackKind, proficiency),
    parts = [];
  const components = system.damageReductionComponents;
  if (components && ["natural", "class", "armorMelee", "armorOther"].every(key => whole(components[key]))) {
    const armored = armorTrainingDRForAttack(
      {
        ...system,
        damageReductionComponents: { ...components, natural: 0, feat: 0 }
      },
      attackKind
    );
    parts.push(
      components.natural > armored
        ? { label: loc`Natural protection`, value: components.natural }
        : { label: loc`Armor and class protection, including armor training`, value: armored }
    );
    if (components.feat) {
      const names = [
        system.superiorCoverState?.dr ? loc`Superior Cover` : "",
        system.activeFeatNames?.includes("Too Ugly to Die") ? loc`Too Ugly to Die` : "",
        system.deathRideDR ? loc`Death Ride` : ""
      ].filter(Boolean);
      parts.push({ label: names.join(", ") || loc`Feats and temporary protection`, value: components.feat });
    }
    if (["unarmed", "meleeWeapon"].includes(attackKind) && system.notTheFaceDR)
      parts.push({ label: loc`Not the Face`, value: system.notTheFaceDR });
    const specialist = specialistDRIncrement(system, attackKind, proficiency);
    if (specialist) parts.push({ label: loc`Foibles`, value: specialist });
  }
  const remainder = total - parts.reduce((sum, part) => sum + part.value, 0);
  if (remainder || !parts.length) parts.push({ label: loc`Other protection`, value: remainder });
  return { total, parts };
}

const ORDER = ["meleeWeapon", "unarmed", "hurledWeapon", "rangedWeapon", "other"];
/** All five attack categories; the rail must not fall back to the pre-training armor columns. */
export function damageReductionSummary(system = {}) {
  const labels = {
    unarmed: loc`Unarmed`,
    meleeWeapon: loc`Melee`,
    hurledWeapon: loc`Hurled`,
    rangedWeapon: loc`Ranged`,
    other: loc`Other`
  };
  const entries = Object.entries(labels).map(([kind, label]) => ({
    kind,
    label,
    ...damageReductionBreakdown(system, kind)
  }));
  // The rail's one line: a single figure when every kind of attack meets the same DR, otherwise only the kinds that
  // meet any. The tooltip keeps every kind with its parts.
  const same = entries.every(entry => entry.total === entries[0].total),
    met = entries.filter(entry => entry.total).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const figures = same
    ? String(entries[0].total)
    : met.map(entry => `${entry.total} ${entry.label.toLowerCase()}`).join(", ");
  return {
    line: loc`Damage reduction (DR): ${figures}`,
    // The same figures under the abbreviation alone, for the narrow rail.
    short: loc`DR ${figures}`,
    byAttack: Object.fromEntries(entries.map(entry => [entry.kind, entry.total])),
    tip: entries
      .map(
        entry =>
          loc`${entry.label}: DR ${entry.total} (${entry.parts.map(part => loc`${part.label}: ${part.value}`).join("; ")})`
      )
      .join("\n")
  };
}

/** Acid bypasses worn armor, not natural, class or independent feat protection (p.333). */
export function drWithoutWornArmor(system = {}, attackKind = "other", weaponProficiency = "") {
  if (!system.damageReductionComponents) {
    if (system.armor) throw new Refusal(loc`Review the non-armor DR components before applying acid.`);
    return drForAttack(system, attackKind, weaponProficiency);
  }
  const unarmored = {
    ...system,
    damageReductionComponents: { ...system.damageReductionComponents, armorMelee: 0, armorOther: 0 },
    armorFeatRules: {}
  };
  return (
    armorTrainingDRForAttack(unarmored, attackKind) +
    specialistDRIncrement(unarmored, attackKind, weaponProficiency) +
    (["unarmed", "meleeWeapon"].includes(attackKind) ? (system.notTheFaceDR ?? 0) : 0)
  );
}

/** The DR category of a weapon, from its proficiency and whether the attack was ranged. */
export function attackKindOf({ proficiency = "", ranged = false, unarmed = false, blast = false } = {}) {
  if (unarmed || proficiency === "unarmed") return "unarmed";
  // A grenade or other blast is not a "non-grenade hurled weapon": it takes the "other damage" column.
  if (blast) return "other";
  if (["hurled", "exoticHurled"].includes(proficiency)) return "hurledWeapon";
  const melee = ["blunt", "exoticBlunt", "edged", "exoticEdged"].includes(proficiency);
  // A melee weapon used at range was thrown.
  if (ranged) return melee ? "hurledWeapon" : "rangedWeapon";
  if (melee) return "meleeWeapon";
  return proficiency ? "rangedWeapon" : "other";
}

/* -------------------------------------------- */
/*  Healing                                      */
/* -------------------------------------------- */

/**
 * Rest for a special character (p.333): vitality by the hour and wounds by the day, never past the maximum.
 * @param {object} facts { vitality, vitalityMax, wounds, woundsMax }
 * @param {object} rest  { hours, days, vitalityPerHour, woundsPerDay }
 */
export function restPlan(facts = {}, { hours = 0, days = 0, vitalityPerHour = 0, woundsPerDay = 0 } = {}) {
  if (![hours, days].every(n => Number.isFinite(n) && n >= 0))
    throw new Refusal(loc`Enter the hours and days of rest, 0 or more.`);
  if (![vitalityPerHour, woundsPerDay].every(n => Number.isFinite(n) && n >= 0))
    throw new Refusal(loc`The recovery rates must be 0 or more.`);
  const vitality = Math.min(int(facts.vitalityMax), int(facts.vitality) + Math.floor(vitalityPerHour * hours)),
    wounds = Math.min(int(facts.woundsMax), int(facts.wounds) + Math.floor(woundsPerDay * days));
  return {
    vitality: Math.max(int(facts.vitality), vitality),
    wounds: Math.max(int(facts.wounds), wounds),
    vitalityGain: Math.max(0, vitality - int(facts.vitality)),
    woundGain: Math.max(0, wounds - int(facts.wounds))
  };
}

/**
 * A successful First Aid check on a special character (pp.141, 333): rolled wounds and subdual damage back, and
 * vitality equal to career level.
 * @param {object} facts  { vitality, vitalityMax, wounds, woundsMax, subdual, level }
 * @param {object} rolled { wounds, subdual } — each a 1d4+1 result
 */
export function firstAidPlan(facts = {}, rolled = {}) {
  if (![rolled.wounds, rolled.subdual].every(n => Number.isSafeInteger(n) && n >= 2 && n <= 5))
    throw new Refusal(loc`First Aid restores 1d4+1 wounds and 1d4+1 subdual damage.`);
  const level = Math.max(0, int(facts.level));
  const vitality = Math.min(int(facts.vitalityMax), int(facts.vitality) + level),
    wounds = Math.min(int(facts.woundsMax), int(facts.wounds) + rolled.wounds),
    subdual = Math.max(0, int(facts.subdual) - rolled.subdual);
  return {
    vitality: Math.max(int(facts.vitality), vitality),
    wounds: Math.max(int(facts.wounds), wounds),
    subdual,
    vitalityGain: Math.max(0, vitality - int(facts.vitality)),
    woundGain: Math.max(0, wounds - int(facts.wounds)),
    subdualHealed: int(facts.subdual) - subdual
  };
}

/** First Aid on a standard character: half the accumulated damage goes, rounded up (p.333). */
export function firstAidStandard(accumulated) {
  if (!whole(accumulated)) throw new Refusal(loc`Enter the damage as a whole number.`);
  const healed = Math.ceil(accumulated / 2);
  return { healed, accumulated: accumulated - healed };
}

/* -------------------------------------------- */
/*  Opposed checks                               */
/* -------------------------------------------- */

/**
 * Two results of an opposed check (p.91): the higher wins; equal results go to the higher bonus when a winner is
 * needed, and stay tied when the bonuses are equal too (a d20 roll-off then decides).
 * @returns {"first"|"second"|"tie"}
 */
export function opposedOutcome(first = {}, second = {}, { breakTies = true } = {}) {
  if (!Number.isFinite(first.total) || !Number.isFinite(second.total))
    throw new Refusal(loc`Both results are needed to settle an opposed check.`);
  if (first.total !== second.total) return first.total > second.total ? "first" : "second";
  if (!breakTies || !Number.isFinite(first.bonus) || !Number.isFinite(second.bonus)) return "tie";
  if (first.bonus !== second.bonus) return first.bonus > second.bonus ? "first" : "second";
  return "tie";
}

/**
 * A dying character's roll at the end of a round (p.341): d% at or under Constitution stabilizes at 0 wounds;
 * otherwise 1 more wound is lost.
 */
export function dyingPlan({ wounds, constitution, deathThreshold = -10 } = {}, roll) {
  if (!Number.isSafeInteger(wounds) || woundState(wounds, deathThreshold) !== "dying")
    throw new Refusal(loc`Only a dying character (below 0 wounds, above the death threshold) rolls to stabilize.`);
  if (!Number.isSafeInteger(roll) || roll < 1 || roll > 100) throw new Refusal(loc`Roll d% for a dying character.`);
  const stabilized = roll <= int(constitution),
    after = stabilized ? 0 : wounds - 1;
  return { stabilized, wounds: after, state: woundState(after, deathThreshold) };
}

/** The note a check carries once it has been compared with an opposing result. */
export function opposedNote(check) {
  const o = check?.opposed;
  if (!o) return "";
  const against = o.name ? loc`${o.name}'s ${o.total}` : loc`${o.total}`;
  return o.outcome === "tie"
    ? loc`Opposed by ${against}: a tie.`
    : o.outcome === "won"
      ? loc`Opposed by ${against}: won.`
      : loc`Opposed by ${against}: lost.`;
}

/* -------------------------------------------- */
/*  Stress and subdual damage without a ledger   */
/* -------------------------------------------- */

/**
 * Stress or subdual damage on a character whose running totals are plain numbers (a special NPC), pp.339–340.
 * Damage reduction is twice as effective against subdual damage; stress damage ignores it.
 * @param {object} system  the character's system data (thresholds or attribute scores)
 * @param {object} totals  { stress, subdual } accumulated so far
 * @param {object} hit     { kind, damage, dr, armorPiercing, armorPiercingAll, critical }
 */
export function nonLethalHitPlan(system, totals = {}, hit = {}) {
  const kind = hit.kind;
  if (!["stress", "subdual"].includes(kind)) throw new Refusal(loc`Choose stress or subdual damage.`);
  const reduced =
    kind === "subdual"
      ? reducedDamage({
          damage: hit.damage,
          dr: hit.armorPiercingAll ? 0 : 2 * Math.max(0, int(hit.dr) - int(hit.armorPiercing)),
          armorPiercing: 0
        })
      : reducedDamage({
          damage: hit.campaignStressAdjusted
            ? hit.damage
            : campaignStressDamage(hit.damage, campaignStressPolicy(system.campaignEffects ?? campaignRules()))
                .adjustedDamage
        });
  const bruising = kind === "subdual" && reduced.stopped ? 1 : 0,
    resistance = damageResistancePlan(system, kind, reduced.net + bruising),
    typedSource = subdualTypeSource(system, hit.typedDamageType),
    typedResistance = typedSource
      ? damageResistancePlan(system, hit.typedDamageType, resistance.net, typedSource)
      : null,
    net = typedResistance?.net ?? resistance.net,
    current = Math.max(0, int(totals[kind]));
  if (typedSource && kind !== "subdual")
    throw new Refusal(loc`Cold, heat and electrical defenses require subdual damage.`);
  if (hit.critical === true && bruising && net)
    throw new Refusal(loc`The GC must review this critical hit's bruising before applying its subdual save.`);
  const plan = accumulatedDamagePlan(system, {
    kind,
    currentDamage: current,
    newDamage: net,
    criticalHit: hit.critical === true
  });
  return {
    ...plan,
    ...reduced,
    bruising,
    resistance,
    ...(typedResistance ? { typedResistance } : {}),
    net,
    stopped: net === 0,
    damage: hit.damage,
    totals: { ...totals, [kind]: plan.total }
  };
}

const KNOCKOUT_UNITS = ["round", "minute", "hour", "day", "week"];
/** How long a failed subdual save knocks a character out: the band's unit × half the margin (p.339), at least 1. */
export function knockoutDuration(base, dc, result) {
  const unit = KNOCKOUT_UNITS.find(word => String(base ?? "").includes(word));
  if (!unit || !Number.isFinite(dc) || !Number.isFinite(result)) return null;
  return { count: Math.max(1, Math.floor((dc - result) / 2)), unit };
}

/**
 * Stress or subdual damage wearing off outside combat (Tables 5.8 and 5.9): the highest threshold still exceeded
 * sets the rate, so recovery speeds up as the total falls.
 * @param {number} total    accumulated damage now
 * @param {object[]} rates  recoveryRatePlan's rows: [{ thresholdValue, points, seconds }], lowest threshold first
 * @param {number} seconds  time spent out of combat
 */
export function wearOffPlan(total, rates = [], seconds = 0) {
  let left = Math.max(0, int(total)),
    time = Math.max(0, Number(seconds) || 0);
  const usable = rates.filter(row => Number.isFinite(row?.thresholdValue) && row.seconds > 0);
  if (!usable.length) return { total: left, recovered: 0 };
  const start = left;
  for (let guard = 0; guard < 64 && left > 0 && time > 0; guard++) {
    // Below the first threshold the first row's rate still applies.
    const band = usable.findLast(row => left > row.thresholdValue) ?? usable[0];
    if (!(band.points > 0)) break;
    const floor = band === usable[0] ? 0 : band.thresholdValue;
    const needed = Math.ceil((left - floor) / band.points),
      possible = Math.floor(time / band.seconds),
      steps = Math.min(needed, possible);
    if (steps < 1) break;
    left = Math.max(floor, left - steps * band.points);
    time -= steps * band.seconds;
  }
  return { total: left, recovered: start - left };
}

/** Blast damage at a distance from Ground Zero: halves upon leaving Ground Zero, rounding increments up (pp.343–344). */
export function blastDamageAt(damage, distanceFeet, incrementFeet = 5) {
  if (!Number.isSafeInteger(damage)) throw new Refusal(loc`Review the whole-number blast damage.`);
  if (!Number.isFinite(distanceFeet) || distanceFeet < 0 || distanceFeet > Number.MAX_SAFE_INTEGER)
    throw new Refusal(loc`Enter the nonnegative distance from Ground Zero.`);
  if (!Number.isSafeInteger(incrementFeet) || incrementFeet < 5)
    throw new Refusal(loc`Review the blast increment of at least 5 feet.`);
  const rings = distanceFeet === 0 ? 0 : Math.ceil(distanceFeet / incrementFeet);
  let value = Math.max(0, damage);
  for (let i = 0; i < rings && value > 0; i++) value = Math.floor(value / 2);
  return { rings, damage: value };
}
