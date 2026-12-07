const conditions = new Set(
  "nauseated dazed stunned reeling dead paralyzed fatigued exhausted unconscious helpless vulnerable sickened drunk crouched mute baffled incompetent entangled bound sprawled prone held pinned dying bleeding fixated frightened enraged".split(
    " "
  )
);
const aliases = {
  "flat-footed": ["flatFooted"],
  sleeping: ["sleep", "asleep"],
  blinded: ["blind"],
  deafened: ["deaf"],
  crouched: ["crouching"],
  paralyzed: ["paralysis"],
  stunned: ["stun"],
  shaken: ["shaken-1", "shaken-2", "shaken-3", "shaken-4", "shaken1", "shaken2", "shaken3", "shaken4"]
};
export function conditionStampSpec(label) {
  const id = label.startsWith("Shaken") ? "shaken" : label.toLowerCase().replace("flat footed", "flat-footed");
  if (!conditions.has(id) && !Object.hasOwn(aliases, id)) return null;
  return { id, aliases: aliases[id] ?? [], label };
}
