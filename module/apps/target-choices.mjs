/**
 * Lightweight target selection and visibility helpers shared by sheets and damage application.
 */
import { opponentsFirst } from "./target-order.mjs";
import { actorOutOfFight } from "../rules/condition-context.mjs";

const values = c => (typeof c?.values === "function" ? [...c.values()] : Array.isArray(c) ? c : []);
export const TARGET_TYPES = ["agent", "npc", "vehicle"];

/** Whether a token of this actor is in this user's view on the current scene (not hidden, not out of sight). */
export const tokenInView = actor => {
  const tokens = actor?.token ? [actor.token.object ?? { document: actor.token }] : (actor?.getActiveTokens?.() ?? []);
  return tokens.some(token => token && token.document?.hidden !== true && token.visible !== false);
};

export const canSee = actor =>
  actor?.isOwner === true || game.user?.isGM === true || actor?.visible === true || tokenInView(actor);

export function targetedTokens(exclude) {
  return values(game.user?.targets).filter(({ actor }) => TARGET_TYPES.includes(actor?.type) && actor.uuid !== exclude);
}

export function singleAttackTarget(attacker) {
  const tokens = targetedTokens(attacker.uuid);
  return tokens.length === 1 ? tokens[0].actor : null;
}

/**
 * Characters and vehicles an attack or its damage can be settled against: targeted tokens first.
 * @param {object} [options]
 * @param {string} [options.exclude]   an actor uuid left out (the attacker, when resolving its own attack)
 * @param {"always"|"fallback"} [options.offScene]  "fallback" lists characters with no token on the scene only
 *                                     when nobody on the scene or in a combat can be chosen
 */
export function targetChoices({ exclude = "", offScene = "always", include = [] } = {}) {
  const actors = new Map();
  const defeated = new Set(
    [game.combat, ...values(game.combats)]
      .filter(c => c?.started)
      .flatMap(c => (c.turns ?? []).filter(t => t.isDefeated).map(t => t.actor?.uuid))
  );
  const allowed = (actor, explicit = false) =>
    TARGET_TYPES.includes(actor?.type) &&
    actor.uuid !== exclude &&
    (explicit || (!actorOutOfFight(actor) && !defeated.has(actor.uuid)));
  const targeted = targetedTokens(exclude);
  for (const token of targeted) actors.set(token.actor.uuid, token.actor);
  // The target an attack card already names stays choosable, seen or not: the attack was made against it.
  for (const uuid of include.filter(Boolean)) {
    let actor;
    try {
      actor = fromUuidSync(uuid);
    } catch {
      actor = null;
    }
    if (allowed(actor, true) && !actors.has(actor.uuid)) actors.set(actor.uuid, actor);
  }
  const add = (actor, shown = false) => {
    if (allowed(actor) && (shown || canSee(actor)) && !actors.has(actor.uuid)) actors.set(actor.uuid, actor);
  };
  // The fight in view, then any other fight on the scene in view: a fight on another scene is not offered. A
  // combatant the tracker shows is listed even out of this character's sight, as the Attack dialog lists it.
  const sceneId = globalThis.canvas?.scene?.id ?? null;
  for (const turn of game.combat?.turns ?? []) add(turn.actor, turn.hidden !== true);
  for (const combat of values(game.combats))
    if (!sceneId || !combat.scene || combat.scene.id === sceneId)
      for (const turn of combat.turns ?? []) add(turn.actor, turn.hidden !== true);
  // Tokens on the scene in view, then characters with no token there, which are marked as not on the scene.
  for (const token of values(globalThis.canvas?.scene?.tokens)) add(token.actor);
  // A sidebar actor whose unlinked token copies are already listed is the template for those copies, not another
  // character in play, so it is not offered beside them.
  const copied = new Set(
    [...actors.values()].filter(actor => actor.isToken).map(actor => actor.token?.actorId ?? actor.baseActor?.id)
  );
  if (offScene === "always" || !actors.size)
    for (const actor of values(game.actors)) if (!copied.has(actor.id)) add(actor);
  return {
    actors: opponentsFirst([...actors.values()], exclude ? globalThis.fromUuidSync?.(exclude) : null),
    selected: targeted.length === 1 ? targeted[0].actor.uuid : ""
  };
}
