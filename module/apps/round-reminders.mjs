/**
 * Round reminders on the combat tracker (module/rules/round-reminders.mjs): when a round ends the GC's client posts
 * the round's reminders, one card for each set of people who may see them with a line per character (dying
 * characters at the end of a round, a burning character as its turn begins). The card's button
 * makes the same roll as the sheet's, for whoever owns the character. World setting "Round reminders".
 */
import { readSetting } from "../settings.mjs";
import { esc } from "../html.mjs";
import { roundReminders, groupReminders } from "../rules/round-reminders.mjs";
import { refuse } from "../error-notices.mjs";
import { stratagemCountGain } from "../rules/class-combat.mjs";
import { hazardState } from "../rules/hazards.mjs";
import { npcIsSpecial } from "../rules/gc/npc-state.mjs";
import { loadLazyUI } from "./gc/gm-loader.mjs";
import { fluidRoundSettled } from "./gc/combat.mjs";
import { loc } from "../i18n.mjs";
import { isLeadGM } from "../writers.mjs";

const enabled = () => {
  return readSetting("roundReminders", true) !== false;
};
const special = actor => actor?.type === "agent" || (actor?.type === "npc" && npcIsSpecial(actor));

const TEXT = {
  dying: name => loc`${name} is dying: roll to stabilize at the end of the round.`,
  burning: name => loc`${name} is on fire: take the fire's damage at the start of the turn.`,
  stratagem: name =>
    loc`Stratagem: ${name} and teammates who hear or see ${name} gain Initiative Count this round. The button raises ${name}'s whole side; lower anyone out of sight and hearing.`
};
const BUTTON = {
  dying: () => loc`Roll to stabilize`,
  burning: () => loc`Burning: start of the round`,
  stratagem: () => loc`Apply Stratagem`
};

/** Raise the Count of a tactician and of the combatants on the tactician's side (GC only). */
export async function applyStratagem(actor) {
  if (!game.user?.isGM) return null;
  const gain = stratagemCountGain(actor?.system);
  const combat = [...(game.combats ?? [])].find(
    c => c.started && [...c.combatants].some(combatant => combatant.actor?.uuid === actor?.uuid)
  );
  if (!gain || !combat) return null;
  const own = [...combat.combatants].find(combatant => combatant.actor?.uuid === actor.uuid),
    side = own?.token?.disposition;
  const moved = [],
    updates = [];
  for (const combatant of combat.combatants) {
    if (!Number.isFinite(combatant.initiative) || combatant.isDefeated) continue;
    if (combatant.id !== own.id && (side === undefined || combatant.token?.disposition !== side)) continue;
    updates.push({ _id: combatant.id, initiative: combatant.initiative + gain });
    moved.push(combatant.name);
  }
  // One write for the whole side, so the tracker and the sheets refresh once.
  if (updates.length) await combat.updateEmbeddedDocuments("Combatant", updates);
  if (moved.length)
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<p>${esc(loc`Stratagem: Initiative Count +${gain} for ${moved.join(", ")}.`)}</p>`
    });
  return moved;
}

/** The combatants as the rules read them. */
function combatantsOf(combat) {
  return [...(combat?.combatants ?? [])].map(combatant => {
    const actor = combatant.actor;
    return {
      actorUuid: actor?.uuid ?? null,
      name: combatant.name ?? actor?.name ?? "",
      special: special(actor),
      wounds: actor?.system?.wounds?.value,
      deathThreshold: actor?.system?.deathThreshold,
      burning: actor?.type === "agent" && !!hazardState(actor.system).fire,
      stratagem: actor?.type === "agent" ? stratagemCountGain(actor.system) : 0,
      defeated: combatant.isDefeated === true
    };
  });
}

/** Post the step's reminders: one card for each set of people who may see them, a line per character. */
async function postAll(reminders, combat) {
  const found = [];
  for (const reminder of reminders) {
    const actor = await fromUuid(reminder.actorUuid);
    if (actor) found.push({ ...reminder, actor });
  }
  const ownersOf = ({ actor }) =>
    game.users.filter(user => user.isGM || actor.testUserPermission(user, "OWNER")).map(user => user.id);
  for (const group of groupReminders(found, ownersOf)) {
    const single = group.reminders.length === 1;
    const lines = group.reminders.map(
      (reminder, index) => `<li data-sc2-reminder="${index}">${esc(TEXT[reminder.kind](reminder.actor.name))}</li>`
    );
    await ChatMessage.create({
      speaker: single ? ChatMessage.getSpeaker({ actor: group.reminders[0].actor }) : { alias: loc`Round reminders` },
      whisper: group.owners,
      content: `<ul class="sc2-round-reminders">${lines.join("")}</ul>`,
      flags: {
        spycraft2: {
          roundReminders: {
            combatId: combat?.id ?? null,
            round: combat?.round ?? null,
            items: group.reminders.map(({ kind, actorUuid }) => ({ kind, actorUuid, done: false }))
          }
        }
      }
    });
  }
}

/** What a card asks for, a line each. A card from before reminders were grouped holds a single reminder. */
const cardReminders = message => {
  const flags = message.flags?.spycraft2 ?? {};
  if (flags.roundReminders) return { ...flags.roundReminders, grouped: true };
  const one = flags.roundReminder;
  return one ? { combatId: one.combatId, round: one.round, items: [one], grouped: false } : null;
};

const cardWrites = new Map();
/** Run one write to a card after any earlier one on the same card has settled. */
function queueCardWrite(id, write) {
  const next = (cardWrites.get(id) ?? Promise.resolve()).catch(() => {}).then(write);
  cardWrites.set(id, next);
  next.finally(() => cardWrites.get(id) === next && cardWrites.delete(id)).catch(() => {});
  return next;
}

/** Add each line's button for whoever owns that character. */
async function renderButton(message, html) {
  const card = cardReminders(message);
  if (!card) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  const content = root?.querySelector(".message-content");
  if (!content) return;
  card.items.forEach((reminder, index) => {
    if (reminder.done || !Object.hasOwn(BUTTON, reminder.kind)) return;
    const actor = globalThis.fromUuidSync?.(reminder.actorUuid);
    if (!actor?.isOwner || (reminder.kind === "stratagem" && !game.user?.isGM)) return;
    const line = card.grouped ? content.querySelector(`[data-sc2-reminder="${index}"]`) : content;
    if (!line || line.querySelector("[data-spycraft2-round-reminder]")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.spycraft2RoundReminder = reminder.kind;
    button.textContent = BUTTON[reminder.kind]();
    if (card.grouped) button.setAttribute("aria-label", `${BUTTON[reminder.kind]()}: ${actor.name}`);
    // Writes to one card go one after another, each from the card as it is then, so two buttons pressed together
    // do not undo each other's mark.
    const markDone = () =>
      card.grouped
        ? queueCardWrite(message.id, () =>
            message.update({
              "flags.spycraft2.roundReminders.items": (cardReminders(message)?.items ?? card.items).map((item, at) =>
                at === index ? { ...item, done: true } : item
              )
            })
          )
        : message.update({ "flags.spycraft2.roundReminder.done": true });
    const doneNow = () => !!cardReminders(message)?.items?.[index]?.done;
    button.addEventListener("click", async event => {
      event.preventDefault();
      button.disabled = true;
      try {
        if (reminder.kind === "dying") {
          const { healing } = await loadLazyUI();
          await healing.rollDying(actor);
        } else if (reminder.kind === "stratagem") {
          // Once per card: the Count is raised a single time each round.
          // A card left over from an earlier round or another fight no longer applies.
          const combat = game.combats?.get?.(card.combatId);
          if (card.combatId && (!combat?.started || combat.round !== card.round))
            return refuse(loc`That Stratagem card is from an earlier round.`);
          if (doneNow()) return refuse(loc`That Stratagem was already applied this round.`);
          if (await applyStratagem(actor)) await markDone();
        } else {
          const { hazards } = await loadLazyUI();
          await hazards.burningRound(actor);
        }
      } finally {
        button.disabled = false;
      }
    });
    line.append(" ", button);
  });
}

const posted = new Set();

export function installRoundReminders() {
  Hooks.on("updateCombat", async (combat, changed, options) => {
    if (!isLeadGM() || !enabled() || !combat?.started) return;
    const forward = options?.direction === undefined ? true : options.direction > 0;
    if (!forward || (!Object.hasOwn(changed, "round") && !Object.hasOwn(changed, "turn"))) return;
    const previousRound = combat.previous?.round ?? (Number(changed.round) || 1) - 1;
    const roundEnded = Object.hasOwn(changed, "round") && previousRound >= 1 && combat.round > previousRound;
    // Fluid initiative may reorder the fight for the new round; read whose turn it is only once that is done.
    // Yield once first: Foundry calls every updateCombat handler before any of them resumes, so by then the fluid
    // initiative handler has started its pass whichever was registered first.
    if (Object.hasOwn(changed, "round")) {
      await null;
      await fluidRoundSettled();
    }
    const reminders = roundReminders({
      combatants: combatantsOf(combat),
      roundEnded,
      roundStarted: Object.hasOwn(changed, "round") && combat.round >= 1 && combat.round > previousRound,
      turnActorUuid: combat.combatant?.actor?.uuid ?? null
    });
    const fresh = reminders.filter(reminder => {
      // A reorder at the start of a round updates the turn again; remind each character once per turn.
      const key = `${combat.id}:${combat.round}:${reminder.kind}:${reminder.actorUuid}`;
      if (posted.has(key)) return false;
      posted.add(key);
      if (posted.size > 200) posted.delete(posted.values().next().value);
      return true;
    });
    if (fresh.length)
      await postAll(fresh, combat).catch(error =>
        console.warn(loc`Field Agent's Handbook | round reminder not posted`, error)
      );
  });
  Hooks.on("renderChatMessageHTML", renderButton);
}
