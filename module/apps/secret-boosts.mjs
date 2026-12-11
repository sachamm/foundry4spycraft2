/**
 * A player's spend on their own secret roll (p.61) is left on the card as a request; the lead GC's client makes it,
 * because only that client may see the result. It waits while an opponents' error decision is open (p.62), and a
 * card closed or replaced first takes nothing. Each request is taken off the card before it is made, so a redraw
 * while it runs never spends it twice.
 */
import { isLeadGM } from "../writers.mjs";
import { errorDecisionPending } from "../rules/outcomes.mjs";
import { secretBoostInput, secretBoostRequests } from "../rules/narration.mjs";
import { hiddenMissSettled } from "../rules/damage-application.mjs";
import { deletionEntry } from "../rules/record-patch.mjs";
import { loc } from "../i18n.mjs";

const running = new Set();

async function tellRoller(userId, text) {
  if (!userId) return;
  try {
    await ChatMessage.create({ content: `<p class="spycraft2">${text}</p>`, whisper: [userId] });
  } catch {
    // The note is a courtesy: the card already shows no change.
  }
}

/** Make the spends waiting on this card, if this is the lead GC's client and no error decision is open. */
export async function applySecretBoosts(message, game = globalThis.game) {
  if (!isLeadGM(game)) return 0;
  const check = message?.flags?.spycraft2,
    requests = secretBoostRequests(check).filter(request => !running.has(request.id));
  if (!requests.length) return 0;
  const closed = check.resolved || check.superseded;
  if (!closed && errorDecisionPending(check)) return 0;
  const actor = globalThis.fromUuidSync?.(check.actorUuid),
    author = message.author?.id ?? message.user?.id ?? message.author ?? null;
  let made = 0;
  for (const request of requests) {
    running.add(request.id);
    try {
      await message.update(Object.fromEntries([deletionEntry(`flags.spycraft2.secretBoostRequests.${request.id}`)]));
      // The spend runs with the GC's authority: only the card's own roller, owning its character, on a secret card,
      // with the dialog's own choices, and under the limits a player's own boost meets (a settled hidden miss, p.61).
      const user = game.users?.get?.(request.userId),
        mine =
          message.blind === true &&
          !!request.userId &&
          request.userId === author &&
          !!user &&
          actor?.testUserPermission?.(user, "OWNER") === true;
      if (!mine) continue;
      const current = message.flags?.spycraft2 ?? {};
      const result =
        !current.resolved && !current.superseded && !hiddenMissSettled(current)
          ? await actor.boostCheck(message, secretBoostInput(request.input))
          : null;
      if (result) made++;
      else await tellRoller(request.userId, loc`Your secret boost was not made. No action dice were spent.`);
    } catch {
      await tellRoller(request.userId, loc`Your secret boost was not made. No action dice were spent.`);
    } finally {
      running.delete(request.id);
    }
  }
  return made;
}

export function installSecretBoosts() {
  Hooks.on("updateChatMessage", message => void applySecretBoosts(message));
  Hooks.on("createChatMessage", message => void applySecretBoosts(message));
  // Requests left while no GC was connected are made when one arrives.
  Hooks.once("ready", () => {
    for (const message of globalThis.game?.messages ?? []) void applySecretBoosts(message);
  });
}
