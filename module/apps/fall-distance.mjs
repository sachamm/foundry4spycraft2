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
      note: loc`For Acrobatics/Falling, record the distance. Equilibrium Basics reduces the damage distance by 20 feet; a soft or yielding landing reduces it by another 10 feet, to a minimum of zero.`
    },
    { check: "fallDeclared", label: loc`Calculate this fall’s damage distance` },
    { number: "fallDistanceFeet", label: loc`Fall distance (ft.)`, min: 0, step: "any" },
    { check: "fallSoftSurface", label: loc`The landing surface is soft or yielding` },
    { check: "fallConfirmed", label: loc`The GC confirms this fall and landing surface`, agreed: true },
    {
      note: loc`After the check, use Resolve falling damage to choose the surface or dive, record the landing condition, and post impact and stress cards. Apply each damage card through its normal controls.`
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
