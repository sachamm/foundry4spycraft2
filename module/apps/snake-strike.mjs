import { Refusal } from "../error-notices.mjs";
import { characterName } from "../rules/token-numbers.mjs";
/** Recording a Snake Strike from the Main tab (see module/rules/snake-strike.mjs). */
import { snakeStrikePlan } from "../rules/snake-strike.mjs";
import { observedAttackTargetChoices, sightNoteText } from "./character-target.mjs";
import { loc } from "../i18n.mjs";
import { formDialog, raw } from "./dialog-kit.mjs";

export async function declareSnakeStrike(actor, options = {}) {
  if (!actor.isOwner) return null;
  const esc = foundry.utils.escapeHTML,
    // Opponents as the attack dialog lists them: by token name, whether or not their sheet can be opened.
    targets = observedAttackTargetChoices(actor, { world: true }),
    weapons = actor.items.filter(i => i.type === "weapon");
  let input = options;
  if (!Object.hasOwn(input, "weaponId")) {
    input = await formDialog({
      title: loc`Snake Strike`,
      intro:
        loc`Once per foe per combat, free: draw a weapon unused this combat and Feint. On success your next hit on that foe with it this round adds 1 sneak die (p.183).` +
        " " +
        loc`Roll the Feint first.`,
      fields: [
        {
          select: "targetUuid",
          label: loc`Opponent`,
          optionsHtml: raw(
            targets
              .map(
                a =>
                  `<option value="${esc(a.uuid)}">${esc(a.away ? loc`${a.name} (not on the scene)` : a.name)}</option>`
              )
              .join("")
          )
        },
        ...(sightNoteText() ? [{ note: sightNoteText(), className: "hint" }] : []),
        {
          select: "weaponId",
          label: loc`Weapon drawn`,
          optionsHtml: raw(weapons.map(w => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join(""))
        }
      ]
    });
    if (!input) return null;
  }
  const combat = actor.participatingCombat,
    weapon = actor.items.get(input.weaponId),
    target = targets.find(a => a.uuid === input.targetUuid);
  if (!weapon || !target) throw new Refusal(loc`Choose the opponent and the weapon you draw.`);
  const record = {
    ...snakeStrikePlan(actor.system, combat ? { id: combat.id, started: combat.started, round: combat.round } : null, {
      targetUuid: target.uuid,
      weaponId: weapon.id,
      weaponUuid: weapon.uuid,
      posted: [...(game.messages ?? [])].map(m => m.flags?.spycraft2).filter(Boolean)
    }),
    id: foundry.utils.randomID()
  };
  await actor.update({ "system.snakeStrikes": [...(actor.system.snakeStrikes ?? []), record] });
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: esc(
      loc`Snake Strike: ${characterName(actor)} draws ${weapon.name} and out-feints ${target.name}; the next hit on ${target.name} with it this round adds 1 sneak attack die (p.183).`
    )
  });
}
