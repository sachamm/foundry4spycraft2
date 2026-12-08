import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
import { fieldMarkup, markup } from "./dialog-kit.mjs";
import { reachIncreaseFeet } from "../rules/reach.mjs";
export function reachContextContent(input = {}) {
  const adjacency = input.reachAdjacent === true ? "adjacent" : input.reachAdjacent === false ? "nonadjacent" : "";
  return markup`<fieldset><legend>${loc`Reach weapon geometry`}</legend>${[
    {
      note: loc`Required when the attacking weapon has RCH. The GC confirms adjacency and a legal target within this attack’s Reach; no token measurement or movement is automated.`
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
    },
    {
      check: "reachGeometryConfirmed",
      agreed: true,
      checked: input.reachGeometryConfirmed === true,
      label: loc`The GC confirms the target’s adjacency and legal Reach geometry`
    }
  ].map(fieldMarkup)}</fieldset>`;
}
export function reachContextInput(input = {}) {
  const out = {};
  if (Object.hasOwn(input, "reachAdjacent")) {
    if (typeof input.reachAdjacent !== "boolean") throw Error(loc`Declare Reach adjacency with a boolean.`);
    out.reachAdjacent = input.reachAdjacent;
  }
  if (Object.hasOwn(input, "reachAdjacency")) {
    if (!["", "adjacent", "nonadjacent"].includes(input.reachAdjacency))
      throw Error(loc`Choose listed Reach adjacency.`);
    if (input.reachAdjacency) {
      const value = input.reachAdjacency === "adjacent";
      if (Object.hasOwn(out, "reachAdjacent") && out.reachAdjacent !== value)
        throw Error(loc`Use one consistent Reach adjacency.`);
      out.reachAdjacent = value;
    }
  }
  if (Object.hasOwn(input, "reachGeometryConfirmed")) {
    if (typeof input.reachGeometryConfirmed !== "boolean") throw Error(loc`Confirm Reach geometry with its checkbox.`);
    out.reachGeometryConfirmed = input.reachGeometryConfirmed;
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
