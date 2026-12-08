import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { CONVEYANCE_BULL_RUSH_PROFILES, CONVEYANCE_BULL_RUSH_SIZES } from "../rules/conveyance-bull-rush.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
export function conveyanceBullRushContent(key) {
  const profile = CONVEYANCE_BULL_RUSH_PROFILES[key];
  if (!profile) return "";
  const esc = foundry.utils.escapeHTML,
    sizeOptions = CONVEYANCE_BULL_RUSH_SIZES.map(
      s => `<option value="${esc(s)}"${s === "Medium" ? " selected" : ""}>${esc(s)}</option>`
    ).join("");
  return fieldsMarkup([
    raw(`<details><summary>`),
    raw(loc`Bull Rush with ${esc(profile.label)}`),
    raw(`</summary>`),
    {
      note: raw(
        loc`Choose Bull Rush (conveyance) above. Use ${key.toUpperCase()}/${profile.ability.toUpperCase()} for this ${esc(profile.label)}. Armor Check Penalty is ignored. This is a full-action Bull Rush, with no Maneuver-only synergies, bonuses or free-action benefits.${profile.focusRequired ? loc` Choose the vehicle’s Drive focus in the common Focus field above; unowned-focus rules still apply.` : ""}`
      )
    },
    { text: "conveyanceBullRushName", label: loc`Conveyance or mount`, maxlength: 200 },
    { text: "conveyanceBullRushTargetName", label: loc`Target`, maxlength: 200 },
    { select: "conveyanceBullRushSize", label: loc`Rushing conveyance/mount Size`, optionsHtml: raw(sizeOptions) },
    { select: "conveyanceBullRushTargetSize", label: loc`Target Size`, optionsHtml: raw(sizeOptions) },
    {
      number: "conveyanceBullRushAllowanceFeet",
      label: loc`Current full-action conveyance movement allowance (ft.)`,
      min: 0,
      step: "any"
    },
    { number: "conveyanceBullRushDistanceFeet", label: loc`Counted direct movement (ft.)`, min: 0, step: "any" },
    {
      check: "conveyanceBullRushTargetThreatening",
      label: loc`The chosen target is threatening (its adjacency does not stop this Bull Rush)`
    },
    { check: "conveyanceBullRushOtherThreatAdjacency", label: loc`Starting adjacent to another threatening opponent` },
    {
      check: "conveyanceBullRushPassesOtherThreat",
      label: loc`Continuing past another threatening opponent’s adjacency`
    },
    {
      check: "conveyanceBullRushControlConfirmed",
      label: raw(loc`The GC confirms control of this ${esc(profile.label)} with the appropriate skill/focus`),
      agreed: true
    },
    {
      check: "conveyanceBullRushStatsConfirmed",
      label: loc`The GC confirms current conveyance/target Sizes and the full-action movement allowance in feet`,
      agreed: true
    },
    {
      check: "conveyanceBullRushRouteConfirmed",
      label: loc`The GC confirms this direct route, counted movement costs and no other threatening adjacency`,
      agreed: true
    },
    {
      check: "conveyanceBullRushContactConfirmed",
      label: loc`This movement legally reaches the chosen target’s square`,
      agreed: true
    },
    {
      check: "conveyanceBullRushFullActionConfirmed",
      label: loc`This full action is available now on my Initiative Count`
    },
    {
      note: loc`Use the conveyance’s applicable allowance, not your foot Speed. The GC supplies these current facts and resolves movement, opposed outcome, pushing, damage and other consequences separately.`
    },
    raw(`</details>`)
  ]);
}

// Roll pipeline: this rule's section of the "skill" dialog.
rollPipeline.register({
  id: "conveyanceBullRushContent:skill",
  dialogs: ["skill"],
  dialog: ({ key }) => [{ at: 250, html: conveyanceBullRushContent(key) }]
});
