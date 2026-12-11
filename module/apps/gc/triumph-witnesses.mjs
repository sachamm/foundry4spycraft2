import { loc } from "../../i18n.mjs";
import { esc } from "../../html.mjs";
import { refuse, Refusal } from "../../error-notices.mjs";
import { systemDialog } from "../dialog-theme.mjs";
import { withUndo } from "../undo.mjs";
import { sufferStress } from "../hazards.mjs";
import { npcIsSpecial } from "../../rules/gc/npc-state.mjs";
import { readSetting } from "../../settings.mjs";

let settling = Promise.resolve();
const session = () => String(readSetting("usagePeriods", {})?.session ?? "initial");

/**
 * Who an attack Triumph shakes (p.331): each standard opponent who saw it takes 2d10 stress, each special opponent
 * 1d10 once per session, and every one of them owes a Morale check. `witnesses` are the actors the GC targeted.
 */
export function triumphWitnessPlan(witnesses, attackerUuid, sessionId) {
  const seen = new Set();
  return (witnesses ?? [])
    .filter(actor => actor?.uuid && actor.uuid !== attackerUuid && !seen.has(actor.uuid) && seen.add(actor.uuid))
    .map(actor => {
      const special = actor.type === "agent" || npcIsSpecial(actor),
        already = special && actor.flags?.spycraft2?.triumphStressSession === sessionId;
      return { actor, special, formula: already ? null : special ? "1d10" : "2d10" };
    });
}

/** Roll and record the stress for the targeted witnesses of this card's Triumph, with one Undo note. */
export async function shakeTriumphWitnesses(message) {
  const check = message?.flags?.spycraft2;
  if (!game.user?.isGM) return refuse(loc`The GC settles what a Triumph does to those who saw it.`);
  if (!check?.triumphed || check.checkKind !== "attack" || check.triumphWitnesses) return null;
  const plan = triumphWitnessPlan(
    [...(game.user.targets ?? [])].map(token => token.actor).filter(actor => actor?.isOwner),
    check.actorUuid,
    session()
  );
  if (!plan.length) return refuse(loc`Target the opponents who saw the Triumph, then press this again.`);
  // Witnesses an interrupted try already reached are not rolled for again. The note is kept on the witness, so
  // undoing that try clears it along with the stress.
  const reached = actor => (actor.flags?.spycraft2?.triumphStressCards ?? []).includes(message.id);
  if (!plan.some(row => row.formula && !reached(row.actor)))
    return refuse(loc`None of the targeted characters is owed stress damage from this Triumph.`);
  const rows = plan
    .map(
      row =>
        `<li>${esc(row.actor.name)}: ${
          row.formula
            ? loc`${row.formula} stress damage`
            : loc`no stress, a special character already took it this session`
        }</li>`
    )
    .join("");
  const ok = await systemDialog.confirm({
    window: { title: loc`Triumph: choose who saw it` },
    rejectClose: false,
    content: `<div class="spycraft2-roll-options"><ul>${rows}</ul><p class="hint">${loc`Each of them also makes a Morale check (pp.147, 331).`}</p></div>`,
    yes: { label: loc`Roll the stress damage` },
    no: { label: loc`Cancel` }
  });
  if (!ok) return null;
  const label = loc`Triumph: stress damage to those who saw it`;
  const actors = plan.map(row => row.actor);
  const settle = () =>
    withUndo(
      actors,
      label,
      async () => {
        const lines = [];
        // Checked again now: another card or another GC may have settled the same Triumph or the same witness since.
        if (game.messages?.get(message.id)?.flags?.spycraft2?.triumphWitnesses)
          throw new Refusal(loc`This Triumph's witnesses have already been settled.`);
        for (const row of triumphWitnessPlan(
          plan.map(entry => entry.actor),
          check.actorUuid,
          session()
        )) {
          if (!row.formula || reached(row.actor)) continue;
          const roll = await new Roll(row.formula).evaluate();
          await roll.toMessage({
            speaker: ChatMessage.getSpeaker({ actor: row.actor }),
            flavor: loc`Stress damage from seeing a Triumph (p.331)`
          });
          const note = await sufferStress(row.actor, roll.total, loc`a Triumph`, undefined, { strict: true });
          await row.actor.update({
            "flags.spycraft2.triumphStressCards": [
              ...(row.actor.flags?.spycraft2?.triumphStressCards ?? []),
              message.id
            ].slice(-10),
            ...(row.special ? { "flags.spycraft2.triumphStressSession": session() } : {})
          });
          lines.push(`${esc(row.actor.name)}: ${note}`);
        }
        await message.update({ "flags.spycraft2.triumphWitnesses": plan.map(row => row.actor.uuid) });
        await ChatMessage.create({
          content: `<div class="spycraft2 chat-note"><p><b>${esc(label)}</b><br>${lines.join("<br>")}</p><p>${loc`Each opponent who saw it makes a Morale check now (pp.147, 331).`}</p></div>`,
          whisper: ChatMessage.getWhisperRecipients("GM").map(user => user.id)
        });
        return lines;
      },
      () => ({ cardMarks: [{ messageId: message.id, key: "triumphWitnesses" }] })
    );
  // One settlement at a time on this client; each one rereads who is still owed stress before it rolls.
  const run = (settling = settling.catch(() => null).then(settle));
  return run;
}
