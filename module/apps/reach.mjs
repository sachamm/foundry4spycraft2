import { Refusal } from "../error-notices.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
import { fieldMarkup, markup } from "./dialog-kit.mjs";
import { reachIncreaseFeet } from "../rules/reach.mjs";
export function reachContextContent(input = {}) {
  const adjacency = input.reachAdjacent === true ? "adjacent" : input.reachAdjacent === false ? "nonadjacent" : "";
  return markup`<fieldset><legend>${loc`Reach weapon geometry`}</legend>${[
    {
      note: loc`Needed when the weapon has RCH. Choose whether the target is adjacent; tokens aren't measured or moved.`
    },
    {
      select: "reachAdjacency",
      label: loc`Target adjacency`,
      blank: loc`Choose for a Reach weapon`,
      options: [
        ["adjacent", loc`Adjacent square`],
        ["nonadjacent", loc`Nonadjacent square`]
      ],
      selected: adjacency
    }
  ].map(fieldMarkup)}</fieldset>`;
}
export function reachContextInput(input = {}) {
  const out = {};
  if (Object.hasOwn(input, "reachAdjacent")) {
    if (typeof input.reachAdjacent !== "boolean") throw new Refusal(loc`Declare Reach adjacency with a boolean.`);
    out.reachAdjacent = input.reachAdjacent;
  }
  if (Object.hasOwn(input, "reachAdjacency")) {
    if (!["", "adjacent", "nonadjacent"].includes(input.reachAdjacency))
      throw new Refusal(loc`Choose listed Reach adjacency.`);
    if (input.reachAdjacency) {
      const value = input.reachAdjacency === "adjacent";
      if (Object.hasOwn(out, "reachAdjacent") && out.reachAdjacent !== value)
        throw new Refusal(loc`Use one consistent Reach adjacency.`);
      out.reachAdjacent = value;
    }
  }
  return out;
}

rollPipeline.register({
  id: "reachGeometryInput",
  dialogs: ["attack"],
  order: 20,
  read: ({ entered }) => reachContextInput(entered)
});

// The Reach geometry fields, in the attack dialog for a Reach weapon and in the follow-up dialog that asks for them.
rollPipeline.register({
  id: "reachGeometryContent",
  dialogs: ["attack", "reachGeometry"],
  dialog: ({ dialog, item, options }) =>
    dialog === "reachGeometry" || reachIncreaseFeet(item?.system?.qualities ?? "")
      ? [{ at: 20, html: reachContextContent(options) }]
      : null
});
