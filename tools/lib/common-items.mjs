/** Merge the reviewed Common Item sources without reclassifying ordinary Caliber gear. */
export function commonItemCatalog(...catalogs) {
  const entries = new Map(),
    names = new Map();
  for (const catalog of catalogs) {
    for (const row of catalog.items ?? []) {
      const name = row.name.trim(),
        identity = name.normalize("NFKC").toLowerCase();
      if (!row.id || !name) throw Error("A Common Item needs an id and name.");
      const previous = entries.get(row.id) ?? entries.get(names.get(identity));
      if (previous) {
        if (previous.id === row.id && previous.name !== name) throw Error(`Conflicting Common Item id: ${row.id}`);
        continue;
      }
      entries.set(row.id, { ...row, name, sourcePage: row.sourcePage ?? catalog.sourcePage ?? 213 });
      names.set(identity, row.id);
    }
  }
  return [...entries.values()];
}
