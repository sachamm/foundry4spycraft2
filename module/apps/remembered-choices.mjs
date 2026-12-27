/**
 * Roll dialogs that remember what was chosen last time, and the Shift-click fast path that skips them.
 *
 *  - `rememberChoices(key, input)` keeps a dialog's entered values for this session on this client.
 *  - `restoreChoices(key, root)` puts them back into the next dialog with the same key and says how many were
 *    carried over, with a button to clear them. Targets, distances and anything the GC confirms are never carried
 *    over, nor Aim, Brace, a Called Shot, firing into or out of melee, a Cheap Shot or a charge, which describe one attack only.
 *  - `skipDialog(event)` is true for a Shift-click, or for a plain click when the player's setting swaps the two.
 *
 * Nothing here is stored on the actor: a remembered choice is a convenience for the person rolling.
 */
import { readSetting } from "../settings.mjs";
import { countNoun, loc, locKey } from "../i18n.mjs";
import { measureAttack, mapAvailable } from "./map.mjs";
import { tokenSeen } from "./sight.mjs";
import { cqbRangedWeapon } from "../rules/cqb.mjs";
import { reachIncreaseFeet } from "../rules/reach.mjs";

const memory = new Map();

/** Fields that describe one particular roll and are never carried over to the next. */
export const NEVER_REMEMBERED =
  /^(characterTarget|distanceFeet|reachAdjacency|reachAdjacent|aimed|braced|secret|modifier|situationalModifier|beyondReach|fireAction|fireCount|shotsRemaining|firingIntoMelee|firingOutOfMelee|declareCheapShot|cheapShotChoice|spearChargeDistanceFeet|spearChargeTowardFeet|spearChargeMovementCompleted)$|^target|^calledShot|Confirmed$|Uuid$|Name$/;

/** The key a weapon's or skill's choices are kept under. */
export const choiceKey = (kind, actor, id) => `${kind}:${actor?.uuid ?? ""}:${id ?? ""}`;

/** Keep what was entered in a dialog, without the fields that belong to one roll only. */
export function rememberChoices(key, input) {
  if (!key || !input || typeof input !== "object") return;
  const kept = Object.entries(input).filter(
    ([name, value]) =>
      !NEVER_REMEMBERED.test(name) && ["string", "number", "boolean"].includes(typeof value) && value !== ""
  );
  if (kept.length) memory.set(key, Object.fromEntries(kept));
  else memory.delete(key);
}

export const rememberedChoices = key => memory.get(key) ?? null;

/** The target each weapon last attacked on this client, so a quick roll against someone new is reviewed first. */
const lastTargets = new Map();
export function noteAttackTarget(actor, item, targetUuid) {
  if (typeof targetUuid === "string" && targetUuid) lastTargets.set(choiceKey("attack", actor, item?.id), targetUuid);
}
/** Whether this weapon last attacked someone other than the target a quick roll would use now. */
export function quickTargetChanged(actor, item, targetUuid) {
  const last = lastTargets.get(choiceKey("attack", actor, item?.id));
  return !!last && !!targetUuid && last !== targetUuid;
}

/**
 * What a quick roll took for granted, in a short line for its card: the target and what the map showed, and how
 * many of the last dialog's choices it reused.
 */
export function quickAssumptions(entered = {}, { targetName = "", reused = 0 } = {}) {
  const parts = [];
  if (targetName) parts.push(loc`against ${targetName}`);
  if (Number.isFinite(entered.distanceFeet)) parts.push(loc`${entered.distanceFeet} ft.`);
  if (entered.targetFlanked === true) parts.push(loc`flanked`);
  if (entered.firingIntoMelee === true) parts.push(loc`into melee`);
  if (entered.firingOutOfMelee === true) parts.push(loc`out of melee`);
  if (reused > 0) parts.push(loc`${reused} ${countNoun(reused, loc`choice`, loc`choices`)} from your last roll`);
  return parts.length ? loc`Quick roll: ${parts.join(", ")}.` : loc`Quick roll.`;
}
export const forgetChoices = key => memory.delete(key);

/** A field's caption: its label's own words, without the control's text or a select's options. */
function fieldName(field) {
  const label =
    field.closest("label") ??
    (field.id
      ? field.ownerDocument?.querySelector?.(`label[for="${globalThis.CSS?.escape?.(field.id) ?? field.id}"]`)
      : null);
  if (!label) return field.getAttribute("aria-label") || field.name;
  const copy = label.cloneNode(true);
  for (const control of copy.querySelectorAll("select, input, textarea, button")) control.remove();
  return copy.textContent.replace(/\s+/g, " ").trim() || field.getAttribute("aria-label") || field.name;
}
/** A field's value as the dialog shows it. */
function fieldValue(field) {
  if (field.type === "checkbox") return field.checked ? loc`on` : loc`off`;
  if (field.tagName === "SELECT")
    return field.selectedOptions?.[0]?.textContent.replace(/\s+/g, " ").trim() ?? field.value;
  return field.value;
}

/**
 * Put remembered values back into an open dialog. Values that differ from the dialog's defaults are counted and a
 * note offers to clear them. Returns the number carried over.
 */
export function restoreChoices(key, root) {
  const saved = memory.get(key),
    form = root?.querySelector?.("form") ?? root;
  if (!saved || !form?.querySelector) return 0;
  const changed = [];
  for (const [name, value] of Object.entries(saved)) {
    const field = form.querySelector(`[name="${CSS.escape(name)}"]`);
    if (!field || field.disabled) continue;
    if (field.type === "checkbox") {
      if (field.checked === (value === true)) continue;
      changed.push([field, field.checked]);
      field.checked = value === true;
    } else {
      if (String(field.value) === String(value)) continue;
      if (field.tagName === "SELECT" && ![...field.options].some(option => option.value === String(value))) continue;
      changed.push([field, field.value]);
      field.value = String(value);
    }
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }
  if (!changed.length) return 0;
  // A choice put back inside a folded group opens the group: nothing carried over rolls unseen.
  for (const [field] of changed)
    for (let fold = field.closest("details"); fold; fold = fold.parentElement?.closest("details")) fold.open = true;
  const holder = form.querySelector(".spycraft2-roll-options") ?? form;
  // The count is the summary; which choices they are, and Reset, wait folded under it (player-experience.md 6.1).
  const note = document.createElement("details");
  note.className = "sc2-remembered";
  const summary = document.createElement("summary");
  summary.textContent = loc`${changed.length} ${countNoun(changed.length, loc`choice`, loc`choices`)} carried over from your last roll`;
  const list = document.createElement("ul");
  for (const [field] of changed) {
    const row = document.createElement("li");
    row.textContent = loc`${fieldName(field)}: ${fieldValue(field)}`;
    list.append(row);
  }
  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "sc2-quiet-action";
  reset.textContent = loc`Reset`;
  reset.addEventListener("click", () => {
    for (const [field, before] of changed) {
      if (field.type === "checkbox") field.checked = before;
      else field.value = before;
      field.dispatchEvent(new Event("change", { bubbles: true }));
    }
    memory.delete(key);
    // The fold goes with the button that had the keyboard: the dialog's first field takes it.
    note.remove();
    form
      .querySelector(
        "select:not([disabled]), input:not([type='hidden'], [disabled]), textarea:not([disabled]), button:not([disabled])"
      )
      ?.focus?.();
  });
  note.append(summary, list, reset);
  holder.prepend(note);
  return changed.length;
}

/* -------------------------------------------- */
/*  Fast path                                    */
/* -------------------------------------------- */

/** Register the player's setting. Call during `init`. */
export function registerFastPathSetting() {
  game.settings.register("spycraft2", "skipRollDialogs", {
    name: locKey`Roll without the dialog by default`,
    hint: locKey`Off: a click opens the roll dialog and Shift-click rolls straight away with your last choices. On: the other way round.`,
    scope: "client",
    config: true,
    type: Boolean,
    default: false
  });
}

/**
 * One quiet line at the foot of a roll dialog that says how to roll without it next time, in the words of the
 * player's own setting. Added once per dialog.
 */
export function addQuickRollCue(root) {
  const form = root?.querySelector?.("form") ?? root,
    holder = form?.querySelector?.(".spycraft2-roll-options");
  if (!holder || holder.querySelector(".sc2-quick-cue")) return null;
  const cue = document.createElement("p");
  cue.className = "hint sc2-quick-cue";
  cue.textContent =
    readSetting("skipRollDialogs", false) === true
      ? loc`A click rolls with your last choices; Shift-click opened this dialog.`
      : loc`Shift-click rolls with your last choices and skips this dialog.`;
  holder.append(cue);
  return cue;
}

/** Whether this click should roll straight away. */
export function skipDialog(event) {
  const swapped = readSetting("skipRollDialogs", false) === true;
  return (event?.shiftKey === true) !== swapped;
}

/**
 * Options for an attack rolled without its dialog: the remembered choices for this weapon, plus the targeted token
 * and what the map shows (distance, flanking, adjacency). Anything still missing is asked for by the attack itself.
 */
/**
 * Whether a quick (Shift-click) attack knows whom it is aimed at: exactly one targeted token, not the attacker, and
 * one this user can still see. A target kept from before it went out of sight opens the dialog instead.
 */
export function quickAttackHasTarget(actor, targets = globalThis.game?.user?.targets ?? []) {
  const list = [...targets];
  return list.length === 1 && !!list[0].actor && list[0].actor.uuid !== actor?.uuid && tokenSeen(list[0]);
}

export function quickAttackOptions(actor, item) {
  const remembered = rememberedChoices(choiceKey("attack", actor, item?.id)) ?? {};
  const entered = { attackAction: "standard", ...remembered };
  const targeted = [...(game.user?.targets ?? [])];
  const hasTarget = quickAttackHasTarget(actor, targeted);
  // Shift-click executes ONLY against an intentionally targeted, still-visible token: never silently substitute a
  // remembered target or soleOpponent() when the map target is missing or has left sight (W2.3a).
  if (hasTarget) entered.targetActorUuid = targeted[0].actor.uuid;
  else delete entered.targetActorUuid;
  if (mapAvailable() && hasTarget)
    try {
      // A melee weapon flanks only from within its Reach (p.341).
      const melee = item?.system && !cqbRangedWeapon(item.system);
      const measured = measureAttack(actor, {
        melee: !!melee,
        reachFeet: 5 + (reachIncreaseFeet(item?.system?.qualities ?? "") || 0)
      });
      if (measured) {
        entered.distanceFeet = measured.distanceFeet;
        entered.targetFlanked = measured.flanked;
        entered.reachAdjacency = measured.adjacent ? "adjacent" : "nonadjacent";
        // The same posture and melee boxes the attack dialog ticks from the map (pp.328, 342), so a quick or mob
        // attack takes the modifiers an opened dialog would.
        entered.targetProneNonAdjacent = measured.targetProne === true && !measured.adjacent;
        entered.targetCrouchedNonAdjacent = measured.targetCrouched === true && !measured.adjacent;
        if (measured.targetOpponent === true) entered.targetOpponentConfirmed = true;
        entered.firingOutOfMelee = measured.engaged === true;
        entered.firingIntoMelee = measured.targetEngaged === true;
        if (measured.targetActorUuid) entered.targetActorUuid = measured.targetActorUuid;
      }
    } catch {
      /* the map could not be read: the roll goes ahead without it */
    }
  // Without an eligible visible map target, open the dialog instead of rolling silently (covers hotbar & sheet).
  return {
    quickEntered: entered,
    quickReused: Object.keys(remembered).length,
    ...(hasTarget ? {} : { askContext: true })
  };
}
