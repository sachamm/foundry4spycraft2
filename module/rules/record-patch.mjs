/**
 * Foundry 14's update operators: a key removed or replaced whole. Without them (older cores and the tests) the old
 * "-=" and "==" key marks say the same thing.
 */
const operators = () => globalThis.foundry?.data?.operators;
export function deletionEntry(path) {
  const ops = operators();
  if (ops?.ForcedDeletion?.create) return [path, ops.ForcedDeletion.create()];
  const cut = path.lastIndexOf(".");
  return [`${path.slice(0, cut + 1)}-=${path.slice(cut + 1)}`, null];
}
/** An update object deleting one path, for composition with the rest of a document update. */
export function deletionPatch(path) {
  return Object.fromEntries([deletionEntry(path)]);
}
export function replacementEntry(path, value) {
  const ops = operators();
  if (ops?.ForcedReplacement?.create) return [path, ops.ForcedReplacement.create(value)];
  const cut = path.lastIndexOf(".");
  return [`${path.slice(0, cut + 1)}==${path.slice(cut + 1)}`, value];
}

/** Replace an owned record exactly even when the document backend recursively merges update objects. */
export function recordReplacementPatch(path, value, current) {
  if (value === undefined) {
    return deletionPatch(path);
  }
  const patch = { [path]: structuredClone(value) };
  const removeOmitted = (at, next, previous) => {
    if (
      !next ||
      !previous ||
      typeof next !== "object" ||
      typeof previous !== "object" ||
      Array.isArray(next) ||
      Array.isArray(previous)
    )
      return;
    for (const key of Object.keys(previous)) {
      if (!Object.hasOwn(next, key)) {
        const [mark, gone] = deletionEntry(at + "." + key);
        patch[mark] = gone;
      } else removeOmitted(at + "." + key, next[key], previous[key]);
    }
  };
  removeOmitted(path, value, current);
  return patch;
}
