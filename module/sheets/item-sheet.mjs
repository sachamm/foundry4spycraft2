import { installEscapeClose } from "./escape-close.mjs";
import { editPortrait } from "../apps/portrait-picker.mjs";
import { ruleName } from "../rules/rule-name.mjs";
import { weaponFocusOptions } from "../rules/feats.mjs";
import { formatRange } from "../rules/outcome-labels.mjs";
import { possessionSourceOptions } from "../rules/favored-gear.mjs";
import { SaveFeedback } from "./save-feedback.mjs";
import { KeepPlace } from "./keep-place.mjs";
import { enrich } from "./enrich.mjs";
import { CANDIDATE_CHOICES, candidatePlan } from "../rules/candidate.mjs";
import { reviewCandidate } from "../apps/candidate.mjs";
import { historicalFeatEligibility } from "../rules/feat-acquisition.mjs";
import { CONTACT_FEATS } from "../rules/contact-feats.mjs";
import { armorTrainingAdjustments } from "../rules/armor-training.mjs";
import { planAmmunitionStockpile } from "../apps/ammunition-planner.mjs";
import { ammunitionConfiguration, compatibleAmmunition } from "../rules/ammunition.mjs";
import { ammunitionState } from "../rules/ammunition-use.mjs";
import { FIRE_MODES, FIREARM_CATEGORIES, weaponFireModes } from "../rules/firearms.mjs";
import {
  equipmentCategory,
  armorSlot,
  gearSourceKind,
  wealthPossessionIneligible,
  wealthPossessionIneligibleWarning
} from "../rules/gear.mjs";
import { pickCategory } from "../rules/mission-gear.mjs";
import { describe as describePrereq } from "../rules/prerequisites.mjs";
import { humanizeTemplate, renderTemplate } from "../rules/formula.mjs";
import { VEHICLE_RULES } from "../rules/tables.mjs";
import { breakState, vehicleClass } from "../rules/vehicles.mjs";
import { deployVehicle, objectSize, rollObjectDamageSave } from "../apps/vehicle-play.mjs";
import {
  issueToTeam,
  chargeStandingCost,
  refundStandingCost,
  useBattery,
  rechargeItem,
  addMechanism,
  removeMechanism,
  rollGadgetSkillCheck,
  repairItem,
  signalCheck
} from "../apps/gear-play.mjs";
import { batteryState, gadgetState, repairPlan } from "../rules/gear-play-rules.mjs";
import { parseStandingCost } from "../rules/standing.mjs";
import { qualityReference } from "../rules/vehicle-play-rules.mjs";
import { loc } from "../i18n.mjs";
import { canApprove, approvalHistory } from "../approvals.mjs";
import { itemSheetTips } from "../rules/surface-tips.mjs";
import { gearTermItems } from "./rule-overrides.mjs";
import { buildExceptionCommitPatch } from "../exceptions.mjs";
import { confirmRuleExceptions } from "../apps/exception-dialog.mjs";
import { ensureTemplates } from "../templates/registry.mjs";
import { fastUpdatePosition } from "./sheet-placement.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;
const TPL = "systems/spycraft2/templates/item";

export { possessionSourceOptions };

export class SpycraftItemSheet extends KeepPlace(HandlebarsApplicationMixin(SaveFeedback(ItemSheetV2))) {
  static DEFAULT_OPTIONS = {
    classes: ["spycraft2", "sheet", "item"],
    position: { width: 560, height: 640 },
    window: { resizable: true },
    form: { submitOnChange: true },
    actions: {
      // Players without Foundry's file browser can still change the picture (module/apps/portrait-picker.mjs).
      editImage: editPortrait,
      reviewCandidate() {
        return reviewCandidate(this.item);
      },
      planAmmunition() {
        return planAmmunitionStockpile(this.item);
      },
      addBonus: SpycraftItemSheet.#onAddBonus,
      removeBonus: SpycraftItemSheet.#onRemoveBonus,
      toChat: SpycraftItemSheet.#onToChat,
      damageSave() {
        return rollObjectDamageSave(this.item);
      },
      deployVehicle() {
        return deployVehicle(this.item);
      },
      issueToTeam() {
        return issueToTeam(this.item);
      },
      chargeStanding() {
        return chargeStandingCost(this.item);
      },
      refundStanding() {
        return refundStandingCost(this.item);
      },
      useBattery() {
        return useBattery(this.item);
      },
      recharge() {
        return rechargeItem(this.item);
      },
      repair() {
        return repairItem(this.item);
      },
      signal() {
        return signalCheck(this.item);
      },
      removeMechanism(event, target) {
        return removeMechanism(this.item, Number(target.dataset.index));
      },
      gadgetSkill(event, target) {
        return rollGadgetSkillCheck(this.item, Number(target.dataset.index));
      }
    }
  };

  static PARTS = {
    header: { template: `${TPL}/item-header.hbs` },
    // The details template follows the item type (_configureRenderParts); feats and origins share the bonuses table.
    details: {
      template: `${TPL}/item-gear.hbs`,
      templates: [
        `${TPL}/parts/bonuses.hbs`,
        `${TPL}/parts/possession-pick.hbs`,
        `${TPL}/parts/gadget.hbs`,
        `${TPL}/parts/acquisition.hbs`,
        "systems/spycraft2/templates/parts/editor.hbs"
      ],
      scrollable: [""]
    }
  };

  _updatePosition(position) {
    return fastUpdatePosition(this, position, pos => super._updatePosition(pos), { minWidth: 320, minHeight: 240 });
  }

  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    parts.details = { ...parts.details, template: `${TPL}/item-${this.item.type}.hbs` };
    return parts;
  }

  async _preRender(context, options) {
    const detailsTpl = `${TPL}/item-${this.item.type}.hbs`;
    await ensureTemplates([`${TPL}/item-header.hbs`, detailsTpl, ...(SpycraftItemSheet.PARTS.details.templates ?? [])]);
    await super._preRender(context, options);
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    installEscapeClose(this);
    if (options.focusField) {
      const field = this.element.querySelector(`[name="${CSS.escape(options.focusField)}"]`);
      for (let parent = field?.parentElement; parent && parent !== this.element; parent = parent.parentElement)
        if (parent.tagName === "DETAILS") parent.open = true;
      this.bringToFront?.();
      field?.scrollIntoView({ block: "center" });
      field?.focus({ preventScroll: true });
      field?.select?.();
    }
    const zone = this.element.querySelector(".gadget-drop");
    if (!zone || !this.isEditable) return;
    zone.addEventListener("dragover", event => event.preventDefault());
    zone.addEventListener("drop", async event => {
      event.preventDefault();
      const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
      if (data?.type !== "Item") return;
      const mechanism = await fromUuid(data.uuid);
      if (mechanism) await addMechanism(this.item, mechanism);
    });
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const item = this.item;
    const sys = item.system;
    const cfg = CONFIG.SPYCRAFT;
    const label = key => game.i18n.localize(key);
    // The few figures this item is used for in play, shown above its form.
    const facts =
      {
        weapon: [
          [label("SPYCRAFT.Damage"), sys.damage],
          [label("SPYCRAFT.Weapon.ErrorRange"), formatRange("error", sys.error)],
          [label("SPYCRAFT.Weapon.ThreatRange"), formatRange("threat", sys.threat)],
          [label("SPYCRAFT.Range"), sys.range ? `${sys.range} ft.` : ""],
          [label("SPYCRAFT.Weapon.Ammo"), sys.ammo],
          [label("SPYCRAFT.Caliber"), cfg.calibers?.[sys.caliber]]
        ],
        armor: [
          [
            label("SPYCRAFT.Template.ActorAgentGear.DamageReduction"),
            `${sys.damageReduction ?? 0}/${sys.damageReductionSubdual ?? 0}`
          ],
          [label("SPYCRAFT.Template.ActorAgentGear.Defense"), sys.defensePenalty],
          [label("SPYCRAFT.Template.ActorAgentGear.CheckPenalty"), sys.armorCheck],
          [label("SPYCRAFT.Template.ActorAgentGear.Speed"), sys.speedPenalty],
          [label("SPYCRAFT.Caliber"), cfg.calibers?.[sys.caliber]]
        ],
        gear: [
          [label("SPYCRAFT.Quantity"), sys.quantity],
          [label("SPYCRAFT.Weight"), sys.weight],
          [label("SPYCRAFT.Caliber"), cfg.calibers?.[sys.caliber]]
        ],
        feat: [[label("SPYCRAFT.Feat.Tree"), cfg.featTrees?.[sys.tree]]],
        class: [
          [label("SPYCRAFT.Vitality"), sys.vitalityDie ? `d${sys.vitalityDie}` : ""],
          [label("SPYCRAFT.SkillPoints"), sys.skillPoints]
        ]
      }[item.type] ?? [];
    const isWeapon = item.type === "weapon";
    const isEquip = isWeapon || item.type === "armor" || item.type === "gear" || item.type === "vehicle";
    const ammoCfg = isWeapon ? ammunitionConfiguration(sys) : null;
    const ammoState = isWeapon ? ammunitionState(sys) : null;
    Object.assign(context, {
      item,
      isGM: game.user?.isGM === true,
      canApprove: canApprove(item),
      approvalHistory: approvalHistory(item),
      // Prefix for element ids, so two open sheets never share one.
      appId: this.id,
      system: sys,
      config: cfg,
      summary: facts
        .filter(([, value]) => value !== undefined && value !== null && value !== "")
        .map(([caption, value]) => ({ caption, value })),
      editable: this.isEditable,
      enrichedDescription: await enrich(sys.description, item),
      bonuses: (sys.bonuses ?? []).map((b, i) => ({ ...b, index: i, label: cfg.bonusTargets[b.target] ?? b.target })),
      bonusTargets: cfg.bonusTargets,
      featTrees: item.type === "feat" ? cfg.featTrees : {},
      proficiencies:
        isWeapon || item.type === "feat" || item.type === "class"
          ? Object.fromEntries(Object.entries(cfg.proficiencies).map(([k, v]) => [k, v.label]))
          : {},
      calibers: cfg.calibers,
      canPlanAmmunition: isWeapon ? compatibleAmmunition(sys, cfg.tables?.ammunitionCatalog ?? []).length > 0 : false,
      ammunitionConfiguration: ammoCfg,
      shotCount: ammoState?.tracked
        ? {
            state: ammoState,
            loaded: loc`Shots loaded (empty: full)`,
            spare: loc`Shots in reserve (empty: the printed supply)`
          }
        : null,
      ammunitionCodeOptions: ammoCfg
        ? Object.fromEntries(ammoCfg.options.map(option => [option.code, option.label]))
        : {},
      hasCollapsibleStock: isWeapon && /\bCLS\b/.test(sys.qualities ?? ""),
      firearmCategories: isWeapon
        ? {
            other: "Other / not a firearm",
            ...Object.fromEntries(Object.entries(FIREARM_CATEGORIES).map(([key, value]) => [key, value.label]))
          }
        : {},
      fireModeOptions: isWeapon
        ? Object.fromEntries(
            weaponFireModes({ ...sys }, item.parent?.system ?? {}).map(key => [key, FIRE_MODES[key] ?? key])
          )
        : {},
      usesProjectiles: isWeapon && /as (arrow|bolt)/i.test(sys.damage ?? ""),
      ammunitionOptions: isWeapon
        ? Object.fromEntries([
            ["", loc`Choose ammunition…`],
            ...(item.parent?.items
              ?.filter(
                i =>
                  i.type === "weapon" &&
                  (i.system.ammunitionOnly || ["Standard arrow", "Explosive arrow"].includes(ruleName(i)))
              )
              .map(i => [i.id, `${i.name} (${i.system.ammunitionKind || "arrow"})`]) ?? [])
          ])
        : {},
      meleeFamilies: isWeapon
        ? {
            "": loc`Unclassified / no family bonus`,
            axe: loc`Axe`,
            spear: loc`Spear`,
            whip: loc`Whip`,
            staff: loc`Staff`,
            hammer: loc`Hammer`,
            twoHandedSword: loc`Two-handed sword`,
            oneHandedSword: loc`One-handed sword`,
            polearm: loc`Polearm`,
            flail: loc`Flail`,
            knife: loc`Knife`,
            club: loc`Club`
          }
        : {},
      gripOptions: isWeapon ? { 0: loc`Normal required grip`, 1: loc`One hand`, 2: loc`Both hands` } : {},
      // Personal-gear source and signature level (templates/item/parts/acquisition.hbs); labels are localized there.
      possessionSources: isEquip
        ? possessionSourceOptions(this.item, {
            "": "SPYCRAFT.Template.ItemItemGear.UnclassifiedNotAPossession",
            wealth: "SPYCRAFT.Template.ItemItemGear.WealthPossessionsAllowance",
            gcGrant: "SPYCRAFT.Template.ItemItemGear.AdditionalGCGrantedPossession",
            favoredGear: "SPYCRAFT.Template.ItemItemGear.FavoredGearPossession",
            bugBasics: "SPYCRAFT.Template.ItemItemGear.BugBasicsPossession",
            diseaseBasics: "SPYCRAFT.Template.ItemItemGear.DiseaseBasicsPossession",
            poisonBasics: "SPYCRAFT.Template.ItemItemGear.PoisonBasicsPossession",
            superiorDocumentation: "SPYCRAFT.Template.ItemItemGear.SuperiorDocumentationPossession"
          })
        : {},
      signatureLevels: isEquip
        ? {
            0: "SPYCRAFT.Template.ItemItemGear.SignatureGearNone",
            1: "SPYCRAFT.Template.ItemItemGear.SignatureGearOne",
            2: "SPYCRAFT.Template.ItemItemGear.SignatureGearTwo"
          }
        : {},
      pickOptions: isEquip
        ? Object.fromEntries([["", "—"], ...Object.entries(cfg.gearPicks).map(([k, v]) => [k, `${k} — ${v}`])])
        : {},
      originTypes:
        item.type === "origin"
          ? Object.fromEntries(Object.entries(cfg.originTypes).map(([k, v]) => [k, game.i18n.localize(v)]))
          : {}
    });

    if (sys.ammunitionOnly) {
      context.calibers = { ...cfg.calibers, 0: loc`Ammunition stockpile (no Caliber pick)` };
      context.pickOptions = { "": "— " + loc`(upgrade/Common Item stockpile)` };
      if (sys.pick) context.pickOptions[sys.pick] = loc`${sys.pick} — review legacy ammunition pick`;
    }
    if (sys.fireMode && !Object.hasOwn(context.fireModeOptions, sys.fireMode))
      context.fireModeOptions[sys.fireMode] = loc`Unavailable mode — review choice`;
    if (sys.loadedAmmoId && !Object.hasOwn(context.ammunitionOptions, sys.loadedAmmoId))
      context.ammunitionOptions[sys.loadedAmmoId] = loc`Missing ammunition — review link`;
    if (["weapon", "armor", "gear", "vehicle"].includes(item.type)) {
      const category = equipmentCategory(item),
        paidWith = pickCategory(item);
      if (category)
        context.pickOptions = Object.fromEntries(
          Object.entries(context.pickOptions).filter(([key]) => !key || key === "CHA" || key === paidWith)
        );
      if (sys.pick && !Object.hasOwn(context.pickOptions, sys.pick))
        context.pickOptions[sys.pick] = `${sys.pick} — review category`;
      if (
        sys.possessionSource === "wealth" &&
        ((item.actor?.system.wealth?.possessions?.budget?.campaign?.extraI ?? 0) > 0 || sys.campaignBonusOf)
      ) {
        context.campaignBonusOptions = Object.fromEntries([
          ["", loc`Ordinary Possessions pick`],
          ...(item.actor?.items ?? [])
            .filter(
              i =>
                i.id !== item.id &&
                i.system?.possessionSource === "wealth" &&
                !i.system.campaignBonusOf &&
                equipmentCategory(i) === category
            )
            .map(i => [i.id, i.name])
        ]);
        if (sys.campaignBonusOf && !Object.hasOwn(context.campaignBonusOptions, sys.campaignBonusOf))
          context.campaignBonusOptions[sys.campaignBonusOf] = loc`Missing source Possession — review link`;
      } else if (
        !sys.possessionSource &&
        (sys.campaignBonusOf || (!sys.pick && item.actor?.system.campaignMissionBonusPicks?.sources?.length))
      ) {
        context.campaignBonusOptions = Object.fromEntries([
          ["", loc`No extra mission-item source`],
          ...(item.actor?.system.campaignMissionBonusPicks?.sources ?? [])
            .filter(
              source =>
                source.id !== item.id && source.category === category && (!source.type || source.type === item.type)
            )
            .map(source => [source.id, source.name])
        ]);
        if (sys.campaignBonusOf && !Object.hasOwn(context.campaignBonusOptions, sys.campaignBonusOf))
          context.campaignBonusOptions[sys.campaignBonusOf] = loc`Unavailable mission source — review link`;
        context.campaignBonusLabel = loc`Big Budget extra Caliber I mission item from`;
        context.campaignBonusHint = loc`This extra item uses no paid mission pick. Its source must supply an unused bonus pick in the same gear category.`;
      }
      if (item.type === "vehicle")
        context.vehiclePossessionSources = possessionSourceOptions(item, {
          "": loc`Unclassified — not a Possession`,
          wealth: loc`Wealth Possessions allowance`,
          gcGrant: loc`Additional GC-granted Possession`
        });
      if (
        context.vehiclePossessionSources &&
        sys.possessionSource &&
        !Object.hasOwn(context.vehiclePossessionSources, sys.possessionSource)
      )
        context.vehiclePossessionSources[sys.possessionSource] = loc`${sys.possessionSource} — review source`;
      if (sys.possessionSource === "wealth" && wealthPossessionIneligible(item))
        context.wealthPossessionWarning = wealthPossessionIneligibleWarning(item);
      if (
        item.type === "gear" &&
        item.flags?.spycraft2?.sampleAmmunition &&
        gearSourceKind(item, [...(item.actor?.items ?? [])]) === "included"
      )
        context.includedAmmunitionNote = loc`Included weapon ammunition stockpile: requires no Possession, mission pick or Common Item.`;
    }
    if (item.type === "armor" && item.actor) {
      const adjusted = armorTrainingAdjustments(item, item.actor.system.armorTraining, armorSlot(item));
      if (adjusted.applies) context.armorTraining = adjusted;
    }
    if (item.type === "feat") {
      context.acquisitionSources = Object.fromEntries([
        ["", loc`Career/origin/other feat choice`],
        ...(item.actor?.system.featAcquisitionSources ?? []).map(source => [source.id, source.label])
      ]);
      context.trainingSkills =
        ruleName(item) === "Training"
          ? Object.entries(cfg.skills).map(([key, value]) => ({
              key,
              name: value.name,
              points: sys.trainingSkills?.[key] ?? 0
            }))
          : null;
      const basicChoices = Object.keys(cfg.tables.basicSkillFeats ?? {});
      if (item.actor?.system.classLevels?.virtuoso) basicChoices.push("Field of Expertise");
      const choiceLists = {
        Candidate: CANDIDATE_CHOICES,
        "Armor Basics": { P: loc`Partial`, M: loc`Moderate`, F: loc`Full` },
        "Armor Mastery": { P: loc`Partial`, M: loc`Moderate`, F: loc`Full` },
        "Extra Gear": {
          E: loc`Electronics`,
          G: loc`Gadgets`,
          R: loc`Resources`,
          S: loc`Security`,
          T: loc`Tradecraft`,
          V: loc`Vehicles`,
          W: loc`Weapons`
        },
        "Weapon Focus": item.actor
          ? weaponFocusOptions(item.actor.system, cfg)
          : Object.fromEntries(
              Object.entries(cfg.proficiencies)
                .filter(([key]) => key !== "unarmed")
                .map(([key, value]) => [key, value.label])
            ),
        "Martial Arts": cfg.abilities,
        "Unlocked Potential": Object.fromEntries(Object.entries(cfg.skills).map(([key, v]) => [key, v.name]))
      };
      for (const name of [
        "Advanced Skill Mastery",
        "Grand Skill Mastery",
        "Perfect Skill Mastery",
        "Talented",
        "False Start",
        "Mark of a Professional",
        "Practice Makes Perfect"
      ])
        choiceLists[name] = Object.fromEntries(basicChoices.map(name => [name, name]));
      const known = ruleName(item);
      context.choiceOptions = choiceLists[known];
      if (known === "Candidate") {
        context.candidateBasis = sys.candidateBasis;
        context.canReviewCandidate = item.isOwner && game.user?.isGM && item.parent?.type === "agent";
        try {
          candidatePlan(item.parent?.system ?? {}, item);
        } catch (error) {
          context.candidateReview = error.message;
        }
      }
      if (Object.hasOwn(CONTACT_FEATS, known)) {
        context.contactFeatTheme = CONTACT_FEATS[known];
        const names = (item.actor?.system.contacts ?? []).map(c => c.name).filter(n => n?.trim());
        if (names.length) {
          context.choiceOptions = Object.fromEntries(names.map(n => [n, n]));
          if (sys.choice && !Object.hasOwn(context.choiceOptions, sys.choice))
            context.choiceOptions[sys.choice] = sys.choice + " — review contact";
        }
      }
      if (
        ["Armor Basics", "Armor Mastery"].includes(known) &&
        sys.choice &&
        !Object.hasOwn(context.choiceOptions, sys.choice)
      )
        context.choiceOptions = {
          ...context.choiceOptions,
          [sys.choice]: loc`${sys.choice} — existing choice; review its type`
        };
      context.historicalReview = !!item.actor && (!sys.acquisitionCheck?.ok || !historicalFeatEligibility(sys).ok);
      context.featKinds = { permanent: loc`Permanent`, temporary: loc`Temporary`, virtual: loc`Virtual` };
      context.prereqText = describePrereq(sys.prerequisites) || "—";
      context.prereqJSON = sys.prerequisites ? JSON.stringify(sys.prerequisites, null, 1) : "";
      if (item.actor?.type === "agent") context.status = item.actor.system.featStatus?.[item.id];
    }
    if (item.type === "class") {
      context.classSkills = sys.classSkills.map(k => cfg.skills[k]?.name ?? k).join(", ");
      context.requirementsText = describePrereq(sys.requirements);
      context.lists = (sys.choiceLists ?? []).map(L => ({
        ...L,
        levels: sys.choiceSchedule
          .filter(s => s.list === L.key)
          .map(s => s.level)
          .join(", ")
      }));
      const rd = item.actor?.type === "agent" ? item.actor.getRollData() : null;
      context.abilities = (sys.abilities ?? []).map(a => ({
        ...a,
        text: rd ? renderTemplate(a.description, rd) : humanizeTemplate(a.description)
      }));
      context.grants = (sys.featGrants ?? []).map(g => `${g.feat} (${g.level})`).join(", ");
      context.levelBonuses = (sys.bonuses ?? [])
        .map(b => `${cfg.bonusTargets[b.target] ?? b.target} ${b.value}${b.level ? ` @ ${b.level}` : ""}`)
        .join("; ");
    }
    if (item.type === "origin") context.grantsText = (sys.grants ?? []).join(", ");
    // Any gear, weapon or armor pick can be a gadget's Housing (p.278).
    context.gadget = ["gear", "weapon", "armor"].includes(item.type)
      ? {
          ...gadgetState(
            { housingSize: sys.gadget?.housingSize || "", mechanisms: sys.gadget?.mechanisms ?? [] },
            { itemDamageSave: sys.damageSave }
          ),
          mechanisms: (sys.gadget?.mechanisms ?? []).map((m, index) => ({
            ...m,
            index,
            skillCheck: /^Skill check/.test(m.name)
          })),
          canHouse: !(sys.gearCategory === "G" && !/^Gadget housing/.test(item.name))
        }
      : null;
    context.housingOptions = {
      "": "—",
      N: loc`Nuisance`,
      F: loc`Fine`,
      D: loc`Diminutive`,
      T: loc`Tiny`,
      S: loc`Small`,
      M: loc`Medium`,
      L: loc`Large`,
      H: loc`Huge`,
      G: loc`Gargantuan`,
      C: loc`Colossal`,
      E: loc`Enormous`,
      V: loc`Vast`
    };
    // Gear table values, vehicle statistics and Damage save state.
    if (["gear", "vehicle"].includes(item.type)) {
      const size = objectSize(item);
      context.hasGearStats =
        [
          "powerRating",
          "resultCap",
          "effectRange",
          "sizeHands",
          "battery",
          "complexity",
          "year",
          "streetValue",
          "standingCost"
        ].some(key => sys[key]) ||
        sys.damageSave !== null ||
        sys.stats.length > 0;
      context.hasDamageSave = Number.isSafeInteger(sys.damageSave);
      context.breakState = breakState(size, sys.failedSaves ?? 0);
      const standingCost = parseStandingCost(sys.standingCost),
        standingCharge = item.getFlag("spycraft2", "standingCharge");
      context.standing =
        standingCost && item.parent
          ? {
              cost: standingCost,
              netWorthLabel: `$${standingCost.netWorth.toLocaleString("en-US")}`,
              charge: standingCharge,
              canCharge: item.parent.isOwner && !standingCharge,
              canRefund: game.user.isGM && !!standingCharge
            }
          : null;
      // Battery life, gadget housing, repairs and signals (pp.223–224, 276–281).
      const battery = batteryState(sys.battery, sys.charge);
      context.battery = battery
        ? {
            ...battery,
            remainingLabel: Math.round(battery.remaining * 100) / 100,
            unit: battery.kind === "time" ? "hours" : "uses"
          }
        : null;
      const repair = repairPlan(item);
      context.repair = repair.possible && item.parent ? repair : null;
      context.hasSignal = Number(sys.powerRating) > 0 && !!sys.effectRange && sys.gearCategory === "E";
      context.canIssueTeam =
        game.user.isGM && !!item.parent && sys.perTeamMember && !item.getFlag("spycraft2", "issuedFrom");
    }
    if (item.type === "vehicle") {
      context.vehicleClassOptions = {
        "": "—",
        ...Object.fromEntries(VEHICLE_RULES.classes.map(c => [c.code, c.label]))
      };
      context.vehicleClassInfo = vehicleClass(sys.vehicleClass);
      context.vehicleQualities = qualityReference(sys.qualities);
      context.pickOptions = Object.fromEntries(
        Object.entries(context.pickOptions).filter(([key]) => !key || key === "V" || key === "CHA")
      );
    }
    context.tips = itemSheetTips({
      item,
      breakState: context.breakState,
      repair: context.repair,
      battery: context.battery,
      armorTraining: context.armorTraining
    });
    return context;
  }

  _prepareSubmitData(event, form, formData, updateData) {
    const flat = formData.object;
    const bonuses = (this.item.system.bonuses ?? []).map(b => ({ ...b }));
    let changed = false;
    for (const [k, v] of Object.entries(flat)) {
      const m = k.match(/^bonuses\.(\d+)\.(\w+)$/);
      if (m) {
        if (bonuses[m[1]]) bonuses[m[1]][m[2]] = m[2] === "level" ? Number(v) || 0 : v;
        changed = true;
        delete flat[k];
      }
    }
    if (changed) flat["system.bonuses"] = bonuses;
    if ("grantsText" in flat) {
      flat["system.grants"] = String(flat.grantsText)
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
      delete flat.grantsText;
    }
    if ("prereqJSON" in flat) {
      const txt = String(flat.prereqJSON).trim();
      try {
        flat["system.prerequisites"] = txt ? JSON.parse(txt) : null;
      } catch {
        ui.notifications.error(game.i18n.localize("SPYCRAFT.Feat.BadPrereqJSON"));
      }
      delete flat.prereqJSON;
    }
    return super._prepareSubmitData(event, form, formData, updateData);
  }

  /**
   * A hand edit to the terms of mission gear an agent carries asks first (player-experience.md §9.1): nothing is
   * written until the owner or GC proceeds, and the override is then noted on the agent.
   */
  async _processSubmitData(event, form, submitData, options = {}) {
    const actor = this.item.parent,
      judge = () => gearTermItems(this.item, submitData);
    let items = judge(),
      asked = false;
    while (items.length) {
      asked = true;
      const { decision } = await confirmRuleExceptions({ actor, items, mode: "discrete" });
      if (decision !== "proceed") {
        // Put the fields back to what the item holds.
        await this.render();
        return;
      }
      // Another save can land while the dialog is open: the answer holds only for the change it showed.
      const now = judge();
      if (JSON.stringify(now) === JSON.stringify(items)) break;
      items = now;
    }
    // The form was read before the question: once it has been asked, only the reviewed terms are written, so a
    // save that landed meanwhile is not undone by the older snapshot.
    if (asked && !items.length) {
      // The terms were settled by another save while the question stood: nothing is left to write.
      await this.render();
      return;
    }
    const result = await super._processSubmitData(
      event,
      form,
      asked ? Object.fromEntries(items.map(row => [row.field, row.value])) : submitData,
      options
    );
    if (!asked) return result;
    const log = buildExceptionCommitPatch(actor, items);
    if (Object.keys(log).length) await actor.update(log);
    return result;
  }

  static async #onAddBonus() {
    // A row just typed in may still be saving: the new list is built on what that save leaves, not on the old rows.
    await this.whenSaved();
    const bonuses = [...(this.item.system.bonuses ?? []).map(b => ({ ...b })), { target: "", value: "0", level: 0 }];
    return this.item.update({ "system.bonuses": bonuses });
  }

  static async #onRemoveBonus(event, target) {
    await this.whenSaved();
    const bonuses = (this.item.system.bonuses ?? []).map(b => ({ ...b }));
    bonuses.splice(Number(target.dataset.index), 1);
    return this.item.update({ "system.bonuses": bonuses });
  }

  static #onToChat() {
    return this.item.toChat();
  }
}
