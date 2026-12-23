/**
 * A player's spend on their own secret roll (p.61), or on a roll whose error the opponents are still deciding (p.62),
 * is left on the card as a request; the lead GC's client makes it, because only that client may see a secret result.
 * It waits while that decision is open, and a card closed or replaced first takes nothing. Each request is taken off
 * the card before it is made, so a redraw while it runs never spends it twice.
 */
import { isLeadGM } from "../writers.mjs";
import { errorDecisionOpen, secretBoostInput, secretBoostRequests } from "../rules/narration.mjs";
import { hiddenMissSettled } from "../rules/damage-application.mjs";
import { deletionEntry } from "../rules/record-patch.mjs";
import { shakenRules } from "../rules/shaken.mjs";
import { loc } from "../i18n.mjs";

// One drain at a time per card: the update that takes a request off fires the hooks again, and a second drain
// working from the same list would make the remaining requests twice.
const draining = new Map();

async function tellRoller(userId, text) {
  if (!userId) return;
  try {
    await ChatMessage.create({ content: `<p class="spycraft2">${text}</p>`, whisper: [userId] });
  } catch {
    // The note is a courtesy: the card already shows no change.
  }
}

/**
 * Every pool a request names is one of the card's own character's (whom the roller owns): a spend made with the GC's
 * authority never draws on anyone else's dice. Ordinary dice ("") are the character's own too.
 */
function poolsOwnedBy(actor, input = {}) {
  const own = actor?.system?.bonusActionDice ?? {},
    named = [
      input.bonusPoolId,
      input.surchargeBonusPoolId === "same" ? "" : input.surchargeBonusPoolId,
      ...Object.keys(input)
        .filter(key => key.startsWith("surchargePart__pool_"))
        .map(key => key.slice("surchargePart__pool_".length))
    ];
  return named.every(id => !id || Object.hasOwn(own, id));
}

/** Make the spends waiting on this card, if this is the lead GC's client and no error decision is open. */
export function applySecretBoosts(message, game = globalThis.game) {
  if (!isLeadGM(game) || !secretBoostRequests(message?.flags?.spycraft2).length) return Promise.resolve(0);
  const key = message.uuid ?? message.id ?? message;
  const next = (draining.get(key) ?? Promise.resolve(0)).catch(() => 0).then(() => drain(message, game));
  draining.set(key, next);
  next.finally(() => draining.get(key) === next && draining.delete(key)).catch(() => 0);
  return next;
}

/** Take the card's requests one at a time, each read afresh from the card, and make each that still stands. */
async function drain(message, game) {
  const tried = new Set();
  let made = 0;
  for (;;) {
    const check = message?.flags?.spycraft2;
    const request = secretBoostRequests(check).find(entry => !tried.has(entry.id));
    if (!request) return made;
    // Held, not dropped, while the GC still has a decision open on the roll: the opponents' error (p.62) or an NPC's
    // defense. Each settles with a card update, which runs this again.
    if (!check.resolved && !check.superseded && (errorDecisionOpen(check) || check.npcDefensePending)) return made;
    tried.add(request.id);
    const actor = globalThis.fromUuidSync?.(check.actorUuid),
      author = message.author?.id ?? message.user?.id ?? message.author ?? null;
    // Taken off the card first; if that fails it stays for a later try, and nobody is told anything yet.
    try {
      await message.update(Object.fromEntries([deletionEntry(`flags.spycraft2.secretBoostRequests.${request.id}`)]));
    } catch {
      return made;
    }
    // The spend runs with the GC's authority: only the card's own roller, owning their agent, with the dialog's own
    // choices (pools are looked up on that character alone), and under the limits a player's own boost meets (a
    // settled hidden miss, p.61). boostCheck itself refuses damage that has started and damage
    // no die may boost.
    const user = game.users?.get?.(request.userId),
      roller = !!request.userId && request.userId === author,
      mine =
        roller &&
        actor?.type === "agent" &&
        !!user &&
        actor?.testUserPermission?.(user, "OWNER") === true &&
        poolsOwnedBy(actor, request.input) &&
        // The surcharge is the one the roller saw (Safe to click): a Shaken grade changed since then spends nothing.
        typeof request.shaken === "string" &&
        JSON.stringify(shakenRules(actor.actionDiceFundingSystem)) === request.shaken;
    let result = null,
      failed = false;
    try {
      const current = message.flags?.spycraft2 ?? {};
      if (mine && !current.resolved && !current.superseded && !hiddenMissSettled(current))
        result = await actor.boostCheck(message, {
          ...secretBoostInput(request.input),
          // What the roller agreed to in the empty-pool review when asking, if they were asked: a spend that would
          // take the pool lower is not made. One within it is noted now that it is made.
          poolAgreedBy: user.name,
          poolFloor: Number.isSafeInteger(request.poolFloor) ? request.poolFloor : null
        });
    } catch {
      // A spend that broke part way may already have paid: the roller is not told that nothing was spent.
      failed = true;
    }
    if (result && !failed) made++;
    // Only the card's own roller hears back, and never why: the reason could name the hidden result.
    else if (failed && roller)
      await tellRoller(
        request.userId,
        message.blind
          ? loc`Your secret boost hit a problem. Check your action dice with the GC before trying again.`
          : loc`Your waiting boost hit a problem. Check your action dice with the GC before trying again.`
      );
    else if (roller)
      await tellRoller(
        request.userId,
        message.blind
          ? loc`Your secret boost was not made. No action dice were spent.`
          : loc`Your waiting boost was not made. No action dice were spent.`
      );
  }
}

export function installSecretBoosts() {
  Hooks.on("updateChatMessage", message => void applySecretBoosts(message));
  Hooks.on("createChatMessage", message => void applySecretBoosts(message));
  // Requests left while no GC was connected are made when one arrives, or when this client becomes the lead GC.
  const sweep = () => {
    for (const message of globalThis.game?.messages ?? []) void applySecretBoosts(message);
  };
  Hooks.once("ready", sweep);
  Hooks.on("userConnected", () => setTimeout(sweep, 0));
}
