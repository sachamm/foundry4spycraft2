import { characterName } from "../rules/token-numbers.mjs";
/** Taunt in play: the skill dialog's section and the GC's outcome control on the Taunt card (p.361; Undermine p.205). */
import { esc } from "../html.mjs";
import { refuse, refuseOrThrow, Refusal } from "../error-notices.mjs";
import { tauntOutcome, underminePlan } from "../rules/taunt.mjs";
import { observedAttackTargetChoices } from "./character-target.mjs";
import { opposedPickerMarkup } from "./opposed-picker.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { formDialog, raw, fieldsMarkup } from "./dialog-kit.mjs";

const say = (actor, text) => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: esc(text) });

/** The GC may name anyone; a player the characters they can see on the scene or in the current combat. */
const opponentChoices = actor => observedAttackTargetChoices(actor, { world: true });

export function tauntContent(key, actor) {
  if (!["manipulate", "senseMotive"].includes(key)) return "";
  const acting = key === "manipulate";
  return fieldsMarkup([
    {
      details: acting ? loc`Taunt action (p.361)` : loc`Resist Taunt (p.361)`,
      fields: [
        {
          note: acting
            ? loc`Choose Taunt Action above. A half action on your Initiative Count; the opponent answers with Sense Motive (Wis).`
            : loc`Choose Resist Taunt above to answer an opponent’s Taunt.`
        },
        raw(
          opposedPickerMarkup({
            actor,
            action: "taunt",
            role: acting ? "attacker" : "defender",
            selectName: "tauntOpponentUuid",
            label: acting ? loc`Opponent` : loc`The taunting opponent`,
            nameField: "tauntOpponentName",
            nameLabel: loc`Someone not on the map`,
            blankLabel: loc`Someone not on the map`,
            prefill: false
          })
        )
      ]
    }
  ]);
}

export function tauntInput(input = {}, actor = null) {
  if (typeof input.check === "string" && !["taunt", "resist-taunt"].includes(input.check)) return {};
  const uuid = input.tauntOpponentUuid ?? "";
  if (!uuid) {
    const offMapName = String(input.tauntOpponentName ?? "").trim();
    return offMapName ? { tauntOpponentUuid: "off-map", tauntOpponentName: offMapName } : {};
  }
  const target = opponentChoices(actor).find(a => a.uuid === uuid);
  if (!target)
    throw new Refusal(loc`That opponent is no longer in view. Choose one of the listed opponents for the Taunt.`);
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
  const check = message.flags.spycraft2;
  if (check.taunt?.opponentUuid === "off-map")
    return refuse(loc`Settle off-map Taunt opponents manually at the table.`);
  const actor = fromUuidSync(check.actorUuid),
    target = fromUuidSync(check.taunt.opponentUuid);
  if (!actor || !target) return refuse(loc`Both Taunt participants must still exist.`);
  const paired = pairedResponse(message, check),
    // Listed only while the feat is active; with the scene's use spent it is shown disabled, with the reason.
    venomousUse = actor.limitedUseStatus?.find(s => s.id === "venomousDialogue"),
    venomous = (venomousUse?.remaining ?? 0) > 0,
    venomousSpent = loc`Venomous Dialogue was used this scene; it is available again next scene.`;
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
          : venomousUse
            ? `<label data-tooltip="${esc(venomousSpent)}"><input name="venomous" type="checkbox" disabled /> ${loc`On a win, use Venomous Dialogue instead of the standard result (once per scene)`}</label><p class="hint">${esc(venomousSpent)}</p>`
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
  // The card is settled last, so one whose result could not be applied still offers "Settle the Taunt".
  const settle = () =>
    message.update({ "flags.spycraft2.tauntOutcome": { ...outcome, responseUuid: paired?.m.uuid ?? null } });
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
    const posted = await say(
      target,
      loc`Taunt fails: ${target.name} gains +${outcome.bonus} on their next attack check against ${characterName(actor)}, until used or the combat ends (p.361).`
    );
    await settle();
    return posted;
  }
  // A refused use (none left by now, say) answers null after its own warning; the Taunt then has its usual result.
  const usedVenomous =
    input.venomous === true &&
    venomous &&
    (await actor.useLimitedAbility("venomousDialogue", () =>
      say(
        actor,
        loc`Venomous Dialogue: instead of the Taunt’s usual result, ${target.name} makes no attacks until attacked or until the scene ends (p.205).`
      )
    )) !== null;
  if (!usedVenomous) {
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
  await settle();
  return outcome;
}

rollPipeline.register({
  id: "tauntControl",
  kinds: ["skill"],
  order: 9721,
  chatControls({ message, check, user }) {
    if (!user?.isGM || check.taunt?.role !== "attacker" || check.resolved !== true || check.superseded) return null;
    if (check.tauntOutcome || check.taunt?.opponentUuid === "off-map") return null;
    return [{ label: loc`Settle the Taunt`, run: () => settleTaunt(message) }];
  }
});
