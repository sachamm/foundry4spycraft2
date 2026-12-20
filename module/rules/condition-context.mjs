/** Shared status aliases for prepared PCs and NPCs. Conditions remain explicit actor state. */
const ALIASES = {
  nauseated: ["nauseated"],
  dazed: ["dazed"],
  reeling: ["reeling"],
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
const ALIAS_ENTRIES = Object.entries(ALIASES);

export function actorConditionContext(actor) {
  const statuses = actor?.statuses;
  const hasStatus = typeof statuses?.has === "function" && statuses.size !== 0;
  const context = {};
  for (let i = 0; i < ALIAS_ENTRIES.length; i++) {
    const [key, ids] = ALIAS_ENTRIES[i];
    let active = false;
    if (hasStatus) {
      for (let j = 0; j < ids.length; j++) {
        if (statuses.has(ids[j])) {
          active = true;
          break;
        }
      }
    }
    context[key] = active;
  }
  const trackState = actor?.type === "npc" ? actor.system?.damageTrack?.state : null;
  if (trackState === "dead" || trackState === "unconscious") context[trackState] = true;
  const effects = actor?.effects;
  if (effects) {
    for (const effect of effects) {
      if (
        effect.flags?.spycraft2?.coverFire &&
        !effect.disabled &&
        effect.active !== false &&
        !effect.duration?.expired
      ) {
        context.coverFire = true;
        break;
      }
    }
  }
  return context;
}

const hasAnyStatus = (statuses, ids) => {
  if (!statuses || statuses.size === 0 || typeof statuses.has !== "function") return false;
  for (let i = 0; i < ids.length; i++) if (statuses.has(ids[i])) return true;
  return false;
};

const OUT_OF_FIGHT_STATUSES = [...ALIASES.dead, "dying", "destroyed", ...ALIASES.unconscious, ...ALIASES.sleeping];

/** A character who is down cannot act or threaten a neighbour in melee. */
export function actorOutOfFight(actor) {
  if (!actor) return false;
  const context = actor.system?.conditionContext;
  if (context && (context.dead || context.dying || context.destroyed || context.unconscious || context.sleeping))
    return true;
  const track = actor.system?.damageTrack?.state;
  if (track === "dead" || track === "dying" || track === "destroyed" || track === "unconscious" || track === "sleeping")
    return true;
  return hasAnyStatus(actor.statuses, OUT_OF_FIGHT_STATUSES);
}

const DAMAGE_FINISHED_STATUSES = [...ALIASES.dead, "destroyed"];

/** Unconscious and dying targets can still take damage; a dead or destroyed target has no pending damage step. */
export function actorDamageFinished(actor) {
  if (!actor) return false;
  const context = actor.system?.conditionContext;
  if (context && (context.dead || context.destroyed)) return true;
  const track = actor.system?.damageTrack?.state;
  if (track === "dead" || track === "destroyed") return true;
  return hasAnyStatus(actor.statuses, DAMAGE_FINISHED_STATUSES);
}

const UNABLE_EXTRA_STATUSES = [...ALIASES.dazed, ...ALIASES.stunned];

/** Conditions that prohibit every action; kept separate from targeting and melee threats. */
export function actorUnableToAct(actor) {
  if (!actor) return false;
  if (actorOutOfFight(actor)) return true;
  const context = actor.system?.conditionContext;
  if (context && (context.dazed || context.stunned)) return true;
  return hasAnyStatus(actor.statuses, UNABLE_EXTRA_STATUSES);
}
