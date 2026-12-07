import { stillStandingSource } from "../rules/still-standing.mjs";
import { loc } from "../i18n.mjs";
import { fieldMarkup, markup } from "./dialog-kit.mjs";
export function stillStandingSaveContent(system, key) {
  if (key !== "fort") return "";
  try {
    if (!stillStandingSource(system)) return "";
  } catch (error) {
    return markup`<p>${error.message}</p>`;
  }
  return markup`<fieldset><legend>${loc`Still Standing`}</legend>${[
    {
      note: loc`Your earned Brawler Ploy gives +8 on one Fortitude save only: the save to stay on your feet when a takedown-quality attack hits.`
    },
    { check: "resistingTakedown", label: loc`This Fortitude save resists that attack’s takedown` },
    {
      check: "takedownAttackConfirmed",
      agreed: true,
      label: loc`The GC confirms this legal save follows a real hit from a takedown-quality attack`
    },
    {
      note: loc`Other damage events or effects that resemble takedown do not establish this attack-specific purpose. Resolve the save DC and its outcome separately.`
    }
  ].map(fieldMarkup)}</fieldset>`;
}
