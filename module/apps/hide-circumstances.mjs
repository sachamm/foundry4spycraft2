import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
export function hideCircumstanceContent(key) {
  if (key !== "sneak") return "";
  return `<details><summary>${loc`Hide area and hiding opportunity`}</summary><p>${loc`Sneak/Hide only. Fewer than 10 people in a 30 ft. square area uses Dexterity; 10 or more uses Charisma. Ghost Supremacy lets you hide in plain sight, but someone who knows where you are must be distracted.`}</p><label><input name="hideCircumstances" type="checkbox" /> ${loc`Use these confirmed current Hide circumstances`}</label><label>${loc`People in the current 30-ft. ×30-ft. area`} <input name="hideAreaPeople" type="number" min="0" step="1" /></label><label><input name="hideApparentPlace" type="checkbox" checked /> ${loc`There is an apparent place to hide`}</label><label><input name="hideLocationKnown" type="checkbox" /> ${loc`This observer already knows my location`}</label><label><input name="hideDistractionOpportunity" type="checkbox" /> ${loc`There is an opportunity to duck away while this observer is distracted`}</label><label><input data-sc2-agreed name="hideCircumstancesConfirmed" type="checkbox" /> ${loc`The GC confirms these current circumstances and the area population`}</label><p>${loc`The opposed result, other observers and hidden-state duration are resolved separately.`}</p></details>`;
}

// Roll pipeline: this rule's section of the "skill" dialog.
rollPipeline.register({
  id: "hideCircumstanceContent:skill",
  dialogs: ["skill"],
  dialog: ({ key }) => [{ at: 340, html: hideCircumstanceContent(key) }]
});
