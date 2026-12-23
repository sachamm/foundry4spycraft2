/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The check an owned item's update passes through so a Possession approval stays bound to the item's terms. */
import { loc } from "./i18n.mjs";
import { canApprove } from "./approvals.mjs";
import { deltaScopedFlags } from "./exceptions.mjs";
import { boundTermChanged, canBecomePersonal, gearCategoryOf } from "./rules/gear-readiness.mjs";
import { Refusal } from "./error-notices.mjs";

export const GEAR_TYPES = ["weapon", "armor", "gear", "vehicle"];
/** Read a key an update gives either dotted or nested. */
const given = (changed, path) => {
  if (Object.hasOwn(changed, path)) return { found: true, value: changed[path] };
  let at = changed;
  for (const key of path.split(".")) {
    if (!at || typeof at !== "object" || !Object.hasOwn(at, key)) return { found: false };
    at = at[key];
  }
  return { found: true, value: at };
};
/** Write a key the way the update already spells that part of the document. */
const put = (changed, path, value) => {
  const [head, key] = path.split(".");
  if (changed[head] && typeof changed[head] === "object") changed[head][key] = value;
  else changed[path] = value;
};

/**
 * A Possession approval covers the item as it was approved (player-experience.md 5.3). Changes only this item's own
 * update, never its character.
 *  - The GC's "no" stands: nobody but a GC approves an item whose request was declined.
 *  - Someone who may not approve changes a bound term (name, cost, Caliber, pick): the approval is withdrawn, and a
 *    GC-granted Possession goes back to being mission-issued, so an altered item never keeps its free place.
 *  - `Make personal` on a granted issued item is the one term change that keeps the approval: it is what the grant
 *    was for.
 */
export function possessionTermGuard(item, changed, user) {
  const actor = item.parent;
  if (actor?.documentName !== "Actor" || !GEAR_TYPES.includes(item.type)) return;
  const approval = given(changed, "system.possessionApproved");
  if (
    !user?.isGM &&
    approval.found &&
    approval.value === true &&
    item.system.possessionApproved !== true &&
    deltaScopedFlags(actor).gearApprovalRequests?.[item.id]?.status === "denied"
  )
    throw new Refusal(loc`The GC declined this Possession. Only the GC can reopen the decision.`);
  if (item.system.possessionApproved !== true || canApprove(item, user)) return;
  // Giving the approval up outright ends the grant like a changed term does, whatever else the update changes.
  const givenUp = (approval.found && approval.value !== true) || given(changed, "system.-=possessionApproved").found;
  const source = given(changed, "system.possessionSource"),
    pick = given(changed, "system.pick");
  // Where the item comes from is part of what was approved: a new source alone ends the approval too.
  const sourceChanged = source.found && String(source.value ?? "") !== String(item.system.possessionSource ?? "");
  if (!givenUp && !sourceChanged && !boundTermChanged(item, changed)) return;
  const makesPersonal =
    canBecomePersonal(item) &&
    source.found &&
    source.value === "gcGrant" &&
    pick.found &&
    pick.value === "" &&
    !["name", "system.streetValue", "system.caliber", "system.pickCount"].some(path => {
      const next = given(changed, path);
      return (
        next.found && String(next.value ?? "") !== String(path.split(".").reduce((at, key) => at?.[key], item) ?? "")
      );
    });
  if (makesPersonal && !givenUp) return;
  if (!givenUp) put(changed, "system.possessionApproved", false);
  // What the item would be after this update, not what it was: a grant made personal in the very update that
  // changes its terms goes back to being mission-issued, with a pick to pay for it.
  // A grant whose source is cleared in the same update is no different: it must not end up neither personal nor
  // paid for.
  const nextSource = source.found ? source.value : item.system.possessionSource;
  if (nextSource === "gcGrant" || (item.system.possessionSource === "gcGrant" && !nextSource)) {
    put(changed, "system.possessionSource", "");
    if (!String((pick.found ? pick.value : item.system.pick) ?? ""))
      put(changed, "system.pick", item.system.pick || gearCategoryOf(item));
  }
}
