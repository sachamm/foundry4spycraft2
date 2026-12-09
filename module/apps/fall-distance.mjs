import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
import { fallingDamageControls } from "./falling-damage.mjs";
export function fallDistanceContent(key) {
  if (key !== "acrobatics") return "";
  return fieldsMarkup([
    raw(`<details><summary>`),
    raw(loc`Falling damage distance`),
    raw(`</summary>`),
    {
      note: loc`For Acrobatics/Falling, record the distance. Equilibrium Basics takes 20 ft. off the damage distance; a soft landing takes 10 ft. more, to 0 at least.`
    },
    { check: "fallDeclared", label: loc`Calculate this fall’s damage distance` },
    { number: "fallDistanceFeet", label: loc`Fall distance (ft.)`, min: 0, step: "any" },
    { check: "fallSoftSurface", label: loc`The landing surface is soft or yielding` },
    { check: "fallConfirmed", label: loc`The GC confirms this fall and landing surface`, agreed: true },
    {
      note: loc`After the check, Resolve falling damage picks the surface or dive, records the landing and posts impact and stress cards. Apply each card with its own controls.`
    },
    raw(`</details>`)
  ]);
}

// Roll pipeline: this rule's section of the "skill" dialog.
rollPipeline.register({
  id: "fallDistanceContent:skill",
  dialogs: ["skill"],
  dialog: ({ key }) => [{ at: 320, html: fallDistanceContent(key) }]
});
rollPipeline.register({
  id: "fallingDamageControl",
  kinds: ["skill", "fallEvent"],
  order: 9732,
  chatControls: fallingDamageControls
});
