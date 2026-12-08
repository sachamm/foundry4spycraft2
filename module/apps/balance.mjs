import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { BALANCE_SURFACES } from "../rules/balance.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
export function balanceSurfaceContent(key) {
  if (key !== "acrobatics") return "";
  const esc = foundry.utils.escapeHTML;
  return fieldsMarkup([
    raw(`<details><summary>`),
    raw(loc`Balance surface and movement`),
    raw(`</summary>`),
    {
      note: loc`For Acrobatics/Balance only. Choose the Table 2.10 row; the GC resolves the overlapping walkway rows at exactly 3 inches. Inclines above 60° require Climb. Equilibrium’s qualified current benefits apply automatically on the relevant surfaces.`
    },
    { check: "balanceCircumstances", label: loc`Use these GC-confirmed Balance circumstances` },
    {
      select: "balanceSurface",
      label: loc`Surface`,
      optionsHtml: raw(
        Object.entries(BALANCE_SURFACES)
          .map(([id, row]) => `<option value="${id}">${esc(row.label)}</option>`)
          .join("")
      )
    },
    {
      number: "balanceDistanceFeet",
      label: loc`Total counted movement for this Balance sequence (ft.)`,
      min: 0,
      step: "any",
      value: 0
    },
    { check: "balanceBuckled", label: loc`Buckled, rolling or sagging surface` },
    { check: "balanceSlippery", label: loc`Slippery surface or knee-deep water` },
    {
      check: "balanceConfirmed",
      label: loc`The GC confirms this row, cumulative conditions and otherwise legal movement/actions`,
      agreed: true
    },
    {
      note: loc`The card lists the DC and number of checks required. This rolls one check; resolve remaining checks, movement and outcomes separately. Other DC modifiers remain separate.`
    },
    raw(`</details>`)
  ]);
}

// Roll pipeline: this rule's section of the "skill" dialog.
rollPipeline.register({
  id: "balanceSurfaceContent:skill",
  dialogs: ["skill"],
  dialog: ({ key }) => [{ at: 330, html: balanceSurfaceContent(key) }]
});
