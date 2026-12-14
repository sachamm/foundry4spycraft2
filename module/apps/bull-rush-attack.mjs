import { fieldsMarkup } from "./dialog-kit.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
export function bullRushAttackContent(key) {
  if (key !== "athletics") return "";
  return fieldsMarkup([
    {
      details: loc`Bull Rush attack (on foot)`,
      fields: [
        {
          note: loc`Choose Bull Rush: a full action on your Count, opposed Athletics/STR (Armor Check Penalty), straight at the target up to Speed; its adjacency won't stop you.`
        },
        { text: "bullRushAttackOpponentName", label: loc`Target`, maxlength: 200 },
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
  dialog: ({ key }) => [{ at: 260, html: bullRushAttackContent(key) }]
});
