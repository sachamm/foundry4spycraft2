import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
export function bullRushAttackContent(key) {
  if (key !== "athletics") return "";
  return fieldsMarkup([
    raw(`<details><summary>`),
    raw(loc`Bull Rush attack (on foot)`),
    raw(`</summary>`),
    {
      note: loc`Choose Bull Rush above. This is one full action on your Initiative Count, opposed Athletics/STR with Armor Check Penalty. Count direct movement toward the target up to current Speed. The chosen target’s threatening adjacency does not stop this Bull Rush; other threatening opponents still do.`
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
    { check: "bullRushAttackOnFootConfirmed", label: loc`Both characters are on foot` },
    {
      check: "bullRushAttackRouteConfirmed",
      label: loc`The GC confirms a direct legal route, counted costs and no other threatening adjacency`,
      agreed: true
    },
    {
      check: "bullRushAttackContactConfirmed",
      label: loc`This movement legally reaches the chosen target’s square`,
      agreed: true
    },
    {
      check: "bullRushAttackFullActionConfirmed",
      label: loc`The GC confirms this full action is available now, with the participants and Size difference`,
      agreed: true
    },
    {
      note: loc`Still Standing applies to resistance, not this attacking roll. Take the full action and resolve token movement, opposed outcome, pushing, damage and other consequences separately.`
    },
    raw(`</details>`)
  ]);
}

// Roll pipeline: this rule's section of the "skill" dialog.
rollPipeline.register({
  id: "bullRushAttackContent:skill",
  dialogs: ["skill"],
  dialog: ({ key }) => [{ at: 260, html: bullRushAttackContent(key) }]
});
