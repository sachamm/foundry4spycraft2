/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Redraw a document's sheet if it is open. Reading `document.sheet` builds a sheet for a document that never had
 * one, so a world-wide refresh first looks at the sheet already held, and a closed sheet is left alone: it reads
 * fresh data when it is next opened. Resetting the document's derived data is the caller's job and is never
 * skipped here.
 */
export function renderOpenSheet(document) {
  if (!document) return false;
  const sheet = "_sheet" in document ? document._sheet : document.sheet;
  if (!sheet || sheet.rendered === false) return false;
  sheet.render(false);
  return true;
}

/** Agents whose derived numbers read another world document that may have initialized after them during setup. */
export function readyRefreshActors({ actors = [], combats = [], worldActors = [] } = {}) {
  const inCombat = new Set(
    [...combats]
      .flatMap(combat => [...(combat?.combatants ?? [])])
      .map(combatant => combatant?.actor?.uuid)
      .filter(Boolean)
  );
  const vehicleDrivers = new Set(
    [...worldActors]
      .filter(actor => actor?.type === "vehicle" && actor.system?.driver)
      .map(actor => actor.system.driver)
  );
  return [...actors].filter(actor => {
    if (actor?.type !== "agent") return false;
    const sys = actor.system;
    if (!sys) return false;
    if (inCombat.has(actor.uuid) || vehicleDrivers.has(actor.uuid)) return true;
    if (sys.fortuneTeammateIds?.length || sys.companionOf?.ownerUuid || sys.mentalLeaps?.length) return true;
    if (sys.bonusActionDice && Object.keys(sys.bonusActionDice).length) return true;
    return Boolean(
      sys.defenseBoost?.combatId ||
      sys.undermined?.combatId ||
      sys.combatStance?.combatId ||
      sys.intenseStance?.combatId ||
      sys.fightDefensively?.combatId ||
      sys.totalDefense?.combatId ||
      sys.superiorCover?.combatId ||
      sys.combatExpertise?.combatId ||
      sys.fortunesOfWarBoost?.combatId ||
      sys.noFearBoost?.combatId
    );
  });
}
