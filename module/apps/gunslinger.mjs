/**
 * Gunslinger’s Eye on the Main tab (see module/rules/gunslinger.mjs).
 *
 * The player names a character they can see, by token name. The target's numbers are read on the GC's client, never
 * the player's: the request goes to the GC (askGC), who sees the three details and ticks any the target pays to keep
 * hidden. The GC's client spends the use and whispers the rest to the player and the GC. With no GC connected nothing
 * is read.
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
  // Said at once when no use is left; the GC's client checks again before anything is read.
  if (!usesLeft(actor)) throw new Refusal(loc`Gunslinger’s Eye has no uses left this session.`);
  let done;
  try {
    done = await askGC("gunslingersEye", { actorUuid: actor.uuid, targetUuid: target.uuid });
  } catch (error) {
    // A request refused or lost on the way is told to the player as a notice; a fault in this code is not.
    if (error instanceof Refusal || error instanceof TypeError) throw error;
    throw new Refusal(error.message, { cause: error });
  }
  // The GC whispered what it let through, or closed the review and nothing was shown or spent.
  return done || null;
}

const usesLeft = actor => (actor.limitedUseStatus ?? []).find(s => s.id === "gunslingersEye")?.remaining > 0;

/**
 * The GC's side, on the GC's client: check the request, read the target, show the GC its three details, then spend
 * the use, note the target for this mission and whisper the details the GC did not keep hidden to the player and
 * the GC. Everything that limits the ability is checked here, not trusted from the player's client. Returns true
 * once whispered, or null when the GC closes the review (nothing is shown or spent). A review confirmed after the
 * request ran out of time is refused by `stillAsked` (gc-relay.mjs), with nothing shown or spent either.
 */
export async function sizeUpForGC({ actorUuid, targetUuid } = {}, user, { stillAsked } = {}) {
  const actor = typeof actorUuid === "string" ? await fromUuid(actorUuid) : null,
    target = typeof targetUuid === "string" ? await fromUuid(targetUuid) : null;
  if (!actor || !actor.testUserPermission?.(user, "OWNER"))
    throw new Refusal(loc`That player does not own the character using Gunslinger’s Eye.`);
  if (!actor.system?.activeFeatNames?.includes("Gunslinger's Eye"))
    throw new Refusal(loc`Gunslinger’s Eye has not been earned.`);
  if (target?.documentName !== "Actor" || !["agent", "npc"].includes(target.type) || target.uuid === actor.uuid)
    throw new Refusal(loc`That character is no longer there to size up.`);
  if (!usesLeft(actor)) throw new Refusal(loc`Gunslinger’s Eye has no uses left this session.`);
  // The name the GC knows the target by, never one the request supplies.
  const name = characterName(target) || target.name,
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
  stillAsked?.();
  const shown = gunslingerShown(
    reading,
    GUNSLINGER_DETAILS.filter(key => answer[hideField(key)] === true)
  );
  const used = await actor.useLimitedAbility(
    "gunslingersEye",
    async () => {
      // Read again inside the use: another request may have sized someone up while this review was open.
      const mission = missionKey(actor),
        history = historyOf(actor);
      gunslingerAllowed({ uuid: target.uuid, name }, { history, mission });
      await actor.update({
        [`flags.spycraft2.gunslingersEye.${mission}`]: [...new Set([...(history[mission] ?? []), target.uuid])]
      });
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        whisper: [...new Set([user.id, ...(ChatMessage.getWhisperRecipients?.("GM") ?? []).map(u => u.id)])],
        content: esc(gunslingerNote({ name }, shown))
      });
      return true;
    },
    { workflow: "gunslingersEye" }
  );
  return used ? true : null;
}

registerRelay("gunslingersEye", {
  alwaysAsk: true,
  get acceptLabel() {
    return loc`Review details`;
  },
  resultLabel: value =>
    value ? loc`Gunslinger’s Eye details whispered.` : loc`Gunslinger’s Eye review closed; nothing was shown.`,
  async describe({ actorUuid, targetUuid } = {}, user) {
    const actor = typeof actorUuid === "string" ? await fromUuid(actorUuid) : null,
      target = typeof targetUuid === "string" ? await fromUuid(targetUuid) : null,
      esc = foundry.utils.escapeHTML;
    return loc`${esc(user.name)} asks to use Gunslinger’s Eye: ${esc(characterName(actor) || loc`their character`)} sizes up ${esc((target && characterName(target)) || loc`a character`)}.`;
  },
  run: sizeUpForGC
});
