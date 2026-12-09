/**
 * The "skill" roll dialog as ordered parts. Each part is one piece of the form; a rule adds its own piece by
 * registering a `dialog` contributor for "skill" with an `at` between the parts it belongs with.
 * SKILL_DIALOG.anchors gives the position just inside the end of each named section.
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

/** [position, render(context)] — context holds the acting character and the values the roll has worked out so far. */
const parts = [
  [10, () => `<div class="spycraft2-roll-options">`],
  [
    20,
    ({ key }) =>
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
        : ""
  ],
  [
    30,
    ({ esc, key, restraintRollSource }) =>
      key === "athletics" && restraintRollSource.sources.length
        ? `<p>${loc`Current restraint sources: ${restraintRollSource.sources.map(s => esc(s.name ?? s.id)).join(", ")}.`}</p>`
        : ""
  ],
  [
    40,
    ({ key, restraintRollSource }) =>
      key === "athletics" && restraintRollSource.sources.length > 1
        ? `<label><input data-sc2-agreed name="grappleAllSourcesConfirmed" type="checkbox" /> ${loc`The GC confirms all current Held/Pinned sources belong to this same grapple; unrelated sources require separate adjudication`}</label>`
        : ""
  ],
  [50, () => `<label>${loc`Skill check`} <select name="check">`],
  [60, ({ choices }) => choices],
  [
    70,
    () => `</select></label>
          <label>${loc`Attribute (when permitted)`} <select name="ability">`
  ],
  [80, ({ abilities }) => abilities],
  [
    90,
    () => `</select></label>
          `
  ],
  [
    100,
    ({ actor, key }) =>
      key === "analysis" ||
      (key === "resolve" &&
        Object.values(actor.system.analysisTasks ?? {}).some(t => t.pressured && t.status === "active"))
        ? `<details><summary>${loc`Complex Analysis Task`}</summary>`
        : ""
  ],
  [
    110,
    () => `
            `
  ],
  [
    120,
    ({ actor, key }) =>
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
        : ""
  ],
  [
    130,
    () => `
            `
  ],
  [
    140,
    ({ actor, esc, key }) =>
      key === "analysis" ||
      (key === "resolve" &&
        Object.values(actor.system.analysisTasks ?? {}).some(t => t.pressured && t.status === "active"))
        ? `<label>${loc`Logged Complex Analysis Task`} <select name="analysisTaskId"><option value="">${loc`None`}</option>${Object.entries(
            actor.system.analysisTasks ?? {}
          )
            .filter(([, t]) => t.status === "active" && (key === "analysis" || t.pressured))
            .map(
              ([id, t]) =>
                `<option value="${esc(id)}">${esc(t.title)} (${esc(t.completed)}/${esc(t.requiredChallenges)})</option>`
            )
            .join("")}</select></label>`
        : ""
  ],
  [
    150,
    () => `
            `
  ],
  [
    160,
    ({ actor, key }) =>
      key === "resolve" &&
      Object.values(actor.system.analysisTasks ?? {}).some(t => t.pressured && t.status === "active")
        ? `<label>${loc`Upcoming Challenge DC (Task Pressure only)`}<input name="taskChallengeDC" type="number" step="1" min="0" /></label><label><input data-sc2-agreed="taskChallengeDC!=" name="taskChallengeDCConfirmed" type="checkbox" /> ${loc`The GC confirms this is the upcoming Challenge DC`}</label>`
        : ""
  ],
  [
    170,
    () => `
          `
  ],
  [
    180,
    ({ actor, key }) =>
      key === "analysis" ||
      (key === "resolve" &&
        Object.values(actor.system.analysisTasks ?? {}).some(t => t.pressured && t.status === "active"))
        ? "</details>"
        : ""
  ],
  [
    190,
    () => `
          `
  ],
  [
    200,
    ({ actor, key }) =>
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
        : ""
  ],
  [
    210,
    () => `
          `
  ],
  [
    240,
    () => `
          `
  ],
  [
    350,
    () => `
          `
  ],
  [
    360,
    ({ actor, key }) =>
      key === "sneak" && ["side", "stalking"].includes(combatStanceState(actor.system)?.key)
        ? `<label>${loc`Combat stance: distance this Hide route adds toward the 20 ft. round limit (ft.; required only for included movement)`} <input name="stanceDistanceFeet" type="number" min="0" step="any" /></label><p>${loc`Check the total on Main; record the completed round total after moving.`}</p>`
        : ""
  ],
  [
    370,
    () => `
          `
  ],
  [
    380,
    ({ key }) =>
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
                  label: loc`I take the legal action required for this Hide check (normally one full action)`
                }
              ]
            }
          ])
        : ""
  ],
  [
    390,
    () => `
          `
  ],
  [
    400,
    ({ actor, key }) =>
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
        : ""
  ],
  [
    410,
    () => `
          <details><summary>${loc`Focus, forte and synergy`}</summary>
            <label>${loc`Applicable focus (blank uses the check name)`} <input name="focus" /></label>
            <label><input type="checkbox" name="forte" /> ${loc`An owned forte applies`}</label>
            <label>${loc`Synergy skill`} <select name="synergySkill"><option value="auto">${loc`Best listed unconditional synergy`}</option><option value="none">${loc`None`}</option>`
  ],
  [
    420,
    ({ esc, key, skill }) =>
      Object.entries(CONFIG.SPYCRAFT.skills)
        .map(([key, skill]) => `<option value="${key}">${esc(skill.name)}</option>`)
        .join("")
  ],
  [
    430,
    () => `</select></label>
            `
  ],
  [
    440,
    ({ actor, key }) =>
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
        : ""
  ],
  [
    450,
    () => `
            <label>${loc`Synergy focus`} <input name="synergyFocus" /></label>
            <label><input type="checkbox" name="synergyConditionMet" /> ${loc`Listed synergy circumstances apply`}</label>
            <label><input type="checkbox" name="gcApprovedSynergy" /> ${loc`GC approved an additional synergy`}</label>
          `
  ],
  [
    460,
    () => `</details>
          <details><summary>${loc`Weapon work — Weapon Focus`}</summary>
            <label><input name="weaponWork" type="checkbox" /> ${loc`Apply Weapon Focus to this weapon Build, Modify or Repair DC`}</label>
            <label>${loc`Owned target weapon/model`} <select name="weaponWorkItemId"><option value="">${loc`GC-confirmed model or other target below`}</option>`
  ],
  [
    470,
    ({ actor, esc }) =>
      (actor.items?.filter(i => i.type === "weapon") ?? [])
        .map(i => `<option value="${esc(i.id)}">${esc(i.name)}</option>`)
        .join("")
  ],
  [
    480,
    () => `</select></label>
            <label>${loc`Other target weapon/model`} <input name="weaponWorkName" data-sc2-required-when="weaponWork=on;weaponWorkItemId=" /></label>
            <label>${loc`Other target proficiency`} <select name="weaponWorkProficiency">`
  ],
  [
    490,
    ({ esc }) =>
      Object.entries(CONFIG.SPYCRAFT.proficiencies)
        .filter(([k]) => k !== "unarmed")
        .map(([k, n]) => `<option value="${esc(k)}">${esc(n.label ?? n)}</option>`)
        .join("")
  ],
  [
    500,
    () => `</select></label>
            <label>${loc`DC before Weapon Focus`} <input name="weaponWorkDC" data-sc2-required-when="weaponWork=on" type="number" min="0" step="1" /></label>
            <label><input data-sc2-agreed="weaponWorkDC!=" name="weaponWorkConfirmed" type="checkbox" /> ${loc`The GC confirms the target weapon, proficiency and unmodified DC`}</label>
            <p>${loc`The selected owned weapon supplies its proficiency. For an unowned or not-yet-built model, confirm its specifications with the GC. Weapon Focus changes the DC, not the roll total.`}</p>
          `
  ],
  [
    510,
    () => `</details>
          <details><summary>${loc`Required gear and kits`}</summary>
            <label>${loc`Required gear`} <select name="gearStatus"><option value="unknown">${loc`Confirm for Gear / Gear Only checks`}</option><option value="available">${loc`All required gear is available`}</option><option value="missing">${loc`Required gear is missing`}</option></select></label>
            <label><input type="checkbox" name="kitAtLocation" /> ${loc`I am at the selected non-portable kit’s logged location`}</label>
            <label>${loc`Gear being used`} <select name="gearItem"><option value="">${loc`None`}</option>`
  ],
  [
    520,
    ({ actor, esc }) =>
      (
        actor.items?.filter(
          item =>
            ["weapon", "armor", "gear"].includes(item.type) &&
            !isResourceLock(item) &&
            !item.system.reserve &&
            !item.system.destroyed &&
            item.system.quantity !== 0 &&
            !possessionUnavailable(item.system)
        ) ?? []
      )
        .map(item => `<option value="${item.id}">${esc(item.name)}</option>`)
        .join("")
  ],
  [
    530,
    () => `</select></label>
          `
  ],
  [
    540,
    () => `</details>
          `
  ],
  [
    550,
    ({ actor, key }) =>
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
        : ""
  ],
  [
    560,
    () => `
          <details><summary>${loc`Time and class circumstances`}</summary>
            <label><input type="checkbox" name="inCombat" /> ${loc`Additional combat for this Medicine check`}</label>
            <label><input type="checkbox" name="combatInSight" /> ${loc`Surgery: combat occurred within line of sight at any time during the check`}</label>
            <label><input type="checkbox" name="complexTaskNearby" /> ${loc`Therapy: someone is performing a Complex Task in my presence`}</label>
            <label><input type="checkbox" name="dramaticConflictNearby" /> ${loc`Therapy: someone is performing a Dramatic Conflict in my presence`}</label>
            `
  ],
  [
    570,
    ({ actor }) =>
      (actor.system.originEffects ?? []).some(effect => effect.qualityKey === "seductive")
        ? `${actor.system.campaignEffects?.socialCheckMorale ? "" : `<label><input type="checkbox" name="shiftingDisposition" /> ${loc`Seductive: this check actually shifts disposition`}</label>`}<label><input type="checkbox" name="seductionConflict" /> ${loc`Seductive: this check is part of a seduction Dramatic Conflict`}</label>`
        : ""
  ],
  [
    575,
    ({ actor }) =>
      actor.system.campaignEffects?.socialCheckMorale
        ? `<label><input type="checkbox" name="shiftingDisposition" /> ${loc`Paranoid: this check shifts a target's disposition`}</label><label><input type="checkbox" name="persuadingAction" /> ${loc`Paranoid: this check persuades a target to take an action`}</label>`
        : ""
  ],
  [
    580,
    () => `
            <label><input type="checkbox" name="oneHanded" /> ${loc`Only one hand available for this Hands-On check`}</label>
            <label><input type="checkbox" name="noSharedLanguage" /> ${loc`No shared language or relevant local tongue for this Language check`}</label>
            <label><input type="checkbox" name="bound" /> ${loc`Additional bound condition for this check`}</label>
            <label><input type="checkbox" name="conveyingMessage" /> ${loc`Innuendo: I am conveying a message (adds Hands-On)`}</label>
            <label>${loc`Ambush preparation (Tactics/Ambush only)`} <select name="ambushPreparation"><option value="slow">${loc`Slow: 10 minutes, no quick-check error increase`}</option><option value="quick">${loc`Quick: 1 minute, error range +2`}</option></select></label>
            <label>${loc`Ambush role`} <select name="ambushRole"><option value="">${loc`Unspecified`}</option><option value="leader">${loc`Leader`}</option><option value="helper">${loc`Helper`}</option></select></label>
            <label>${loc`Method`} <select name="method"><option value="roll">${loc`Roll`}</option><option value="take10">${loc`Take 10`}</option><option value="take20">${loc`Take 20`}</option></select></label>
            <label><input type="checkbox" name="safeToTake" /> ${loc`Neither distracted nor endangered`}</label>
            <label><input data-sc2-agreed="method=take10|take20" type="checkbox" name="gcTakingPermissionConfirmed" /> ${loc`GC permits taking 10/20 when this named check requires permission`}</label>
            `
  ],
  [
    590,
    ({ actor, key }) =>
      key === "blend" &&
      actor.system.activeFeatNames?.some(n => ["Gorgeous", "The Look", "Simply Irresistible"].includes(n))
        ? `<label><input type="checkbox" name="manhuntPrey" /> ${loc`This Blend check is made as the Prey during a manhunt (Gorgeous/The Look/Simply Irresistible)`}</label>`
        : ""
  ],
  [
    600,
    () => `
            `
  ],
  [
    610,
    ({ actor, key }) =>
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
        : ""
  ],
  [
    620,
    () => `
            `
  ],
  [
    630,
    ({ actor, key }) =>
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
        : ""
  ],
  [
    640,
    () => `
            `
  ],
  [
    650,
    ({ actor }) =>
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
        : ""
  ],
  [
    660,
    () =>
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
      ])
  ],
  [
    670,
    ({ actor }) =>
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
        : ""
  ],
  [
    680,
    () => `
            <label><input type="checkbox" name="crossCheckActive" /> ${loc`Cross-Check: triple time for an active check`}</label>
            `
  ],
  [
    690,
    ({ actor, key }) =>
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
                  label: loc`The GC confirms I am using this cover identity for this Bluff check`
                }
              ]
            }
          ])
        : ""
  ],
  [
    700,
    () => `
            `
  ],
  [
    710,
    ({ actor, key }) =>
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
  ],
  [
    720,
    () => `
            <label><input type="checkbox" name="usingComputer" /> ${loc`Research is being performed using a computer`}</label>
            <label><input type="checkbox" name="installingTrap" /> ${loc`Installation is setting a trap`}</label>
            <label><input type="checkbox" name="surprise" /> ${loc`This check determines surprise`}</label>
            <label><input type="checkbox" name="deafened" /> ${loc`Additional deafness for this check (Improved hearing cannot apply)`}</label>
            <label><input type="checkbox" name="blinded" /> ${loc`Additional blindness for this check`}</label>
            <label><input type="checkbox" name="targetDeafened" /> ${loc`This check targets a deafened character (Language cap −20)`}</label>
            <label><input type="checkbox" name="requiresEyesight" /> ${loc`The GC confirms this check requires eyesight or eye-hand coordination`}</label>
            <label><input type="checkbox" name="requiresHearing" /> ${loc`The GC confirms this check requires hearing`}</label>
            <label><input type="checkbox" name="targetCharacter" /> ${loc`Night Training: this check targets a character`}</label>
            <label>${loc`Distance to that character (ft., Night Training)`} <input name="distanceFeet" type="number" min="0" step="any" /></label>
            <label><input type="checkbox" name="scentUsable" /> ${loc`I can rely on scent for this Tracking check (Improved scent)`}</label>
            <label>${loc`Fog/smoke`} <select name="obscurant"><option value="">${loc`Unspecified`}</option><option value="fog">${loc`Fog`}</option><option value="smoke">${loc`Smoke`}</option></select></label>
            <label>${loc`Fog/smoke density`} <select name="obscurantDensity"><option value="">${loc`Unspecified`}</option>`
  ],
  [
    730,
    () =>
      Object.entries(FOG_SMOKE)
        .map(([id, row]) => `<option value="${id}">${row.label}</option>`)
        .join("")
  ],
  [
    740,
    () => `</select></label>
            <label>${loc`Ambient light`} <select name="ambientLight"><option value="">${loc`Unspecified / resolve at table`}</option>`
  ],
  [
    750,
    () =>
      Object.entries(AMBIENT_LIGHT)
        .map(([id, row]) => `<option value="${id}">${row.label}</option>`)
        .join("")
  ],
  [
    760,
    () => `</select></label>
          `
  ],
  [
    770,
    () => `</details>
          <details><summary>${loc`Terrain feat circumstances`}</summary>
            <label><input type="checkbox" name="homeTurf" /> ${loc`Within my home turf: five-block urban radius or one-mile wilderness radius of home`}</label>
            <label>${loc`Local Hero: opposing skill`} <select name="opposingSkill"><option value="">${loc`Choose only for Local Hero opposition`}</option>`
  ],
  [
    780,
    ({ esc, key }) =>
      LOCAL_HERO_OPPOSITION_SKILLS.map(
        key => `<option value="${key}">${esc(CONFIG.SPYCRAFT.skills[key].name)}</option>`
      ).join("")
  ],
  [
    790,
    () => `</select></label>
            <label><input type="checkbox" name="targetingYou" /> ${loc`The opposing check targets me (Local Hero)`}</label>
            <label>${loc`Terrain`} <select name="terrain"><option value="">${loc`Unspecified`}</option>`
  ],
  [
    800,
    () =>
      Object.entries(TERRAIN_TYPES)
        .map(([id, label]) => `<option value="${id}">${label}</option>`)
        .join("")
  ],
  [
    810,
    () => `</select></label>
            <label><input type="checkbox" name="underwater" /> ${loc`I am underwater (general check penalty; Aquatic Training circumstances)`}</label>
            <label><input type="checkbox" name="navigating" /> ${loc`This check is made to navigate`}</label>
            <label><input type="checkbox" name="naturalSurface" /> ${loc`This footing/climbing check uses a natural surface`}</label>
            <label><input type="checkbox" name="hearingCheck" /> ${loc`This Notice check uses hearing (Swamp Training)`}</label>
            <label>${loc`City population here (0 outside a city)`} <input type="number" name="cityPopulation" min="0" step="1" value="0" /></label>
            <label><input type="checkbox" name="nightAmbush" /> ${loc`This ambush is planned at night or in darkness (Night Training)`}</label>
          `
  ],
  [
    820,
    () => `</details>
          <details><summary>${loc`Tracking circumstances`}</summary>
            <label>${loc`Surface (required for Survival/Tracking)`} <select name="trackingSurface"><option value="">${loc`Choose the trail surface`}</option>`
  ],
  [
    830,
    () =>
      Object.entries(TRACKING_SURFACES)
        .map(([id, row]) => `<option value="${id}">${row.label}</option>`)
        .join("")
  ],
  [
    840,
    () => `</select></label>
            <label>${loc`Hours since tracks were left`} <input type="number" name="trackingAgeHours" min="0" step="any" value="0" /></label>
            <label>${loc`Hours of rain/snow since tracks were left`} <input type="number" name="trackingWeatherHours" min="0" step="any" value="0" /></label>
            <label><input type="checkbox" name="trackingLargeGroup" /> ${loc`Target group has more than three characters`}</label>
            <label>${loc`Tracking pace`} <select name="trackingPace"><option value="half">${loc`Up to half Speed`}</option><option value="full">${loc`Up to full Speed`}</option><option value="faster">${loc`Faster than full Speed`}</option></select></label>
            <label><input type="checkbox" name="followingPhysicalTrail" /> ${loc`I am following a physical trail (Tracking Mastery surprise bonus)`}</label>
          `
  ],
  [
    850,
    () => `</details>
          <details><summary>${loc`Nest — Sniper Perfect Killer`}</summary>
            <label><input type="checkbox" name="nest" /> ${loc`Substitute Tactics skill bonus for Hide to avoid being spotted`}</label>
            <label><input type="checkbox" name="nestHalfCoverConfirmed" /> ${loc`I benefit from at least half cover and this check avoids being spotted`}</label>
            <label>${loc`Tactics attribute`} <select name="nestAbility"><option value="">${loc`Tactics default`}</option><option value="wis">${loc`WIS`}</option><option value="cha">${loc`CHA`}</option></select></label>
          `
  ],
  [
    860,
    () => `</details>
          `
  ],
  [
    870,
    ({ actor }) =>
      actor.system.activeFeatNames?.includes("I Can Swim")
        ? `<label><input type="checkbox" name="iCanSwim" /> ${loc`I Can Swim: spend saved skill points in this skill as a free action before this check`}</label>`
        : ""
  ],
  [
    880,
    () => `
          <details><summary>${loc`Limited abilities and action dice`}</summary>
            <label><input type="checkbox" name="cunningPlan" /> ${loc`Cunning Plan: Schemer 2, free action to reduce this error range by INT modifier (once/scene; twice at 7)`}</label>
            <label><input type="checkbox" name="allAccordingToPlan" /> ${loc`All According to Plan: Schemer 4, use Intelligence for this check (session uses equal starting action dice)`}</label>
            <label><input type="checkbox" name="iKnowWhatDoing" /> ${loc`…I Know What I’m Doing.: Stuntman 8, required bonus d10 for this STR/DEX check (once/scene)`}</label><label>${loc`DC for this bonus`} <input type="number" name="difficultyClass" data-sc2-required-when="iKnowWhatDoing=on" step="1" placeholder="${loc`Must exceed Career Level +20`}" /></label>
            <label><input type="checkbox" name="tenSecondSolution" /> ${loc`10-Second Solution: Scientist 14, natural 20 on this Intelligence skill (once/session)`}</label><label><input type="checkbox" name="standaloneCheckConfirmed" /> ${loc`This check is outside any Complex Task or Dramatic Conflict`}</label>
            <label><input type="checkbox" name="littleDetails" /> ${loc`Little Details: Athletics/Smash as a free action (shared session and round limits)`}</label>
            <label><input type="checkbox" name="oneInAMillion" /> ${loc`One in a Million: Soldier 14, natural 20 on a STR/CON skill check (once/session)`}</label>
            <label><input type="checkbox" name="breakthrough" /> ${loc`Breakthrough: Virtuoso 10, substitute the key skill’s total bonus (once/scene)`}</label><label>${loc`Key skill attribute`} <select name="breakthroughAbility"><option value="">${loc`Key skill default`}</option>`
  ],
  [
    890,
    () =>
      ["str", "dex", "con", "int", "wis", "cha"].map(a => `<option value="${a}">${a.toUpperCase()}</option>`).join("")
  ],
  [
    900,
    () => `</select></label>
            <label>${loc`Bright Idea source`} <select name="brightIdeaSource"><option value="">${loc`Automatic available source`}</option>`
  ],
  [
    910,
    ({ actor, esc }) =>
      actor.limitedUseStatus
        .filter(s => s.workflow === "brightIdea")
        .map(s => `<option value="${esc(s.id)}">${loc`${esc(s.name)}: ${s.remaining} remaining`}</option>`)
        .join("")
  ],
  [
    920,
    () => `</select></label>
            <label><input type="checkbox" name="brightIdea" /> ${loc`Bright Idea: roll twice and choose (INT/WIS skill checks)`}</label>
            `
  ],
  [930, ({ actor }) => actor.actionDiceFundingControl()],
  [940, ({ actor }) => actor.actionDiceSurchargeControl({ perBenefit: true, unrolled: true })],
  [
    950,
    () => `<label><input type="checkbox" name="hailMaryUntrained" /> ${loc`Hail Mary: remove untrained error increase (1 die)`}</label>
            <label><input type="checkbox" name="hailMaryUncap" /> ${loc`Hail Mary: lift the result cap (3 dice)`}</label>
            <label><input type="checkbox" name="hailMaryActive" /> ${loc`Hail Mary: make passive/secret check active (4 dice)`}</label>
          `
  ],
  [
    960,
    () => `</details>
          `
  ],
  [
    970,
    ({ actor }) =>
      attributeCollapsePlan(actor.system).conditions.includes("Paralyzed") || actor.system.conditionContext?.paralyzed
        ? `<label><input data-sc2-agreed type="checkbox" name="purelyMentalConfirmed" /> ${loc`The GC confirmed this is a purely mental action (paralysis)`}</label>`
        : ""
  ],
  [
    980,
    () => `
          <label>${loc`Situational modifier`} <input type="number" name="modifier" value="0" /></label>
          <label><input type="checkbox" name="secret" /> ${loc`Secret when the check permits either type`}</label></div>`
  ]
];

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
  dialog: context => parts.map(([at, render]) => ({ at, html: render(context) }))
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
