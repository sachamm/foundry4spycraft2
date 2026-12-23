/**
 * Roll Initiative from a character's sheet: for that character's own combatant in the fight in view, never for every
 * token of its actor. Outside a tracked fight, or when this user may not join one, the roll is posted to chat and the
 * tracker is left alone.
 */
import { loc } from "../i18n.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { formDialog } from "./dialog-kit.mjs";
import { preferredInitiativeRoll } from "./initiative-choice.mjs";

/** This character's combatants in a fight: its own token's when the sheet is a token's, else those of its actor. */
export function initiativeCombatants(actor, combat, token = null) {
  const rows = [...(combat?.combatants ?? [])];
  // Token ids repeat across copied scenes, so the scene is part of the match.
  const sceneOf = row => row.sceneId ?? combat?.scene?.id ?? null,
    sameScene = row => !sceneOf(row) || !token.parent?.id || sceneOf(row) === token.parent.id;
  if (token && token.actorLink !== true) return rows.filter(row => row.tokenId === token.id && sameScene(row));
  // An unlinked token has an actor of its own, so the world actor never matches a combatant made from a copy.
  return rows.filter(row => row.actor?.uuid === actor.uuid);
}

/** The token this character would join a fight with: the sheet's own, else its token on the fight's scene. */
export function joiningToken(actor, combat, token = null) {
  const sceneId = combat?.scene?.id ?? null;
  if (token) return !sceneId || token.parent?.id === sceneId ? token : null;
  if (!sceneId) return null;
  // Linked tokens only: an unlinked copy has an actor of its own, and its sheet is the one to roll from.
  const placed = (actor.getActiveTokens?.(true, true) ?? []).filter(
    doc => doc.parent?.id === sceneId && doc.actorLink !== false
  );
  return placed.length === 1 ? placed[0] : null;
}

async function chooseCombatant(actor, rows) {
  const input = await formDialog({
    title: loc`Roll Initiative`,
    intro: loc`${characterName(actor)} has more than one token in this fight. Choose the one to roll for.`,
    ok: loc`Roll Initiative`,
    fields: [
      {
        select: "combatantId",
        label: loc`Token`,
        options: rows.map(row => [
          row.id,
          Number.isFinite(row.initiative) ? loc`${row.name} (Count ${row.initiative})` : row.name
        ])
      }
    ]
  });
  return input ? (rows.find(row => row.id === input.combatantId) ?? null) : null;
}

/** An Initiative roll posted to chat for narrated play: no combatant is made and no Count is set. */
async function narratedInitiative(actor, why) {
  const bonus = Number(actor.system?.initiative?.total) || 0;
  const plain = new Roll("1d20 + @bonus", { bonus });
  // Lightning Reflexes rolls twice and keeps the preferred result here too, as it does for a combatant.
  const roll = actor.system?.activeFeatNames?.includes("Lightning Reflexes")
    ? preferredInitiativeRoll(plain, { actorUuid: actor.uuid })
    : plain;
  await roll.evaluate();
  await roll.toMessage({
    speaker: ChatMessage.getSpeaker({ actor }),
    flavor: foundry.utils.escapeHTML(loc`Initiative: ${characterName(actor)}. ${why}`)
  });
  return roll;
}

/**
 * @param {Actor} actor
 * @param {object} [options]
 * @param {TokenDocument|null} [options.token] the token the sheet was opened from, if any
 * @param {Combat|null} [options.combat] the fight in view
 * @param {Function} [options.choose] picks one combatant when several are this character's
 */
export async function rollSheetInitiative(
  actor,
  { token = null, combat = globalThis.game?.combat ?? null, choose = chooseCombatant } = {}
) {
  if (!combat) return narratedInitiative(actor, loc`No fight is tracked, so the turn order is unchanged.`);
  const mine = initiativeCombatants(actor, combat, token);
  if (mine.length) {
    const row = mine.length === 1 ? mine[0] : await choose(actor, mine);
    if (!row) return null;
    return combat.rollInitiative([row.id]);
  }
  // Not in the fight yet: join with this character's token on the fight's scene, when this user may add a combatant.
  const joining = joiningToken(actor, combat, token);
  if (joining) {
    const data = { actorId: joining.actorId ?? actor.id, tokenId: joining.id, sceneId: joining.parent?.id };
    let allowed;
    try {
      allowed = new Combatant.implementation(data, { parent: combat }).canUserModify(game.user, "create") === true;
    } catch {
      allowed = false;
    }
    if (allowed) {
      const [made] = await combat.createEmbeddedDocuments("Combatant", [data]);
      if (made) return combat.rollInitiative([made.id]);
    }
    return narratedInitiative(
      actor,
      loc`Not in the tracked fight: ask the GC to add this character, then roll again for a Count.`
    );
  }
  return narratedInitiative(actor, loc`Not in the tracked fight, so the turn order is unchanged.`);
}
