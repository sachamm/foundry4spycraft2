import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
export function tumblePathContent(key) {
  if (key !== "acrobatics") return "";
  return fieldsMarkup([
    raw(`<details><summary>`),
    raw(loc`Tumble path and movement`),
    raw(`</summary>`),
    {
      note: loc`For a rolled Acrobatics/Tumble half action: up to Speed −10, full Speed with Equilibrium Mastery. Count each foe-occupied or suppressed square once.`
    },
    { check: "tumbleCircumstances", label: loc`Use this confirmed Tumble path` },
    { number: "tumbleDistanceFeet", label: loc`Total counted movement (ft.)`, min: 0, step: "any", value: 0 },
    {
      number: "tumbleAdjacentEnemySquares",
      label: loc`Enemy-occupied squares adjacent to the path`,
      min: 0,
      step: 1,
      value: 1
    },
    { number: "tumbleOccupiedSquares", label: loc`Enemy-occupied squares in the path`, min: 0, step: 1, value: 0 },
    {
      check: "tumbleRouteConfirmed",
      label: loc`The GC confirms these counts, suppressive-fire squares, movement costs and an otherwise legal half action ending in an unoccupied square`,
      agreed: true
    },
    {
      note: loc`The card lists DC, error increase and movement allowance. Threat/critical extra movement requires its outcome; token movement, failure conditions and final attacks are resolved separately. Other options permitting an occupied endpoint require their own adjudication.`
    },
    raw(`</details>`)
  ]);
}

// Roll pipeline: this rule's section of the "skill" dialog.
rollPipeline.register({
  id: "tumblePathContent:skill",
  dialogs: ["skill"],
  dialog: ({ key }) => [{ at: 280, html: tumblePathContent(key) }]
});
