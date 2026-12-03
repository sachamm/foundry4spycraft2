import { weaponDamageExpression } from "../rules/weapon-damage-expression.mjs";
import { vehicleStatFields } from "./vehicle-fields.mjs";
import { record, recordList } from "./record-field.mjs";
import { favoredGearAccess } from "../rules/favored-gear-session.mjs";
const { ArrayField, BooleanField, HTMLField, NumberField, SchemaField, StringField } = foundry.data.fields;

const int = (initial = 0, opts = {}) =>
  new NumberField({ required: true, nullable: false, integer: true, initial, ...opts });
const num = (initial = 0, opts = {}) => new NumberField({ required: true, nullable: false, initial, ...opts });
const str = (initial = "", opts = {}) => new StringField({ required: true, blank: true, initial, ...opts });

/**
 * A numeric modifier contributed by an item.
 * target: dotted key such as "abilities.dex", "saves.ref", "skills.sneak.misc", "featSlots.chase".
 * value:  formula string, e.g. "2", "@tb.t1", "max(1, @abilities.cha.mod)".
 * level:  for class bonuses, the class level at which it applies (0 = always).
 */
export const bonusField = () =>
  new ArrayField(
    new SchemaField({
      target: str(),
      value: str("0"),
      bonusType: str(),
      level: int(0, { min: 0 })
    })
  );

class BaseItemData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      description: new HTMLField(),
      source: str()
    };
  }
}

export class ClassData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      identifier: str(),
      expert: new BooleanField(),
      skillPoints: int(4, { min: 0 }),
      vitalityDie: int(8, { min: 0 }),
      proficiencies: int(0, { min: 0 }),
      coreAbility: new SchemaField({ name: str(), description: str() }),
      classSkills: new ArrayField(new StringField()),
      /** Per-level progression: [{ level, bab, fort, ref, will, defense, initiative, wealth, gearR … gearE }] */
      table: recordList("table"),
      /** Class abilities by level; descriptions may contain [[formula]] placeholders. */
      abilities: new ArrayField(new SchemaField({ level: int(1), name: str(), description: str() })),
      /** Selectable ability lists: [{ key, name, options: [{ index, name, description, bonuses }] }] */
      choiceLists: recordList("choiceLists"),
      /** When choices are gained: [{ level, list }] */
      choiceSchedule: new ArrayField(new SchemaField({ level: int(1), list: str() })),
      /** The owning agent's selections: { "<scheduleIndex>": optionIndex } */
      choices: record("choices"),
      inheritedChoices: record("inheritedChoices"),
      skillChoices: record("skillChoices"),
      weaponSpecialist: record("weaponSpecialist"),
      keySkill: str(),
      keyFocus: str(),
      professionFocus: str(),
      phdSkill: str(),
      phdSkill1: str(),
      phdSkill2: str(),
      bonuses: bonusField(),
      featGrants: new ArrayField(new SchemaField({ level: int(1), feat: str(), choice: str() })),
      requirements: record("requirements", { nullable: true, initial: null })
    };
  }

  /** Row of the class table for a class level (1-based). */
  row(level) {
    return this.table.find(r => r.level === level) ?? null;
  }

  get maxLevel() {
    return this.table.length || (this.expert ? 10 : 20);
  }
}

/** Talents and specialties. */
export class OriginData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      originType: str("talent", { choices: ["talent", "specialty"] }),
      /** Creation choices: attributes, class skills, threat skill and rank-limit skills. */
      originChoices: record("originChoices"),
      bonuses: bonusField(),
      /** Names of feats granted by this origin. */
      grants: new ArrayField(new StringField())
    };
  }
}

export class FeatData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      tree: str(),
      prerequisites: record("prerequisites", { nullable: true, initial: null }),
      prerequisitesNotChecked: new BooleanField(),
      /** Legacy field: each feat selection is now a separate item. */
      ranks: int(1, { min: 1 }),
      repeatable: new BooleanField(),
      maxSelections: int(0, { min: 0 }),
      temporaryGrant: record("temporaryGrant", { nullable: true, initial: null }),
      featKind: str("permanent", { choices: ["permanent", "temporary", "virtual"] }),
      candidateBasis: record("candidateBasis", { nullable: true, initial: null }),
      choice: str(),
      contactGrantMode: str("associate", { choices: ["associate", "improve"] }),
      contactTheme: str(),
      contactThemeConfirmed: new BooleanField(),
      restrictions: str(),
      trainingSkills: record("trainingSkills"),
      focusChoices: new ArrayField(
        new SchemaField({
          kind: str("focus", { choices: ["focus", "forte"] }),
          skill: str(),
          focus: str(),
          forte: str()
        })
      ),
      manualPrerequisitesConfirmed: new BooleanField(),
      /** Career level when feat was acquired; 0 means legacy/unknown. */
      acquisitionSource: str(),
      acquisitionCheck: record("acquisitionCheck", { nullable: true, initial: null }),
      historicalPrerequisitesConfirmed: new BooleanField(),
      acquiredAtLevel: int(0, { min: 0, max: 20 }),
      acquiredAtCareerZero: new BooleanField(),
      /** Granted by an origin or class (does not use a feat slot). */
      granted: new BooleanField(),
      grantSource: str(),
      /** Rolls this feat bears on and the line the roll dialog shows for it (module/rules/feat-reminders.mjs). */
      reminder: new SchemaField({ rolls: str(), text: str() }),
      bonuses: bonusField()
    };
  }
}

export class GearData extends BaseItemData {
  get favoredGearUnavailableReason() {
    const item = this.parent,
      actor = item?.parent;
    if (actor?.type !== "agent") return "";
    const invalid = actor.system.favoredGear?.invalid?.[item.id];
    if (invalid) return invalid;
    return favoredGearAccess(
      {
        usagePeriods: actor.system.usagePeriods,
        favoredGearSessions: actor.flags?.spycraft2?.favoredGearSessions,
        favoredGearPendingSession: actor.flags?.spycraft2?.sessionDiceReset?.favoredGearPending
          ? actor.flags.spycraft2.sessionDiceReset.session
          : null,
        favoredGearForfeits: actor.flags?.spycraft2?.favoredGearForfeits
      },
      item.uuid,
      this
    );
  }
  static defineSchema() {
    return {
      ...super.defineSchema(),
      quantity: int(1, { min: 0 }),
      caliber: int(0, { min: 0, max: 5 }),
      weight: num(0, { min: 0 }),
      equipped: new BooleanField(),
      carried: new BooleanField({ initial: true }),
      /** Mission gear pick category (R/T/V/S/G/W/E/CHA) — blank for personal gear. */
      pick: str(""),
      pickCount: int(1, { min: 1 }),
      campaignBonusOf: str(),
      possessionSource: str("", {
        choices: [
          "",
          "wealth",
          "gcGrant",
          "favoredGear",
          "bugBasics",
          "diseaseBasics",
          "poisonBasics",
          "superiorDocumentation"
        ]
      }),
      possessionApproved: new BooleanField(),
      /** Signature Gear (1) or Trademark Gear (2) on a Favored Gear item, p.197. */
      signatureGear: int(0, { min: 0, max: 2 }),
      cleanAndPolishedReady: new BooleanField(),
      bundleSize: int(1, { min: 1 }),
      gearCategory: str(),
      kitType: str(),
      kitGrade: int(0, { min: 0, max: 3 }),
      kitSize: str(),
      kitNonPortable: new BooleanField(),
      kitLocation: str(),
      reserve: new BooleanField(),
      reserveAcquisition: record("reserveAcquisition", { nullable: true, initial: null }),
      armorMissionGrant: record("armorMissionGrant", { nullable: true, initial: null }),
      bigStickMissionPick: record("bigStickMissionPick", { nullable: true, initial: null }),
      missionCaliberGrant: record("missionCaliberGrant", { nullable: true, initial: null }),
      classGearGrant: record("classGearGrant", { nullable: true, initial: null }),
      common: new BooleanField(),
      /** Gear table columns (pp.226–235), kept as the printed labels. */
      powerRating: str(),
      resultCap: str(),
      effectRange: str(),
      sizeHands: str(),
      battery: str(),
      /** Damage save bonus (p.224); null when the table lists none. */
      damageSave: new NumberField({ required: true, nullable: true, integer: true, initial: null }),
      /** Damage saves this item has failed; its Size decides when that breaks or destroys it. */
      failedSaves: int(0, { min: 0 }),
      complexity: str(),
      year: str(),
      streetValue: str(),
      restricted: new BooleanField(),
      /** Reputation/Net Worth cost, and whether that is the only way to request the item. */
      standingCost: str(),
      standingOnly: new BooleanField(),
      /** Name of the entry this one is an option for. */
      optionOf: str(),
      sourceTable: str(),
      /** The printed row carries a table footnote. */
      noted: new BooleanField(),
      /** Short labels for the row's table footnotes (our wording, not the book's). */
      footnotes: new ArrayField(str()),
      /** Extra items printed as coming with this pick. */
      bundled: str(),
      /** One pick issues a copy to every team member. */
      perTeamMember: new BooleanField(),
      /** Battery use since the last recharge (p.223): hours or uses, uses past depletion, and whether it ran dry. */
      charge: new SchemaField({ used: num(0, { min: 0 }), depletedUses: int(0, { min: 0 }), dry: new BooleanField() }),
      /** A gadget built in this item: its housing Size and installed mechanisms (pp.278–281). */
      gadget: new SchemaField({
        housingSize: str(),
        mechanisms: new ArrayField(
          new SchemaField({
            name: str(),
            caliber: int(0, { min: 0, max: 5 }),
            powerRating: str(),
            complexity: str(),
            skill: str()
          })
        )
      }),
      /** Columns particular to one table, as label/value pairs. */
      stats: new ArrayField(new SchemaField({ label: str(), value: str() }))
    };
  }
}

/** A vehicle taken as gear (Tables 4.16–4.27). The same statistics drive the vehicle Actor on a scene. */
export class VehicleData extends GearData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      ...vehicleStatFields(),
      gearCategory: str("V")
    };
  }
}

export class WeaponData extends GearData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      gearCategory: str("W"),
      proficiency: str("handgun"),
      attackAbility: str(),
      improvised: new BooleanField(),
      ammunitionOnly: new BooleanField(),
      ammunitionKind: str(),
      explosiveAmmunition: new BooleanField(),
      loadedAmmoId: str(),
      shotsLoaded: int(null, { nullable: true, min: 0 }),
      shotsSpare: int(null, { nullable: true, min: 0 }),
      stockpileSize: int(0, { min: 0 }),
      shotWeight: num(0, { min: 0 }),
      upgradeCost: int(0, { min: 0 }),
      upgradeAllowance: int(null, { nullable: true, min: 0 }),
      commonItemCost: int(0, { min: 0 }),
      noStrengthDamage: new BooleanField(),
      useHands: int(0, { min: 0, max: 2 }),
      useFinesse: new BooleanField(),
      grantFinesse: new BooleanField(),
      destroyed: new BooleanField(),
      destroyedByRoll: str(),
      errorState: str(),
      errorStateByRoll: str(),
      damage: str("1d6"),
      error: int(1, { min: 0, max: 20 }),
      threat: int(20, { min: 0, max: 20 }),
      errorThreat: str(),
      ammo: str(),
      ammoChamber: str(),
      ammoCodeChoice: str(),
      ammoCodeOptions: new ArrayField(new StringField()),
      recoil: int(0),
      meleeFamily: str("", {
        choices: [
          "",
          "axe",
          "spear",
          "whip",
          "staff",
          "hammer",
          "twoHandedSword",
          "oneHandedSword",
          "polearm",
          "flail",
          "knife",
          "club"
        ]
      }),
      weaponCategory: str(),
      disassembled: new BooleanField(),
      assemblyHalfActions: int(0, { min: 0 }),
      mountRequirement: str("", { choices: ["", "underbarrel", "optionalUnderbarrel", "tripodOrVehicle"] }),
      fireModes: new ArrayField(new StringField()),
      fireMode: str(),
      stockExtended: new BooleanField(),
      range: num(0, { min: 0 }),
      maxRangeIncrements: int(0, { min: 0 }),
      sizeHands: str(),
      qualities: str(),
      untrainedPenalty: int(-4)
    };
  }

  /** Rollable numeric expression; separately labelled components need their own resolution. */
  get damageFormula() {
    const parsed = weaponDamageExpression(this.damage);
    return parsed && !parsed.componentReview ? parsed.expression : "";
  }

  get isMelee() {
    return ["unarmed", "blunt", "exoticBlunt", "edged", "exoticEdged"].includes(this.proficiency);
  }
}

export class ArmorData extends GearData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      gearCategory: str("S"),
      armorType: str("P"),
      armorSlot: str(),
      sealed: new BooleanField(),
      visionPenalty: new BooleanField(),
      damageReduction: int(0, { min: 0 }),
      /** Legacy storage name: DR against other attacks, not subdual damage. */
      damageReductionSubdual: int(0, { min: 0 }),
      resistances: str(),
      contagionSaveBonus: int(0, { min: 0 }),
      radiationSaveBonus: int(0, { min: 0 }),
      defensePenalty: int(0),
      armorCheck: int(0),
      speedPenalty: int(0),
      notice: str()
    };
  }
}
