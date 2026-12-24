/**
 * Gunslinger’s Eye on the Main tab (see module/rules/gunslinger.mjs).
 *
 * The player names a character they can see, by token name. The target's numbers are read on the GC's client, never
 * the player's: the request goes to the GC (askGC), who sees the three details and ticks any the target pays to keep
 * hidden. Only the rest comes back, and is whispered to the player and the GC. With no GC connected nothing is read.
 */
import {
  GUNSLINGER_DETAILS,
  gunslingerAllowed,
  gunslingerNote,
  gunslingerReading,
  gunslingerShown
} from "../rules/gunslinger.mjs";
import { observedAttackTargetChoices, sightNoteText } from "./character-target.mjs";
import { askGC, registerRelay } from "./gc-relay.mjs";
import { Refusal } from "../error-notices.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { loc } from "../i18n.mjs";
import { formDialog, raw } from "./dialog-kit.mjs";

const missionKey = actor => String(actor.usagePeriods?.mission ?? "initial").replaceAll(".", "%2E");
const historyOf = actor => actor.flags?.spycraft2?.gunslingersEye ?? {};

const detailLabels = () => ({
  rangedAttack: loc`Ranged attack bonus`,
  initiative: loc`Initiative bonus`,
  rangedFeats: loc`Ranged Combat feats`
});
const hideField = key => `hide${key[0].toUpperCase()}${key.slice(1)}`;
const signed = n => (typeof n === "number" ? (n >= 0 ? `+${n}` : `${n}`) : "?");

export async function useGunslingersEye(actor, options = {}) {
  if (!actor.isOwner) return null;
  const esc = foundry.utils.escapeHTML,
    // Characters as the attack dialog lists them: by token name, whether or not their sheet can be opened.
    choices = observedAttackTargetChoices(actor, { world: true });
  let input = options;
  if (!Object.hasOwn(input, "targetUuid")) {
    input = await formDialog({
      title: loc`Gunslinger’s Eye`,
      intro: loc`Free action: size up a character to learn their ranged attack bonus, Initiative bonus and number of Ranged Combat feats. Once per character per mission (p.182).`,
      fields: [
        {
          select: "targetUuid",
          label: loc`Character`,
          optionsHtml: raw(
            choices
              .map(
                a =>
                  `<option value="${esc(a.uuid)}">${esc(a.away ? loc`${a.name} (not on the scene)` : a.name)}</option>`
              )
              .join("")
          )
        },
        ...(sightNoteText() ? [{ note: sightNoteText(), className: "hint" }] : []),
        ...(game.user?.isGM ? [] : [{ note: loc`The GC sees the details first and may keep some hidden.` }])
      ]
    });
    if (!input) return null;
  }
  const target = choices.find(a => a.uuid === input.targetUuid),
    mission = missionKey(actor),
    history = historyOf(actor);
  gunslingerAllowed(target, { history, mission });
  // A use must be left before the GC is asked to look; it is spent only once the GC has answered.
  const use = (actor.limitedUseStatus ?? []).find(s => s.id === "gunslingersEye");
  if (!(use?.remaining > 0)) throw new Refusal(loc`Gunslinger’s Eye has no uses left this session.`);
  let shown;
  try {
    shown = await askGC("gunslingersEye", { actorUuid: actor.uuid, targetUuid: target.uuid, targetName: target.name });
  } catch (error) {
    // A request refused or lost on the way is told to the player as a notice; a fault in this code is not.
    if (error instanceof Refusal || error instanceof TypeError) throw error;
    throw new Refusal(error.message, { cause: error });
  }
  // The GC closed the review: nothing is shown and the use is kept.
  if (!shown) return null;
  return actor.useLimitedAbility(
    "gunslingersEye",
    async () => {
      await actor.update({
        [`flags.spycraft2.gunslingersEye.${mission}`]: [...(history[mission] ?? []), target.uuid]
      });
      return ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        whisper: [...new Set([game.user.id, ...(ChatMessage.getWhisperRecipients?.("GM") ?? []).map(u => u.id)])],
        content: esc(gunslingerNote(target, shown))
      });
    },
    { workflow: "gunslingersEye" }
  );
}

/**
 * The GC's side: read the target, show the GC its three details, and send back the ones the GC does not keep hidden.
 * Returns null when the GC closes the review.
 */
async function reviewForGC({ actorUuid, targetUuid, targetName } = {}, user) {
  const actor = typeof actorUuid === "string" ? await fromUuid(actorUuid) : null,
    target = typeof targetUuid === "string" ? await fromUuid(targetUuid) : null;
  if (!actor || !actor.testUserPermission?.(user, "OWNER"))
    throw new Refusal(loc`That player does not own the character using Gunslinger’s Eye.`);
  if (!actor.system?.activeFeatNames?.includes("Gunslinger's Eye"))
    throw new Refusal(loc`Gunslinger’s Eye has not been earned.`);
  if (target?.documentName !== "Actor" || !["agent", "npc"].includes(target.type))
    throw new Refusal(loc`That character is no longer there to size up.`);
  const name = typeof targetName === "string" && targetName.trim() ? targetName.trim().slice(0, 200) : target.name,
    reading = gunslingerReading(
      { uuid: target.uuid, name, system: target.system },
      { history: historyOf(actor), mission: missionKey(actor) }
    ),
    labels = detailLabels(),
    esc = foundry.utils.escapeHTML;
  const answer = await formDialog({
    title: loc`Gunslinger’s Eye`,
    ok: loc`Whisper to ${user.name}`,
    intro: loc`${characterName(actor)} sizes up ${name}. Tick each detail the target pays 1 action die to keep hidden (p.182).`,
    fields: GUNSLINGER_DETAILS.map(key => ({
      check: hideField(key),
      label: raw(
        loc`Keep hidden: ${esc(labels[key])} (${esc(key === "rangedFeats" ? String(reading[key]) : signed(reading[key]))})`
      )
    }))
  });
  if (!answer) return null;
  return gunslingerShown(
    reading,
    GUNSLINGER_DETAILS.filter(key => answer[hideField(key)] === true)
  );
}

registerRelay("gunslingersEye", {
  alwaysAsk: true,
  get acceptLabel() {
    return loc`Review details`;
  },
  resultLabel: value =>
    value ? loc`Gunslinger’s Eye details whispered.` : loc`Gunslinger’s Eye review closed; nothing was shown.`,
  async describe({ actorUuid, targetName } = {}, user) {
    const actor = typeof actorUuid === "string" ? await fromUuid(actorUuid) : null,
      esc = foundry.utils.escapeHTML;
    return loc`${esc(user.name)} asks to use Gunslinger’s Eye: ${esc(characterName(actor) || loc`their character`)} sizes up ${esc(String(targetName ?? "").slice(0, 200) || loc`a character`)}.`;
  },
  run: reviewForGC
});
