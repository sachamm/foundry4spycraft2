/** Dueling Basics on the Main tab and on attack cards (see module/rules/dueling-basics.mjs). */
import { duelingBasicsPlan } from "../rules/dueling-basics.mjs";
import { observedAttackTargetChoices, sightNoteText } from "./character-target.mjs";
import { expertiseCombatContext } from "./combat-expertise.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { cardRollsHitDamage } from "../rules/attack-damage-hits.mjs";
import { loc } from "../i18n.mjs";
import { formDialog, raw } from "./dialog-kit.mjs";

export async function declareDuelingBasics(actor, options = {}) {
  if (!actor.isOwner) return null;
  const esc = foundry.utils.escapeHTML,
    // Opponents as the attack dialog lists them: by token name, whether or not their sheet can be opened.
    targets = observedAttackTargetChoices(actor, { world: true });
  let input = options;
  if (!Object.hasOwn(input, "confirmed")) {
    input = await formDialog({
      title: loc`Dueling Basics`,
      intro: loc`During your Initiative Count: +2 dodge against one opponent you are aware of, or +1 dodge against all attacks, for 1 full round (p.178).`,
      fields: [
        {
          select: "opponentUuid",
          label: loc`Opponent`,
          options: [["", loc`None: +1 dodge against all attacks`]],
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
        { check: "confirmed", label: loc`Aware of the chosen opponent`, required: true }
      ]
    });
    if (!input) return null;
  }
  const opponent = targets.find(a => a.uuid === input.opponentUuid),
    record = duelingBasicsPlan(actor.system, expertiseCombatContext(actor), {
      ...input,
      opponentUuid: opponent?.uuid ?? "",
      opponentName: opponent?.name ?? ""
    });
  await actor.update({ "system.duelingBasics": record });
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: esc(
      opponent
        ? loc`Dueling Basics: +2 dodge against ${opponent.name}’s attacks until the start of own Initiative Count in round ${record.dueRound}.`
        : loc`Dueling Basics: +1 dodge against all attacks until the start of own Initiative Count in round ${record.dueRound}.`
    )
  });
}

// A missed Dueling Basics reach attack leaves the attacker flat-footed.
rollPipeline.register({
  id: "duelingReachControl",
  kinds: ["attack"],
  order: 9765,
  chatControls({ message, check, actor }) {
    if (
      !check.attackContext?.duelingReach ||
      check.successConfirmed !== false ||
      check.superseded ||
      check.duelingReachMiss
    )
      return null;
    return [
      {
        label: loc`Dueling Basics: flat-footed`,
        hint: loc`Dueling Basics miss: become flat-footed`,
        run: async () => {
          await message.update({ "flags.spycraft2.duelingReachMiss": true });
          return setConditionStatus(actor, "flat-footed", true, { label: loc`Flat-footed`, aliases: ["flatFooted"] });
        }
      }
    ];
  }
});

// No Quarter: the hit's damage roll gives up the recorded sneak attack dice.
const noQuarterStep = ({ check }) => {
  const nq = check.attackContext?.noQuarter;
  return nq
    ? {
        label: loc`Roll damage (No Quarter)`,
        hint: loc`Roll damage (No Quarter: ${nq.dice} fewer sneak dice)`,
        options: { noQuarterDice: nq.dice }
      }
    : null;
};
rollPipeline.register({
  id: "noQuarterControl",
  kinds: ["attack"],
  order: 9766,
  // A recorded hit: the card's own damage step rolls with the dice given up.
  hitDamage: noQuarterStep,
  // A hit with no damage step on the card (confirmed without being resolved, or a Pummel): this is its roll.
  chatControls({ check, actor }) {
    const step = noQuarterStep({ check });
    if (!step || cardRollsHitDamage(check) || check.successConfirmed !== true || check.superseded) return null;
    const weapon = check.weaponUuid ? fromUuidSync(check.weaponUuid) : null;
    return weapon ? [{ label: step.label, hint: step.hint, run: () => actor.rollDamage(weapon, step.options) }] : null;
  }
});
