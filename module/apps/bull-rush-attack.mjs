import { Refusal } from "../error-notices.mjs";
import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { observedAttackTargetChoices } from "./character-target.mjs";
import { opposedPickerMarkup } from "./opposed-picker.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
export function bullRushAttackContent(key, actor = null) {
  if (key !== "athletics") return "";
  return fieldsMarkup([
    {
      details: loc`Bull Rush attack (on foot)`,
      fields: [
        {
          note: loc`Choose Bull Rush: a full action on your Count, opposed Athletics/STR (Armor Check Penalty), straight at the target up to Speed; its adjacency won't stop you.`
        },
        raw(
          opposedPickerMarkup({
            actor,
            action: "bull-rush",
            role: "attacker",
            selectName: "bullRushAttackOpponentUuid",
            label: loc`Target`,
            nameField: "bullRushAttackOpponentName",
            nameLabel: loc`Someone not on the map`,
            showSize: true
          })
        ),
        {
          number: "bullRushAttackSizeDifference",
          label: loc`My Size categories minus the target’s`,
          min: -1,
          max: 11,
          step: 1,
          value: 0
        },
        { number: "bullRushAttackDistanceFeet", label: loc`Counted direct movement (ft.)`, min: 0, step: "any" },
        { check: "bullRushAttackTargetThreatening", label: loc`The chosen target is threatening` },
        { check: "bullRushAttackOtherThreatAdjacency", label: loc`Starting adjacent to another threatening opponent` },
        {
          check: "bullRushAttackPassesOtherThreat",
          label: loc`The route continues past another threatening opponent’s adjacency`
        },
        {
          check: "bullRushAttackOnFootConfirmed",
          label: loc`Both characters are on foot`,
          checked: true,
          required: "check=bull-rush"
        },
        {
          note: loc`Still Standing applies to resisting, not this attack. Take the full action; the movement, outcome, push, damage and the rest are settled separately.`
        }
      ]
    }
  ]);
}

// Roll pipeline: this rule's section of the "skill" dialog.
rollPipeline.register({
  id: "bullRushAttackContent:skill",
  dialogs: ["skill"],
  dialog: ({ key, actor }) => [{ at: 260, html: bullRushAttackContent(key, actor) }],
  read: ({ actor }, input) => {
    if (typeof input.check === "string" && input.check !== "bull-rush") return {};
    const uuid = input.bullRushAttackOpponentUuid ?? "";
    if (!uuid) return {};
    const target = observedAttackTargetChoices(actor, { world: true }).find(a => a.uuid === uuid);
    if (!target)
      throw new Refusal(loc`That opponent is no longer in view. Choose one of the listed opponents for Bull Rush.`);
    return { bullRushAttackOpponentName: target.name };
  }
});
