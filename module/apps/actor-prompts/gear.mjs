/**
 * Dialogs the gear actor methods open when called without input. They live in the app layer and register
 * with module/documents/actor/prompts.mjs, so the document mixin keeps only the rules and the persistence.
 */
import { optionsMarkup, raw } from "../dialog-kit.mjs";
import { systemDialog } from "../dialog-theme.mjs";
import { registerActorPrompts } from "../../documents/actor/prompts.mjs";
import { loc } from "../../i18n.mjs";
import { isResourceLock } from "../../services/transactions.mjs";
import { improvisedMasterySpec } from "../../rules/improvised-weapons.mjs";

registerActorPrompts({
  "gear.useMasterThief": (actor, { skills, esc }) =>
    systemDialog.input({
      window: { title: loc`Master Thief: replace an opposed skill roll` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Once per session, set one opposed Intruder class-skill result to the opponent’s final result +1. Requires at least four ranks in that skill. No die is rolled, so no action-die boost applies. This result cannot be an error or threat.`
          },
          {
            select: "skillKey",
            label: loc`Skill`,
            optionsHtml: raw(
              skills.map(key => `<option value="${key}">${esc(CONFIG.SPYCRAFT.skills[key].name)}</option>`).join("")
            )
          },
          { text: "focus", label: loc`Focus / check, if applicable` },
          { number: "opponentResult", label: loc`Opponent’s final result`, step: 1, required: true },
          { check: "opposedConfirmed", label: loc`This is an opposed skill check`, required: true },
          { check: "opponentFinalConfirmed", label: loc`The GC confirms this opponent’s final result`, agreed: true },
          {
            check: "declaredBeforeRolling",
            label: loc`I declare Master Thief instead of rolling this check`,
            required: true
          },
          { check: "secret", label: loc`Secret result (resolved by the GC)` }
        ]
      })
    }),
  "gear.improviseCommonItem": actor =>
    systemDialog.input({
      window: { title: loc`Improvisation: make one Common Item` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Use one Improvisation mission use to make a Common Item from materials at hand. No Gear check, Reserve Item or action die is spent. The full action is resolved at the table.`
          },
          { text: "name", label: loc`Common Item`, required: true },
          { number: "weight", label: loc`Weight in pounds`, min: 0, step: "any", value: 0 },
          raw(`<label>${loc`Description`} <textarea name="description"></textarea></label>`),
          {
            check: "commonConfirmed",
            label: loc`The GC confirms this object qualifies as a Common Item`,
            agreed: true
          },
          { check: "fullActionConfirmed", label: loc`I spend the required full action`, required: true }
        ]
      })
    }),
  "gear.selectMissionCaliberGear": (actor, { sources, input, esc }) =>
    systemDialog.input({
      window: { title: loc`Higher-Caliber mission pick` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Record mission Caliber in reserve setup first. Import the item and assign its ordinary paid mission pick. This ability permits one higher-Caliber pick; it does not grant an extra pick. Caliber V grants upgrades instead, with purchasing/effects adjudicated separately.`
          },
          {
            select: "source",
            label: loc`Ability`,
            optionsHtml: raw(
              sources
                .map(
                  s => `<option value="${s.key}" ${input.source === s.key ? "selected" : ""}>${esc(s.name)}</option>`
                )
                .join("")
            )
          },
          {
            select: "itemId",
            label: loc`Item`,
            optionsHtml: raw(
              actor.items
                .filter(i => ["weapon", "armor", "gear", "vehicle"].includes(i.type) && !isResourceLock(i))
                .map(i => `<option value="${i.id}">${loc`${esc(i.name)} (Caliber ${i.system.caliber})`}</option>`)
                .join("")
            )
          },
          { check: "intelConfirmed", label: loc`Chosen as mission gear during Intel`, required: true }
        ]
      })
    }),
  "gear.selectBigStickGear": (actor, { esc }) =>
    systemDialog.input({
      window: { title: loc`Big Stick: mission weapon` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Set the mission Caliber in the reserve first, then give the weapon its Weapon pick. Big Stick lets one pick be one Caliber higher (at Caliber V, extra upgrades instead); it adds no pick.`}</p><label>${loc`Weapon`} <select name="itemId">${actor.items
        .filter(i => i.type === "weapon")
        .map(item => `<option value="${item.id}">${loc`${esc(item.name)} (Caliber ${item.system.caliber})`}</option>`)
        .join(
          ""
        )}</select></label><label><input data-sc2-required type="checkbox" name="intelConfirmed" /> ${loc`This was chosen as mission gear during Intel`}</label></div>`
    }),
  "gear.selectArmorUseGear": (actor, { armor, esc }) =>
    systemDialog.input({
      window: { title: loc`Armor Use: mission armor` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Import the desired armor first, leaving its acquisition fields unassigned. Armor Use grants one piece within your earned grade, once per mission, without spending a mission pick. Existing selections cannot be replaced by deleting their item.`
          },
          {
            select: "itemId",
            label: loc`Armor`,
            optionsHtml: raw(
              armor
                .map(
                  item =>
                    `<option value="${item.id}">${loc`${esc(item.name)} (Caliber ${item.system.caliber})`}</option>`
                )
                .join("")
            )
          },
          { check: "intelConfirmed", label: loc`This selection was made during the Intel Phase`, required: true }
        ]
      })
    }),
  "gear.findImprovisedWeapon": actor =>
    systemDialog.input({
      window: { title: loc`Find an improvised weapon` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Spend one action die on a Gear check to turn up an improvised weapon no more than 4 squares away (pp.346–347). Improvised Weapon Basics adds +3. The GC describes the object and its exact location. Choose weapon statistics from your final result's Table 5.12 row or a lower row.`
          },
          { check: "nonBarrenConfirmed", label: loc`This location is not barren`, required: true },
          raw(
            actor.system.activeFeatNames?.includes("Personal Stash")
              ? `<label><input name="atHome" type="checkbox" /> ${loc`I am inside my home (Personal Stash)`}</label>`
              : ""
          ),
          ...(actor.system.activeFeatNames?.includes("Improvised Weapon Mastery")
            ? [
                {
                  note: loc`Mastery: the object is adjacent and you choose the type of improvised weapon found. One search payment may be waived per combat; Shaken surcharges still apply.`
                },
                {
                  check: "useMastery",
                  label: loc`Use Mastery's once-per-combat payment waiver (${actor.participatingCombat ? (actor.limitedUseStatus.find(s => s.id === improvisedMasterySpec(actor.system, actor.participatingCombat?.id)?.id)?.remaining ?? 0) : 0} remaining)`
                }
              ]
            : []),
          raw(actor.actionDiceFundingControl()),
          raw(actor.actionDiceSurchargeControl({ unrolled: true }))
        ]
      })
    })
});
