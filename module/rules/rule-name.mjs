/**
 * The name the rules know an item by.
 *
 * Feats are recognised by their English compendium names ("Guts", "Training", …). An item keeps that name in
 * `flags.spycraft2.ruleName` (set when the packs are built), and the Babele module keeps it in
 * `flags.babele.originalName` when it translates a compendium. Either lets the item show a translated or renamed
 * name while the rules still find it. An item with neither is known by the name it shows.
 *
 * Every item in the system's compendiums carries the flag, and a world migration gives it to the items a world already
 * holds (`ruleNameUpdate` in module/migrations/index.mjs). An item made by hand has none, so its own name decides.
 *
 * Rules work on plain data, not on documents. A row built from an item for the rules (a weapon's system data, an
 * upgrade, a skill feat rule) carries the item's rule name in `ruleName` beside the `name` it shows, and this reads
 * that too.
 */
export function ruleName(item) {
  return item?.flags?.spycraft2?.ruleName || item?.flags?.babele?.originalName || item?.ruleName || item?.name || "";
}

/**
 * An item as the rules take it: plain data that keeps the rule name and item flags beside the name the item shows.
 * `more` adds or replaces fields, such as a uuid or system data to use in place of the item's own.
 */
export function ruleItem(item, more = {}) {
  return {
    id: item.id,
    name: item.name,
    ruleName: ruleName(item),
    type: item.type,
    system: item.system,
    ...(item.flags !== undefined ? { flags: item.flags } : {}),
    ...more
  };
}

/**
 * Both names of an item, rule name first, for a test that looks for a word in the name ("bolt", "explosive"): a copy
 * renamed to say what it now is still counts, and so does a renamed copy of an entry whose own name says it.
 */
export function eitherName(item) {
  const known = ruleName(item),
    shown = item?.name ?? "";
  return shown && shown !== known ? `${known}\n${shown}` : known;
}

/**
 * Whether an actor's item is the same compendium entry as `entry`, renamed or not: the same rule name and type, or
 * copied from it (`_stats.compendiumSource`, the only rename-proof sign for items with no rule name, such as origins).
 */
export function sameEntry(item, entry) {
  if (!item || !entry || item.type !== entry.type) return false;
  const source = item._stats?.compendiumSource;
  if (source && entry.uuid && source === entry.uuid) return true;
  const name = ruleName(item).trim().toLowerCase();
  return !!name && name === ruleName(entry).trim().toLowerCase();
}

/**
 * Origins whose names were corrected to the book's Table 1.2 (p.22). Items made before the correction keep the old
 * name until the GC refreshes them from the compendium, so the rules accept either.
 */
export const LEGACY_ORIGIN_NAMES = Object.freeze({
  Priviledged: "Privileged",
  Mercenary: "Soldier of Fortune",
  Recruit: "Serviceman",
  "Thrill Seeker": "Thrill-Seeker"
});

/** The name the rules know an origin (talent or specialty) by. */
export function originRuleName(item) {
  const name = ruleName(item);
  return item?.type === "origin" && Object.hasOwn(LEGACY_ORIGIN_NAMES, name) ? LEGACY_ORIGIN_NAMES[name] : name;
}
