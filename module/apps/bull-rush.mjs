import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
export function bullRushDefenseContent(key) {
  if (key !== "athletics") return "";
  return fieldsMarkup([
    raw(`<details><summary>`),
    raw(loc`Resist Bull Rush (ordinary on-foot target)`),
    raw(`</summary>`),
    {
      note: loc`Choose Resist Bull Rush above: Athletics/STR, Armor Check Penalty and action error+0. The larger character gains +4 per Size category; earned Still Standing adds +4 unnamed. This response is for the chosen target with both characters on foot.`
    },
    { text: "bullRushOpponentName", label: loc`Rushing opponent`, maxlength: 200 },
    {
      number: "bullRushSizeDifference",
      label: loc`My Size categories minus the attacker’s`,
      min: -11,
      max: 1,
      step: 1,
      value: 0
    },
    { check: "bullRushOnFootConfirmed", label: loc`Both characters are on foot; this is the chosen target’s response` },
    {
      check: "bullRushContactConfirmed",
      label: loc`The rushing character has legally entered my square`,
      agreed: true
    },
    {
      check: "bullRushIncomingConfirmed",
      label: loc`The GC confirms this legal incoming Bull Rush, participants and Size difference`,
      agreed: true
    },
    {
      note: loc`Mounted/vehicle and intervening-character checks use separate rules. Resolve the opposed result, pushing, obstructions, damage, conditions and final attacks separately.`
    },
    raw(`</details>`)
  ]);
}

// Roll pipeline: this rule's section of the "skill" dialog.
rollPipeline.register({
  id: "bullRushDefenseContent:skill",
  dialogs: ["skill"],
  dialog: ({ key }) => [{ at: 270, html: bullRushDefenseContent(key) }]
});
