import { Refusal } from "../error-notices.mjs";
import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { observedAttackTargetChoices } from "./character-target.mjs";
import { opposedPickerMarkup } from "./opposed-picker.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
export function bullRushDefenseContent(key, actor = null) {
  if (key !== "athletics") return "";
  return fieldsMarkup([
    {
      details: loc`Resist Bull Rush (ordinary on-foot target)`,
      fields: [
        {
          note: loc`Choose Resist Bull Rush above: Athletics/STR, Armor Check Penalty, error +0. The larger gets +4 per Size category; Still Standing adds +4. Both must be on foot.`
        },
        raw(
          opposedPickerMarkup({
            actor,
            action: "bull-rush",
            role: "defender",
            selectName: "bullRushOpponentUuid",
            label: loc`Rushing opponent`,
            nameField: "bullRushOpponentName",
            nameLabel: loc`Someone not on the map`,
            showSize: true
          })
        ),
        {
          number: "bullRushSizeDifference",
          label: loc`My Size categories minus the attacker’s`,
          min: -11,
          max: 1,
          step: 1,
          value: 0
        },
        {
          check: "bullRushOnFootConfirmed",
          label: loc`Both characters are on foot; this is the chosen target’s response`,
          required: "check=resist-bull-rush"
        },
        {
          note: loc`Mounted, vehicle and intervening-character checks use their own rules. Opposed result, pushes, obstacles, damage and final attacks are settled separately.`
        }
      ]
    }
  ]);
}

// Roll pipeline: this rule's section of the "skill" dialog.
rollPipeline.register({
  id: "bullRushDefenseContent:skill",
  dialogs: ["skill"],
  dialog: ({ key, actor }) => [{ at: 270, html: bullRushDefenseContent(key, actor) }],
  read: ({ actor }, input) => {
    if (typeof input.check === "string" && input.check !== "resist-bull-rush") return {};
    const uuid = input.bullRushOpponentUuid ?? "";
    if (!uuid) return {};
    const target = observedAttackTargetChoices(actor, { world: true }).find(a => a.uuid === uuid);
    if (!target)
      throw new Refusal(loc`That opponent is no longer in view. Choose one of the listed opponents for Bull Rush.`);
    return { bullRushOpponentName: target.name };
  }
});
