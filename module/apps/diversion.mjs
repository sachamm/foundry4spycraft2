import { characterName } from "../rules/token-numbers.mjs";
/** Diversion in play: the skill dialog's section and the GC's outcome control (see module/rules/diversion.mjs). */
import { esc } from "../html.mjs";
import { refuse, refuseOrThrow, Refusal } from "../error-notices.mjs";
import { diversionOutcome } from "../rules/diversion.mjs";
import { observedAttackTargetChoices } from "./character-target.mjs";
import { hasSuccessfulDiversionThisRound, opposedPickerMarkup } from "./opposed-picker.mjs";
import { shiftCount } from "./dueling.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
import { fieldsMarkup, formDialog, raw } from "./dialog-kit.mjs";

const say = (actor, text) => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: esc(text) });

/** The GC may name anyone; a player the characters they can see on the scene or in the current combat. */
const opponentChoices = actor => observedAttackTargetChoices(actor, { world: true });

export function diversionContent(key, actor) {
  const fan = key === "impress" && actor?.system?.activeFeatNames?.includes("Fan Service");
  if (!["bluff", "senseMotive"].includes(key) && !fan) return "";
  const acting = key !== "senseMotive";
  return fieldsMarkup([
    {
      details: acting ? loc`Diversion action (p.357)` : loc`Resist Diversion (p.357)`,
      fields: [
        raw(
          opposedPickerMarkup({
            actor,
            action: "diversion",
            role: acting ? "attacker" : "defender",
            selectName: "diversionOpponentUuid",
            label: acting ? loc`Opponent` : loc`The diverting opponent`,
            nameField: "diversionOpponentName",
            nameLabel: loc`Someone not on the map`,
            blankLabel: loc`Someone not on the map`,
            prefill: false
          })
        )
      ]
    }
  ]);
}

rollPipeline.register({
  id: "diversionContent:skill",
  dialogs: ["skill"],
  dialog: ({ key, actor }) => [{ at: 209, html: diversionContent(key, actor) }],
  read: ({ actor, key }, input) => {
    if (typeof input.check === "string" && !["diversion", "resist-diversion"].includes(input.check)) return {};
    const uuid = input.diversionOpponentUuid ?? "";
    if (!uuid) {
      const offMapName = String(input.diversionOpponentName ?? "").trim();
      return offMapName ? { diversionOpponentUuid: "off-map", diversionOpponentName: offMapName } : {};
    }
    const target = opponentChoices(actor).find(a => a.uuid === uuid);
    if (!target)
      throw new Refusal(loc`That opponent is no longer in view. Choose one of the listed opponents for the Diversion.`);
    if (key !== "senseMotive") {
      const targetActor = globalThis.fromUuidSync?.(target.uuid) ?? null;
      if (targetActor && hasSuccessfulDiversionThisRound(targetActor))
        throw new Refusal(loc`This character has already been targeted by a successful Diversion this round.`);
    }
    return { diversionOpponentUuid: target.uuid, diversionOpponentName: target.name };
  }
});

function pairedResponse(message, check) {
  const c = check.diversion.combat;
  return (
    [...(game.messages ?? [])]
      .filter(m => m.id !== message.id)
      .map(m => ({ m, f: m.flags?.spycraft2 }))
      .filter(
        ({ f }) =>
          f?.diversion?.role === "defender" &&
          f.actorUuid === check.diversion.opponentUuid &&
          f.diversion.opponentUuid === check.actorUuid &&
          f.diversion.combat?.id === c.id &&
          f.diversion.combat?.round === c.round &&
          f.resolved === true &&
          !f.superseded
      )
      .at(-1) ?? null
  );
}

export async function settleDiversion(message) {
  const check = message.flags.spycraft2;
  if (check.diversion?.opponentUuid === "off-map")
    return refuse(loc`Settle off-map Diversion opponents manually at the table.`);
  const actor = fromUuidSync(check.actorUuid),
    target = fromUuidSync(check.diversion.opponentUuid);
  if (!actor || !target) return refuse(loc`Both Diversion participants must still exist.`);
  const paired = pairedResponse(message, check);
  const input = await formDialog({
    title: loc`Settle the Diversion`,
    fields: [
      raw(
        paired
          ? `<p>${loc`Paired with ${esc(target.name)}’s Resist Diversion: ${check.effectiveTotal} against ${paired.f.effectiveTotal}.`}</p><label>${loc`On a tie, the winner`} <select name="tieWinner"><option value="">—</option><option value="attacker">${esc(actor.name)}</option><option value="defender">${esc(target.name)}</option></select></label>`
          : `<label>${loc`Outcome`} <select name="declared"><option value="won">${loc`${esc(characterName(actor))} wins`}</option><option value="wonCritical">${loc`${esc(characterName(actor))} wins with a critical`}</option><option value="lost">${loc`${esc(target.name)} wins`}</option><option value="lostCritical">${loc`${esc(target.name)} wins with a critical`}</option></select></label>`
      )
    ]
  });
  if (!input) return null;
  let outcome;
  try {
    outcome = diversionOutcome(check, paired?.f ?? null, { declared: input.declared, tieWinner: input.tieWinner });
  } catch (error) {
    return refuseOrThrow(error);
  }
  await message.update({ "flags.spycraft2.diversionOutcome": outcome });
  if (outcome.attackerWon) {
    const roll = await new Roll(outcome.countLoss).evaluate();
    await roll.toMessage({
      speaker: ChatMessage.getSpeaker({ actor }),
      flavor: esc(loc`Diversion: ${target.name}’s Initiative Count drops by ${roll.total} (p.357).`)
    });
    try {
      await shiftCount(message, target, -roll.total, "diversionCount", "Diversion");
    } catch (error) {
      ui.notifications.warn(error.message);
    }
    return outcome;
  }
  await setConditionStatus(actor, "flat-footed", true, { label: loc`Flat-footed`, aliases: ["flatFooted"] });
  if (outcome.critical) {
    const rows = [...(target.system.tauntBonuses ?? [])];
    if (!rows.some(r => r.sourceMessage === message.uuid))
      rows.push({
        version: 1,
        sourceMessage: message.uuid,
        targetUuid: actor.uuid,
        combatId: check.diversion.combat.id,
        untilRound: check.diversion.combat.round + 1,
        bonus: 2
      });
    await target.update({ "system.tauntBonuses": rows });
  }
  return say(
    actor,
    outcome.critical
      ? loc`Diversion fails: ${characterName(actor)} is flat-footed, and ${target.name} gains +2 on their next attack against ${characterName(actor)} until the end of the following round (p.357).`
      : loc`Diversion fails: ${characterName(actor)} is flat-footed (p.357).`
  );
}

rollPipeline.register({
  id: "diversionControl",
  kinds: ["skill"],
  order: 9722,
  chatControls({ message, check, user }) {
    if (!user?.isGM || check.diversion?.role !== "attacker" || check.resolved !== true || check.superseded) return null;
    if (check.diversionOutcome || check.diversion?.opponentUuid === "off-map") return null;
    return [{ label: loc`Settle the Diversion`, run: () => settleDiversion(message) }];
  }
});
