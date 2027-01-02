import { rollBalance } from "../rules/roll-ledger.mjs";
import { loc } from "../i18n.mjs";
import { crewDamageSaveBonus, mountUpPlan } from "../rules/driving-feats.mjs";

import { npcQualityEffects } from "../rules/npc-qualities.mjs";
import { npcFeatEffects, npcHealthSaveAdjustment } from "../rules/npc-feat-effects.mjs";
import { limitedUseAbilities, skillFeatRules } from "../rules/limited-uses.mjs";
import { TABLES } from "../rules/tables.mjs";
import { ruleItem, ruleName } from "../rules/rule-name.mjs";
import { cheapShotPenalty, cheapShotRecords, cheapShotSpeedPenalty } from "../rules/cheap-shot-effects.mjs";
import { getActionDieSettlementReview } from "../rules/action-die-payments.mjs";
import { shakenStateFromActor, shakenRules } from "../rules/shaken.mjs";
import { getRestraintReleaseReview, getPendingRestraintMoves } from "../rules/restraints.mjs";
import { getReserveReview } from "../rules/reserve-transactions.mjs";
import { conditionNpcProfile, npcSkillConditionContext } from "../rules/npc-conditions.mjs";
import { getBaffledReview } from "../rules/baffled.mjs";
import { isResourceLock } from "../services/transactions.mjs";
import { pointmanLevel } from "../rules/action-dice.mjs";
import { attributeCollapsePlan, conditionAbilityPenalty, conditionRollPenalties } from "../rules/attributes.mjs";
import { sizeRow, sizeWounds } from "../rules/size.mjs";
import { deathThreshold, activeDefenseBoost } from "../rules/health.mjs";
import { defaultNpcProfile, computeNpcProfile, npcTableValue } from "../rules/npcs.mjs";
import { currentDamageTrack } from "../rules/gc/npc-damage.mjs";
const missionThreatLevelSetting = () => {
  try {
    const m = globalThis.game?.settings?.get("spycraft2", "mission");
    return m?.active && Number.isSafeInteger(m.threatLevel) && m.threatLevel >= 1 && m.threatLevel <= 20
      ? m.threatLevel
      : null;
  } catch {
    return null;
  }
};
/** The Caliber of the mission under way in the GC's record (p.398), or null when none is running. */
const missionCaliberSetting = () => {
  try {
    const m = globalThis.game?.settings?.get("spycraft2", "mission");
    return m?.active && !m.ended && Number.isSafeInteger(m.caliber) && m.caliber >= 1 && m.caliber <= 5
      ? m.caliber
      : null;
  } catch {
    return null;
  }
};
import { computeAgent } from "../rules/engine.mjs";
import { characterSurvivalStats } from "../rules/terrain.mjs";
import { qualityResistanceReview } from "../rules/resistances.mjs";
import { npcArmorPlan } from "../rules/npc-equipment.mjs";
import { npcDrainedProjection, ownedNpcProfile } from "../rules/npc-drained.mjs";
import { currentCampaignRules } from "../rules/gc/campaign.mjs";
import { campaignCQBRange, campaignNpcHealthReview } from "../rules/campaign-combat.mjs";
import { characterCampaignPolicy } from "../rules/creation-policy.mjs";
import { startingAttributeReview } from "../rules/starting-attributes.mjs";

import { vehicleStatFields } from "./vehicle-fields.mjs";
import { record, recordList } from "./record-field.mjs";
import {
  VEHICLE_DAMAGE_COUNTERS,
  breakState,
  vehicleClass,
  vehicleCondition,
  vehicleDefense
} from "../rules/vehicles.mjs";
import {
  entryMovement,
  fuelState,
  hasQuality,
  qualityReference,
  ruggedBonus,
  upgradedStats,
  weaponSpaces
} from "../rules/vehicle-play-rules.mjs";
import { SKILLS } from "../rules/tables.mjs";
import { underminedState } from "../rules/taunt.mjs";

import {
  ANIMAL_PARTNER,
  PERSONAL_LIEUTENANT,
  animalPartnerReview,
  animalPartnerBenefits,
  partnerThreatLevel
} from "../rules/companions.mjs";
import {
  HAZARD_GROUPS,
  accelerationSchedule,
  hazardLine,
  vehicleHazards,
  vehicleSignatures
} from "../rules/vehicle-environment.mjs";

import { actorConditionContext } from "../rules/condition-context.mjs";
import { npcBuiltInPlan } from "../rules/npc-weapons.mjs";
import { npcDefensePlan } from "../rules/npc-defense.mjs";
import { mentalLeapState } from "../rules/mental-leap.mjs";

import { derivedMovementPlan } from "../rules/derived-movement.mjs";
import { fatigueApplicationHistory, fatigueRestStatus } from "../rules/fatigue.mjs";

const { ArrayField, BooleanField, HTMLField, NumberField, SchemaField, StringField } = foundry.data.fields;

const int = (initial = 0, opts = {}) =>
  new NumberField({ required: true, nullable: false, integer: true, initial, ...opts });
const str = (initial = "", opts = {}) => new StringField({ required: true, blank: true, initial, ...opts });
const num = (initial = 0, opts = {}) => new NumberField({ required: true, nullable: false, initial, ...opts });
const resource = (initial = 0) => new SchemaField({ value: int(initial, { min: 0 }), max: int(initial, { min: 0 }) });
const ABILITY_KEYS = ["str", "dex", "con", "int", "wis", "cha"];
const PROF_KEYS = [
  "unarmed",
  "blunt",
  "exoticBlunt",
  "edged",
  "exoticEdged",
  "explosives",
  "guided",
  "handgun",
  "hurled",
  "exoticHurled",
  "indirectFire",
  "rifle",
  "shotgun",
  "submachineGun",
  "tactical",
  "vehicleWeapon"
];

/* -------------------------------------------------------------------------- */
/*  NPC (simple stat block)                                                   */
/* -------------------------------------------------------------------------- */

class BaseActorData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const abilities = {};
    for (const key of ABILITY_KEYS) abilities[key] = new SchemaField({ value: int(10, { min: 0 }) });
    return {
      abilities: new SchemaField(abilities),
      vitality: resource(0),
      wounds: resource(0),
      defense: new SchemaField({ bonus: int(0) }),
      defenseBoost: record("defenseBoost", { nullable: true, initial: null }),
      initiative: new SchemaField({ bonus: int(0) }),
      bab: int(0),
      saves: new SchemaField({
        fort: new SchemaField({ base: int(0) }),
        ref: new SchemaField({ base: int(0) }),
        will: new SchemaField({ base: int(0) })
      }),
      feintBonuses: recordList("feintBonuses"),
      companionOf: record("companionOf", { nullable: true, initial: null }),
      tauntBonuses: recordList("tauntBonuses"),
      undermined: record("undermined", { nullable: true, initial: null }),
      feintHistory: recordList("feintHistory"),
      cheapShots: recordList("cheapShots"),
      /** Contagions at work and a fire burning the character (module/rules/hazards.mjs). */
      hazards: record("hazards", { nullable: true, initial: null }),
      biography: new HTMLField(),
      resourceUses: record("resourceUses"),
      manualUseDefinitions: recordList("manualUseDefinitions"),
      manualUsePeriods: record("manualUsePeriods")
    };
  }

  prepareDerivedData() {
    if (this.parent) this.shakenState = shakenStateFromActor(this.parent);
    this.cheapShotActive = cheapShotRecords(this).filter(r => !r.recovered);
    this.cheapShotSpeedPenalty = cheapShotSpeedPenalty(this);
    const shaken = shakenRules(this);
    this.shakenRules = shaken;
    for (const ability of Object.values(this.abilities)) ability.mod = Math.floor((ability.value - 10) / 2);
    // Conditions from the token's statuses, read the same way as an agent's (pp.340–342).
    this.conditionContext ??= npcSkillConditionContext(this.parent);
    // Size (Table 5.13, p.349): Defense, attack and Stealth/Hide modifiers and the death threshold.
    const size = sizeRow(this.qualityEffects?.size);
    this.size = size.size;
    this.sizeModifier = size.modifier;
    this.sizeHideModifier = size.hide;
    this.deathThreshold = deathThreshold(size.size);
    this.attributeCollapse = attributeCollapsePlan(this);
    const conditions = conditionRollPenalties(this),
      drunk = this.conditionContext.drunk === true ? -2 : 0;
    this.conditionPenalties = conditions;
    for (const [key, save] of Object.entries(this.saves)) {
      const ability = CONFIG.SPYCRAFT.saves[key].ability;
      save.total =
        save.base +
        this.abilities[ability].mod +
        conditions.save +
        (["ref", "will"].includes(key) ? shaken.reflexWillPenalty + drunk : 0);
    }
    const boostCombat = this.defenseBoost?.combatId
      ? globalThis.game?.combats?.get?.(this.defenseBoost.combatId)
      : null;
    this.combatContext = boostCombat
      ? { id: boostCombat.id, started: boostCombat.started, round: boostCombat.round }
      : null;
    this.actionDieDefense = activeDefenseBoost(this);
    this.defense.total =
      10 + this.defense.bonus + this.abilities.dex.mod + this.sizeModifier + (this.actionDieDefense?.bonus ?? 0);
    this.underminedCombatContext = underminedCombatContext(this);
    this.underminedState = underminedState(this);
    this.initiative.total =
      this.initiative.bonus + this.abilities.dex.mod + shaken.initiativePenalty + drunk - this.underminedState.penalty;
    // conditionRollPenalties' attack figure already holds the Shaken attack penalty.
    const melee = cheapShotPenalty(this, "str") + this.bab + this.abilities.str.mod + this.sizeModifier;
    this.attack = {
      melee: melee + conditions.attack + conditions.meleeAttack + (this.campaignEffects?.attackModifier ?? 0),
      unarmed: melee + conditions.attack + conditions.meleeAttack + (this.campaignEffects?.attackModifier ?? 0),
      ranged:
        cheapShotPenalty(this, "dex") +
        this.bab +
        this.abilities.dex.mod +
        this.sizeModifier +
        conditions.attack +
        conditionAbilityPenalty(this, "dex") +
        (this.campaignEffects?.attackModifier ?? 0)
    };
    this.skillTotals = {};
    this.warnings = [];
  }
}

const hasNpcQuality = (profile, id) => (profile?.qualities ?? []).some(entry => entry?.id === id);

/** A Commander's statistics: the members' build at a Threat Level 2 higher (p.447). */
function commanderBlock(profile, type, threatLevel, abilities) {
  const level = Math.min(20, (Number(threatLevel) || 1) + 2),
    build = computeNpcProfile(profile, type, level, abilities);
  return { threatLevel: level, effectiveLevel: build.effectiveLevel, stats: build.stats, health: build.health };
}

/** The combat an Undermine record is timed in, as the rule reads it. */
function underminedCombatContext(system) {
  const id = system.undermined?.combatId,
    combat = id ? globalThis.game?.combats?.get?.(id) : null;
  return combat ? { id: combat.id, round: combat.round, turn: combat.turn } : null;
}

export class NpcData extends BaseActorData {
  prepareDerivedData() {
    if (this.parent?.flags?.spycraft2?.drained) this.drainedBenefitPolicy = this.parent.flags.spycraft2.drained;
    else delete this.drainedBenefitPolicy;
    const ownedProfile = ownedNpcProfile(this.parent);
    if (ownedProfile) this.npcProfile = structuredClone(ownedProfile);
    else if (this.parent?.flags?.spycraft2?.drained?.levels && this.npcProfile)
      this.npcProfile = structuredClone(this.npcProfile);
    delete this.drainedState;
    delete this.npcDrainedItemIds;
    const policy = characterCampaignPolicy(
      this,
      currentCampaignRules().effects,
      this.parent?.flags?.spycraft2?.creationPolicy
    );
    this.campaignEffects = policy.effects;
    this.creationPolicyStatus = { recorded: policy.recorded, needsReview: policy.needsReview };
    this.worldTime = globalThis.game?.time?.worldTime;
    this.directedBenefits = this.parent?.flags?.spycraft2?.directedBenefits ?? {};
    this.usagePeriods = globalThis.game?.settings?.get("spycraft2", "usagePeriods") ?? {};
    this.conditionContext = npcSkillConditionContext(this.parent);
    this.restraintReleaseReview = this.parent ? getRestraintReleaseReview(this.parent) : {};
    this.pendingRestraintMoves = this.parent ? getPendingRestraintMoves(this.parent) : [];
    // The feats an NPC holds, by rule name, so the attack, damage and Defense rules that look for a feat by name
    // (Sharpshooter, Two-Weapon, Combat Expertise and the rest) treat an NPC's feat as they treat an agent's.
    const featItems = [...(this.parent?.items ?? [])].filter(item => item.type === "feat");
    this.activeFeatNames = [...new Set(featItems.map(item => ruleName(item)))].filter(Boolean);
    // Each feat with its tree, as agents carry them, for the rules that count feats by tree (Gladiators, p.407).
    this.activeFeatSelections = featItems.map(item => ({ name: ruleName(item), tree: item.system?.tree ?? "" }));
    this.cqbRange = campaignCQBRange(this.activeFeatNames, this.campaignEffects);
    this.baffledApplicationReview = getBaffledReview(this.parent ?? {});
    // A mission's Threat Level scales every NPC that follows it (p.423); others keep their own number.
    const missionTL = this.followMission ? missionThreatLevelSetting() : null;
    this.effectiveThreatLevel = missionTL ?? this.threatLevel;
    this.usesMissionThreatLevel = missionTL !== null;
    // Animal Partner (p.201): a special character at the owner's career level − 2, one health grade higher.
    const partnerOwner =
      this.companionOf?.feat === ANIMAL_PARTNER
        ? (globalThis.fromUuidSync?.(this.companionOf.ownerUuid) ?? null)
        : null;
    this.animalPartner = this.companionOf?.feat === ANIMAL_PARTNER;
    this.companionOwnerResolved = !!partnerOwner;
    const partnerWarnings =
      this.animalPartner && !partnerOwner
        ? [
            loc`Animal Partner: the linked owner cannot be read. Review the saved Threat Level, health grade and XP allowance; special-character health is retained.`
          ]
        : [];
    if (this.animalPartner) {
      this.effectiveThreatLevel = partnerOwner ? partnerThreatLevel(partnerOwner.system?.level) : this.threatLevel;
      this.usesMissionThreatLevel = false;
    }
    // Commander (p.447): the squad's leader is built as if the Threat Level were 2 higher.
    const commanderQuality = !!this.npcProfile?.enabled && hasNpcQuality(this.npcProfile, "commander");
    this.isCommander = commanderQuality && this.commander === true;
    if (this.isCommander) this.effectiveThreatLevel = Math.min(20, this.effectiveThreatLevel + 2);
    // p.398: a promoted standard NPC is special until the mission ends.
    this.promoted = !!this.promotion && this.promotion.mission === String(this.usagePeriods?.mission ?? "initial");
    this.undrainedThreatLevel = this.effectiveThreatLevel;
    const drainedFlag = this.parent?.flags?.spycraft2?.drained;
    this.undrainedNpcProfile = drainedFlag?.levels ? structuredClone(this.npcProfile) : this.npcProfile;
    if (drainedFlag) {
      try {
        const drained = npcDrainedProjection(this, [...(this.parent?.items ?? [])], drainedFlag);
        if (drained.state.levels) {
          this.npcProfile = drained.profile;
          this.effectiveThreatLevel = drained.state.effectiveLevel;
          this.drainedState = drained.state;
          this.npcDrainedItemIds = drained.items.map(i => i.id ?? i._id);
          this.activeFeatNames = [
            ...new Set(drained.items.filter(i => i.type === "feat").map(i => ruleName(i)))
          ].filter(Boolean);
        }
      } catch (error) {
        this.drainedState = { needsReview: true, problem: error.message };
      }
    }
    this.mentalLeapState = mentalLeapState(this);
    for (const [key, ability] of Object.entries(this.abilities)) {
      const unconditioned = ability.value - (ability.temporaryBonus ?? 0);
      ability.originalValue = this._source?.abilities?.[key]?.value ?? unconditioned;
      ability.temporaryBonus = this.mentalLeapState.bonuses[key] ?? 0;
      ability.value = unconditioned + ability.temporaryBonus;
    }
    this.attributeCollapse = attributeCollapsePlan(this);
    this.conditionPenalties = conditionRollPenalties(this);
    // What the NPC's qualities do at the table (module/rules/npc-qualities.mjs).
    this.qualityEffects = npcQualityEffects(this.npcProfile?.enabled ? this.npcProfile : null, {
      type: this.npcType === "villain" ? "special" : this.npcType,
      threatLevel: this.effectiveThreatLevel,
      abilities: this.abilities
    });
    this.companionBenefits = animalPartnerBenefits({
      active: this.animalPartner,
      size: this.npcProfile?.enabled ? this.qualityEffects.size : null
    });
    this.activeFeatNames = [...new Set([...this.activeFeatNames, ...this.companionBenefits.feats])];
    if (this.companionBenefits.note && !this.companionBenefits.needsReview)
      this.qualityEffects.notes.push({
        id: "animal-partner-size",
        name: ANIMAL_PARTNER,
        text: this.companionBenefits.note,
        page: 201
      });
    const activeDamageTrack = currentDamageTrack(this.damageTrack, this.usagePeriods?.scene || "initial");
    this.damageAccumulated = Math.max(0, Number(activeDamageTrack.accumulated) || 0);
    this.failedSaves = Math.max(0, Number(activeDamageTrack.failures) || 0);
    if (!this.npcProfile?.enabled) {
      super.prepareDerivedData();
      this.damageSave =
        !["special", "villain"].includes(this.npcType) && !this.promoted && !this.animalPartner
          ? this.manualDamageSave
          : null;
      this.applyFeatEffects({ health: false });
      this.warnings.push(
        ...partnerWarnings,
        ...this.resistanceReview,
        ...this.armorWarnings,
        ...this.npcBuiltIn.warnings,
        ...(this.companionBenefits.needsReview ? [this.companionBenefits.note] : [])
      );
      this.warnings.push(
        ...campaignNpcHealthReview({
          special: ["special", "villain"].includes(this.npcType) || this.promoted || this.animalPartner,
          effects: this.campaignEffects
        })
      );
      if (partnerOwner)
        this.warnings.push(
          ...animalPartnerReview(partnerOwner.system, {
            npcType: this.npcType,
            npcProfile: this.npcProfile,
            npcBuild: null
          }).warnings
        );
      this.reviewCreationRules();
      return;
    }
    const result = conditionNpcProfile(
      computeNpcProfile(this.npcProfile, this.npcType, this.effectiveThreatLevel, this.abilities),
      this.conditionContext
    );
    this.npcBuild = result;
    // The squad's Commander, worked out beside the members' block so the GC can see both (p.447).
    this.commanderBuild =
      commanderQuality && !this.isCommander
        ? commanderBlock(this.npcProfile, this.npcType, this.effectiveThreatLevel, this.abilities)
        : null;
    const commanderNote = this.qualityEffects?.notes?.find(note => note.id === "commander");
    if (commanderNote && this.isCommander)
      commanderNote.text = loc`This token leads the squad, built at Threat Level ${this.effectiveThreatLevel}.`;
    else if (commanderNote && this.commanderBuild) {
      const { threatLevel, stats } = this.commanderBuild,
        sign = value => (value >= 0 ? `+${value}` : `${value}`);
      commanderNote.text = loc`One squad member leads, built at Threat Level ${threatLevel}: attack ${sign(stats.attack)}, Defense ${sign(stats.defense)}, Initiative ${sign(stats.initiative)}, saves ${sign(stats.resilience)} before attributes.`;
    }
    // Table values are base bonuses. Attribute modifiers are applied once by the base model.
    this.bab = result.stats?.attack ?? 0;
    this.defense.bonus = result.stats?.defense ?? 0;
    this.initiative.bonus = result.stats?.initiative ?? 0;
    for (const save of Object.values(this.saves)) save.base = result.stats?.resilience ?? 0;
    if (result.type === "special" && Array.isArray(result.health)) {
      [this.vitality.max, this.wounds.max] = result.health;
    } else {
      this.vitality.max = 0;
      this.wounds.max = 0;
    }
    super.prepareDerivedData();
    this.damageSave = result.type === "special" ? null : result.health;
    if (this.promoted && result.type !== "special") {
      const health = npcTableValue("health", this.npcProfile.grades?.health, result.effectiveLevel);
      if (Array.isArray(health)) {
        [this.vitality.max, this.wounds.max] = health;
        this.damageSave = null;
      }
    }
    if (this.animalPartner) {
      const grade = Math.min(10, (this.npcProfile.grades?.health ?? 1) + 1),
        health = npcTableValue("health", grade, result.effectiveLevel);
      if (Array.isArray(health)) {
        [this.vitality.max, this.wounds.max] = health;
        this.damageSave = null;
      }
    }
    // A special NPC's wounds follow its Size (Table 5.13, p.349); a standard NPC's Damage save does not.
    if (this.wounds.max > 0) this.wounds.max = sizeWounds(this.wounds.max, this.size);
    this.applyFeatEffects({ health: true });
    this.competence = result.competence;
    this.warnings = [
      ...(result.warnings ?? []),
      ...this.resistanceReview,
      ...this.armorWarnings,
      ...this.npcBuiltIn.warnings,
      ...partnerWarnings,
      ...(this.companionBenefits.needsReview ? [this.companionBenefits.note] : []),
      ...campaignNpcHealthReview({
        special: result.type === "special" || this.promoted || this.animalPartner,
        profileEnabled: true,
        effects: this.campaignEffects
      }),
      ...(partnerOwner ? animalPartnerReview(partnerOwner.system, this).warnings : [])
    ];
    this.reviewCreationRules();
  }

  reviewCreationRules() {
    this.warnings.push(...this.mentalLeapState.warnings);
    this.fatigueApplicationHistory = fatigueApplicationHistory(this);
    this.fatigueRestState = fatigueRestStatus(this);
    this.drunkSleepState = fatigueRestStatus({ ...this, fatigueRest: this.drunkSleep }, { restKind: "drunk" });
    this.warnings.push(...this.fatigueApplicationHistory.warnings);
    for (const state of [this.fatigueRestState, this.drunkSleepState])
      if (state?.needsReview) this.warnings.push(state.warning);
    if (this.conditionSpeedReview)
      this.warnings.push(loc`Multiple conditions halve Speed: the combined multiplier requires the pending GC ruling.`);
    if (this.drainedState?.needsReview) this.warnings.push(this.drainedState.problem);
    if (this.drainedState?.manualStats)
      this.warnings.push(loc`Drained: the GC manages this NPC's manual statistics and their eventual restoration.`);
    if (this.featEffects?.damageSaveHealth?.needsReview)
      this.warnings.push(
        loc`Review the manual Damage save adjustment: choose whether it already includes vitality and wound bonuses.`
      );
    if (this.creationPolicyStatus.needsReview)
      this.warnings.push(
        loc`The GC must review which creation-only campaign qualities applied when this character was created.`
      );
    const cap = this.campaignEffects.startingAttributeCap;
    if (!cap) {
      delete this.startingAttributeReview;
      return;
    }
    this.startingAttributeReview = startingAttributeReview(
      {
        ...this,
        abilities: Object.fromEntries(
          Object.entries(this.abilities).map(([key, ability]) => [key, { ...ability, value: ability.originalValue }])
        )
      },
      [...(this.parent?.items ?? [])],
      this.parent?.flags?.spycraft2?.creationAttributes,
      cap
    );
    if (this.startingAttributeReview.needsReview)
      this.warnings.push(
        loc`Small Screen: the GC must review the original starting attribute scores; current scores may include later gains.`
      );
    for (const row of this.startingAttributeReview.violations)
      this.warnings.push(
        loc`Small Screen: ${row.ability.toUpperCase()} starts at ${row.score}; the limit including Origin benefits is ${row.cap}.`
      );
  }

  /**
   * Add what the NPC's feat items do to the totals (module/rules/npc-feat-effects.mjs). Stored numbers are left
   * alone, so the sheet's own fields never save a feat's bonus back into them. Vitality and wounds are added only
   * where the maximums are worked out from the NPC's grades rather than typed in.
   */
  applyFeatEffects({ health }) {
    const items = [...(this.parent?.items ?? [])].filter(
      i => !this.npcDrainedItemIds || this.npcDrainedItemIds.includes(i.id ?? i._id)
    );
    this.npcBuiltIn = npcBuiltInPlan(this.npcProfile, items);
    const effects = npcFeatEffects(
      items.map(item => ruleItem(item)),
      {
        level: this.effectiveThreatLevel ?? this.threatLevel,
        base: Object.fromEntries(Object.entries(this.saves).map(([key, save]) => [key, save.base]))
      }
    );
    for (const [key, value] of Object.entries(effects.saves)) this.saves[key].total += value;
    this.initiative.total += effects.initiative;
    if (this.qualityEffects && Number.isFinite(this.qualityEffects.speed)) this.qualityEffects.speed += effects.speed;
    effects.healthApplied = health && this.vitality.max > 0;
    if (Number.isFinite(this.damageSave)) effects.damageSaveHealth = npcHealthSaveAdjustment(effects, this);
    if (effects.healthApplied) {
      this.vitality.max += effects.vitality;
      this.wounds.max += effects.wounds;
    }
    this.featEffects = effects;
    const equipment = npcArmorPlan(this, items);
    Object.assign(this, equipment.fields);
    this.armorWarnings = equipment.warnings;
    this.defense.total += equipment.defense;
    this.defenseConditions = npcDefensePlan(this);
    this.defense.total += this.defenseConditions.adjustment;
    Object.assign(this.defense, {
      dexterity: this.defenseConditions.dexterity,
      dodgeBonuses: this.defenseConditions.dodgeBonuses,
      dodgeLost: this.defenseConditions.dodgeLost,
      vulnerable: this.defenseConditions.vulnerable,
      helpless: this.defenseConditions.helpless
    });
    this.vulnerable = this.defenseConditions.vulnerable;
    this.helpless = this.defenseConditions.helpless;
    this.saves.ref.total += equipment.reflex;
    if (Number.isFinite(this.qualityEffects?.speed))
      this.qualityEffects.speed = Math.max(5, this.qualityEffects.speed + equipment.speed);
    Object.assign(
      this,
      derivedMovementPlan(this, Math.max(0, (this.qualityEffects?.speed ?? 30) + this.cheapShotSpeedPenalty))
    );
    this.survivalStats = characterSurvivalStats(this);
    this.resistanceReview = qualityResistanceReview(this);
    const level = this.effectiveThreatLevel ?? this.threatLevel;
    this.actionDice = { max: TABLES.levels[level]?.actionDice ?? 0, value: 0 };
    const cfg = globalThis.CONFIG?.SPYCRAFT;
    if (cfg) {
      this.featStatus = Object.fromEntries(
        items.filter(item => item.type === "feat").map(item => [item.id ?? item._id, { ok: true }])
      );
      this.skillFeatRules = skillFeatRules(this, items, cfg);
      this.limitedUses = limitedUseAbilities(this, items, cfg);
    }
  }

  static defineSchema() {
    return {
      ...super.defineSchema(),
      threatLevel: int(1, { min: 1 }),
      // A new NPC follows the mission's Threat Level (p.423); one saved before keeps its stored choice.
      followMission: new BooleanField({ initial: true }),
      promotion: record("promotion", { nullable: true, initial: null }),
      manualDamageSave: int(0),
      damageSaveAdjust: int(0),
      damageSaveHealthMode: str("review", { choices: ["review", "automatic", "manual"] }),
      defenseExtras: new SchemaField({
        misc: int(0, { min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }),
        dodge: int(0, { min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER })
      }),
      damageTrack: record("damageTrack", { nullable: true, initial: null }),
      fatigueRest: record("fatigueRest", { nullable: true, initial: null }),
      drunkSleep: record("drunkSleep", { nullable: true, initial: null }),
      fatigueApplications: recordList("fatigueApplications"),
      mentalLeapFatigueEvents: recordList("mentalLeapFatigueEvents"),
      mentalLeapRecovery: record("mentalLeapRecovery", { nullable: true, initial: null }),
      mentalLeapSleep: record("mentalLeapSleep", { nullable: true, initial: null }),
      disposition: record("disposition", { initial: () => ({ base: "neutral", toward: {} }) }),
      manualRole: new StringField({ initial: "", blank: true, choices: ["", "minion", "henchman", "mastermind"] }),
      // This token is the Commander of its Minion squad (p.447).
      commander: new BooleanField({ initial: false }),
      npcType: new StringField({ initial: "standard", choices: ["standard", "special", "villain", "animal"] }),
      npcProfile: record("npcProfile", { initial: () => defaultNpcProfile() })
    };
  }
}

/* -------------------------------------------------------------------------- */
/*  Agent (player character) — full character-builder engine                  */
/* -------------------------------------------------------------------------- */

export class AgentData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const abilities = {};
    for (const key of ABILITY_KEYS)
      abilities[key] = new SchemaField({
        base: int(8, { min: 1, max: 30 }),
        misc: int(0),
        // The Misc value the GC granted on a new agent, so it no longer holds the Attributes step. A grant is for that
        // value: a changed Misc needs the GC again.
        miscGrantedValue: new NumberField({ required: false, nullable: true, integer: true, initial: null })
      });

    const skills = {};
    for (const s of SKILLS) {
      skills[s.key] = new SchemaField({
        ability: str(), // preferred key attribute ("" = best)
        misc: int(0), // misc bonus typed by the player
        classSkill: new BooleanField(), // class-skill override
        classSkillAt: int(1, { min: 1, max: 20 })
      });
    }

    const profs = {};
    for (const k of PROF_KEYS)
      // The pick stamps record the order the boxes were ticked, so earned slots pay the earliest picks first.
      profs[k] = new SchemaField({
        proficient: new BooleanField(),
        forte: new BooleanField(),
        proficientAt: int(0, { min: 0 }),
        forteAt: int(0, { min: 0 })
      });

    const misc = {};
    for (const k of [
      "bab",
      "fort",
      "ref",
      "will",
      "defense",
      "initiative",
      "wealth",
      "vitality",
      "wounds",
      "speed",
      "actionDice",
      "knowledge",
      "request",
      "gearCheck",
      "gearR",
      "gearT",
      "gearV",
      "gearS",
      "gearG",
      "gearW",
      "gearE"
    ])
      misc[k] = int(0);

    return {
      abilities: new SchemaField(abilities),
      pointBuyBudget: int(36, { min: 0 }),
      originOnlyCreation: new BooleanField(),
      /** Optional milestones cover campaign cadences too. Existing l4/l8/etc. choices retain their exact keys. */
      abilityIncreases: new SchemaField(Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`l${i + 1}`, str()]))),

      /** One entry per career level, in order. */
      progression: new ArrayField(
        new SchemaField({
          classId: str(),
          vitality: int(0, { min: 0 }),
          careerEntryId: str(),
          /** The mission period the level was gained in, for the one-level-between-missions limit (p.27). */
          mission: str(),
          vitalityRollId: str(),
          vitalityReviewId: str(),
          vitalityHistoryId: str(),
          /** INT modifier when points were earned; null reconstructs legacy history. */
          intelligenceModifier: new NumberField({ nullable: true, initial: null, integer: true }),
          /** Expert-class entry qualification at the time the level was taken. */
          expertEntry: record("expertEntry", { nullable: true, initial: null }),
          /** Campaign skill-cost rules at this level's purchase, preserved across seasons. */
          skillPolicy: record("skillPurchasePolicy", { nullable: true, initial: null }),
          /** Skill points spent at this level: { skillKey: points } */
          skills: record("progressionSkills")
        })
      ),

      xp: int(1000, { min: 0 }),
      codename: str(),
      details: new SchemaField({
        faction: str(),
        gender: str(),
        age: str(),
        height: str(),
        weight: str(),
        eyes: str(),
        hair: str()
      }),

      vitality: new SchemaField({ value: int(0, { min: 0 }) }),
      wounds: new SchemaField({ value: int(0) }),
      actionDice: new SchemaField({ value: int(0, { min: 0 }) }),
      fortuneTeammateIds: new ArrayField(new StringField()),
      actionDieAwards: record("actionDieAwards"),
      missionXPRewards: record("missionXPRewards"),
      eagleEyeBoost: record("eagleEyeBoost", { nullable: true, initial: null }),
      sideStanceFeints: recordList("sideStanceFeints"),
      sideStanceDamageUses: recordList("sideStanceDamageUses"),
      attackDamageUses: recordList("attackDamageUses"),
      stanceRoundMovement: record("stanceRoundMovement", { nullable: true, initial: null }),
      combatStance: record("combatStance", { nullable: true, initial: null }),
      berserkerRage: record("berserkerRage", { nullable: true, initial: null }),
      duelingBasics: record("duelingBasics", { nullable: true, initial: null }),
      fightDefensively: record("fightDefensively", { nullable: true, initial: null }),
      intenseStance: record("intenseStance", { nullable: true, initial: null }),
      woundDrops: record("woundDrops", { nullable: true, initial: null }),
      snakeStrikes: recordList("snakeStrikes"),
      identities: recordList("identities"),
      activeIdentity: str(),
      twoWeaponStyle: record("twoWeaponStyle", { nullable: true, initial: null }),
      dartingStyle: record("dartingStyle", { nullable: true, initial: null }),
      totalDefense: record("totalDefense", { nullable: true, initial: null }),
      combatExpertise: record("combatExpertise", { nullable: true, initial: null }),
      superiorCover: record("superiorCover", { nullable: true, initial: null }),
      defenseBoost: record("defenseBoost", { nullable: true, initial: null }),
      noFearBoost: record("noFearBoost", { nullable: true, initial: null }),
      attributeDamage: record("attributeDamage", { nullable: true, initial: null }),
      mentalLeaps: recordList("mentalLeaps"),
      fatigueRest: record("fatigueRest", { nullable: true, initial: null }),
      drunkSleep: record("drunkSleep", { nullable: true, initial: null }),
      drunkRepositions: recordList("drunkRepositions"),
      fatigueApplications: recordList("fatigueApplications"),
      mentalLeapFatigueEvents: recordList("mentalLeapFatigueEvents"),
      mentalLeapRecovery: record("mentalLeapRecovery", { nullable: true, initial: null }),
      mentalLeapSleep: record("mentalLeapSleep", { nullable: true, initial: null }),
      fortunesOfWarBoost: record("fortunesOfWarBoost", { nullable: true, initial: null }),
      refreshAction: record("refreshAction", { nullable: true, initial: null }),
      temporaryShares: record("temporaryShares"),
      assistantGroups: recordList("assistantGroups"),
      accumulatedDamage: record("accumulatedDamage", { nullable: true, initial: null }),
      /** Contagions at work and a fire burning the character (module/rules/hazards.mjs). */
      hazards: record("hazards", { nullable: true, initial: null }),
      resourceUses: record("resourceUses"),
      manualUseDefinitions: recordList("manualUseDefinitions"),
      manualUsePeriods: record("manualUsePeriods"),
      resourcesInitialized: new BooleanField(),
      affiliationType: str("faction", { choices: ["faction", "freelance"] }),
      analysisTasks: record("analysisTasks", { initial: {} }),
      safeHouses: record("safeHouses", { initial: {} }),
      careerAgentRewards: record("careerAgentRewards", { initial: {} }),
      reputation: int(2),
      netWorth: int(0),
      // Set while the standing the character pays in has gone below 0; cleared once it is above 0 again (p.440).
      standingBurned: new BooleanField({ initial: false }),

      skills: new SchemaField(skills),
      proficiencies: new SchemaField(profs),
      focuses: new SchemaField({
        cultures: new ArrayField(new StringField()),
        drive: new ArrayField(new StringField()),
        profession: new ArrayField(new StringField()),
        science: new ArrayField(new StringField()),
        /** Extra/generic focuses & fortes, free text */
        fortes: new ArrayField(new StringField())
      }),
      startingIntelligenceModifier: new NumberField({ nullable: true, initial: null, integer: true }),
      cakewalkSkills: record("cakewalkSkills", { nullable: true, initial: null }),
      skillFortes: new ArrayField(new SchemaField({ skill: str(), focus: str(), forte: str() })),
      crossroadsTitle: str(),
      // Feat Purchase and Modular (pp.406–407): feats bought with XP after missions, and feats traded for
      // attribute points at creation (positive: feats bought at 2 points each; negative: feats given up for 2 each).
      featTrades: new SchemaField({
        purchased: int(0, { min: 0 }),
        modular: int(0, { min: -20, max: 20 }),
        // The mission period of the last Feat Purchase: one feat may be bought at the end of each mission (p.407).
        purchaseMission: str()
      }),
      relinquishedInterests: int(0, { min: 0 }),
      interests: str(),
      contacts: new ArrayField(
        new SchemaField({
          name: str(),
          rank: int(1, { min: 1, max: 4 }),
          notes: str(),
          networkingMilestone: int(0, { min: 0 }),
          networkingFeat: str(),
          networkingTheme: str(),
          networkingFeatConfirmed: new BooleanField(),
          // Consultants and specialists this contact knows (pp.458–459); "summoned" holds the mission period used.
          people: new ArrayField(
            new SchemaField({
              kind: str("consultant"),
              grade: int(1, { min: 1, max: 4 }),
              skill: str(),
              ability: str(),
              summoned: str()
            })
          )
        })
      ),
      subplots: new ArrayField(
        new SchemaField({
          name: str(),
          notes: str(),
          complete: new BooleanField(),
          kind: str()
        })
      ),
      gearPickLosses: record("gearPickLosses"),
      /** Mission gear picks a Gear Restriction takes (Table 7.8, p.437), by category, chosen at Intel. */
      gearRestrictionLosses: record("gearRestrictionLosses"),
      missionReserves: record("missionReserves", { nullable: true, initial: null }),
      armorMissionGrant: record("armorMissionGrant", { nullable: true, initial: null }),
      bigStickMissionPick: record("bigStickMissionPick", { nullable: true, initial: null }),
      missionCaliberPicks: record("missionCaliberPicks", { initial: {} }),
      classGearGrants: record("classGearGrants", { initial: {} }),
      bonusActionDice: record("bonusActionDice", { initial: {} }),
      missionReserveHistory: recordList("missionReserveHistory"),
      wellFundedGrants: record("wellFundedGrants", { initial: {} }),
      wealthAllocation: new SchemaField({
        dressedForLifestyle: new BooleanField({ initial: false }),
        lifestyle: int(0, { min: 0 }),
        possessions: int(0, { min: 0 }),
        spendingCash: int(0, { min: 0 })
      }),
      misc: new SchemaField(misc),
      feintBonuses: recordList("feintBonuses"),
      companionOf: record("companionOf", { nullable: true, initial: null }),
      tauntBonuses: recordList("tauntBonuses"),
      undermined: record("undermined", { nullable: true, initial: null }),
      feintHistory: recordList("feintHistory"),
      cheapShots: recordList("cheapShots"),
      biography: new HTMLField()
    };
  }

  prepareDerivedData() {
    // A Drained agent's complete career, computed when its GC's sheet first asks whether a level may be gained
    // (documents/actor/progression.mjs), is good for one preparation. It is emptied here and not left to a new
    // instance of this model, since a preparation may run again on the same one. Nothing is computed here: that
    // would cost every client on every preparation.
    this.ownedCareerMemo = null;
    // The fight this character is in is the same for the whole pass, so it is looked up once (each lookup scans
    // every combat) and only if something below asks.
    let foundCombat;
    const participatingCombat = () =>
      foundCombat === undefined ? (foundCombat = this.parent.participatingCombat ?? null) : foundCombat;
    this.actorUuid = this.parent.uuid;
    this.sessionDiceReset = this.parent.flags?.spycraft2?.sessionDiceReset ?? null;
    this.crossroadsSessionReviews = this.parent.flags?.spycraft2?.crossroadsSessionReviews ?? {};
    this.favoredGearSessions = this.parent.flags?.spycraft2?.favoredGearSessions ?? {};
    this.favoredGearForfeits = this.parent.flags?.spycraft2?.favoredGearForfeits ?? {};
    this.favoredGearPendingSession = this.parent.flags?.spycraft2?.sessionDiceReset?.favoredGearPending
      ? this.parent.flags.spycraft2.sessionDiceReset.session
      : null;
    // Picks are checked against the running mission's Caliber even before the agent allocates reserves.
    this.missionCaliber = missionCaliberSetting();
    this.shakenState = shakenStateFromActor(this.parent);
    this.restraintReleaseReview = getRestraintReleaseReview(this.parent);
    this.pendingRestraintMoves = getPendingRestraintMoves(this.parent);
    this.reserveTransactionReview = getReserveReview(this.parent);
    this.baffledApplicationReview = getBaffledReview(this.parent);
    const items = this.parent.items.filter(i => !isResourceLock(i)).map(i => ruleItem(i, { uuid: i.uuid }));
    const combat = this.defenseBoost?.combatId
      ? globalThis.game?.combats?.get?.(this.defenseBoost.combatId)
      : globalThis.game?.combat;
    this.combatContext = combat ? { id: combat.id, round: combat.round, started: combat.started } : null;
    const actorUuid = this.parent.uuid;
    let defaultTurnContext;
    const combatTurnContext = (rec, { allowAnyActorByCombatantId = false } = {}) => {
      if (!rec?.combatId && !rec?.combatantId) {
        if (defaultTurnContext === undefined) {
          const c = participatingCombat();
          if (!c) defaultTurnContext = null;
          else {
            const turns = c.turns ?? [];
            const ownIdx = turns.findIndex(t => t.actor?.uuid === actorUuid);
            defaultTurnContext = {
              id: c.id,
              started: c.started,
              round: c.round,
              turn: c.turn,
              combatantId: ownIdx >= 0 ? turns[ownIdx].id : undefined,
              ownTurnIndex: ownIdx
            };
          }
        }
        return defaultTurnContext;
      }
      const c = rec.combatId ? globalThis.game?.combats?.get?.(rec.combatId) : participatingCombat();
      if (!c) return null;
      const turns = c.turns ?? [];
      const ownIdx = turns.findIndex(t =>
        allowAnyActorByCombatantId && rec.combatantId
          ? t.id === rec.combatantId
          : t.actor?.uuid === actorUuid && (!rec.combatantId || t.id === rec.combatantId)
      );
      return {
        id: c.id,
        started: c.started,
        round: c.round,
        turn: c.turn,
        combatantId: ownIdx >= 0 ? turns[ownIdx].id : undefined,
        ownTurnIndex: ownIdx
      };
    };
    this.dartingCombatContext = combatTurnContext(this.dartingStyle);
    this.twoWeaponCombatContext = combatTurnContext(this.twoWeaponStyle);
    this.duelingCombatContext = combatTurnContext(this.duelingBasics);
    this.underminedCombatContext = underminedCombatContext(this);
    this.currentCombatId = participatingCombat()?.id ?? null;
    // Personal Lieutenant (p.204): the owner's career level and feats, for the lieutenant's limits.
    const lieutenantOwner =
      this.companionOf?.feat === PERSONAL_LIEUTENANT
        ? (globalThis.fromUuidSync?.(this.companionOf.ownerUuid) ?? null)
        : null;
    this.lieutenantOwner = lieutenantOwner
      ? {
          level: lieutenantOwner.system?.level ?? 0,
          activeFeatNames: [...(lieutenantOwner.system?.activeFeatNames ?? [])]
        }
      : null;
    // Death Ride: only scan world vehicles when this character actually holds the Death Ride feat.
    let operatingVehicle = false;
    if (items.some(i => i.type === "feat" && ruleName(i) === "Death Ride")) {
      for (const a of globalThis.game?.actors ?? []) {
        if (a.type === "vehicle" && a.system?.driver === actorUuid) {
          operatingVehicle = true;
          break;
        }
      }
    }
    this.operatingVehicle = operatingVehicle;
    this.intenseCombatContext = combatTurnContext(this.intenseStance);
    this.fightDefensivelyCombatContext = combatTurnContext(this.fightDefensively);
    this.totalDefenseCombatContext = combatTurnContext(this.totalDefense);
    this.superiorCoverCombatContext = combatTurnContext(this.superiorCover);
    this.expertiseCombatContext = combatTurnContext(this.combatExpertise);
    this.fortunesCombatContext = combatTurnContext(this.fortunesOfWarBoost, { allowAnyActorByCombatantId: true });
    this.noFearCombatContext = combatTurnContext(this.noFearBoost);
    this.actionDieAwardReview = this.parent.flags?.spycraft2?.actionDieAwardReview ?? null;
    this.actionDice.value = rollBalance(this.parent, this.actionDice.value);
    this.rollOverdraft = Math.min(0, this.actionDice.value);
    // Card acknowledgements change independently. Only cache actor-owned reviews.
    this.actionDiceSettlementReview = getActionDieSettlementReview(this.parent, false);
    this.worldTime = globalThis.game?.time?.worldTime;
    this.directedBenefits = this.parent?.flags?.spycraft2?.directedBenefits ?? {};
    this.conditionContext = actorConditionContext(this.parent);
    this.bonusPoolChecks = {};
    const bonusPools = Object.values(this.bonusActionDice ?? {});
    for (const pool of bonusPools) {
      if (!pool?.messageUuid) continue;
      const m = globalThis.game?.messages?.get?.(String(pool.messageUuid).split(".").at(-1));
      if (m) this.bonusPoolChecks[pool.messageUuid] = { uuid: m.uuid, flags: { spycraft2: m.flags?.spycraft2 } };
    }
    this.bonusPoolCombats = bonusPools.length
      ? Object.fromEntries(
          [...(globalThis.game?.combats ?? [])].map(c => [c.id, { id: c.id, started: c.started, round: c.round }])
        )
      : {};
    this.mentalLeapCombats = {};
    for (const record of this.mentalLeaps ?? []) {
      if (!record.combatId || this.mentalLeapCombats[record.combatId]) continue;
      const combat = globalThis.game?.combats?.get?.(record.combatId),
        own = combat?.turns?.find(c => c.id === record.combatantId && c.actor?.uuid === this.parent.uuid);
      if (combat && own)
        this.mentalLeapCombats[record.combatId] = {
          id: combat.id,
          started: combat.started,
          round: combat.round,
          turn: combat.turn,
          combatantId: own.id,
          ownTurnIndex: combat.turns.findIndex(c => c.id === own.id)
        };
    }
    this.usagePeriods = globalThis.game?.settings?.get("spycraft2", "usagePeriods") ?? {};
    this.fortuneTeammates = [...new Set(this.fortuneTeammateIds ?? [])]
      .filter(id => id !== this.parent.id)
      .map(id => {
        const actor = globalThis.game?.actors?.get?.(id);
        return { id, name: actor?.name ?? "Missing teammate", level: pointmanLevel(actor) };
      });
    // Track whether this pre-ready preparation actually had a cross-document dependency whose derived numbers
    // could change once `game.combats` and other world actors finish initializing.
    const hasDeathRide = items.some(i => i.type === "feat" && ruleName(i) === "Death Ride");
    this._sc2NeedsReadyRefresh = Boolean(
      !globalThis.game?.ready &&
      (this.defenseBoost?.combatId ||
        this.undermined?.combatId ||
        this.combatStance ||
        this.dartingStyle ||
        this.twoWeaponStyle ||
        this.duelingBasics ||
        this.intenseStance ||
        this.fightDefensively ||
        this.totalDefense ||
        this.superiorCover ||
        this.combatExpertise ||
        this.fortunesOfWarBoost ||
        this.noFearBoost ||
        this.companionOf?.ownerUuid ||
        hasDeathRide ||
        bonusPools.length > 0 ||
        (this.mentalLeaps?.length ?? 0) > 0 ||
        (this.fortuneTeammateIds?.length ?? 0) > 0)
    );
    const campaign = currentCampaignRules();
    computeAgent(this, items, CONFIG.SPYCRAFT, {
      campaignEffects: campaign.effects,
      campaignConflicts: campaign.conflicts,
      featPurchases: this.parent?.flags?.spycraft2?.featPurchases,
      creationAttributes: this.parent?.flags?.spycraft2?.creationAttributes,
      creationPolicy: this.parent?.flags?.spycraft2?.creationPolicy,
      modularTrade: this.parent?.flags?.spycraft2?.modularTrade,
      drained: this.parent?.flags?.spycraft2?.drained
    });
  }

  /** Data exposed to roll formulas (@level, @abilities.dex.mod, @skills.sneak.total …). */
  getRollData() {
    const data = { ...this.rollDataExtras };
    data.skills = Object.fromEntries(
      Object.entries(this.skillTotals ?? {}).map(([k, v]) => [k, { ranks: v.ranks, total: v.total }])
    );
    data.saves = Object.fromEntries(Object.entries(this.saves ?? {}).map(([k, v]) => [k, { ...v }]));
    data.knowledge = this.knowledge;
    data.defense = this.defense?.total;
    data.initiative = this.initiative;
    data.bab = this.bab;
    return data;
  }
}

/* -------------------------------------------------------------------------- */
/*  Vehicle (a gear pick placed on a scene)                                   */
/* -------------------------------------------------------------------------- */

export class VehicleActorData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ...vehicleStatFields(),
      caliber: int(0, { min: 0, max: 5 }),
      /** UUID of the gear pick this vehicle was deployed from, if any. */
      sourceItem: str(),
      /** UUID of the character at the controls; their Dexterity modifier counts while the vehicle moves (p.289). */
      driver: str(),
      moving: new BooleanField(),
      /** Travelling faster than its cruising MPH: lowers its signature (p.292) and doubles fuel use (p.225). */
      aboveCruising: new BooleanField(),
      /** Burning: a Fuel damage result makes its fuel explode (Table 4.73, p.291). */
      onFire: new BooleanField(),
      /** Jamming gear switched on: a larger radar signature (p.294). */
      jamming: new BooleanField(),
      /** Terrain, surface, weather and wind it travels through (Table 4.76), and the hazard an "any one" tolerance ignores. */
      hazards: new SchemaField({ ...Object.fromEntries(HAZARD_GROUPS.map(group => [group, str()])), tolerance: str() }),
      /** Damage saves failed so far (p.224). */
      failedSaves: int(0, { min: 0 }),
      /** Vehicle Damage results recorded so far (Table 4.72, p.290). */
      damage: new SchemaField(Object.fromEntries(VEHICLE_DAMAGE_COUNTERS.map(key => [key, int(0, { min: 0 })]))),
      /** Everyone aboard besides the driver (p.289). */
      occupants: new ArrayField(
        new SchemaField({ uuid: str(), role: str("passenger", { choices: ["crew", "passenger"] }) })
      ),
      /** How the vehicle was acquired, which sets the size of its skeleton crew (p.289). */
      acquiredAs: str("", { choices: ["", "possession", "mission"] }),
      /** Hours of fuel used since the last refuel (p.225); combat and chase rounds use a minute each. */
      fuelUsed: num(0, { min: 0 }),
      /** UUID of the NPC whose statistics a mount uses where its table entry says "NPC" (p.236). */
      mountNpc: str(),
      /** UUID of an attacking vehicle, to show this vehicle's Defense against it (p.289). */
      attacker: str(),
      biography: new HTMLField()
    };
  }

  /** A vehicle on a scene is one particular vehicle: its tokens share its fuel, damage and occupants. */
  async _preCreate(data, options, user) {
    const allowed = await super._preCreate?.(data, options, user);
    if (allowed === false) return false;
    if (data.prototypeToken?.actorLink === undefined) this.parent.updateSource({ "prototypeToken.actorLink": true });
  }

  prepareDerivedData() {
    this.classInfo = vehicleClass(this.vehicleClass);
    // Installed upgrades (Tables 4.28–4.29) are embedded items with an upgrade cost.
    const upgrades = [...(this.parent?.items ?? [])]
      .filter(item => /^Table 4\.2[89]/.test(item.system?.sourceTable ?? ""))
      .map(item => ({
        id: item.id,
        name: item.name,
        ruleName: ruleName(item),
        cost: Number(item.system.stats?.find(s => s.label === "Upgrade cost")?.value) || 0,
        weapon: item.system.sourceTable === "Table 4.29"
      }));
    this.upgradeList = upgrades;
    this.upgraded = upgradedStats(this, upgrades);
    const stats = {
      ...this,
      acceleration: this.upgraded.acceleration,
      turning: this.upgraded.turning,
      topMph: this.upgraded.topMph,
      runFlat: !!this.upgraded.runFlat
    };
    this.condition = vehicleCondition(stats, this.damage);
    this.qualitiesNow = this.upgraded.qualities;
    this.qualityList = qualityReference(this.qualitiesNow);
    this.breakState = breakState(this.size || this.sizeLabel, this.failedSaves);
    const resolve = uuid => (uuid ? (globalThis.fromUuidSync?.(uuid) ?? null) : null);
    const driver = resolve(this.driver),
      mount = resolve(this.mountNpc),
      attacker = resolve(this.attacker);
    this.driverName = driver?.name ?? "";
    this.mountName = mount?.name ?? "";
    this.attackerName = attacker?.name ?? "";
    // A mount whose table entry says "NPC" takes its Defense and Damage save from the linked NPC.
    let baseDefense = Number.isSafeInteger(this.defense) ? this.defense : (mount?.system?.defense?.total ?? null);
    // Mount Up (p.192): a ridden mount uses the rider's Defense and Reflex save bonus when they are higher.
    this.mountUp = mountUpPlan(this, driver?.system, mount?.system);
    if (this.mountUp && Number.isSafeInteger(baseDefense)) baseDefense = Math.max(baseDefense, this.mountUp.defense);
    const baseSave = Number.isSafeInteger(this.upgraded.damageSave)
      ? this.upgraded.damageSave
      : (mount?.system?.damageSave ?? null);
    this.damageSaveBase = Number.isSafeInteger(baseSave) ? baseSave : null;
    const attackerNow = attacker?.type === "vehicle" ? attacker.system.condition : null;
    this.defenseNow = vehicleDefense({
      defense: baseDefense,
      moving: this.moving,
      driverDexMod: driver?.system?.abilities?.dex?.mod ?? 0,
      acceleration: this.condition.acceleration,
      turning: this.condition.turning,
      attacker: attackerNow
    });
    // Rugged adds to every Damage save the vehicle makes (p.294); so do the crew's Chase feats (pp.192–193).
    this.crewSave = crewDamageSaveBonus(
      driver?.system,
      (this.occupants ?? []).map(o => resolve(o.uuid)?.system).filter(Boolean)
    );
    this.damageSaveNow = Number.isSafeInteger(baseSave)
      ? baseSave +
        (hasQuality(this.qualitiesNow, "RGD") ? ruggedBonus(this.size || this.sizeLabel) : 0) +
        this.crewSave.bonus
      : null;
    this.fuel = fuelState(this.rangeFuel, {
      used: this.fuelUsed,
      lost: this.damage.fuelHours,
      extraHours: this.upgraded.fuelHours
    });
    this.occupantList = this.occupants.map((o, index) => ({ index, ...o, name: resolve(o.uuid)?.name ?? "(missing)" }));
    this.crewCount = this.crew ?? 0;
    this.entryFeet = entryMovement(this);
    this.weaponSpaces = weaponSpaces(this.size || this.sizeLabel);
    // Surroundings (pp.291–293): terrain and weather, sensor signature and acceleration.
    this.hazardEffect = vehicleHazards(this, this.hazards);
    this.hazardSummary = hazardLine(this.hazardEffect);
    this.signatures = vehicleSignatures(this, { fasterThanCruising: this.aboveCruising, jamming: this.jamming });
    this.accelerationTable = accelerationSchedule({
      acceleration: this.condition.acceleration,
      topMph: this.condition.topMph
    });
  }

  /**
   * Vehicles act on their driver's Initiative Count (p.289). Rolled on its own, a vehicle uses its driver's
   * Initiative bonus; a combat hook then copies the driver's actual result when the driver is in the fight.
   */
  getRollData() {
    const driver = this.driver ? (globalThis.fromUuidSync?.(this.driver) ?? null) : null;
    return {
      initiative: { total: driver?.system?.initiative?.total ?? 0 },
      defense: this.defenseNow?.total ?? this.defense ?? 0,
      damageSave: this.damageSaveNow ?? this.damageSave ?? 0
    };
  }
}
