import { loc } from "../i18n.mjs";

/** Shared status aliases for prepared PCs and NPCs. Conditions remain explicit actor state. */
const aliases = {
  nauseated: ["nauseated"],
  dazed: ["dazed"],
  stunned: ["stunned", "stun"],
  dead: ["dead"],
  paralyzed: ["paralyzed", "paralysis"],
  fatigued: ["fatigued"],
  exhausted: ["exhausted"],
  unconscious: ["unconscious"],
  helpless: ["helpless"],
  vulnerable: ["vulnerable"],
  sickened: ["sickened"],
  drunk: ["drunk"],
  crouched: ["crouched", "crouching"],
  mute: ["mute"],
  baffled: ["baffled"],
  incompetent: ["incompetent"],
  entangled: ["entangled"],
  bound: ["bound"],
  blinded: ["blinded", "blind"],
  deafened: ["deafened", "deaf"],
  flatFooted: ["flat-footed", "flatFooted"],
  sprawled: ["sprawled"],
  prone: ["prone"],
  held: ["held"],
  pinned: ["pinned"],
  sleeping: ["sleeping", "sleep", "asleep"]
};

/** Status ids belonging to one condition, including older spellings saved in worlds. */
export function conditionStatusIds(condition) {
  if (condition === "shaken") return ["shaken", "shaken-1", "shaken-2", "shaken-3", "shaken-4"];
  return [...(aliases[condition] ?? [condition])];
}

export function actorConditionContext(actor) {
  const statuses = actor?.statuses ?? new Set(),
    context = Object.fromEntries(Object.entries(aliases).map(([key, ids]) => [key, ids.some(id => statuses.has(id))]));
  if (actor?.type === "npc" && ["dead", "unconscious"].includes(actor.system?.damageTrack?.state))
    context[actor.system.damageTrack.state] = true;
  return context;
}

/** A character with no actions still gets a turn the GC may pass or correct. */
export function noActionsReason(actor) {
  const system = actor?.system ?? {},
    saved = system.conditionContext ?? {},
    current = actorConditionContext(actor),
    collapsed = new Set(system.attributeCollapse?.conditions ?? []),
    track = system.damageTrack?.state;
  const has = (key, label) => saved[key] || current[key] || collapsed.has(label);
  if (has("dead", "Dead") || track === "destroyed") return loc`Dead: this character may take no actions.`;
  if (has("unconscious", "Unconscious") || system.mentalLeapState?.unconscious || system.wounds?.value < 0)
    return loc`Unconscious: this character may take no actions.`;
  if (has("stunned", "Stunned")) return loc`Stunned: this character may take no actions.`;
  if (has("dazed", "Dazed")) return loc`Dazed: this character may take no actions.`;
  if (has("sleeping", "Sleeping")) return loc`Sleeping: only passive actions are available.`;
  return "";
}
