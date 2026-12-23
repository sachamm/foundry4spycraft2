/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The agent rail's action-dice cues (docs/design/player-experience.md §6.2):
 *
 *  - what a die rolled by itself costs now, with a Shaken surcharge counted in;
 *  - the newest roll of this agent's that can still take an action die, for the rail's "Jump to last open roll".
 *
 * A roll counts as open while its own chat card offers the spend, so the rail and the card never disagree.
 */
import { countNoun, loc } from "../i18n.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { shakenActionDieCost } from "../rules/shaken.mjs";

/** The chat-card controls that spend an action die on a roll (module/apps/chat-controls.mjs). */
const SPEND_CONTROLS = new Set(["quickBoostControl", "boostControl"]);
/** How far back the log is read: an open roll older than this many cards is found on the cards themselves. */
const SCAN = 60;

const periodOf = (actor, key) => String(actor?.usagePeriods?.[key] ?? "initial");

/**
 * The newest roll of this agent's that this user can still spend an action die on, made in the session and story
 * scene the agent is in now. Null when there is none.
 */
export function lastOpenRoll(actor, { messages = globalThis.game?.messages, user = globalThis.game?.user } = {}) {
  if (actor?.type !== "agent" || actor.isOwner !== true || !user) return null;
  const session = periodOf(actor, "session"),
    scene = periodOf(actor, "scene"),
    all = [...(messages ?? [])];
  for (let index = all.length - 1, read = 0; index >= 0 && read < SCAN; index--, read++) {
    const message = all[index],
      check = message?.flags?.spycraft2;
    // The cheap tests first: most cards are another character's, settled, or from an earlier scene.
    if (check?.actorUuid !== actor.uuid || !check.checkKind || check.superseded || check.resolved) continue;
    if (check.actionDiceAllowed === false || message.visible === false) continue;
    if (check.rollSession !== session || check.storySceneId !== scene) continue;
    let controls;
    try {
      controls = rollPipeline.chatControls({ message, check, actor, user, checkKind: check.checkKind });
    } catch {
      continue;
    }
    if ((controls ?? []).some(control => SPEND_CONTROLS.has(control.id) && !control.disabled)) return message;
  }
  return null;
}

/** What the rail shows about the action dice, for the sheet's template. */
export function railDiceCues(actor, options = {}) {
  let cost = 1,
    surcharge = 0;
  try {
    const quote = shakenActionDieCost(actor.actionDiceFundingSystem ?? actor.system ?? {}, {
      baseCost: 1,
      benefitCount: 1
    });
    if (!quote.blocked) ({ cost, surcharge } = quote);
  } catch {
    // A cost that cannot be worked out here is asked for by the roll itself.
  }
  const open = lastOpenRoll(actor, options);
  return {
    separateCost: loc`${cost} ${countNoun(cost, loc`die`, loc`dice`)}`,
    separateTip: surcharge
      ? loc`Costs ${cost} action dice: 1 rolled by itself, outside any roll, and ${surcharge} more while Shaken.`
      : loc`Costs 1 action die. Rolls it by itself, outside any roll.`,
    openRoll: open ? { messageId: open.id } : null
  };
}

/**
 * Show a roll's card in the chat log and give its first button the keyboard. Returns whether the card was found.
 * A popped-out log is used where one is open; otherwise the sidebar opens on Chat.
 */
export function jumpToRoll(messageId, { ui = globalThis.ui } = {}) {
  if (!messageId) return false;
  const popout = ui?.chat?.popout?.rendered ? ui.chat.popout : null;
  if (popout) popout.bringToFront?.();
  else {
    if (ui?.sidebar?.expanded === false) ui.sidebar.toggleExpanded?.(true);
    ui?.sidebar?.changeTab?.("chat", "primary");
  }
  const selector = `[data-message-id="${globalThis.CSS?.escape?.(messageId) ?? messageId}"]`,
    card = (popout ?? ui?.chat)?.element?.querySelector?.(selector) ?? null;
  if (!card) return false;
  card.scrollIntoView?.({ block: "center" });
  // The roll's own buttons come before any control in the card's header.
  const pressable = "button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])",
    control = card.querySelector?.(".message-content")?.querySelector?.(pressable) ?? card.querySelector?.(pressable);
  if (control) control.focus?.({ preventScroll: true });
  else {
    // A card with nothing to press still takes the keyboard, so the jump lands somewhere a reader can follow.
    card.tabIndex = -1;
    card.focus?.({ preventScroll: true });
  }
  return true;
}

/** Redraw an agent's open sheet when a chat card changes which roll, if any, the rail's link points at. */
export function installOpenRollCue() {
  const pending = new Map();
  const follow = message => {
    const uuid = message?.flags?.spycraft2?.actorUuid;
    if (!uuid || !message.flags.spycraft2.checkKind || pending.has(uuid)) return;
    pending.set(
      uuid,
      setTimeout(() => {
        pending.delete(uuid);
        let actor;
        try {
          actor = globalThis.fromUuidSync?.(uuid);
        } catch {
          return;
        }
        const sheet = actor?.sheet;
        if (!sheet?.rendered || actor.type !== "agent" || !actor.isOwner) return;
        const shown = sheet.element?.querySelector?.('[data-action="jumpToOpenRoll"]')?.dataset.messageId ?? "";
        if (shown !== (lastOpenRoll(actor)?.id ?? "")) sheet.render();
      }, 120)
    );
  };
  for (const hook of ["createChatMessage", "updateChatMessage", "deleteChatMessage"]) Hooks.on(hook, follow);
}
