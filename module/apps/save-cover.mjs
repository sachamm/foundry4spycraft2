import { terrainCoverContent } from "./terrain-cover.mjs";
import { COVER_GRADES } from "../rules/cover.mjs";
import { loc } from "../i18n.mjs";
import { fieldMarkup, markup, raw } from "./dialog-kit.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
export function saveCoverContent(system = {}) {
  const grades = COVER_GRADES.map((label, i) => [i, label]);
  return markup`<fieldset><legend>${loc`Cover against this effect`}</legend>${[
    {
      note: loc`Pick the best personal and scenery source after any grade changes. Cover helps Reflex only against effects from beyond it; CQB Supremacy doesn't cut this bonus.`
    },
    { select: "personalCover", label: loc`Personal cover`, options: grades },
    { select: "sceneryCover", label: loc`Scenery cover`, options: grades },
    raw(terrainCoverContent(system)),
    { check: "effectBeyondCover", label: loc`This effect originates beyond the declared cover` }
  ].map(fieldMarkup)}</fieldset>`;
}

// The Reflex save dialog's cover fields.
rollPipeline.register({
  id: "saveCoverContent",
  dialogs: ["save"],
  dialog: ({ actor, key }) => (key === "ref" ? [{ at: 50, html: saveCoverContent(actor.system) }] : null)
});
