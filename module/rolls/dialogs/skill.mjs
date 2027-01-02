/**
 * The "skill" roll dialog, drawn from templates/rolls/skill-options.hbs (HBS-05, #248). A rule adds its own piece by
 * registering a `dialog` contributor for "skill" with an `at` between the positions it belongs with; the template's
 * slots place it. SKILL_DIALOG.anchors gives the position just inside the end of each named section.
 */
import { rollPipeline } from "../../rules/roll-pipeline.mjs";
import { classFeatureLevels } from "../../rules/class-features.mjs";
import { skillCapsLifted } from "../../rules/campaign-rules.mjs";
import { combatStanceState } from "../../rules/combat-stance.mjs";
import { isResourceLock } from "../../services/transactions.mjs";
import { possessionUnavailable } from "../../rules/gear.mjs";
import { skillGearDefault } from "../../rules/skill-gear.mjs";
import { FOG_SMOKE, AMBIENT_LIGHT } from "../../rules/senses.mjs";
import { LOCAL_HERO_OPPOSITION_SKILLS, TERRAIN_TYPES } from "../../rules/terrain.mjs";
import { TRACKING_SURFACES } from "../../rules/tracking.mjs";
import { attributeCollapsePlan } from "../../rules/attributes.mjs";
import { Refusal } from "../../error-notices.mjs";
import { fieldsMarkup } from "../../dialog-fields.mjs";
import { raw } from "../../html.mjs";
import { loc } from "../../i18n.mjs";
import { renderRollDialog } from "../dialog-templates.mjs";

let opposedPickerProvider = null;

/** Register the app-layer opposed picker renderer without introducing a rolls -> apps import. */
export function setOpposedPickerProvider(provider) {
  opposedPickerProvider = provider;
}

function renderOpposedOrText(opts) {
  if (typeof opposedPickerProvider?.markup === "function") return raw(opposedPickerProvider.markup(opts));
  return opts.nameField ? { text: opts.nameField, label: opts.fallbackLabel ?? opts.label, maxlength: 200 } : raw("");
}

const allTimingOptions = () => [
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
];

/** The sections still built from field lists, each shown only for the checks it belongs to. */
const fieldSections = {
  grappleFields: ({ actor, key, options = {} }) =>
    key === "athletics"
      ? fieldsMarkup([
          {
            details: loc`Grapple proficiency and Size`,
            fields: [
              {
                fieldset: loc`Opposed Athletics (pp.347,357)`,
                fields: [
                  ...(typeof opposedPickerProvider?.markup === "function"
                    ? [
                        raw(
                          opposedPickerProvider.markup({
                            actor,
                            action: "grapple",
                            role: "attacker",
                            selectName: "grappleOpponentUuid",
                            label: loc`Opposing character`,
                            nameField: "grappleOpponentName",
                            nameLabel: loc`Someone not on the map`,
                            showSize: true,
                            eligibilityOptions: { checkId: options?.initialCheck ?? "" }
                          })
                        )
                      ]
                    : []),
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
                    note: loc`Each larger participant gets +4 per Size category on their own check, which uses Grasp and Armor Check Penalty. Escaping static restraints has its own rules.`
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
                note: loc`Forensic Genius cuts the count by 2; Tracking Mastery cuts an Analysis/Forensics task by 1; min 1 after both. Declare only tasks not logged (pp.207,209).`
              }
            ]
          }
        ])
      : "",
  threatenFields: ({ actor, key, options = {} }) =>
    ["intimidate", "resolve"].includes(key)
      ? fieldsMarkup([
          {
            details: loc`Threaten action / response (pp.180,361)`,
            fields: [
              {
                note: loc`Choose Threaten (Intimidate/Wis) or Resist Threaten (Resolve/Wis) above: opposed, Hearing and Language tags, no taking 10/20. The GC rules the outcome.`
              },
              renderOpposedOrText({
                actor,
                action: "threaten",
                role: key === "intimidate" ? "attacker" : "defender",
                selectName: "threatenOpponentUuid",
                label: loc`Opposing character`,
                nameField: "threatenOpponentName",
                nameLabel: loc`Someone not on the map`,
                fallbackLabel: loc`Opposing character name`,
                eligibilityOptions: { oneWarning: options?.threatenOneWarning === true }
              }),
              {
                check: "threatenOpponentConfirmed",
                label: loc`The named character is my opponent`,
                required: "check=threaten|resist-threaten"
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
                    actor.system.activeFeatNames?.includes("Spirit Moves") && {
                      check: "threatenOneWarning",
                      label: loc`One Warning (Spirit Moves): Threaten an uninjured target, once per opponent per combat`
                    },
                    {
                      note: loc`The target must have lost 5 vitality or 1 wound to your attacks; CQB Mastery (with a readied ranged weapon) or Glint of Madness waives it. Use your own Count.`
                    }
                  ]
                : [{ note: loc`Use this to answer an incoming Threaten action.` }])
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
                note: loc`For a rolled Sneak/Hide check, with the ground movement modifier and its error increase. Ghost Basics doubles the Speed allowance; other moves are separate.`
              },
              { check: "hideMovement", label: loc`Declare movement included in this Hide action` },
              { number: "hideDistanceFeet", label: loc`Counted movement (ft.)`, min: 0, step: "any", value: 0 },
              { check: "hideAdjacentThreat", label: loc`Starting adjacent to a threatening opponent` },
              { check: "hidePassesThreat", label: loc`Continuing after entering threatening adjacency` }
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
              { text: "ghostHideTargetName", label: loc`Sensor / living opponent`, maxlength: 200 }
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
              }
            ]
          }
        ])
      : "",
  timingFields: ({ showAll = false, own = null }) => {
    const allowed = showAll ? null : own?.timingReductionOptions;
    if (!showAll && (!allowed || !allowed.size)) return "";
    const allOptions = allTimingOptions();
    const options = allowed
      ? allOptions.filter(([id]) => id === "auto" || id === "none" || allowed.has(id))
      : allOptions;
    return fieldsMarkup([
      {
        select: "timingReduction",
        label: loc`Time reduction (one source, p.102)`,
        options
      },
      { check: "unopposed", label: loc`Unopposed check` }
    ]);
  },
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
              { text: "coverIdentityName", label: loc`Cover identity name`, maxlength: 200 }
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
              { text: "bugName", label: loc`Bug name`, maxlength: 200 }
            ]
          }
        ])
      : ""
};

/** Whether the Complex Analysis section shows: an Analysis check, or Resolve while a pressured task is active. */
const pressuredTask = actor =>
  Object.values(actor.system.analysisTasks ?? {}).some(t => t.pressured && t.status === "active");

/**
 * Skills whose focus is a field of its own (a vehicle type, a science), not the check's name: a blank focus counts as
 * one the agent lacks and halves the ranks. The agent's focuses are offered there; a sole focus is filled in, and with
 * several the player names the one in use.
 */
export function ownedFocusChoice(actor, key) {
  const namedFocuses = key === "profession" || Array.isArray(globalThis.CONFIG?.SPYCRAFT?.focuses?.[key]);
  const stored = actor?.system?.focusTotals?.[key] ?? actor?.system?.focuses?.[key] ?? [];
  const ownedFocuses = namedFocuses
    ? (Array.isArray(stored) ? stored : Object.keys(stored ?? {}))
        .map(focus => String(focus?.name ?? focus ?? "").trim())
        .filter(Boolean)
    : [];
  // The skill's other focuses stay nameable: a check made with one the agent lacks is legal, at half ranks.
  const listed = globalThis.CONFIG?.SPYCRAFT?.focuses?.[key];
  const otherFocuses = (ownedFocuses.length && Array.isArray(listed) ? listed : [])
    .map(focus => String(focus?.name ?? focus ?? "").trim())
    .filter(focus => focus && !ownedFocuses.includes(focus));
  return {
    ownedFocuses,
    otherFocuses,
    // A skill whose focuses have no fixed list (Profession) keeps a typed field, with the owned ones offered.
    focusTyped: ownedFocuses.length > 0 && !Array.isArray(listed),
    focusListId: ownedFocuses.length ? `sc2-owned-focuses-${Math.random().toString(36).slice(2, 8)}` : "",
    focusDefault: ownedFocuses.length === 1 ? ownedFocuses[0] : ""
  };
}

const TERRAIN_FEATS = [
  "Home Turf",
  "Local Hero",
  "Unfair Advantage",
  "Aquatic Training",
  "Arctic Training",
  "Desert Training",
  "Forest Training",
  "Jungle Training",
  "Mountain Training",
  "Night Training",
  "Swamp Training",
  "Urban Training"
];

/**
 * Mirror knowledge.mjs ownership gating for the skill dialog (W2.4a): omit unowned specialized sections
 * (Weapon work, Terrain, Tracking, Nest, Limited abilities, timingReduction) and irrelevant skill-tag fields
 * from the DOM so a typical agent sees <= 25 fields. GCs can reveal everything via "Show all options".
 */
export function skillDialogOwnership(actor, key, checks = []) {
  const system = actor?.system ?? {};
  const feats = new Set(system.activeFeatNames ?? []);
  const uses = actor?.limitedUseStatus ?? [];
  const hasUse = workflow => uses.some(use => use.workflow === workflow || use.id === workflow);
  const classOptions = system.classOptionSelections ?? [];
  const hasClassOption = (classId, name) => classOptions.some(s => s.classId === classId && s.name === name);
  const levels = classFeatureLevels(system) ?? {};
  const tagText = (Array.isArray(checks) ? checks : []).map(c => String(c?.tags ?? "")).join(" ");
  const hasTag = re => !checks?.length || re.test(tagText);
  const actionDice = actor?.type === "agent" ? Number(system.actionDice?.value) || 0 : 0;
  const skillRanks = Number(system.skillTotals?.[key]?.ranks ?? 0);
  const hasSecretCheck = (Array.isArray(checks) ? checks : []).some(
    c => /Secret/i.test(c?.mode ?? "") || c?.secret === true
  );
  const hasSecretOrPassive =
    hasSecretCheck || (Array.isArray(checks) ? checks : []).some(c => /Passive/i.test(c?.mode ?? ""));

  const timingReductionOptions = new Set();
  if (feats.has("False Start")) timingReductionOptions.add("falseStart");
  if (feats.has("Mark of a Professional")) timingReductionOptions.add("professional");
  if (feats.has("Ambush Mastery")) timingReductionOptions.add("ambushMastery");
  if (feats.has("Ambush Supremacy")) timingReductionOptions.add("ambushSupremacy");
  if (feats.has("Simply Irresistible") && ["impress", "networking"].includes(key))
    timingReductionOptions.add("irresistible");
  if (key === "networking" && system.contacts?.length) {
    timingReductionOptions.add("contactMission");
    timingReductionOptions.add("contactFeat");
  }
  if (key === "impress" && feats.has("Charmer")) timingReductionOptions.add("charmer");
  if (key === "impress" && feats.has("Hard Core")) timingReductionOptions.add("hardCore");
  if (hasUse("tenSecondSolution")) timingReductionOptions.add("solution");
  if ((levels.fieldAnalyst ?? 0) >= 3) timingReductionOptions.add("questionsI");
  if ((levels.fieldAnalyst ?? 0) >= 7) timingReductionOptions.add("questionsII");
  if (
    hasClassOption("hacker", "Intelligence Analysis") ||
    hasClassOption("snoop", "Intelligence Analysis") ||
    hasClassOption("intruder", "Booby Trap")
  )
    timingReductionOptions.add("class");
  const hasForte = (system.skillForteTotals ?? system.skillFortes ?? []).some(
    row => row?.skill === key && Boolean(row?.forte?.trim())
  );
  const isFocusedSkill =
    Boolean(system.skillTotals?.[key]?.focus) ||
    key === "profession" ||
    Array.isArray(globalThis.CONFIG?.SPYCRAFT?.focuses?.[key]);
  if (hasForte) timingReductionOptions.add("take10");

  const limited = {
    cunningPlan: hasUse("cunningPlan"),
    allAccordingToPlan: hasUse("allAccordingToPlan") || (levels.schemer ?? 0) >= 4,
    iKnowWhatDoing: hasUse("difficultSkillBonus") || hasUse("iKnowWhatDoing"),
    tenSecondSolution: hasUse("tenSecondSolution"),
    littleDetails: hasUse("littleDetails"),
    oneInAMillion: hasUse("oneInAMillion"),
    breakthrough: hasUse("breakthrough"),
    brightIdea: hasUse("brightIdea"),
    hailMaryUntrained: actionDice >= 1 && (skillRanks === 0 || isFocusedSkill),
    hailMaryUncap: actionDice >= 3 && !skillCapsLifted(),
    hailMaryActive: actionDice >= 4 && hasSecretOrPassive
  };
  const terrain = TERRAIN_FEATS.some(f => feats.has(f)) || hasClassOption("scout", "Woodcraft");
  const blindedNow = Boolean(system.conditionContext?.blinded || actor?.statuses?.has?.("blinded"));
  const hasImprovedScent = (system.originEffects ?? []).some(e => /improved scent/i.test(e?.name ?? e?.label ?? ""));
  const boundNow = Boolean(system.conditionContext?.bound || actor?.statuses?.has?.("bound"));
  return {
    weaponWork: ["electronics", "mechanics"].includes(key) && feats.has("Weapon Focus"),
    terrain,
    tracking: key === "survival" || feats.has("Tracking Mastery"),
    nest: key === "sneak" && (levels.sniper ?? 0) >= 4 && hasClassOption("sniper", "Nest"),
    limited,
    anyLimited: Object.values(limited).some(Boolean),
    timingReduction: timingReductionOptions.size > 0,
    timingReductionOptions,
    forte: hasForte,
    bound: boundNow || ["athletics", "acrobatics"].includes(key),
    gear: hasTag(/\bGear\b/i),
    // Medicine renders combatInSight/complexTaskNearby/dramaticConflictNearby immediately; other skills mount them dynamically for Take 10/20.
    medical: key === "medicine",
    handsOn: hasTag(/\bHands-On\b/i) || key === "senseMotive",
    language: hasTag(/\bLanguage\b/i),
    hearing: hasTag(/\bHearing\b/i),
    vision: hasTag(/\bVision\b/i),
    visionDetail: hasTag(/\bVision\b/i) && (blindedNow || feats.has("Night Training")),
    ambush: key === "tactics",
    takePermission: (Array.isArray(checks) ? checks : []).some(c => /with permission/i.test(c?.time ?? "")),
    crossCheck: key === "tactics" || hasTag(/\bCross-Check\b/i) || (feats.has("Attention to Detail") && hasSecretCheck),
    usingComputer:
      key === "investigation" &&
      (hasClassOption("hacker", "Intelligence Analysis") || hasClassOption("snoop", "Intelligence Analysis")),
    installingTrap: key === "security" && (hasClassOption("intruder", "Booby Trap") || terrain),
    surprise: ["notice", "search", "survival", "blend", "sneak", "tactics"].includes(key),
    scent: key === "survival" && hasImprovedScent
  };
}

/** Build the omitted gated sections for a GC's "Show all options" toggle (placed in a <template>, not live DOM). */
function gatedOptionsMarkup(ctx, own) {
  const parts = [];
  if (!own.weaponWork) {
    parts.push(
      fieldsMarkup([
        {
          details: loc`Weapon work — Weapon Focus`,
          fields: [
            { check: "weaponWork", label: loc`Apply Weapon Focus to weapon Build, Modify or Repair (p.176)` },
            {
              select: "weaponWorkItemId",
              label: loc`Owned weapon`,
              blank: loc`Other weapon`,
              options: ctx.weapons.map(w => [w.id, w.name])
            },
            { text: "weaponWorkName", label: loc`Weapon name`, requiredWhen: "weaponWork=on;weaponWorkItemId=" },
            {
              select: "weaponWorkProficiency",
              label: loc`Weapon proficiency`,
              options: ctx.proficiencies.map(p => [p.key, p.label])
            },
            {
              number: "weaponWorkDC",
              label: loc`Base DC before Weapon Focus`,
              requiredWhen: "weaponWork=on",
              min: 0,
              step: 1
            }
          ]
        }
      ])
    );
  }
  if (!own.terrain) {
    parts.push(
      fieldsMarkup([
        {
          details: loc`Terrain feat circumstances`,
          fields: [
            { check: "homeTurf", label: loc`Within Home Turf` },
            {
              select: "opposingSkill",
              label: loc`Opposing skill (Local Hero)`,
              blank: loc`None`,
              options: ctx.localHeroSkills.map(s => [s.key, s.name])
            },
            { check: "targetingYou", label: loc`Targeting you` },
            {
              select: "terrain",
              label: loc`Terrain`,
              blank: loc`Unspecified`,
              options: ctx.terrains.map(t => [t.id, t.label])
            },
            { check: "navigating", label: loc`Navigating` },
            { check: "naturalSurface", label: loc`Natural surface` },
            { check: "hearingCheck", label: loc`Hearing check` },
            { number: "cityPopulation", label: loc`City population`, min: 0, step: 1, value: 0 },
            { check: "nightAmbush", label: loc`Night ambush` }
          ]
        }
      ])
    );
  }
  if (!own.tracking) {
    parts.push(
      fieldsMarkup([
        {
          details: loc`Tracking circumstances`,
          fields: [
            {
              select: "trackingSurface",
              label: loc`Tracking surface`,
              blank: loc`None`,
              options: ctx.trackingSurfaces.map(s => [s.id, s.label])
            },
            { number: "trackingAgeHours", label: loc`Trail age (hours)`, min: 0, step: "any", value: 0 },
            { number: "trackingWeatherHours", label: loc`Weather since trail (hours)`, min: 0, step: "any", value: 0 },
            { check: "trackingLargeGroup", label: loc`Large group` },
            {
              select: "trackingPace",
              label: loc`Tracking pace`,
              options: [
                ["half", loc`Half Speed`],
                ["full", loc`Full Speed`],
                ["faster", loc`Faster than full Speed`]
              ]
            },
            { check: "followingPhysicalTrail", label: loc`Following a physical trail` }
          ]
        }
      ])
    );
  }
  if (!own.nest) {
    parts.push(
      fieldsMarkup([
        {
          details: loc`Nest — Sniper Perfect Killer`,
          fields: [
            { check: "nest", label: loc`Use Nest` },
            { check: "nestHalfCoverConfirmed", label: loc`At least half cover confirmed`, required: "nest=on" },
            {
              select: "nestAbility",
              label: loc`Nest Tactics attribute`,
              blank: loc`Default`,
              options: [
                ["wis", "WIS"],
                ["cha", "CHA"]
              ]
            }
          ]
        }
      ])
    );
  }
  const missingLimited = [
    !own.limited.cunningPlan && { check: "cunningPlan", label: loc`Cunning Plan` },
    !own.limited.allAccordingToPlan && { check: "allAccordingToPlan", label: loc`All According to Plan` },
    !own.limited.iKnowWhatDoing && {
      check: "iKnowWhatDoing",
      label: globalThis.game?.i18n?.localize?.("SPYCRAFT.RollDialog.Skill.IKnowWhatDoing") ?? "Bonus DC ability"
    },
    !own.limited.iKnowWhatDoing && {
      number: "difficultyClass",
      label: loc`Bonus DC`,
      requiredWhen: "iKnowWhatDoing=on",
      step: 1
    },
    !own.limited.tenSecondSolution && { check: "tenSecondSolution", label: loc`10-Second Solution` },
    !own.limited.tenSecondSolution && {
      check: "standaloneCheckConfirmed",
      label: loc`Standalone check`,
      required: "tenSecondSolution=on"
    },
    !own.limited.littleDetails && { check: "littleDetails", label: loc`Little Details` },
    !own.limited.oneInAMillion && { check: "oneInAMillion", label: loc`One in a Million` },
    !own.limited.breakthrough && { check: "breakthrough", label: loc`Breakthrough` },
    !own.limited.breakthrough && {
      select: "breakthroughAbility",
      label: loc`Key attribute`,
      blank: loc`Default`,
      options: ctx.keyAbilities.map(a => [a.key, a.label])
    },
    !own.limited.brightIdea && { check: "brightIdea", label: loc`Bright Idea` },
    !own.limited.hailMaryUntrained && { check: "hailMaryUntrained", label: loc`Hail Mary: untrained (1 action die)` },
    !own.limited.hailMaryUncap && { check: "hailMaryUncap", label: loc`Hail Mary: uncap result (3 action dice)` },
    !own.limited.hailMaryActive && { check: "hailMaryActive", label: loc`Hail Mary: active check (4 action dice)` }
  ].filter(Boolean);
  if (missingLimited.length) {
    parts.push(
      fieldsMarkup([
        {
          details: own.anyLimited ? loc`Other limited abilities` : loc`Limited abilities and action dice`,
          fields: missingLimited
        }
      ])
    );
  }
  const missingOther = [
    !own.forte && { check: "forte", label: loc`Apply a forte to this skill check` },
    !own.gear && {
      select: "gearStatus",
      label: loc`Required gear`,
      options: [
        ["unknown", loc`Not answered yet`],
        ["available", loc`Have required gear`],
        ["missing", loc`Missing required gear`]
      ]
    },
    !own.gear && { check: "kitAtLocation", label: loc`Kit available at location` },
    !own.gear && {
      select: "gearItem",
      label: loc`Carried gear item`,
      blank: loc`None`,
      options: ctx.gear.map(g => [g.id, g.name])
    },
    !own.medical && { check: "combatInSight", label: loc`Combat in sight` },
    !own.medical && { check: "complexTaskNearby", label: loc`Complex task nearby` },
    !own.medical && { check: "dramaticConflictNearby", label: loc`Dramatic conflict nearby` },
    !own.bound && { check: "bound", label: loc`Bound` },
    !own.handsOn && { check: "oneHanded", label: loc`One-handed` },
    !own.language && { check: "noSharedLanguage", label: loc`No shared language` },
    !own.language && { check: "conveyingMessage", label: loc`Conveying a message` },
    !own.language && { check: "targetDeafened", label: loc`Target is deafened` },
    !own.ambush && {
      select: "ambushPreparation",
      label: loc`Ambush preparation`,
      options: [
        ["slow", loc`Slow`],
        ["quick", loc`Quick`]
      ]
    },
    !own.ambush && {
      select: "ambushRole",
      label: loc`Ambush role`,
      blank: loc`Unspecified`,
      options: [
        ["leader", loc`Leader`],
        ["helper", loc`Helper`]
      ]
    },
    !own.takePermission && { check: "gcTakingPermissionConfirmed", label: loc`GC allows taking 10/20` },
    !own.crossCheck && { check: "crossCheckActive", label: loc`Cross-Check active` },
    !own.usingComputer && { check: "usingComputer", label: loc`Using a computer` },
    !own.installingTrap && { check: "installingTrap", label: loc`Installing a trap` },
    !own.surprise && { check: "surprise", label: loc`Determining surprise` },
    !own.hearing && { check: "deafened", label: loc`Deafened` },
    !own.hearing && { check: "requiresHearing", label: loc`Requires hearing` },
    !own.vision && { check: "blinded", label: loc`Blinded` },
    !own.visionDetail && { check: "requiresEyesight", label: loc`Requires eyesight` },
    !own.visionDetail && { check: "targetCharacter", label: loc`Targeting a character` },
    !own.visionDetail && { number: "distanceFeet", label: loc`Distance (ft.)`, min: 0, step: "any" },
    !own.scent && { check: "scentUsable", label: loc`Scent usable` },
    !own.vision && {
      select: "obscurant",
      label: loc`Fog/smoke`,
      blank: loc`Unspecified`,
      options: [
        ["fog", loc`Fog`],
        ["smoke", loc`Smoke`]
      ]
    },
    !own.vision && {
      select: "obscurantDensity",
      label: loc`Fog/smoke density`,
      blank: loc`Unspecified`,
      options: ctx.fogSmoke.map(f => [f.id, f.label])
    },
    !own.vision && {
      select: "ambientLight",
      label: loc`Ambient light`,
      blank: loc`Unspecified`,
      options: ctx.ambientLight.map(a => [a.id, a.label])
    },
    !own.timingReduction && raw(fieldSections.timingFields({ ...ctx, showAll: true }))
  ].filter(Boolean);
  if (missingOther.length) {
    parts.push(
      fieldsMarkup([
        {
          details: loc`Other skill circumstances`,
          fields: missingOther
        }
      ])
    );
  }
  if (own.timingReduction) {
    const missingTiming = allTimingOptions().filter(
      ([id]) => id !== "auto" && id !== "none" && !own.timingReductionOptions.has(id)
    );
    const escAttr = s => String(s).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
    for (const [id, label] of missingTiming) {
      parts.push(`<option data-sc2-gated-timing-option value="${escAttr(id)}">${escAttr(label)}</option>`);
    }
  }
  return parts.join("");
}

/** What the template shows, from the acting character, the check and the roll's values so far. */
export function skillDialogContext(context) {
  const {
    actor,
    key,
    choices = "",
    abilities = "",
    restraintRollSource = { sources: [] },
    checks = [],
    options = {},
    gearDefaultFor = null,
    showAll = Boolean(options?.showAllOptions)
  } = context;
  const sources = key === "athletics" ? (restraintRollSource?.sources ?? []) : [];
  const taskPressure = key === "resolve" && pressuredTask(actor);
  const { ownedFocuses, otherFocuses, focusTyped, focusListId, focusDefault } = ownedFocusChoice(actor, key);
  const initialCheck =
    (Array.isArray(checks) && (checks.find(c => c.id === options?.initialCheck) ?? checks[0])) || null;
  const initialGear =
    typeof gearDefaultFor === "function" && initialCheck
      ? gearDefaultFor(initialCheck.id)
      : initialCheck
        ? skillGearDefault(initialCheck, actor?.items, { system: actor?.system })
        : null;
  const own = skillDialogOwnership(actor, key, checks);
  const fundingControl = actor.actionDiceFundingControl();
  const surchargeControl = actor.actionDiceSurchargeControl({ perBenefit: true, unrolled: true });
  const showLimited = showAll || own.anyLimited || Boolean(fundingControl) || Boolean(surchargeControl);
  const show = {
    weaponWork: showAll || own.weaponWork,
    gear: showAll || own.gear,
    terrain: showAll || own.terrain,
    tracking: showAll || own.tracking,
    nest: showAll || own.nest,
    limited: showLimited,
    limitedOwn: showAll ? Object.fromEntries(Object.keys(own.limited).map(k => [k, true])) : own.limited,
    medical: showAll || own.medical,
    handsOn: showAll || own.handsOn,
    forte: showAll || own.forte,
    bound: showAll || own.bound,
    language: showAll || own.language,
    hearing: showAll || own.hearing,
    vision: showAll || own.vision,
    visionDetail: showAll || own.visionDetail,
    ambush: showAll || own.ambush,
    takePermission: showAll || own.takePermission,
    crossCheck: showAll || own.crossCheck,
    usingComputer: showAll || own.usingComputer,
    installingTrap: showAll || own.installingTrap,
    surprise: showAll || own.surprise,
    scent: showAll || own.scent
  };
  const fieldCtx = { ...context, showAll, own };
  const base = {
    focusTyped,
    ownedFocuses,
    otherFocuses,
    focusListId,
    focusDefault,
    gearStatusDefault: initialGear?.required ? initialGear.gearStatus : "unknown",
    gearItemDefault: initialGear?.required ? (initialGear.gearItemId ?? "") : "",
    ...Object.fromEntries(Object.entries(fieldSections).map(([name, render]) => [name, render(fieldCtx)])),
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
    fundingControl,
    surchargeControl,
    paralyzed:
      attributeCollapsePlan(actor.system).conditions.includes("Paralyzed") ||
      Boolean(actor.system.conditionContext?.paralyzed),
    show
  };
  const isGM = globalThis.game?.user?.isGM === true;
  const gatedOptionsHtml = isGM && !showAll ? gatedOptionsMarkup(base, own) : "";
  return {
    ...base,
    canShowAll: isGM && !showAll && Boolean(gatedOptionsHtml),
    gatedOptionsHtml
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
  read({ actor }, input) {
    const patch = {};
    for (const field of [...NUMBER_FIELDS, "grappleSizeDifference"]) {
      if (typeof input[field] === "string") patch[field] = input[field].trim() ? Number(input[field]) : null;
    }
    if (typeof input.grappleProficient === "string") {
      patch.grappleProficient =
        input.grappleProficient === "true" ? true : input.grappleProficient === "false" ? false : null;
    }
    if (typeof input.overrideRuleBlocks === "string") {
      patch.overrideRuleBlocks = input.overrideRuleBlocks === "true" || input.overrideRuleBlocks === "on";
    }
    if (typeof input.baseErrorOverride === "string") {
      const trimmed = input.baseErrorOverride.trim();
      patch.baseErrorOverride = !trimmed ? null : trimmed === "pending" ? "pending" : Number(trimmed);
    }
    if (typeof input.improvisedNote === "string") {
      patch.improvisedNote = input.improvisedNote.trim();
    }
    if (typeof input.customMode === "string" && input.customMode.trim()) {
      patch.customMode = input.customMode.trim();
    }
    const perReqGear = {};
    for (const [field, value] of Object.entries(input)) {
      if (!field.startsWith("gearReq:")) continue;
      const reqKey = field.slice("gearReq:".length);
      if (reqKey && typeof value === "string") perReqGear[reqKey] = value;
    }
    if (Object.keys(perReqGear).length) {
      patch.gearStatuses = { ...(input.gearStatuses ?? {}), ...perReqGear };
      const vals = Object.values(patch.gearStatuses);
      patch.gearStatus = vals.every(v => v === "available")
        ? "available"
        : vals.some(v => v === "missing")
          ? "missing"
          : "unknown";
      patch.gearConfirmed = true;
    }
    for (const [uuidField, nameField, allowedChecks] of [
      ["threatenOpponentUuid", "threatenOpponentName", ["threaten", "resist-threaten"]],
      ["grappleOpponentUuid", "grappleOpponentName", ["grapple", "restraint-escape"]],
      ["tireOpponentUuid", "tireOpponentName", ["tire"]]
    ]) {
      if (typeof input.check === "string" && !allowedChecks.includes(input.check)) continue;
      if (input[uuidField]) {
        const name = opposedPickerProvider?.lookupName?.(actor, input[uuidField]) ?? "";
        if (!name && opposedPickerProvider?.lookupName)
          throw new Refusal(loc`That opponent is no longer in view. Choose one of the listed opponents.`);
        if (name) patch[nameField] = name;
      }
    }
    return patch;
  }
});
