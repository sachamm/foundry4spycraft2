import { isRefusal, lastRefusalMessage, plainErrorMessage, refusalCount } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";
import { deletionEntry } from "../rules/record-patch.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { settleChatScroll } from "./chat-follow.mjs";

// Request IDs and source cards identify relay replies. Older callers without identity are attributed only while
// one action is running; two simultaneous actions on the same card also leave ambiguous replies unclaimed.
let inFlight = 0;
const activeCards = new Map();
/** Whether a step pressed on this card is still running here: its status line and spent button are on screen. */
export const chatActionRunning = messageId => activeCards.has(messageId);

/**
 * The name a declined step is kept under on its card: the step's own key where it has one, so two buttons drawn by
 * the same step (a one-press apply and the full dialog) are not declined together.
 */
export const declineKey = button => button?.dataset?.rollKey || button?.dataset?.rollControl || "";

/** Keep feedback local to an explicit action, rather than announcing historical chat on render. */
export async function runChatAction(button, run) {
  if (button.disabled) return;
  const doc = button.ownerDocument;
  const focused = doc?.activeElement === button;
  const messageId = button.closest?.("[data-message-id]")?.dataset.messageId;
  let status;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  // Asking again is a fresh request: the keyboard may take it next time unless the GC declines it again.
  if (button.dataset) delete button.dataset.gcDeclined;
  {
    const message = globalThis.game?.messages?.get?.(messageId),
      step = declineKey(button);
    if (step && message?.isOwner && message.flags?.spycraft2?.gcDeclinedSteps?.[step])
      await message
        .update?.(Object.fromEntries([deletionEntry(`flags.spycraft2.gcDeclinedSteps.${step}`)]))
        ?.catch?.(() => null);
  }
  if (doc) {
    button.nextElementSibling?.matches(".sc2-action-feedback") && button.nextElementSibling.remove();
    status = doc.createElement("p");
    status.className = "spycraft2 sc2-action-feedback";
    status.setAttribute("role", "status");
    status.textContent = loc`Working…`;
    button.after(status);
  }
  // While a player's step waits on the GC's client, say so rather than "Working…".
  // The GC's answers: done only when every request this press sent came back done. A declined or lost request can
  // be caught by the step and not reach here as an error, so it is tracked on its own.
  let sentToGC = false,
    gcRefused = false,
    gcFailed = false,
    finished = false;
  let shared = false;
  let identified = false;
  // A step that posts a card of its own: the keyboard goes on there.
  let followId = null;
  // An optional GC step whose dialog was closed with nothing chosen (an unpaid threat): the card's Roll damage is next.
  let passedOver = false;
  const requests = new Set();
  const alone = () => {
    if (inFlight > 1) shared = true;
    return !shared;
  };
  const relayed = (action, request) => {
    if (request?.id) {
      if (!messageId || request.messageId !== messageId || activeCards.get(messageId) !== 1) return;
      requests.add(request.id);
      identified = true;
    } else if (!alone()) return;
    sentToGC = true;
    if (status?.isConnected) {
      status.textContent = loc`Waiting for the GC…`;
      // The pressed button is spent while the GC answers: a keyboard user waits on this line, not on the page.
      const active = doc?.activeElement;
      if (focused && (!active || active === doc.body || active === button)) {
        status.tabIndex = -1;
        status.focus?.({ preventScroll: true });
      }
    }
  };
  let gcReason = "";
  const answered = (action, ok, reason = "", request) => {
    if (request?.id ? !requests.has(request.id) : !alone()) return;
    if (ok) return;
    gcFailed = true;
    gcRefused ||= !request?.id || request.state === "declined";
    gcReason ||= reason;
  };
  const relayHook = status && globalThis.Hooks?.on ? Hooks.on("spycraft2.relaySent", relayed) : null;
  const answerHook = status && globalThis.Hooks?.on ? Hooks.on("spycraft2.relayAnswered", answered) : null;
  // The card can be redrawn while the step runs, taking the status line with it (a pop-out copy, say): a result that
  // is not done is then given as a notice, so it is never lost.
  // A status line nobody can see (the chat sidebar collapsed, the card scrolled away) counts as lost too.
  const seen = () => {
    if (!status?.isConnected || !status.getClientRects?.().length) return false;
    const box = status.getBoundingClientRect?.(),
      view = status.ownerDocument?.defaultView;
    if (!box || !view) return true;
    const within = (outer, inner) =>
      inner.bottom > outer.top && inner.top < outer.bottom && inner.right > outer.left && inner.left < outer.right;
    if (!within({ top: 0, left: 0, bottom: view.innerHeight, right: view.innerWidth }, box)) return false;
    // A scrolling box around it (the chat log) can hide it while it is still inside the window.
    for (let node = status.parentElement; node && node !== status.ownerDocument.body; node = node.parentElement) {
      const overflow = view.getComputedStyle?.(node)?.overflowY ?? "";
      if (/(auto|scroll|hidden|clip)/.test(overflow) && !within(node.getBoundingClientRect(), box)) return false;
    }
    return true;
  };
  const say = (text, { notice = false } = {}) => {
    const visible = seen();
    if (status?.isConnected) status.textContent = text;
    if (notice && !visible) globalThis.ui?.notifications?.warn?.(text);
  };
  const declined = (reason = "") => {
    button.dataset.gcDeclined = "true";
    button.classList.remove("sc2-primary-action");
    // Kept on the card as well, so a redraw or a reload still shows the step as declined and the keyboard and the
    // turn's warnings pass over it. A fresh press clears it again.
    // The reason is kept with it, so a redraw can still say why.
    const message = globalThis.game?.messages?.get?.(messageId),
      step = declineKey(button);
    if (message?.isOwner && step)
      message.setFlag?.("spycraft2", "gcDeclinedSteps", { [step]: reason || true })?.catch?.(() => null);
  };
  inFlight += 1;
  if (messageId) activeCards.set(messageId, (activeCards.get(messageId) ?? 0) + 1);
  try {
    const refusedBefore = refusalCount();
    const result = await run();
    if (result?.documentName === "ChatMessage" && result.id && result.id !== messageId) followId = result.id;
    // Three endings. A refusal is already on screen as a notice (see refuse()): the handler returned false, or a
    // nested step refused and its value was lost on the way up. null is a dialog the user closed, which needs no
    // status line. Anything else ran to the end.
    if (refusalCount() > refusedBefore) {
      // A request the GC answered with no is a refusal too: it stops being the card's next step the same way.
      if (gcRefused) declined(lastRefusalMessage());
      say(loc`Not done: ${lastRefusalMessage()}`);
    } else if (result === false && (sentToGC || gcFailed) && (!shared || identified)) {
      // Only an explicit decline passes over this step. A failed or expired query stays available to retry.
      if (gcRefused) declined(gcReason);
      say(
        gcReason
          ? loc`Not done: ${gcReason}`
          : loc`Not done: the GC did not carry out the request. Ask them, then try again.`,
        {
          notice: true
        }
      );
    } else if (result === false) say(loc`Not done.`, { notice: true });
    else if (result === null) {
      status?.remove();
      if (button.dataset?.gcOptional === "true") {
        passedOver = true;
        // The key passes over it as well, so a press of Alt+Enter and a press of Space agree on the next step.
        globalThis.Hooks?.callAll?.("spycraft2.gcStepLeft", button);
      }
    }
    // A step that says how it ended (a Defense sent or not sent) has its own words on the card.
    else if (typeof result?.cardStatus === "string" && result.cardStatus)
      say(result.cardStatus, { notice: result.cardStatusBad === true });
    // A step that posted a card of its own (Roll damage) continues there, not on this card.
    else if (result?.documentName === "ChatMessage" && result.id !== messageId)
      say(loc`Done. The next step is on the new card below.`);
    // A request the GC declined, or that could not reach the GC, is not done, even when the step went on without it.
    else if (shared && !identified) say(loc`Done.`);
    else if (gcFailed) {
      // The declined step stays on the card for a second try, but no longer as its next step: the keyboard passes
      // over it and it loses its primary look until the card is redrawn.
      if (gcRefused) declined(gcReason);
      say(
        gcReason
          ? loc`Not done: ${gcReason}`
          : loc`Not done: the GC did not carry out the request. Ask them, then try again.`,
        {
          notice: true
        }
      );
    } else if (sentToGC) {
      // The GC's client did it; the card redraws with the result. Until then the button stays spent, so a second
      // press does not send the GC the same request again.
      say(loc`Done by the GC.`);
      finished = true;
    } else say(loc`Done.`);
  } catch (error) {
    if (!status) throw error;
    status.setAttribute("role", "alert");
    if (isRefusal(error) && gcRefused) declined(plainErrorMessage(error));
    // A thrown refusal is a rule saying no; anything else is a fault in the code.
    say(
      isRefusal(error)
        ? loc`Not done: ${plainErrorMessage(error)}`
        : loc`Action failed: ${plainErrorMessage(error)}. Review the settings and try again.`,
      { notice: true }
    );
    if (!isRefusal(error)) console.error(error);
  } finally {
    inFlight -= 1;
    if (messageId) {
      const count = (activeCards.get(messageId) ?? 1) - 1;
      if (count) activeCards.set(messageId, count);
      else activeCards.delete(messageId);
    }
    if (relayHook !== null) Hooks.off("spycraft2.relaySent", relayHook);
    if (answerHook !== null) Hooks.off("spycraft2.relayAnswered", answerHook);
    button.disabled = finished;
    button.removeAttribute?.("aria-busy");
    // A dialog may deliberately have taken focus. Only recover focus that fell back to the page body.
    const copyOf = id => {
      // The copy in the chat log, not a hidden pop-up copy of the same card.
      const copies = [...doc.querySelectorAll("[data-message-id]")].filter(
        node => node.dataset.messageId === id && !node.closest(".deleting")
      );
      return (
        copies.find(node => node.closest("#chat-log, .chat-log")) ?? copies.find(node => !node.closest("[hidden]"))
      );
    };
    // A card's next step, or its result line when no step is marked as next: never an optional extra, which a
    // habitual second press would then spend.
    const nextOn = card =>
      card?.querySelector("button[data-roll-control].sc2-primary-action:not([disabled])") ??
      card?.querySelector(".sc2-result-guide .sc2-guide-title") ??
      // A card with neither still holds the focus itself, where Space is quiet.
      card ??
      null;
    const recover = () => {
      const active = doc?.activeElement;
      // Lost: on the page, or parked on a card's frame (where Space would still pause the game).
      const parked =
        (active?.matches?.("[data-message-id]") && active.dataset.messageId === messageId) ||
        // The waiting line held the focus while the GC answered: the card's next step takes it now.
        (!!status && active === status);
      const onOldCard = !!followId && active?.closest?.("[data-message-id]")?.dataset.messageId === messageId;
      // The closed dialog handed the focus back to the step it came from: it moves on to Roll damage instead.
      const rollDamage = passedOver
        ? copyOf(messageId)?.querySelector?.('button[data-roll-key="rollDamage"]:not([disabled])')
        : null;
      const leftStep =
        !!rollDamage &&
        (active === button ||
          (active?.dataset?.rollControl === button.dataset?.rollControl &&
            active?.closest?.("[data-message-id]")?.dataset.messageId === messageId));
      // Moved once only: a GC who goes back to the step afterwards keeps it.
      if (leftStep) passedOver = false;
      if (!focused || (active !== doc.body && !parked && !onOldCard && !leftStep)) return;
      const next = followId ? nextOn(copyOf(followId)) : (rollDamage ?? null);
      const destination =
        next ??
        (button.isConnected && !button.disabled && !button.closest("[hidden]") ? button : nextOn(copyOf(messageId)));
      if (destination && destination !== active) {
        if (destination.tagName !== "BUTTON") destination.tabIndex = -1;
        settleChatScroll(destination, { block: "nearest", inline: "nearest" });
        destination.focus({ preventScroll: true });
      }
    };
    recover();
    // The card is often redrawn a moment after its step ends, which drops the focus again: look once more then.
    // A press anywhere in between is the user's own choice of place, and ends the looking.
    if (focused && typeof setTimeout === "function") {
      let chosen = false;
      const choose = () => (chosen = true);
      doc.addEventListener?.("pointerdown", choose, { once: true, capture: true });
      // Scrolling the log by hand is a choice of place too: the keep-in-view looks below never pull it back.
      for (const type of ["wheel", "touchmove"])
        doc.addEventListener?.(type, choose, { once: true, capture: true, passive: true });
      const paging = event => ["PageUp", "PageDown"].includes(event.key) && (chosen = true);
      doc.addEventListener?.("keydown", paging, { capture: true });
      // The looking ends after six seconds: every listener it added goes with it, so they never pile up.
      setTimeout(() => {
        doc.removeEventListener?.("keydown", paging, { capture: true });
        for (const type of ["pointerdown", "wheel", "touchmove"])
          doc.removeEventListener?.(type, choose, { capture: true });
      }, 6000);
      // A card another client redraws (a player's spend the GC carries out) comes back later still.
      for (const wait of [150, 600, 1500]) setTimeout(() => chosen || recover(), wait);
      // The log follows a newer card to its end, which can carry the resting place out of sight: it is brought back
      // into view, so the focus ring is never off screen.
      const keepInView = () => {
        const resting = doc.activeElement,
          // The box that scrolls, not the full-height list inside it.
          log = resting?.closest?.(".chat-scroll") ?? resting?.closest?.("#chat-log, .chat-log");
        if (chosen || !log || !resting.getBoundingClientRect) return;
        const at = resting.getBoundingClientRect(),
          frame = log.getBoundingClientRect();
        if (at.top < frame.top || at.bottom > frame.bottom) resting.scrollIntoView?.({ block: "nearest" });
      };
      // A later card (an Undo note, the GC's receipt) can pull the log down again after the first look.
      for (const wait of [1000, 2500, 5000]) setTimeout(keepInView, wait);
      // A new card is drawn a little after it is made: it is looked for again when it appears.
      if (followId && globalThis.Hooks?.on) {
        const drawn = message => message?.id === followId && setTimeout(() => chosen || recover(), 0);
        const names = ["renderChatMessageHTML", "renderChatMessage"];
        const ids = names.map(name => Hooks.on(name, drawn));
        setTimeout(() => names.forEach((name, index) => Hooks.off(name, ids[index])), 3000);
      }
    }
  }
}

/** Finish on an attack with no hit or miss recorded: closed only once the player says so. */
export function confirmUnresolvedFinish() {
  return systemDialog.confirm({
    window: { title: loc`Finish without a hit or miss?` },
    content: `<p>${loc`No hit or miss is logged on this attack yet. Finishing closes the card, and its damage can no longer be rolled from it.`}</p>`,
    yes: { label: loc`Finish the card` },
    no: { label: loc`Keep it open` },
    rejectClose: false
  });
}

/** Ask before a damage card nobody has applied yet is closed: closing it ends its hand-off to the GC. */
export function confirmUnappliedFinish() {
  return systemDialog.confirm({
    window: { title: loc`Finish without applying?` },
    content: `<p>${loc`No damage from this card has been applied yet. Finishing closes the card, so the GC no longer sees it waiting.`}</p>`,
    yes: { label: loc`Finish the card` },
    no: { label: loc`Keep it open` },
    rejectClose: false
  });
}

/** Ask before a hit is closed with its damage unrolled or its critical undecided: Finish gives both up. */
export function confirmOpenHitFinish(hitsLeft = 0) {
  // Several hits still to roll are named, so the player knows how many damage rolls Finish gives up.
  const what =
    hitsLeft > 1
      ? loc`${hitsLeft} hits still have no damage rolled. Finishing closes the card and gives those rolls up.`
      : loc`This hit still has a step open: its damage is not rolled, or its critical is not decided. Finishing closes the card and gives that step up.`;
  return systemDialog.confirm({
    window: { title: hitsLeft > 1 ? loc`Finish these hits?` : loc`Finish this hit?` },
    content: `<p>${what}</p>`,
    yes: { label: loc`Finish the card` },
    no: { label: loc`Keep it open` },
    rejectClose: false
  });
}
