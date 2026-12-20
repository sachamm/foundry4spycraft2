/**
 * Lookup of dated compendium gear introduction years by item name.
 * Kept separate from `gear-era.mjs` so startup actor computation does not eagerly load `gear-year-index.mjs`.
 */
import { GEAR_YEARS } from "../data/gear-year-index.mjs";

/** The year label of a compendium entry with this exact name, of any dated type, or "" when none or when unsure. */
export function gearYearByName(name, index = GEAR_YEARS.byName) {
  const key = String(name ?? "")
    .trim()
    .toLowerCase();
  if (!key) return "";
  const labels = new Set(
    Object.entries(index)
      .filter(([typed]) => typed.slice(typed.indexOf("|") + 1).toLowerCase() === key)
      .map(([, label]) => label)
  );
  return labels.size === 1 ? [...labels][0] : "";
}
