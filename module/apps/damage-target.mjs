import { Refusal } from "../error-notices.mjs";
import { knownSneakAttackImmunity } from "../rules/sneak-attack.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
const values = c => (typeof c?.values === "function" ? [...c.values()] : Array.isArray(c) ? c : []);
export function damageTargetChoices({ declared = "" } = {}) {
  const targets = values(game.user?.targets),
    actors = new Map();
  // A character the player can see in the fight or on the scene is listed even when its sheet is closed to them: the
  // one just hit is usually an NPC the player has no rights to.
  const listed = actor => ["agent", "npc"].includes(actor?.type);
  // A character the player has no rights to is listed only where its token is in their view (not hidden, not behind
  // walls or in the dark), as the attack's own target picker does.
  const seen = (token, actor) =>
    game.user?.isGM || actor?.isOwner || actor?.visible || (token?.hidden !== true && token?.object?.visible === true);
  for (const token of targets)
    if (token.actor?.uuid)
      actors.set(token.actor.uuid, { uuid: token.actor.uuid, name: token.name ?? token.actor.name });
  // The attack's own target first, then the fight and the scene in view, as the Apply dialog offers them; the
  // world's whole cast only when there is no scene to read.
  let named;
  try {
    named = declared ? globalThis.fromUuidSync?.(declared) : null;
  } catch {
    named = null;
  }
  if (named?.uuid && listed(named) && !actors.has(named.uuid))
    actors.set(named.uuid, { uuid: named.uuid, name: named.token?.name ?? named.name });
  for (const turn of values(game.combat?.turns))
    if (
      turn.actor?.uuid &&
      turn.hidden !== true &&
      listed(turn.actor) &&
      seen(turn.token, turn.actor) &&
      !actors.has(turn.actor.uuid)
    )
      actors.set(turn.actor.uuid, { uuid: turn.actor.uuid, name: turn.name ?? turn.actor.name });
  for (const token of values(globalThis.canvas?.scene?.tokens))
    if (
      token.actor?.uuid &&
      !token.hidden &&
      listed(token.actor) &&
      seen(token, token.actor) &&
      !actors.has(token.actor.uuid)
    )
      actors.set(token.actor.uuid, { uuid: token.actor.uuid, name: token.name ?? token.actor.name });
  const selected =
    (named?.uuid && actors.has(named.uuid) ? named.uuid : "") ||
    (targets.length === 1 ? (targets[0].actor?.uuid ?? "") : "");
  if (actors.size > (selected ? 1 : 0) || globalThis.canvas?.scene) return { actors: [...actors.values()], selected };
  for (const actor of values(game.actors))
    if (
      actor.uuid &&
      ["agent", "npc"].includes(actor.type) &&
      (actor.visible || actor.isOwner || game.user.isGM) &&
      !actors.has(actor.uuid)
    )
      actors.set(actor.uuid, { uuid: actor.uuid, name: actor.name });
  return { actors: [...actors.values()], selected };
}
export async function resolveDamageTarget(uuid) {
  if (uuid === "" || uuid === undefined || uuid === null) return null;
  if (typeof uuid !== "string") throw new Refusal(loc`Choose a character target or confirm a manual target.`);
  const actor = await fromUuid(uuid);
  if (actor?.documentName !== "Actor" || !["agent", "npc"].includes(actor.type) || !actor.system)
    throw new Refusal(loc`The selected character target is unavailable. Confirm it again.`);
  return actor;
}
const protectionSignature = actor =>
  JSON.stringify({
    immune: knownSneakAttackImmunity(actor.system).immune,
    armor: [...(actor.system.armor?.items ?? [])].sort(),
    listedDR: actor.system.armorDRByAttack ?? null
  });
export const sneakAttackTargetSnapshot = actor =>
  actor ? { actorUuid: actor.uuid, protectionSignature: protectionSignature(actor) } : null;
export async function validateSneakAttackTarget(snapshot) {
  if (!snapshot) return;
  if (typeof snapshot.actorUuid !== "string" || typeof snapshot.protectionSignature !== "string")
    throw new Refusal(loc`Review the saved sneak attack target.`);
  const actor = await resolveDamageTarget(snapshot.actorUuid);
  if (!actor || protectionSignature(actor) !== snapshot.protectionSignature)
    throw new Refusal(loc`The target’s armor or protection changed. Confirm damage again.`);
  if (knownSneakAttackImmunity(actor.system).immune)
    throw new Refusal(loc`The target is immune to sneak attack damage.`);
}

// Roll pipeline: how this rule takes part in a roll (see module/rules/roll-pipeline.mjs).
rollPipeline.register({
  id: "sneakAttackTarget",
  order: 1010,
  validate: ({ options }) => validateSneakAttackTarget(options.sneakAttackTarget)
});
