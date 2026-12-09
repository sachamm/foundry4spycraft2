import { characterName } from "../rules/token-numbers.mjs";
/** Taunt in play: the skill dialog's section and the GC's outcome control on the Taunt card (p.361; Undermine p.205). */
import { esc } from "../html.mjs";
import { refuse, refuseOrThrow } from "../error-notices.mjs";
import { tauntOutcome, underminePlan } from "../rules/taunt.mjs";
import { attackCharacterTargetChoices } from "./character-target.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { formDialog, raw, fieldsMarkup } from "./dialog-kit.mjs";

const say = (actor, text) => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: esc(text) });

export function tauntContent(key, actor) {
  if (!["manipulate", "senseMotive"].includes(key)) return "";
  const acting = key === "manipulate",
    options = attackCharacterTargetChoices()
      .filter(a => a.uuid !== actor?.uuid)
      .map(a => [a.uuid, a.name]);
  return fieldsMarkup([
    {
      details: acting ? loc`Taunt action (p.361)` : loc`Resist Taunt (p.361)`,
      fields: [
        {
          note: acting
            ? loc`Choose Taunt Action above. A half action on your Initiative Count; the opponent answers with Sense Motive (Wis).`
            : loc`Choose Resist Taunt above to answer an opponent’s Taunt.`
        },
        {
          select: "tauntOpponentUuid",
          label: acting ? loc`Opponent` : loc`The taunting opponent`,
          blank: loc`Choose`,
          options
        },
        acting
          ? {
              check: "tauntInRangeConfirmed",
              agreed: true,
              label: loc`The GC confirms the opponent is within my CQB Range and can hear me`
            }
          : {
              check: "tauntIncomingLegalConfirmed",
              agreed: true,
              label: loc`The GC confirms this answers a legal incoming Taunt`
            }
      ]
    }
  ]);
}

export function tauntInput(input = {}, actor = null) {
  const uuid = input.tauntOpponentUuid ?? "";
  if (!uuid) return {};
  const target = attackCharacterTargetChoices().find(a => a.uuid === uuid && a.uuid !== actor?.uuid);
  if (!target) throw new Error(loc`Choose a currently observed opposing character for the Taunt.`);
  return { tauntOpponentUuid: target.uuid, tauntOpponentName: target.name };
}

rollPipeline.register({
  id: "tauntContent:skill",
  dialogs: ["skill"],
  dialog: ({ key, actor }) => [{ at: 205, html: tauntContent(key, actor) }],
  read: ({ actor }, input) => tauntInput(input, actor)
});

/** The opponent's resolved Resist Taunt answering this Taunt, if one was rolled. */
function pairedResponse(message, check) {
  const c = check.taunt.combat;
  return (
    [...(game.messages ?? [])]
      .filter(m => m.id !== message.id)
      .map(m => ({ m, f: m.flags?.spycraft2 }))
      .filter(
        ({ f }) =>
          f?.taunt?.role === "defender" &&
          f.actorUuid === check.taunt.opponentUuid &&
          f.taunt.opponentUuid === check.actorUuid &&
          f.taunt.combat?.id === c.id &&
          f.taunt.combat?.round === c.round &&
          f.resolved === true &&
          !f.superseded
      )
      .at(-1) ?? null
  );
}

export async function settleTaunt(message) {
  const check = message.flags.spycraft2,
    actor = fromUuidSync(check.actorUuid),
    target = fromUuidSync(check.taunt.opponentUuid);
  if (!actor || !target) return refuse(loc`Both Taunt participants must still exist.`);
  const paired = pairedResponse(message, check),
    venomous = actor.system.activeFeatNames?.includes("Venomous Dialogue");
  const input = await formDialog({
    title: loc`Settle the Taunt`,
    fields: [
      raw(
        paired
          ? `<p>${loc`Paired with ${esc(target.name)}’s Resist Taunt: ${check.effectiveTotal} against ${paired.f.effectiveTotal}.`}</p><label>${loc`On a tie, the winner`} <select name="tieWinner"><option value="">—</option><option value="attacker">${esc(actor.name)}</option><option value="defender">${esc(target.name)}</option></select></label>`
          : fieldsMarkup([
              { note: raw(loc`No resolved Resist Taunt from ${esc(target.name)} was found; enter the outcome.`) },
              {
                select: "declared",
                label: loc`Outcome`,
                options: [
                  ["won", loc`${characterName(actor)} wins`],
                  [
                    "wonCritical",
                    loc`${characterName(actor)} wins with a critical (or the opponent’s critical failure)`
                  ],
                  ["lost", loc`${target.name} wins`],
                  ["lostCritical", loc`${target.name} wins with a critical (or the taunter’s critical failure)`]
                ]
              }
            ])
      ),
      raw(
        venomous
          ? `<label><input name="venomous" type="checkbox" /> ${loc`On a win, use Venomous Dialogue instead of the standard result (once per scene)`}</label>`
          : ""
      )
    ]
  });
  if (!input) return null;
  let outcome;
  try {
    outcome = tauntOutcome(check, paired?.f ?? null, { declared: input.declared, tieWinner: input.tieWinner });
  } catch (error) {
    return refuseOrThrow(error);
  }
  await message.update({ "flags.spycraft2.tauntOutcome": { ...outcome, responseUuid: paired?.m.uuid ?? null } });
  if (!outcome.attackerWon) {
    const rows = [...(target.system.tauntBonuses ?? [])];
    if (!rows.some(r => r.sourceMessage === message.uuid))
      rows.push({
        version: 1,
        sourceMessage: message.uuid,
        targetUuid: actor.uuid,
        combatId: check.taunt.combat.id,
        bonus: outcome.bonus
      });
    await target.update({ "system.tauntBonuses": rows });
    return say(
      target,
      loc`Taunt fails: ${target.name} gains +${outcome.bonus} on their next attack check against ${characterName(actor)}, until used or the combat ends (p.361).`
    );
  }
  if (input.venomous === true && venomous)
    await actor.useLimitedAbility("venomousDialogue", () =>
      say(
        actor,
        loc`Venomous Dialogue: instead of the Taunt’s usual result, ${target.name} makes no attacks until attacked or until the scene ends (p.205).`
      )
    );
  else {
    await say(
      actor,
      loc`Taunt succeeds: ${target.name} must attack ${characterName(actor)} with their next available action, unless physically unable (p.361).`
    );
    if (outcome.critical) {
      const roll = await new Roll("2d4").evaluate();
      await roll.toMessage({
        speaker: ChatMessage.getSpeaker({ actor }),
        flavor: esc(loc`Critical Taunt: ${target.name} is enraged for ${roll.total} rounds (p.361).`)
      });
    }
  }
  const undermine = underminePlan(actor.system, { ...check, messageUuid: message.uuid });
  if (undermine) {
    await target.update({ "system.undermined": undermine });
    await say(
      actor,
      loc`Undermine: ${target.name} cannot spend action dice and takes −${undermine.penalty} morale on Initiative and skill checks for ${undermine.rounds} ${countNoun(undermine.rounds, loc`round`, loc`rounds`)} (p.205).`
    );
  }
  return outcome;
}

rollPipeline.register({
  id: "tauntControl",
  kinds: ["skill"],
  order: 9721,
  chatControls({ message, check, user }) {
    if (!user?.isGM || check.taunt?.role !== "attacker" || check.resolved !== true || check.superseded) return null;
    if (check.tauntOutcome) return null;
    return [{ label: loc`Settle the Taunt`, run: () => settleTaunt(message) }];
  }
});
