/**
 * How a bonus is made up, as labelled parts that add up to the figure shown (style guide 4.7). The sheets use these
 * for the tooltips on their roll buttons, and a roll records the same parts so its chat card can show them.
 *
 * A part is `{ label, value, keep? }`. A zero part is left out unless `keep` is set, which the parts every character
 * has (class, attribute) use so that a bonus of +0 still says what it is made of.
 *
 * This module is pure: it reads the derived system data and knows nothing about Foundry.
 */
import { loc } from "../i18n.mjs";
import { sickenedPenalty, conditionRollPenalties, conditionSkillPenalty } from "./attributes.mjs";
import { derivedMovementReasons, speedReasonLabel } from "./derived-movement.mjs";
import { hasQuality, ruggedBonus } from "./vehicle-play-rules.mjs";

const finite = value => (value != null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null);
const num = value => finite(value) ?? 0;
const sum = rows => rows.reduce((total, row) => total + row.value, 0);

/**
 * The parts that count, and one more for any difference from `total`, so the rows always add up to it.
 * @param {Array<{label: string, value: number, keep?: boolean}|null>} parts
 * @param {number} [total]  the figure the rows must reach; left out, the rows are only tidied
 * @param {string} [restLabel]  what to call the difference
 * @returns {Array<{label: string, value: number}>}
 */
export function breakdownRows(parts, total, restLabel = loc`Other modifiers`) {
  const rows = (parts ?? [])
    .filter(part => part && typeof part.label === "string" && (num(part.value) || part.keep))
    .map(part => ({ label: part.label, value: num(part.value) }));
  if (Number.isFinite(total)) {
    const rest = total - sum(rows);
    if (rest) rows.push({ label: restLabel, value: rest });
  }
  return rows;
}

/** One row replaced by its own parts, when those parts add up to it; otherwise the rows are returned as they are. */
export function expandRow(rows, label, parts) {
  const index = rows.findIndex(row => row.label === label);
  if (index < 0) return rows;
  const expanded = breakdownRows(parts);
  if (!expanded.length || sum(expanded) !== rows[index].value) return rows;
  return [...rows.slice(0, index), ...expanded, ...rows.slice(index + 1)];
}

const recorded = (system, ...targets) =>
  targets.flatMap(target =>
    (system.bonusSources?.[target] ?? []).map(entry => ({ label: String(entry.source), value: entry.value }))
  );
const attribute = (system, key) => ({ label: key.toUpperCase(), value: system.abilities?.[key]?.mod, keep: true });
const misc = (system, key) => ({ label: loc`Misc`, value: system.misc?.[key] });
const classPart = value => ({ label: loc`Class`, value, keep: true });

/** The attribute each save uses. */
const SAVE_ABILITIES = { fort: "con", ref: "dex", will: "wis" };

export function saveBreakdown(system, key, ability = SAVE_ABILITIES[key]) {
  const save = system.saves?.[key] ?? {};
  return breakdownRows(
    [
      {
        label: system.npcProfile?.enabled ? loc`Resilience` : system.npcType ? loc`Base save` : loc`Class`,
        value: save.base,
        keep: true
      },
      attribute(system, ability),
      // Reflex takes the worse of the armor check penalty and the load carried (the engine's own rule).
      key === "ref"
        ? {
            label: loc`Armor or load`,
            value: Math.min(0, num(system.armor?.check), num(system.encumbrance?.check))
          }
        : null,
      ...recorded(system, `saves.${key}`),
      misc(system, key)
    ],
    save.total
  );
}

export function initiativeBreakdown(system) {
  return breakdownRows(
    [
      classPart(system.initiative?.base),
      attribute(system, "dex"),
      ...recorded(system, "initiative"),
      misc(system, "initiative")
    ],
    system.initiative?.total
  );
}

/**
 * Every factor behind an agent's displayed Speed: base 30, origin/class/feat/Fleet modifiers, armor, encumbrance,
 * Cheap Shot penalties, misc, and active movement conditions (immobility, halving, or multiple-halving GC review).
 */
export function speedBreakdown(system) {
  const base = 30;
  const loadLabel = system.encumbrance?.load ? loc`${system.encumbrance.load} load` : loc`Encumbrance`;
  const parts = breakdownRows([
    ...recorded(system, "speed"),
    { label: loc`Armor`, value: system.armor?.speed },
    { label: loadLabel, value: system.encumbrance?.speed },
    { label: loc`Cheap Shot`, value: system.cheapShotSpeedPenalty },
    misc(system, "speed")
  ]);
  const rawOrdinary = base + sum(parts);
  const armorSpeed = num(system.armor?.speed);
  const fleetBase = finite(system.fleetSpeed?.baseSpeed);
  const computedOrdinary =
    fleetBase !== null
      ? Math.max(
          0,
          fleetBase +
            num(system.cheapShotSpeedPenalty) +
            Math.min(0, armorSpeed) +
            num(system.encumbrance?.speed) +
            num(system.misc?.speed)
        )
      : Math.max(0, rawOrdinary);
  const ordinary = computedOrdinary;
  if (rawOrdinary < 0 && ordinary === 0) parts.push({ label: loc`Minimum 0`, value: -rawOrdinary });
  else if (ordinary !== rawOrdinary) parts.push({ label: loc`Other modifiers`, value: ordinary - rawOrdinary });

  const { immobile, incapacitatedForMovement, immobileReasons, halvingReasons } = derivedMovementReasons(system);
  if (immobileReasons.length > 0 || incapacitatedForMovement || system.incapacitatedForMovement || immobile) {
    const reasonText = immobileReasons.length ? immobileReasons.map(speedReasonLabel).join(", ") : loc`Immobile`;
    return {
      base,
      parts,
      movement: { kind: "immobile", label: loc`${reasonText} (immobile)`, delta: -ordinary },
      total: 0
    };
  }
  if (system.conditionSpeedReview) {
    const reasonText = halvingReasons.length
      ? halvingReasons.map(speedReasonLabel).join(", ")
      : loc`Multiple conditions`;
    return {
      base,
      parts,
      movement: { kind: "review", label: loc`Halved by ${reasonText} (GC ruling needed)`, delta: null },
      total: null
    };
  }
  if (halvingReasons.length === 1) {
    const total = finite(system.speed) ?? Math.floor(ordinary * 0.5);
    const reasonText = speedReasonLabel(halvingReasons[0]);
    return {
      base,
      parts,
      movement: { kind: "halved", label: loc`${reasonText} (halved)`, delta: total - ordinary },
      total
    };
  }
  const total = finite(system.speed) ?? ordinary;
  if (total !== ordinary) parts.push({ label: loc`Other modifiers`, value: total - ordinary });
  return { base, parts, movement: null, total };
}

export function knowledgeBreakdown(system) {
  return breakdownRows(
    [
      { label: loc`Career Level`, value: system.level, keep: true },
      attribute(system, "int"),
      ...recorded(system, "knowledge"),
      misc(system, "knowledge"),
      { label: loc`Baffled/Incompetent`, value: system.knowledgeSkillBonusCondition?.adjustment }
    ],
    system.knowledge
  );
}

export function requestBreakdown(system) {
  return breakdownRows(
    [{ label: loc`Career Level`, value: system.level, keep: true }, attribute(system, "cha"), misc(system, "request")],
    system.requestCheck
  );
}

export function gearCheckBreakdown(system) {
  return breakdownRows(
    [
      { label: loc`Career Level`, value: system.level, keep: true },
      attribute(system, "wis"),
      misc(system, "gearCheck")
    ],
    system.gearCheck
  );
}

export function baseAttackBreakdown(system) {
  return breakdownRows([classPart(num(system.bab) - num(system.misc?.bab)), misc(system, "bab")], system.bab);
}

/** The sheet's unarmed, melee and ranged attack figures (before a weapon adds its own parts). */
export function attackBreakdown(system, kind) {
  const ability = kind === "ranged" ? "dex" : "str";
  return breakdownRows(
    [
      { label: loc`Base attack bonus`, value: system.bab, keep: true },
      attribute(system, ability),
      { label: loc`Size`, value: system.sizeModifier },
      { label: loc`Subtle campaign quality`, value: system.campaignEffects?.attackModifier },
      ...(kind === "unarmed" ? recorded(system, "unarmedAttack") : [])
    ],
    system.attack?.[kind],
    loc`Conditions`
  );
}

/**
 * A weapon's attack bonus (module/rules/gear.mjs, weaponAttack): the plan's own rows, with the attribute row named
 * for the attribute used and the base attack bonus and attribute always stated, even at +0.
 */
export function weaponAttackBreakdown(attack) {
  if (!attack || !Number.isFinite(attack.total)) return [];
  const rows = breakdownRows(attack.modifiers ?? []);
  const base = loc`Base attack bonus`,
    attributeLabel = loc`Attribute`;
  const take = label => rows.find(row => row.label === label)?.value ?? 0;
  return breakdownRows(
    [
      { label: base, value: take(base), keep: true },
      { label: String(attack.ability ?? "").toUpperCase() || attributeLabel, value: take(attributeLabel), keep: true },
      ...rows.filter(row => row.label !== base && row.label !== attributeLabel)
    ],
    attack.total
  );
}

/** Skills that add the Appearance modifier of the character's lifestyle. */
const APPEARANCE_SKILLS = ["cultures", "impress", "networking", "profession"];

function fallbackSkillRow(system, key, skill, ability) {
  const listed = [...(skill.totals ?? []), ...(skill.checkTotals ?? [])].find(total => total.ability === ability);
  if (listed) return listed;
  const targetMod = system.abilities?.[ability]?.mod;
  const base = skill.totals?.[0];
  const baseMod = base ? system.abilities?.[base.ability]?.mod : NaN;
  if (!ability || !base || !Number.isFinite(targetMod) || !Number.isFinite(baseMod)) return base;
  const cheapShot = ab => {
    const scene = String(system.usagePeriods?.scene ?? "initial");
    const hit = (Array.isArray(system.cheapShots) ? system.cheapShots : []).find(
      r => r && r.scene === scene && !r.recovered && r.choice === ab
    );
    return hit ? -2 * (hit.doubled === true ? 2 : 1) : 0;
  };
  const penaltyFor = ab => cheapShot(ab) + conditionRollPenalties(system).skill + conditionSkillPenalty(system, ab);
  const baseNormal =
    base.normalSkillBonus ?? (Number.isFinite(base.total) ? base.total - penaltyFor(base.ability) : NaN);
  if (!Number.isFinite(baseNormal)) return base;
  const normal = baseNormal - baseMod + targetMod;
  const halve = (system.campaignEffects?.skillPenaltyDivisor ?? 1) === 2;
  const halfPen = v => (halve && v < 0 ? -Math.max(1, Math.floor(Math.abs(v) / 2)) : v);
  let condDelta = 0;
  let intrinsicDelta = 0;
  if (halve) {
    const rawMisc = skill.bonusEntries ?? [];
    if (rawMisc.length) {
      const condEntries =
        system.conditionContext?.sickened === true
          ? rawMisc.filter(e => !(e.source === "Sickened" && e.value === -2))
          : rawMisc;
      const stack = entries => {
        let t = 0;
        const groups = new Map();
        for (const e of entries) {
          if (!e.type || e.type === "unnamed" || e.type === "dodge") t += e.value;
          else {
            const g = groups.get(e.type) ?? [];
            g.push(e.value);
            groups.set(e.type, g);
          }
        }
        for (const g of groups.values()) t += Math.max(0, ...g) + Math.min(0, ...g);
        return t;
      };
      condDelta = stack(condEntries.map(e => ({ ...e, value: halfPen(e.value) }))) - stack(condEntries);
    }
    const appearanceMod = APPEARANCE_SKILLS.includes(key) ? (system.lifestyleAppearance ?? 0) : 0;
    const storedMisc = system.skills?.[key]?.misc ?? skill.misc ?? 0;
    for (const v of [targetMod, storedMisc, appearanceMod]) intrinsicDelta += halfPen(v) - v;
  }
  const adjustedNormal = normal + condDelta + intrinsicDelta;
  const c = system.conditionContext ?? {};
  const state = c.incompetent === true ? "incompetent" : c.baffled === true ? "baffled" : "";
  const skillBonus =
    state === "incompetent" ? 0 : state === "baffled" ? Math.ceil(adjustedNormal / 2) || 0 : adjustedNormal;
  const checkPenalty = penaltyFor(ability);
  return {
    ability,
    normalSkillBonus: normal,
    skillBonus,
    conditionBonusAdjustment: skillBonus - adjustedNormal,
    checkPenalty,
    total: skillBonus + checkPenalty
  };
}

/**
 * One of a skill's totals: the skill with the attribute it is rolled with. With `checkPenalty: false` the rows stop
 * at the skill bonus itself, before the penalty a condition puts on checks with that attribute.
 */
export function skillBreakdown(system, key, ability, { checkPenalty = true } = {}) {
  const skill = system.skillTotals?.[key];
  if (!skill) return [];
  const row = fallbackSkillRow(system, key, skill, ability);
  return breakdownRows(
    [
      { label: loc`Ranks`, value: skill.ranks, keep: true },
      attribute(system, row?.ability ?? ability),
      ...recorded(system, `skills.${key}.misc`),
      { label: loc`Appearance`, value: APPEARANCE_SKILLS.includes(key) ? system.lifestyleAppearance : 0 },
      { label: loc`Misc`, value: skill.misc },
      { label: loc`Conditions`, value: -sickenedPenalty(system) },
      { label: loc`Baffled/Incompetent`, value: row?.conditionBonusAdjustment },
      checkPenalty ? { label: loc`Attribute-based condition penalty`, value: row?.checkPenalty } : null
    ],
    checkPenalty ? row?.total : row?.skillBonus
  );
}

/**
 * The parts of a planned skill check (module/rules/skills.mjs, resolveSkillCheck): its "Skill bonus" row is replaced
 * by the skill's own parts, and the modifier typed in the dialog is named on its own row.
 */
export function skillCheckBreakdown(system, key, plan, modifier = 0) {
  let rows = breakdownRows(plan?.modifiers ?? []);
  // The named check can change the skill bonus itself (a missing focus, a class ability): the difference from the
  // sheet's figure gets a row of its own, so the skill's parts are always listed.
  const bonus = rows.find(row => row.label === loc`Skill bonus`);
  if (bonus)
    rows = expandRow(
      rows,
      bonus.label,
      breakdownRows(skillBreakdown(system, key, plan?.ability, { checkPenalty: false }), bonus.value)
    );
  const typed = Math.trunc(num(modifier));
  const adjustments = rows.find(row => row.label === loc`Check adjustments`);
  if (typed && adjustments)
    rows = expandRow(rows, adjustments.label, [
      { label: loc`Situational modifier`, value: typed },
      { label: adjustments.label, value: adjustments.value - typed }
    ]);
  return rows;
}

/** The parts of a Knowledge check: the sheet's Knowledge bonus, synergy, and the modifier typed in the dialog. */
export function knowledgeCheckBreakdown(system, plan, modifier = 0) {
  return breakdownRows([
    ...knowledgeBreakdown(system),
    { label: loc`Synergy`, value: plan?.synergy },
    { label: loc`Situational modifier`, value: Math.trunc(num(modifier)) }
  ]);
}

/**
 * An attribute's score and the modifier it gives. The score's parts are listed first; the modifier is not a sum,
 * so it is stated with the score it comes from.
 * @returns {{score: Array<{label: string, value: number}>, value: number, mod: number}}
 */
export function abilityBreakdown(system, key) {
  const ability = system.abilities?.[key] ?? {};
  const known = finite(ability.base) !== null;
  return {
    score: known
      ? breakdownRows(
          [
            { label: loc`Level increases`, value: ability.increase },
            ...(ability.bonusSources ?? []).map(entry => ({ label: String(entry.source), value: entry.value })),
            { label: loc`Misc`, value: ability.misc },
            { label: loc`Temporary`, value: ability.temporaryBonus },
            { label: loc`Attribute damage`, value: -num(ability.damage) }
          ],
          num(ability.value) - num(ability.base)
        )
      : [],
    base: known ? num(ability.base) : null,
    value: num(ability.value),
    mod: num(ability.mod)
  };
}

/**
 * What a posted d20 check adds up to: the die, the recorded parts of its bonus, anything a rule added to the dice
 * afterwards, and a row for whatever is left, so the rows reach the card's total.
 * @param {object} check  the check record on the chat message
 * @returns {{die: number|null, rows: Array<{label: string, value: number}>, total: number, damage?: boolean}|null}
 */
export function checkBreakdown(check) {
  if (!check || !Number.isFinite(check.rawTotal)) return null;
  // A damage roll states the parts of its flat bonus; its dice are in the formula above.
  if (check.checkKind === "damage") {
    const parts = breakdownRows(Array.isArray(check.breakdown) ? check.breakdown : []);
    return parts.length ? { die: null, rows: parts, total: sum(parts), damage: true } : null;
  }
  const method = check.checkMethod ?? "roll";
  const die = Number.isFinite(check.naturalDie)
    ? check.naturalDie
    : method === "take10"
      ? 10
      : method === "take20"
        ? 20
        : null;
  if (die === null) return null;
  const stated = Array.isArray(check.breakdown) && check.breakdown.length > 0;
  const rows = breakdownRows(
    [
      ...(stated ? check.breakdown : []),
      ...(check.pipelineModifiers ?? []),
      { label: loc`Minimum roll of 10`, value: check.minimumAdjustment },
      { label: loc`Old School`, value: check.oldSchool?.bonus }
    ],
    check.rawTotal - die,
    stated ? loc`Other modifiers` : loc`Bonus`
  );
  return { die, rows, total: check.rawTotal };
}

/** CQB range breakdown (base 30 ft., campaign rule override, Marksmanship Supremacy). */
export function cqbRangeBreakdown(system) {
  const total = num(system.cqbRange);
  const campaignRange = system.campaignEffects?.cqbRange;
  const hasCampaign = Number.isFinite(campaignRange) && campaignRange >= 0;
  const base = hasCampaign ? campaignRange : 30;
  const baseLabel = hasCampaign ? loc`Campaign rule` : loc`Base`;
  const feats = Array.isArray(system.activeFeatNames) ? system.activeFeatNames : [];
  const supremacy = feats.includes("Marksmanship Supremacy") ? Math.max(0, 60 - base) : 0;
  const parts = breakdownRows([{ label: loc`Marksmanship Supremacy`, value: supremacy }], total - base);
  return { base, baseLabel, parts, total };
}

/** Stress (WIS) or Subdual (CON) damage threshold breakdown. */
export function thresholdBreakdown(system, kind) {
  const isStress = kind === "stress";
  const ability = isStress ? "wis" : "con";
  const target = isStress ? "stressThreshold" : "subdualThreshold";
  const total = num(isStress ? system.stressThreshold : system.subdualThreshold);
  const base = num(system.abilities?.[ability]?.value);
  const parts = breakdownRows([...recorded(system, target)], total - base);
  return { base, baseLabel: ability.toUpperCase(), parts, total };
}

/** Flat-footed Defense breakdown derived from total Defense and Uncanny Dodge grade. */
export function flatFootedDefenseBreakdown(system, flatFootedTotal) {
  const defense = system.defense ?? {};
  const total = num(defense.total);
  const grade = num(system.uncannyDodge?.grade);
  const target = finite(flatFootedTotal) ?? total;
  if (grade >= 5) {
    return {
      base: total,
      parts: [],
      note: loc`Uncanny Dodge V retains full Defense`,
      total: target
    };
  }
  const dodgeStillCounted = Math.max(0, num(defense.dodgeBonuses) - num(defense.dodgeLost));
  const dexterityLost = grade < 1 ? Math.max(0, num(defense.dexterity)) : 0;
  const parts = breakdownRows(
    [
      { label: loc`Dodge bonuses lost`, value: -dodgeStillCounted },
      { label: loc`DEX lost`, value: -dexterityLost }
    ],
    target - total
  );
  return {
    base: total,
    parts,
    note: grade >= 1 ? loc`Uncanny Dodge retains DEX` : "",
    total: target
  };
}

/** Mission gear pick slot breakdown (class picks, origin/feat bonuses, misc, losses, spent). */
export function gearPickBreakdown(system, key, pick = {}) {
  const available = num(pick.available);
  const spent = num(pick.spent);
  const remaining = finite(pick.remaining) ?? available - spent;
  if (key === "CHA") {
    const chaMod = Math.max(0, num(system.abilities?.cha?.mod));
    const parts = breakdownRows([], available - chaMod);
    return { base: chaMod, baseLabel: loc`CHA modifier`, parts, available, spent, remaining };
  }
  const classGranted = num(pick.classGranted);
  const chaLoss = num(system.gearPickLosses?.[key]);
  // Only a restriction in force takes picks: applyGearRestrictions() sets `restricted` then, while stored
  // loss selections can outlive the mission.
  const restrictionLoss = num(pick.restricted);
  const parts = breakdownRows(
    [
      ...recorded(system, `gear.${key}`),
      { label: loc`Misc`, value: system.misc?.[`gear${key}`] },
      { label: loc`Charisma losses`, value: -chaLoss },
      { label: loc`Gear restrictions`, value: -restrictionLoss }
    ],
    available - classGranted
  );
  return { base: classGranted, baseLabel: loc`Class`, parts, available, spent, remaining };
}

/** Total Wealth points breakdown (Class/base, CHA modifier, origin/feat bonuses, campaign, misc). */
export function wealthBreakdown(system) {
  const wealth = system.wealth ?? {};
  const total = num(wealth.total);
  const allocated = num(wealth.allocated);
  const remaining = finite(wealth.remaining) ?? total - allocated;
  const cha = Math.max(0, num(system.abilities?.cha?.mod));
  const campaign = num(system.campaignEffects?.startingWealth);
  const miscWealth = num(system.misc?.wealth);
  const rec = recorded(system, "wealth");
  const knownNonBase = cha + campaign + miscWealth + sum(rec);
  const base = Math.max(0, total - knownNonBase);
  const parts = breakdownRows(
    [
      { label: loc`CHA`, value: cha },
      ...rec,
      { label: loc`Campaign`, value: campaign },
      { label: loc`Misc`, value: miscWealth }
    ],
    total - base
  );
  return { base, parts, total, allocated, remaining };
}

/** NPC Defense breakdown (base 10, graded/manual bonus, DEX, Size, action-die boost, vulnerable dodge loss, armor/extras). */
export function npcDefenseBreakdown(system) {
  const defense = system.defense ?? {};
  const total = num(defense.total);
  const graded = system.npcProfile?.enabled === true;
  const dex = finite(defense.dexterity) ?? num(system.abilities?.dex?.mod);
  const parts = breakdownRows(
    [
      { label: graded ? loc`Graded Defense` : loc`Defense bonus`, value: defense.bonus, keep: true },
      { label: "DEX", value: dex, keep: true },
      { label: loc`Size`, value: system.sizeModifier },
      { label: loc`Action die boost`, value: system.actionDieDefense?.bonus },
      { label: loc`Vulnerable: dodge bonuses lost`, value: -num(defense.dodgeLost) },
      { label: loc`Misc`, value: system.defenseExtras?.misc },
      { label: loc`Dodge`, value: system.defenseExtras?.dodge }
    ],
    total - 10
  );
  return { base: 10, parts, total };
}

/** NPC Initiative breakdown (graded/manual bonus, DEX, Shaken, Drunk, Undermined). */
export function npcInitiativeBreakdown(system) {
  const init = system.initiative ?? {};
  const total = num(init.total);
  const graded = system.npcProfile?.enabled === true;
  return breakdownRows(
    [
      { label: graded ? loc`Graded Initiative` : loc`Initiative bonus`, value: init.bonus, keep: true },
      attribute(system, "dex"),
      { label: loc`Shaken`, value: system.shakenRules?.initiativePenalty },
      { label: loc`Drunk`, value: system.conditionContext?.drunk === true ? -2 : 0 },
      { label: loc`Undermined`, value: -num(system.underminedState?.penalty) }
    ],
    total
  );
}

/** Standard NPC Damage Save bonus breakdown. */
export function npcDamageSaveBreakdown(system, state = {}) {
  const total = num(state.bonus);
  const graded = system.npcProfile?.enabled === true;
  const base = finite(system.damageSave) ?? 0;
  return breakdownRows(
    [
      { label: graded ? loc`Health grade` : loc`Damage save`, value: base, keep: true },
      { label: loc`Adjustment`, value: system.damageSaveAdjust },
      { label: loc`Health feats/effects`, value: system.featEffects?.damageSaveHealth?.applied }
    ],
    total
  );
}

/** Vehicle Damage Save breakdown (base/upgraded/mount save, Rugged quality, crew Chase feats). */
export function vehicleDamageSaveBreakdown(system) {
  const total = finite(system.damageSaveNow);
  if (total === null) return null;
  const base =
    finite(system.damageSaveBase) ?? finite(system.upgraded?.damageSave) ?? finite(system.damageSave) ?? total;
  const crew = num(system.crewSave?.bonus);
  const qualities = system.qualitiesNow ?? system.qualities;
  const rugged = hasQuality(qualities, "RGD")
    ? system.size || system.sizeLabel
      ? ruggedBonus(system.size || system.sizeLabel)
      : Math.max(0, total - base - crew)
    : 0;
  const parts = breakdownRows(
    [
      { label: loc`Rugged`, value: rugged },
      { label: loc`Crew Chase feats`, value: crew }
    ],
    total - base,
    loc`Other`
  );
  return { base, parts, total };
}
