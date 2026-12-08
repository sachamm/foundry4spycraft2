import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
export function hideCircumstanceContent(key) {
  if (key !== "sneak") return "";
  return fieldsMarkup([
    raw(`<details><summary>`),
    raw(loc`Hide area and hiding opportunity`),
    raw(`</summary>`),
    {
      note: loc`Sneak/Hide only. Fewer than 10 people in a 30 ft. square area uses Dexterity; 10 or more uses Charisma. Ghost Supremacy lets you hide in plain sight, but someone who knows where you are must be distracted.`
    },
    { check: "hideCircumstances", label: loc`Use these confirmed current Hide circumstances` },
    { number: "hideAreaPeople", label: loc`People in the current 30-ft. ×30-ft. area`, min: 0, step: 1 },
    { check: "hideApparentPlace", label: loc`There is an apparent place to hide`, checked: true },
    { check: "hideLocationKnown", label: loc`This observer already knows my location` },
    {
      check: "hideDistractionOpportunity",
      label: loc`There is an opportunity to duck away while this observer is distracted`
    },
    {
      check: "hideCircumstancesConfirmed",
      label: loc`The GC confirms these current circumstances and the area population`,
      agreed: true
    },
    { note: loc`The opposed result, other observers and hidden-state duration are resolved separately.` },
    raw(`</details>`)
  ]);
}

// Roll pipeline: this rule's section of the "skill" dialog.
rollPipeline.register({
  id: "hideCircumstanceContent:skill",
  dialogs: ["skill"],
  dialog: ({ key }) => [{ at: 340, html: hideCircumstanceContent(key) }]
});
