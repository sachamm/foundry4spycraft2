/** Shared status aliases for prepared PCs and NPCs. Conditions remain explicit actor state. */
const aliases = {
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
export function actorConditionContext(actor) {
  const statuses = actor?.statuses ?? new Set(),
    context = Object.fromEntries(Object.entries(aliases).map(([key, ids]) => [key, ids.some(id => statuses.has(id))]));
  if (actor?.type === "npc" && ["dead", "unconscious"].includes(actor.system?.damageTrack?.state))
    context[actor.system.damageTrack.state] = true;
  if (
    [...(actor?.effects ?? [])].some(
      effect =>
        effect.flags?.spycraft2?.coverFire && !effect.disabled && effect.active !== false && !effect.duration?.expired
    )
  )
    context.coverFire = true;
  return context;
}

/** A character who is down cannot act or threaten a neighbour in melee. */
export function actorOutOfFight(actor) {
  const context = actor?.system?.conditionContext ?? {};
  const observed = actorConditionContext(actor);
  return ["dead", "dying", "destroyed", "unconscious", "sleeping"].some(
    state =>
      context[state] || observed[state] || actor?.statuses?.has?.(state) || actor?.system?.damageTrack?.state === state
  );
}

/** Unconscious and dying targets can still take damage; a dead or destroyed target has no pending damage step. */
export function actorDamageFinished(actor) {
  const context = actor?.system?.conditionContext ?? {},
    observed = actorConditionContext(actor);
  return ["dead", "destroyed"].some(
    state =>
      context[state] || observed[state] || actor?.statuses?.has?.(state) || actor?.system?.damageTrack?.state === state
  );
}

/** Conditions that prohibit every action; kept separate from targeting and melee threats. */
export function actorUnableToAct(actor) {
  const context = actor?.system?.conditionContext ?? {},
    observed = actorConditionContext(actor);
  return actorOutOfFight(actor) || ["dazed", "stunned"].some(state => context[state] || observed[state]);
}
