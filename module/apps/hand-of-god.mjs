import { characterName } from "../rules/token-numbers.mjs";
/** Hand of God (Spirit Supremacy, p.187): a missed attack on a character in Total Defense rebounds on the attacker. */
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { handOfGodEligible } from "../rules/hand-of-god.mjs";
import { Refusal } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";

rollPipeline.register({
  id: "handOfGodControl",
  kinds: ["attack"],
  order: 9768,
  chatControls({ message, check, actor, user }) {
    const target = check.attackContext?.targetActorUuid ? fromUuidSync(check.attackContext.targetActorUuid) : null;
    if (!target || !(user?.isGM || target.isOwner) || !handOfGodEligible(target.system, check)) return null;
    const weapon = check.weaponUuid ? fromUuidSync(check.weaponUuid) : null;
    // The card is marked after the damage is rolled, so a user who cannot mark it is not offered the roll.
    if (!weapon || message.isOwner === false) return null;
    // Read from the card as it is now: another press, here or on another client, may have used it since it was drawn.
    const stillOpen = () => {
      if (!handOfGodEligible(target.system, message.flags?.spycraft2))
        throw new Refusal(loc`Hand of God no longer applies to this attack card.`);
    };
    return [
      {
        label: loc`Hand of God`,
        hint: loc`Hand of God (${target.name}): ${characterName(actor)} suffers their own damage`,
        run: () =>
          target.useLimitedAbility(
            "handOfGod",
            async () => {
              stillOpen();
              const rolled = await actor.rollDamage(weapon, {
                includeSneakAttack: false,
                validateAttackContext: stillOpen
              });
              // Cancelled or refused: nothing was rolled, and null gives the use back.
              if (!rolled) return null;
              await message.update({ "flags.spycraft2.handOfGod": target.uuid });
              await ChatMessage.create({
                speaker: ChatMessage.getSpeaker({ actor: target }),
                content: foundry.utils.escapeHTML(
                  loc`Hand of God: ${characterName(actor)} missed ${target.name} and suffers the attack’s damage instead (p.187).`
                )
              });
              return rolled;
            },
            { workflow: "handOfGod" }
          )
      }
    ];
  }
});
