import { fieldsMarkup } from "./dialog-kit.mjs";
import { loc } from "../i18n.mjs";
/** Shared declarations: input raw grades before the selected automatic quarter increases. */
export function terrainCoverContent(system = {}, values = {}) {
  const aquatic = system.activeFeatNames?.includes("Aquatic Training"),
    home = system.activeFeatNames?.includes("Home Turf");
  if (!aquatic && !home) return "";
  return fieldsMarkup([
    {
      fieldset: loc`Terrain cover improvements`,
      fields: [
        {
          note: loc`Enter cover grades before these selected increases. Other separately adjudicated grade changes still apply. Do not pre-add either automatic quarter.`
        },
        aquatic && {
          check: "partialSubmersionCover",
          checked: values.partialSubmersionCover === true,
          label: loc`Aquatic Training: the scenery cover is supplied by being partially submerged`
        },
        ...(home
          ? [
              {
                check: "homeTurfCover",
                checked: values.homeTurfCover === true,
                label: loc`Home Turf: near your home`
              },
              {
                note: loc`Within 5 blocks of your urban home or 1 mile of your wilderness home.`,
                className: "hint"
              },
              {
                select: "homeTurfCoverSource",
                label: loc`Existing cover source Home Turf improves`,
                selected: values.homeTurfCoverSource,
                options: [
                  ["scenery", loc`Scenery`],
                  ["personal", loc`Personal (including a human shield)`]
                ]
              }
            ]
          : []),
        {
          check: "terrainCoverConfirmed",
          checked: values.terrainCoverConfirmed === true,
          agreed: true,
          label: loc`The GC confirms the cover sources and selected home/submersion circumstances`
        }
      ]
    }
  ]);
}
