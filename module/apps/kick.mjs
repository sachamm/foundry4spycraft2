/** The Kick action's card controls: its Initiative Count cost and its damage roll (see module/rules/kick.mjs). */
import { shiftCount, countRequestReason } from "./dueling.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { boxingTrickDamageNote } from "../rules/boxing.mjs";
import { UNARMED_TRICKS, unarmedTrickDamageNote } from "../rules/unarmed-tricks.mjs";
import { cardRollsHitDamage } from "../rules/attack-damage-hits.mjs";
import { loc } from "../i18n.mjs";

const damageTotal = rolled => rolled.rolls?.[0]?.total ?? rolled.flags?.spycraft2?.effectiveTotal;

/**
 * The damage rolls these moves name for a hit, by move: each with its label, its roll options, what follows the
 * roll, and `done` once it has been rolled from this card. The card's damage step (hitDamage) and the buttons of a
 * hit that was confirmed without being resolved both come from here. Sneak attack is not the move's to decide: the
 * damage dialog still asks for it and for the other damage choices (Closed Stance, …).
 */
function damageSteps({ message, check, actor }) {
  const {
    kick,
    kickTrick: trick,
    doubleJab: jab,
    boxingTrick: boxing,
    unarmedTrick: unarmed
  } = check.attackContext ?? {};
  const steps = {},
    data = UNARMED_TRICKS[unarmed?.key];
  // Unarmed tricks with a save on a hit, or Clothesline's takedown: roll the damage from the hit.
  if (
    unarmed &&
    (data?.hitSave || data?.damage || data?.doubleMargin || data?.damageMultiplier || unarmed.key === "clothesline")
  )
    steps.trick = {
      label: loc`Roll ${unarmed.name} damage`,
      done: !!check.unarmedTrickDamage,
      options: { unarmedTrick: unarmed.key, kick: !!kick },
      async after(rolled) {
        await message.update({ "flags.spycraft2.unarmedTrickDamage": rolled.uuid ?? true });
        const note = unarmedTrickDamageNote(unarmed.key, damageTotal(rolled));
        return note
          ? ChatMessage.create({
              speaker: ChatMessage.getSpeaker({ actor }),
              content: foundry.utils.escapeHTML(note)
            })
          : rolled;
      }
    };
  // Knock Out and Wallop: the damage roll states the threshold for this hit.
  if (boxing)
    steps.boxing = {
      label: loc`Roll ${boxing.name} damage`,
      done: !!check.boxingDamage,
      options: { doubleJab: !!jab },
      async after(rolled) {
        await message.update({ "flags.spycraft2.boxingDamage": rolled.uuid ?? true });
        const hit = check.attackResolution?.targetUuid || check.attackContext?.targetActorUuid,
          target = hit ? fromUuidSync(hit) : null;
        return ChatMessage.create({
          speaker: ChatMessage.getSpeaker({ actor }),
          content: foundry.utils.escapeHTML(boxingTrickDamageNote(boxing.key, damageTotal(rolled), target))
        });
      }
    };
  if (kick && !steps.trick)
    steps.kick = {
      label: loc`Roll Kick damage`,
      options: { kick: true, kickTrick: trick?.key ?? null }
    };
  // Double Jab: each hit's damage loses 2 per die.
  if (jab) steps.jab = { label: loc`Roll Double Jab damage`, options: { doubleJab: true } };
  return steps;
}

rollPipeline.register({
  id: "kickControls",
  kinds: ["attack"],
  order: 9761,
  // A recorded hit: the card's own damage step rolls with these moves' rules, under the name of the first.
  hitDamage(ctx) {
    const steps = Object.values(damageSteps(ctx));
    if (!steps.length) return null;
    return {
      label: steps[0].label,
      options: Object.assign({}, ...steps.map(step => step.options)),
      async after(rolled) {
        for (const step of steps) await step.after?.(rolled);
      }
    };
  },
  chatControls({ message, check, actor }) {
    const kick = check.attackContext?.kick,
      trick = check.attackContext?.kickTrick,
      jab = check.attackContext?.doubleJab,
      boxing = check.attackContext?.boxingTrick,
      unarmed = check.attackContext?.unarmedTrick;
    if ((!kick && !trick && !jab && !boxing && !unarmed) || check.superseded) return null;
    const controls = [];
    const weapon = check.weaponUuid ? fromUuidSync(check.weaponUuid) : null,
      steps = damageSteps({ message, check, actor });
    // Where the card's damage step rolls the hit, it carries these (hitDamage above). These buttons are for a hit with
    // no such step: confirmed without being resolved against a Defense, or a Pummel.
    const offer = step => {
      if (!step || step.done || cardRollsHitDamage(check) || check.successConfirmed !== true || !weapon) return;
      controls.push({
        label: step.label,
        run: async () => {
          const rolled = await actor.rollDamage(weapon, { ...step.options, includeSneakAttack: false });
          return rolled && step.after ? step.after(rolled) : rolled;
        }
      });
    };
    offer(steps.trick);
    // Back Flip: a miss leaves the character flat-footed.
    if (trick?.key === "backFlip" && check.successConfirmed === false && !check.backFlipMiss)
      controls.push({
        label: loc`Back Flip miss: become flat-footed`,
        run: async () => {
          await message.update({ "flags.spycraft2.backFlipMiss": true });
          return setConditionStatus(actor, "flat-footed", true, { label: loc`Flat-footed`, aliases: ["flatFooted"] });
        }
      });
    // Driving Punch: a miss leaves the character flat-footed.
    if (UNARMED_TRICKS[unarmed?.key]?.missFlatFooted && check.successConfirmed === false && !check.unarmedTrickMiss)
      controls.push({
        label: loc`${unarmed.name}: flat-footed`,
        hint: loc`${unarmed.name} miss: become flat-footed`,
        run: async () => {
          await message.update({ "flags.spycraft2.unarmedTrickMiss": true });
          return setConditionStatus(actor, "flat-footed", true, { label: loc`Flat-footed`, aliases: ["flatFooted"] });
        }
      });
    offer(steps.jab);
    offer(steps.boxing);
    if (kick?.countCost && !check.kickCount)
      controls.push({
        label: countRequestReason(message, actor, "kickCount") || loc`Kick: Initiative Count −2`,
        disabled: countRequestReason(message, actor, "kickCount"),
        run: () => shiftCount(message, actor, -kick.countCost, "kickCount", "Kick")
      });
    offer(steps.kick);
    return controls.length ? controls : null;
  }
});
