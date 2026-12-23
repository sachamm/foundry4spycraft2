import { Refusal } from "../error-notices.mjs";
import { holdUntilValid, optionsMarkup } from "./dialog-kit.mjs";
import { combatStamp, staleStampReason } from "./turn-guard.mjs";
import { deletionEntry } from "../rules/record-patch.mjs";
import { expertiseCombatContext } from "./combat-expertise.mjs";
import { combatMovementRules } from "../rules/combat-movement.mjs";
import { totalDefensePlan, equilibriumTotalDefenseBonus } from "../rules/total-defense.mjs";
import { queueResources } from "../services/transactions.mjs";
import { sameValues as same } from "../rules/equal.mjs";
import { loc } from "../i18n.mjs";
export async function takeTotalDefense(actor, options = {}) {
  if (actor.type !== "agent" || !actor.isOwner) return null;
  const expected = JSON.stringify(expertiseCombatContext(actor));
  let input = options;
  const equilibrium = equilibriumTotalDefenseBonus(actor.system);
  if (equilibrium.blockedReason) throw new Error(equilibrium.blockedReason);
  if (!Object.hasOwn(input, "actionConfirmed")) {
    const rules = combatMovementRules(actor.system);
    // Where the fight stood when the dialog opened: confirmed on another turn, it is held open with the reason.
    const stamp = combatStamp(actor);
    input = await foundry.applications.api.DialogV2.input({
      window: { title: loc`Take Total Defense` },
      rejectClose: false,
      render: (event, app) => holdUntilValid(app?.element ?? event?.target, () => staleStampReason(stamp) || null),
      content: optionsMarkup({
        fields: [
          {
            note: loc`Full action on your Count: +${4 + equilibrium.bonus} dodge Defense${equilibrium.bonus ? loc` (Total Defense +4, Equilibrium Basics +${equilibrium.bonus})` : ""} until the start of your next Count; you may make one Standard Move up to ${rules.totalDefenseMoveFeet ?? "unresolved"} counted ft. Tokens move by hand.`
          },
          {
            number: "distanceFeet",
            label: loc`Included counted movement (ft.; zero if stationary)`,
            min: 0,
            step: "any",
            value: 0
          },
          { check: "adjacentThreateningOpponent", label: loc`Starting adjacent to a threatening opponent` },
          { check: "passesThreateningAdjacency", label: loc`Movement continues after entering threatening adjacency` },
          { check: "actionConfirmed", label: loc`Spend full action for Total Defense`, checked: true }
        ]
      })
    });
    if (!input) return null;
  }
  return queueResources([actor], async () => {
    if (!actor.isOwner) throw new Refusal(loc`You must own the character.`);
    const combat = expertiseCombatContext(actor);
    if (JSON.stringify(combat) !== expected)
      throw new Refusal(loc`The Initiative Count changed. Declare Total Defense again.`);
    if (!same(equilibriumTotalDefenseBonus(actor.system), equilibrium))
      throw new Refusal(loc`The Equilibrium Basics source or Covert count changed. Declare Total Defense again.`);
    const distanceFeet =
      typeof input.distanceFeet === "string" && input.distanceFeet.trim()
        ? Number(input.distanceFeet)
        : input.distanceFeet;
    const record = {
      ...totalDefensePlan(actor.system, combat, { ...input, distanceFeet }),
      id: foundry.utils.randomID()
    };
    const patch = {
      "system.totalDefense": record,
      ...(!record.equilibrium && actor.system.totalDefense?.equilibrium
        ? { ...Object.fromEntries([deletionEntry("system.totalDefense.equilibrium")]) }
        : {})
    };
    try {
      await actor.update(patch);
    } catch (error) {
      if (!same(actor.system.totalDefense, record)) throw error;
    }
    try {
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: loc`Total Defense: +${4 + (record.equilibrium?.bonus ?? 0)} dodge Defense${record.equilibrium ? loc` (Total Defense +4, Equilibrium Basics +${record.equilibrium.bonus})` : ""} until your Count in round ${record.dueRound}. Full action; Standard Move ${record.movement.distanceFeet} / ${record.movement.maximumFeet} counted ft., moved at the table. Lost when vulnerable.`,
        flags: {
          spycraft2: {
            actorUuid: actor.uuid,
            checkKind: "totalDefense",
            actionDiceAllowed: false,
            totalDefense: record
          }
        }
      });
    } catch (error) {
      ui.notifications.warn(
        loc`Total Defense is active, but its chat notice could not be confirmed. Review the character sheet before declaring another use.`
      );
    }
    return record;
  });
}
