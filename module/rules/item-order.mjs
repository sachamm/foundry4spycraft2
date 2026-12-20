import { SPYCRAFT } from "../config.mjs";
import { FIREARM_CATEGORIES } from "./firearms.mjs";

/** Item lists read in one order everywhere: the sheet, the Play tab, the GC Console's buttons and their keys. */
const CATEGORY_ORDER = Object.keys(FIREARM_CATEGORIES);
const CATEGORY_RANK = new Map(CATEGORY_ORDER.map((k, i) => [k, i]));
const TEXT_COLLATOR = new Intl.Collator(undefined, { sensitivity: "base" });
export const compareText = (a, b) => TEXT_COLLATOR.compare(String(a ?? ""), String(b ?? ""));

/**
 * A weapon's kind as the book's tables split it: the firearm subcategory (assault rifle, holdout pistol and so on)
 * where it has one, else its proficiency (Edged, Hurled, Explosives).
 */
export function weaponKind(system = {}) {
  const proficiency = system.proficiency ?? "",
    proficiencyLabel = SPYCRAFT.proficiencies[proficiency]?.label ?? proficiency,
    category = FIREARM_CATEGORIES[system.weaponCategory] ? system.weaponCategory : "",
    rank = category ? (CATEGORY_RANK.get(category) ?? CATEGORY_ORDER.length) : CATEGORY_ORDER.length;
  return {
    proficiency,
    proficiencyLabel,
    category,
    label: category ? FIREARM_CATEGORIES[category].label : proficiencyLabel,
    rank
  };
}

/** Weapons by proficiency, then subcategory in the book's order (pistols before revolvers), then name. */
export function compareWeapons(a, b) {
  const ka = weaponKind(a.system),
    kb = weaponKind(b.system);
  return (
    compareText(ka.proficiencyLabel, kb.proficiencyLabel) ||
    ka.rank - kb.rank ||
    compareText(a.name, b.name) ||
    (a.sort ?? 0) - (b.sort ?? 0)
  );
}

/** Any other item list: by name, ties kept in the order they were added. */
export function compareByName(a, b) {
  return compareText(a.name, b.name) || (a.sort ?? 0) - (b.sort ?? 0);
}

/** Items by a label first (a vehicle's class, an item's type), then name. */
export const compareByLabelThenName = labelOf => (a, b) => compareText(labelOf(a), labelOf(b)) || compareByName(a, b);

/** An actor's weapons in the sheet's order. */
export const sortedWeapons = items => [...(items ?? [])].filter(item => item.type === "weapon").sort(compareWeapons);
