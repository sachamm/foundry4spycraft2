/**
 * Dialogs the gear actor methods open when called without input. They live in the app layer and register
 * with module/documents/actor/prompts.mjs, so the document mixin keeps only the rules and the persistence.
 */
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
      content: `<div class="spycraft2-roll-options"><p>${loc`Once per session, set one opposed Intruder class-skill result to the opponent’s final result +1. Requires at least four ranks in that skill. No die is rolled, so no action-die boost applies. This result cannot be an error or threat.`}</p><label>${loc`Skill`} <select name="skillKey">${skills.map(key => `<option value="${key}">${esc(CONFIG.SPYCRAFT.skills[key].name)}</option>`).join("")}</select></label><label>${loc`Focus / check, if applicable`} <input name="focus" /></label><label>${loc`Opponent’s final result`} <input type="number" name="opponentResult" step="1" required /></label><label><input data-sc2-required type="checkbox" name="opposedConfirmed" /> ${loc`This is an opposed skill check`}</label><label><input data-sc2-agreed type="checkbox" name="opponentFinalConfirmed" /> ${loc`The GC confirms this opponent’s final result`}</label><label><input data-sc2-required type="checkbox" name="declaredBeforeRolling" /> ${loc`I declare Master Thief instead of rolling this check`}</label><label><input type="checkbox" name="secret" /> ${loc`Secret result (resolved by the GC)`}</label></div>`
    }),
  "gear.improviseCommonItem": actor =>
    systemDialog.input({
      window: { title: loc`Improvisation: make one Common Item` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Use one Improvisation mission use to make a Common Item from materials at hand. No Gear check, Reserve Item or action die is spent. The full action is resolved at the table.`}</p><label>${loc`Common Item`} <input name="name" required /></label><label>${loc`Weight in pounds`} <input type="number" name="weight" value="0" min="0" step="any" /></label><label>${loc`Description`} <textarea name="description"></textarea></label><label><input data-sc2-agreed type="checkbox" name="commonConfirmed" /> ${loc`The GC confirms this object qualifies as a Common Item`}</label><label><input data-sc2-required type="checkbox" name="fullActionConfirmed" /> ${loc`I spend the required full action`}</label></div>`
    }),
  "gear.selectMissionCaliberGear": (actor, { sources, input, esc }) =>
    systemDialog.input({
      window: { title: loc`Higher-Caliber mission pick` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Record mission Caliber in reserve setup first. Import the item and assign its ordinary paid mission pick. This ability permits one higher-Caliber pick; it does not grant an extra pick. Caliber V grants upgrades instead, with purchasing/effects adjudicated separately.`}</p><label>${loc`Ability`} <select name="source">${sources.map(s => `<option value="${s.key}" ${input.source === s.key ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label><label>${loc`Item`} <select name="itemId">${actor.items
        .filter(i => ["weapon", "armor", "gear", "vehicle"].includes(i.type) && !isResourceLock(i))
        .map(i => `<option value="${i.id}">${loc`${esc(i.name)} (Caliber ${i.system.caliber})`}</option>`)
        .join(
          ""
        )}</select></label><label><input data-sc2-required type="checkbox" name="intelConfirmed" /> ${loc`Chosen as mission gear during Intel`}</label></div>`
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
      content: `<div class="spycraft2-roll-options"><p>${loc`Import the desired armor first, leaving its acquisition fields unassigned. Armor Use grants one piece within your earned grade, once per mission, without spending a mission pick. Existing selections cannot be replaced by deleting their item.`}</p><label>${loc`Armor`} <select name="itemId">${armor.map(item => `<option value="${item.id}">${loc`${esc(item.name)} (Caliber ${item.system.caliber})`}</option>`).join("")}</select></label><label><input data-sc2-required type="checkbox" name="intelConfirmed" /> ${loc`This selection was made during the Intel Phase`}</label></div>`
    }),
  "gear.findImprovisedWeapon": actor =>
    systemDialog.input({
      window: { title: loc`Find an improvised weapon` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Spend one action die on a Gear check to turn up an improvised weapon no more than 4 squares away (pp.346–347). Improvised Weapon Basics adds +3. The GC describes the object and its exact location. Choose weapon statistics from your final result's Table 5.12 row or a lower row.`}</p><label><input data-sc2-required name="nonBarrenConfirmed" type="checkbox" /> ${loc`This location is not barren`}</label>${actor.system.activeFeatNames?.includes("Personal Stash") ? `<label><input name="atHome" type="checkbox" /> ${loc`I am inside my home (Personal Stash)`}</label>` : ""}${actor.system.activeFeatNames?.includes("Improvised Weapon Mastery") ? `<p>${loc`Mastery: the object is adjacent and you choose the type of improvised weapon found. One search payment may be waived per combat; Shaken surcharges still apply.`}</p><label><input name="useMastery" type="checkbox" /> ${loc`Use Mastery's once-per-combat payment waiver (${actor.participatingCombat ? (actor.limitedUseStatus.find(s => s.id === improvisedMasterySpec(actor.system, actor.participatingCombat?.id)?.id)?.remaining ?? 0) : 0} remaining)`}</label>` : ""}${actor.actionDiceFundingControl()}${actor.actionDiceSurchargeControl({ unrolled: true })}</div>`
    })
});
