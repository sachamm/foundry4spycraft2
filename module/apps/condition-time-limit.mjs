/**
 * A time limit for a condition the GC puts on in a fight. A condition set from the token's status list carries no
 * duration, so nothing later lifts it. When the GC sets one on a character in a running fight, a small window asks
 * for how many rounds it lasts, or keeps it until removed. The rounds count down on the tracker and the condition is
 * lifted when they run out (module/apps/game-clock.mjs, liftExpiredCondition). XG1-08.
 *
 * Conditions that hold until something changes them (prone until the character stands, bleeding until treated, a
 * grapple's holds) are never asked about. Conditions the system sets itself carry its own flags and are skipped.
 */
import { loc } from "../i18n.mjs";
import { esc } from "../html.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { characterName } from "../rules/token-numbers.mjs";

/** States that end when something in play changes them, not when time runs out. */
const UNTIL_CHANGED = new Set([
  "bound",
  "bleeding",
  "crouched",
  "dead",
  "drunk",
  "dying",
  "exhausted",
  "fatigued",
  "flat-footed",
  "held",
  "helpless",
  "hidden",
  "pinned",
  "prone",
  "sleep",
  "sprawled",
  "unconscious",
  "vulnerable"
]);

/**
 * The condition to ask a time limit for, or "" when none is asked: an effect this GC made just now with one status
 * and nothing else, on a character in a running fight, for a condition that runs out with time.
 * @param {object} effect   the new ActiveEffect
 * @param {object} context  { userId, user, combat, defeatedId }
 */
export function timeLimitAsked(effect, { userId, user, combat, defeatedId = "dead" } = {}) {
  if (!user?.isGM || userId !== user.id) return "";
  const actor = effect?.parent;
  if (actor?.documentName !== "Actor") return "";
  const statuses = [...(effect.statuses ?? [])];
  if (statuses.length !== 1) return "";
  const [id] = statuses;
  if (UNTIL_CHANGED.has(id) || id === defeatedId) return "";
  // Set by the system (a rule, a card) or carrying changes of its own: not a bare status from the token's list.
  if (effect.flags?.spycraft2 && Object.keys(effect.flags.spycraft2).length) return "";
  if ((effect.changes ?? []).length || Number.isFinite(effect.duration?.value)) return "";
  if (!combat?.started) return "";
  const inFight = [...(combat.combatants ?? [])].some(
    combatant => combatant.actor === actor || (actor.uuid && combatant.actor?.uuid === actor.uuid)
  );
  return inFight ? id : "";
}

/** The duration written onto the effect for a number of rounds: counted on the tracker, ending at a turn's start. */
export function roundsDuration(rounds) {
  const value = Math.trunc(Number(rounds));
  if (!Number.isSafeInteger(value) || value < 1) return null;
  return {
    duration: { value, units: "rounds", expiry: "turnStart" },
    "flags.spycraft2.timed": true
  };
}

async function askTimeLimit(effect) {
  const actor = effect.parent;
  const choice = await systemDialog.wait({
    window: { title: loc`${effect.name}: time limit` },
    rejectClose: false,
    content: `<p>${esc(loc`How long does ${effect.name} last on ${characterName(actor)}?`)}</p>
      <label>${esc(loc`Rounds`)} <input type="number" name="rounds" min="1" step="1" value="1" autofocus /></label>`,
    buttons: [
      {
        action: "rounds",
        label: loc`Set rounds`,
        default: true,
        callback: (_event, button) => Number(button.form?.elements?.rounds?.value)
      },
      { action: "keep", label: loc`Until removed` }
    ]
  });
  // Lifted or changed meanwhile: nothing to time.
  if (!effect.parent?.effects?.has?.(effect.id)) return;
  // "Until removed", or the window closed without a choice, is written down too: the flag makes timeLimitAsked pass
  // the effect over, so a copy restored by Undo does not ask again.
  await effect.update(roundsDuration(choice) ?? { "flags.spycraft2.untimed": true });
}

/** Register the hook. Call during `init`. */
export function installConditionTimeLimit() {
  Hooks.on("createActiveEffect", (effect, _options, userId) => {
    const id = timeLimitAsked(effect, {
      userId,
      user: game.user,
      combat: game.combat,
      defeatedId: CONFIG.specialStatusEffects?.DEFEATED
    });
    if (id) askTimeLimit(effect).catch(error => console.error(error));
  });
}
