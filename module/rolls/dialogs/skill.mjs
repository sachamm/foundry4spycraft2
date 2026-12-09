/**
 * The "skill" roll dialog, drawn from templates/rolls/skill-options.hbs (HBS-05, #248). A rule adds its own piece by
 * registering a `dialog` contributor for "skill" with an `at` between the positions it belongs with; the template's
 * slots place it. SKILL_DIALOG.anchors gives the position just inside the end of each named section.
 */
import { rollPipeline } from "../../rules/roll-pipeline.mjs";
import { combatStanceState } from "../../rules/combat-stance.mjs";
import { isResourceLock } from "../../services/transactions.mjs";
import { possessionUnavailable } from "../../rules/gear.mjs";
import { FOG_SMOKE, AMBIENT_LIGHT } from "../../rules/senses.mjs";
import { LOCAL_HERO_OPPOSITION_SKILLS, TERRAIN_TYPES } from "../../rules/terrain.mjs";
import { TRACKING_SURFACES } from "../../rules/tracking.mjs";
import { attributeCollapsePlan } from "../../rules/attributes.mjs";
import { fieldsMarkup } from "../../dialog-fields.mjs";
import { loc } from "../../i18n.mjs";
import { renderRollDialog } from "../dialog-templates.mjs";

/** The sections still built from field lists, each shown only for the checks it belongs to. */
const fieldSections = {
  grappleFields: ({ key }) =>
    key === "athletics"
      ? fieldsMarkup([
          {
            details: loc`Grapple proficiency and Size`,
            fields: [
              {
                fieldset: loc`Opposed Athletics (pp.347,357)`,
                fields: [
                  {
                    select: "grappleProficient",
                    label: loc`Applicable proficiency`,
                    blank: loc`Choose for this Grapple`,
                    options: [
                      ["true", loc`Proficient`],
                      ["false", loc`Not proficient: two full actions, error +2`]
                    ]
                  },
                  {
                    number: "grappleSizeDifference",
                    label: loc`My Size categories minus opponent Size categories`,
                    step: 1,
                    min: -20,
                    max: 20,
                    value: 0
                  },
                  {
                    check: "grappleContextConfirmed",
                    agreed: true,
                    label: loc`The GC confirms the participants, applicable proficiency and Size difference`
                  },
                  {
                    note: loc`Each larger participant gains +4 per Size category on their own check. This check uses Grasp and Armor Check Penalty; static-restraint Escape has separate rules.`
                  }
                ]
              }
            ]
          }
        ])
      : "",
  complexAnalysisFields: ({ actor, key }) =>
    key === "analysis" && actor.system.activeFeatNames?.some(n => ["Forensic Genius", "Tracking Mastery"].includes(n))
      ? fieldsMarkup([
          {
            fieldset: loc`Complex Analysis challenge count`,
            fields: [
              { check: "complexAnalysisTask", label: loc`Declare an unrecorded Complex Analysis Task` },
              {
                number: "analysisBaseChallenges",
                label: loc`GC’s unmodified number of Challenges`,
                requiredWhen: "complexAnalysisTask=on;analysisTaskId=",
                min: 2,
                step: 1
              },
              {
                note: loc`Forensic Genius reduces the required count by 2; Tracking Mastery reduces an Analysis/Forensics task by 1(minimum 1 after all reductions). A selected logged task supplies its own count; use this declaration only for an unrecorded task (pp.207,209).`
              }
            ]
          }
        ])
      : "",
  threatenFields: ({ actor, key }) =>
    ["intimidate", "resolve"].includes(key)
      ? fieldsMarkup([
          {
            details: loc`Threaten action / response (pp.180,361)`,
            fields: [
              {
                note: loc`Choose Threaten (Intimidate/Wis) or Resist Threaten (Resolve/Wis) above. These are opposed checks with Hearing and Language tags; taking 10/20 is unavailable. The GC resolves the opposed outcome, stress/fright and next-attack effects.`
              },
              { text: "threatenOpponentName", label: loc`Opposing character name`, maxlength: 200 },
              { check: "threatenOpponentConfirmed", label: loc`The named character is my opponent` },
              {
                check: "threatenContextConfirmed",
                agreed: true,
                label: loc`The GC confirms these Threaten circumstances and participants`
              },
              {
                select: "threatenWeaponId",
                label: loc`Held/readied ranged weapon for CQB benefits`,
                blank: loc`None`,
                options: (actor.system.readiedRangedWeapons ?? []).map(w => [w.id, w.name])
              },
              ...(key === "intimidate"
                ? [
                    {
                      number: "threatenDistanceFeet",
                      label: loc`Measured target distance (ft.)`,
                      min: 0,
                      step: "any"
                    },
                    {
                      number: "threatenVitalityLoss",
                      label: loc`Vitality lost to my attacks`,
                      min: 0,
                      step: 1,
                      value: 0
                    },
                    {
                      number: "threatenWoundLoss",
                      label: loc`Wounds lost to my attacks`,
                      min: 0,
                      step: 1,
                      value: 0
                    },
                    {
                      check: "threatenInjuryFromYourAttacksConfirmed",
                      agreed: true,
                      label: loc`The GC confirms these losses were caused by my attacks`
                    },
                    actor.system.activeFeatNames?.includes("Spirit Moves") && {
                      check: "threatenOneWarning",
                      label: loc`One Warning (Spirit Moves): Threaten an uninjured target, once per opponent per combat`
                    },
                    {
                      note: loc`The target must have lost 5 vitality or 1 wound to your attacks. CQB Mastery waives this requirement while you hold a readied ranged weapon. Glint of Madness waives it without requiring a weapon. Use your own Initiative Count.`
                    }
                  ]
                : [
                    {
                      check: "threatenIncomingLegalConfirmed",
                      agreed: true,
                      label: loc`The GC confirms this responds to a legal incoming Threaten action, including the attacker’s CQB Range and prior-injury requirement or exception`
                    }
                  ])
            ]
          }
        ])
      : "",
  hideMovementFields: ({ key }) =>
    key === "sneak"
      ? fieldsMarkup([
          {
            details: loc`Included Hide ground movement`,
            fields: [
              {
                note: loc`For a rolled Sneak/Hide check. This includes the ground movement check modifier and separate error increase. Ghost Basics doubles the included current-Speed allowance. Resolve other movement modes separately.`
              },
              { check: "hideMovement", label: loc`Declare movement included in this Hide action` },
              { number: "hideDistanceFeet", label: loc`Counted movement (ft.)`, min: 0, step: "any", value: 0 },
              { check: "hideAdjacentThreat", label: loc`Starting adjacent to a threatening opponent` },
              { check: "hidePassesThreat", label: loc`Continuing after entering threatening adjacency` },
              {
                check: "hideRouteConfirmed",
                agreed: true,
                label: loc`The GC confirms this ordinary ground route, counted distance and terrain costs; no balancing, climbing, swimming or water entry/exit`
              },
              {
                check: "hideActionConfirmed",
                agreed: true,
                label: loc`Take the legal action required for Hide (normally one full action)`
              }
            ]
          }
        ])
      : "",
  ghostFields: ({ actor, key }) =>
    key === "sneak" && actor.system.activeFeatNames?.includes("Ghost Basics")
      ? fieldsMarkup([
          {
            details: loc`Ghost Basics Hide targets`,
            fields: [
              { note: loc`Only Sneak/Hide. Normal strongest-positive synergy stacking applies.` },
              {
                select: "ghostHideTargetKind",
                label: loc`Hide target type`,
                blank: loc`No Ghost Basics target synergy`,
                options: [
                  ["sensor", loc`Security sensor`],
                  ["living", loc`Living opponent`],
                  ["both", loc`Both security sensors and living opponents`]
                ]
              },
              { text: "ghostHideTargetName", label: loc`Sensor / living opponent`, maxlength: 200 },
              {
                check: "ghostHideConfirmed",
                agreed: true,
                label: loc`The GC confirms this Hide check evades the named target types`
              }
            ]
          }
        ])
      : "",
  closedCourseFields: ({ actor, key }) =>
    key === "impress" && actor.system.activeFeatNames?.includes("Professional Driver - Closed Course")
      ? fieldsMarkup([
          {
            fieldset: loc`Professional Driver — Closed Course`,
            fields: [
              { check: "closedCourseSeesYou", label: loc`The target has line of sight to you` },
              { check: "closedCourseSeesVehicle", label: loc`The target has line of sight to your vehicle` },
              { note: loc`Both are required for Acrobatics or Drive synergy (p.193).` }
            ]
          }
        ])
      : "",
  contactFields: ({ actor, key }) =>
    key === "networking"
      ? fieldsMarkup([
          {
            select: "contactName",
            label: loc`Contact being called`,
            blank: loc`Unspecified / not a Contact check`,
            options: (actor.system.contacts ?? []).filter(c => c.name?.trim()).map(c => [c.name, c.name])
          },
          {
            number: "contactThreatLevel",
            label: loc`Current mission Threat Level (for the selected Contact check)`,
            requiredWhen: "check=contact;contactName!=",
            min: 1,
            max: 20,
            step: 1
          },
          {
            note: loc`For a contact feat’s initial associate, select their uniquely named Training record and configure that feat’s primary contact and GC-approved theme.`
          }
        ])
      : "",
  charmerFields: ({ actor, key }) =>
    key === "impress" && actor.system.activeFeatNames?.includes("Charmer")
      ? fieldsMarkup([
          {
            fieldset: loc`Charmer — Influence timing (p.202)`,
            fields: [
              { check: "charmer", label: loc`Use Charmer` },
              { text: "charmerTarget", label: loc`NPC name`, maxlength: 200 },
              {
                select: "charmerDisposition",
                label: loc`Disposition toward you`,
                blank: loc`Choose disposition`,
                options: [
                  ["neutral", loc`Neutral`],
                  ["intrigued", loc`Intrigued`],
                  ["friendly", loc`Friendly`]
                ]
              },
              {
                select: "charmerDuration",
                label: loc`Influence duration`,
                options: [
                  ["quick", loc`Quick: scene benefit (normally 1 minute)`],
                  ["slow", loc`Slow: mission benefit (normally 10 minutes)`]
                ]
              },
              {
                check: "charmerNPCConfirmed",
                agreed: "charmer=on",
                label: loc`GC confirms this named NPC and their disposition toward me`
              },
              {
                note: loc`Select one Influence timing feat. Actions and resulting disposition remain resolved at the table.`
              }
            ]
          }
        ])
      : "",
  hardCoreFields: ({ actor, key }) =>
    key === "impress" && actor.system.activeFeatNames?.includes("Hard Core")
      ? fieldsMarkup([
          {
            fieldset: loc`Hard Core — Influence timing (p.203)`,
            fields: [
              { check: "hardCore", label: loc`Use Hard Core` },
              { text: "hardCoreTarget", label: loc`NPC name`, maxlength: 200 },
              {
                select: "hardCoreDisposition",
                label: loc`Disposition toward you`,
                blank: loc`Choose disposition`,
                options: [
                  ["aloof", loc`Aloof`],
                  ["unfriendly", loc`Unfriendly`],
                  ["hostile", loc`Hostile`]
                ]
              },
              {
                select: "influenceDuration",
                label: loc`Influence duration`,
                options: [
                  ["quick", loc`Quick: scene benefit (normally 1 minute)`],
                  ["slow", loc`Slow: mission benefit (normally 10 minutes)`]
                ]
              },
              {
                check: "hardCoreNPCConfirmed",
                agreed: "hardCore=on",
                label: loc`GC confirms this named NPC and their disposition toward me`
              },
              {
                note: loc`The single chosen time reduction applies before taking 10/20 or Cross-Check. Actions and resulting disposition remain resolved at the table.`
              }
            ]
          }
        ])
      : "",
  wheelFields: ({ actor }) =>
    actor.system.activeFeatNames?.includes("One Hand on the Wheel")
      ? fieldsMarkup([
          {
            fieldset: loc`One Hand on the Wheel`,
            fields: [
              {
                check: "wheelFreeManeuver",
                label: loc`Use a free Maneuver (${actor.limitedUseStatus.find(s => s.id === "oneHandManeuver")?.remaining ?? 0} / ${actor.limitedUseStatus.find(s => s.id === "oneHandManeuver")?.limit ?? 0} uses this scene; Maneuver checks only)`
              },
              {
                check: "wheelFreeActionConfirmed",
                agreed: "wheelFreeManeuver=on",
                label: loc`The GC confirms this legal Maneuver may be a free action now (my Initiative Count in combat)`
              }
            ]
          }
        ])
      : "",
  timingFields: () =>
    fieldsMarkup([
      {
        select: "timingReduction",
        label: loc`Time reduction (one source, p.102)`,
        options: [
          ["auto", loc`Choose fastest available (review minima for variable times)`],
          ["none", loc`No reduction`],
          ["take10", loc`Normal-time take 10 (class ability / forte)`],
          ["falseStart", loc`False Start (take 20)`],
          ["professional", loc`Mark of a Professional (unopposed)`],
          ["class", loc`Applicable class time reduction`],
          ["ambushMastery", loc`Ambush Mastery (quick ambush; error +2)`],
          ["ambushSupremacy", loc`Ambush Supremacy (slow ambush; error +2)`],
          ["irresistible", loc`Simply Irresistible (Impress/Networking)`],
          ["contactMission", loc`Lower-Threat mission Contact time`],
          ["contactFeat", loc`Initial contact feat (chosen contact)`],
          ["charmer", loc`Charmer (confirmed Influence NPC)`],
          ["hardCore", loc`Hard Core (confirmed Influence NPC)`],
          ["solution", loc`10-Second Solution (declare below)`],
          ["questionsI", loc`All the Right Questions I (Field Analyst 3; error +1)`],
          ["questionsII", loc`All the Right Questions II (Field Analyst 7; error +2)`]
        ]
      },
      { check: "unopposed", label: loc`Unopposed check` }
    ]),
  manhuntFields: ({ actor }) =>
    actor.system.activeFeatNames?.some(n => ["Always Get Your Man", "Escape and Evasion Training"].includes(n))
      ? fieldsMarkup([
          {
            select: "manhuntRole",
            label: loc`Role for this manhunt check`,
            blank: loc`Not a manhunt`,
            options: [
              ["predator", loc`Predator`],
              ["prey", loc`Prey`]
            ]
          },
          {
            select: "chaseRole",
            label: loc`Role for this chase Maneuver`,
            blank: loc`Not a chase Maneuver`,
            options: [
              ["predator", loc`Predator`],
              ["prey", loc`Prey`]
            ]
          }
        ])
      : "",
  coverIdentityFields: ({ actor, key }) =>
    key === "bluff" && actor.system.activeFeatNames?.includes("Superior Documentation")
      ? fieldsMarkup([
          {
            fieldset: loc`Superior Documentation`,
            fields: [
              { check: "usingCoverIdentity", label: loc`Use the +1 gear bonus while using a cover identity` },
              { text: "coverIdentityName", label: loc`Cover identity name`, maxlength: 200 },
              {
                check: "coverIdentityConfirmed",
                agreed: "usingCoverIdentity=on",
                label: loc`The GC confirms you are using this cover identity for this Bluff check`
              }
            ]
          }
        ])
      : "",
  bugFields: ({ actor, key }) =>
    ["sleightOfHand", "sneak"].includes(key) && actor.system.activeFeatNames?.includes("Bug Basics")
      ? fieldsMarkup([
          {
            fieldset: loc`Bug Basics — Stash Item only`,
            fields: [
              { check: "concealingBug", label: loc`Use the +2 gear bonus to conceal a bug` },
              { text: "bugName", label: loc`Bug name`, maxlength: 200 },
              {
                check: "bugConcealmentConfirmed",
                agreed: "concealingBug=on",
                label: loc`The GC confirms this Stash Item check conceals this bug`
              }
            ]
          }
        ])
      : ""
};

/** Whether the Complex Analysis section shows: an Analysis check, or Resolve while a pressured task is active. */
const pressuredTask = actor =>
  Object.values(actor.system.analysisTasks ?? {}).some(t => t.pressured && t.status === "active");

/** What the template shows, from the acting character, the check and the roll's values so far. */
export function skillDialogContext(context) {
  const { actor, key, choices = "", abilities = "", restraintRollSource = { sources: [] } } = context;
  const sources = key === "athletics" ? (restraintRollSource?.sources ?? []) : [];
  const taskPressure = key === "resolve" && pressuredTask(actor);
  return {
    ...Object.fromEntries(Object.entries(fieldSections).map(([name, render]) => [name, render(context)])),
    choices,
    abilities,
    restraintSources: sources.map(s => s.name ?? s.id).join(", "),
    severalRestraints: sources.length > 1,
    analysisTasks:
      key === "analysis" || taskPressure
        ? {
            list: Object.entries(actor.system.analysisTasks ?? {})
              .filter(([, t]) => t.status === "active" && (key === "analysis" || t.pressured))
              .map(([id, t]) => ({ id, title: t.title, completed: t.completed, required: t.requiredChallenges }))
          }
        : null,
    taskPressure,
    stanceHide: key === "sneak" && ["side", "stalking"].includes(combatStanceState(actor.system)?.key),
    skills: Object.entries(CONFIG.SPYCRAFT.skills).map(([id, skill]) => ({ key: id, name: skill.name })),
    weapons: (actor.items?.filter(i => i.type === "weapon") ?? []).map(i => ({ id: i.id, name: i.name })),
    proficiencies: Object.entries(CONFIG.SPYCRAFT.proficiencies)
      .filter(([id]) => id !== "unarmed")
      .map(([id, n]) => ({ key: id, label: n.label ?? n })),
    gear: (
      actor.items?.filter(
        item =>
          ["weapon", "armor", "gear"].includes(item.type) &&
          !isResourceLock(item) &&
          !item.system.reserve &&
          !item.system.destroyed &&
          item.system.quantity !== 0 &&
          !possessionUnavailable(item.system)
      ) ?? []
    ).map(item => ({ id: item.id, name: item.name })),
    seductive: (actor.system.originEffects ?? []).some(effect => effect.qualityKey === "seductive"),
    paranoid: Boolean(actor.system.campaignEffects?.socialCheckMorale),
    manhuntPrey:
      key === "blend" &&
      actor.system.activeFeatNames?.some(n => ["Gorgeous", "The Look", "Simply Irresistible"].includes(n)),
    fogSmoke: Object.entries(FOG_SMOKE).map(([id, row]) => ({ id, label: row.label })),
    ambientLight: Object.entries(AMBIENT_LIGHT).map(([id, row]) => ({ id, label: row.label })),
    localHeroSkills: LOCAL_HERO_OPPOSITION_SKILLS.map(id => ({ key: id, name: CONFIG.SPYCRAFT.skills[id].name })),
    terrains: Object.entries(TERRAIN_TYPES).map(([id, label]) => ({ id, label })),
    trackingSurfaces: Object.entries(TRACKING_SURFACES).map(([id, row]) => ({ id, label: row.label })),
    iCanSwim: actor.system.activeFeatNames?.includes("I Can Swim"),
    keyAbilities: ["str", "dex", "con", "int", "wis", "cha"].map(id => ({ key: id, label: id.toUpperCase() })),
    brightIdeaSources: actor.limitedUseStatus
      .filter(s => s.workflow === "brightIdea")
      .map(s => ({ id: s.id, name: s.name, remaining: s.remaining })),
    fundingControl: actor.actionDiceFundingControl(),
    surchargeControl: actor.actionDiceSurchargeControl({ perBenefit: true, unrolled: true }),
    paralyzed:
      attributeCollapsePlan(actor.system).conditions.includes("Paralyzed") ||
      Boolean(actor.system.conditionContext?.paralyzed)
  };
}

export const SKILL_DIALOG = Object.freeze({
  id: "skill",
  anchors: Object.freeze({
    "Focus, forte and synergy": 455,
    "Weapon work \u2014 Weapon Focus": 505,
    "Required gear and kits": 535,
    "Time and class circumstances": 765,
    "Terrain feat circumstances": 815,
    "Tracking circumstances": 845,
    "Nest \u2014 Sniper Perfect Killer": 855,
    "Limited abilities and action dice": 955
  })
});

rollPipeline.register({
  id: "skillDialog",
  dialogs: ["skill"],
  layout: (context, pieces) => renderRollDialog("skill", skillDialogContext(context), pieces)
});

/** Form fields that arrive as text and are numbers: blank means "not given". */
const NUMBER_FIELDS = [
  "stanceDistanceFeet",
  "conveyanceBullRushAllowanceFeet",
  "conveyanceBullRushDistanceFeet",
  "bullRushAttackSizeDifference",
  "bullRushAttackDistanceFeet",
  "bullRushSizeDifference",
  "tumbleDistanceFeet",
  "tumbleAdjacentEnemySquares",
  "tumbleOccupiedSquares",
  "tripAttackSizeDifference",
  "tripSizeDifference",
  "fallDistanceFeet",
  "balanceDistanceFeet",
  "hideAreaPeople",
  "hideDistanceFeet",
  "threatenDistanceFeet",
  "threatenVitalityLoss",
  "threatenWoundLoss"
];

rollPipeline.register({
  id: "skillDialogInput",
  dialogs: ["skill"],
  read(context, input) {
    const patch = {};
    for (const field of [...NUMBER_FIELDS, "grappleSizeDifference"]) {
      if (typeof input[field] === "string") patch[field] = input[field].trim() ? Number(input[field]) : null;
    }
    if (typeof input.grappleProficient === "string") {
      patch.grappleProficient =
        input.grappleProficient === "true" ? true : input.grappleProficient === "false" ? false : null;
    }
    return patch;
  }
});
