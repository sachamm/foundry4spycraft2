/**
 * The keyboard is never left on the page body. When the control holding focus is redrawn away (a sheet, a card or the
 * GC Console drawn again after a press), or a dialog closes after its opener was redrawn, focus goes to the same
 * control in its new drawing, else to the nearest thing still there in the same window or chat card.
 */

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Enough about a control to find it again once it is drawn anew. */
export function describeControl(element) {
  if (!element?.closest) return null;
  const app = element.closest(".application, .app"),
    card = element.closest("[data-message-id]");
  return {
    appId: app?.id || "",
    messageId: card?.dataset?.messageId || "",
    action: element.dataset?.action || "",
    name: element.getAttribute?.("name") || "",
    label: (element.getAttribute?.("aria-label") || element.textContent || "").trim().slice(0, 80),
    tag: element.tagName || ""
  };
}

/** The window or chat card a description names, if it is still on the page. */
function containerOf(description, doc) {
  if (!description) return null;
  if (description.messageId) {
    const cards = [...(doc.querySelectorAll?.(`[data-message-id="${CSS.escape(description.messageId)}"]`) ?? [])];
    // The chat log's copy before a pop-out or notification copy.
    const card = cards.find(entry => entry.closest?.("#chat-log, .chat-log")) ?? cards[0];
    if (card) return card;
  }
  return description.appId ? doc.getElementById?.(description.appId) : null;
}

/** The same control in its new drawing, else the first usable control of its window or card, else that container. */
export function findControl(description, doc = globalThis.document) {
  const root = containerOf(description, doc);
  if (!root) return null;
  const all = [...(root.querySelectorAll?.(FOCUSABLE) ?? [])].filter(
    element => !element.closest?.("[hidden], .hidden") && element.offsetParent !== null
  );
  const same = (element, keys) => keys.every(key => describeControl(element)[key] === description[key]);
  const match =
    (description.action || description.name) &&
    (all.find(element => same(element, ["tag", "action", "name", "label"])) ??
      all.find(element => same(element, ["tag", "action", "name"])));
  if (match) return match;
  const labelled = description.label && all.find(element => same(element, ["tag", "label"]));
  if (labelled) return labelled;
  if (all[0]) return all[0];
  if (!root.hasAttribute?.("tabindex")) root.setAttribute?.("tabindex", "-1");
  return root;
}

const lost = doc => {
  const active = doc.activeElement;
  return !active || active === doc.body || active === doc.documentElement || active.isConnected === false;
};

/** Put focus back on the described control, or what stands in for it, if focus has been lost to the page body. */
export function recoverFocus(description, doc = globalThis.document) {
  if (!description || !lost(doc)) return null;
  const target = findControl(description, doc);
  target?.focus?.({ preventScroll: true });
  return target ?? null;
}

const inDialog = element => !!element?.closest?.("dialog, .application.dialog, .sc2-dialog");
const later = run => (globalThis.requestAnimationFrame ?? (step => setTimeout(step, 0)))(() => setTimeout(run, 0));

export function installFocusKeeper(doc = globalThis.document) {
  doc?.addEventListener?.(
    "focusout",
    event => {
      const element = event.target;
      // A move to another control is the user's own; only focus that falls to nothing is caught.
      if (event.relatedTarget || inDialog(element) || element === doc.body) return;
      const description = describeControl(element);
      if (!description?.appId && !description?.messageId) return;
      later(() => {
        if (element.isConnected) return;
        recoverFocus(description, doc);
      });
    },
    { capture: true, passive: true }
  );
}
