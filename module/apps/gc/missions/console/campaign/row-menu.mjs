/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * A row's popup menu for the new GC Console (docs/design/gc-console.md 6.1, 9): opens under its button and resolves
 * with the id of the entry chosen, or null when closed (Esc, a press outside, Tab away). The console redraws when an
 * action settles, so an action that opens a menu awaits it and then does what was chosen.
 *
 *   const choice = await openRowMenu(target, [{ id: "open", label: "Open in Prep" }, { id: "delete", label: "Delete…", danger: true }]);
 *
 * Keys: Up and Down move, Home and End jump, a letter goes to the next entry starting with it, Enter or Space
 * choose. The focus returns to the button, unless the menu closed because of a press elsewhere.
 */

/** Where the menu's top-left corner goes so that it stays inside the host: under the button, right edges aligned. */
export function menuPlace(anchor, host, size) {
  const left = Math.max(host.left + 4, Math.min(anchor.right - size.width, host.right - size.width - 4)),
    below = anchor.bottom + 2,
    top = below + size.height > host.bottom - 4 ? Math.max(host.top + 4, anchor.top - size.height - 2) : below;
  return { left: left - host.left, top: top - host.top };
}

let closeOpenMenu = null;
const closedBy = { anchor: null, at: 0 };

/**
 * @param {HTMLElement} anchor  the button the menu belongs to
 * @param {{id: string, label: string, hint?: string, danger?: boolean}[]} items
 * @param {{label?: string}} [options]  `label`: the menu's accessible name
 * @returns {Promise<string|null>}
 */
export function openRowMenu(anchor, items, { label = "" } = {}) {
  const document = anchor?.ownerDocument,
    host = anchor?.closest?.(".gc-shell") ?? document?.body;
  if (!document || !host || !items?.length) return Promise.resolve(null);
  // One menu at a time: the one that was open ends properly (its promise, its listener, its button's state).
  closeOpenMenu?.(null);
  // Pressing a menu's own button while it is open closes it; the click that follows must not open it again.
  if (closedBy.anchor === anchor && Date.now() - closedBy.at < 500) {
    closedBy.anchor = null;
    return Promise.resolve(null);
  }
  const menu = document.createElement("div");
  menu.className = "gc-row-menu-list";
  menu.setAttribute("role", "menu");
  if (label) menu.setAttribute("aria-label", label);
  for (const item of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "menuitem");
    button.tabIndex = -1;
    button.dataset.menuId = item.id;
    if (item.danger) button.classList.add("gc-danger");
    if (item.hint) button.dataset.tooltip = item.hint;
    button.textContent = item.label;
    menu.append(button);
  }
  if (getComputedStyle(host).position === "static") host.style.position = "relative";
  host.append(menu);
  const place = menuPlace(anchor.getBoundingClientRect(), host.getBoundingClientRect(), {
    width: menu.offsetWidth,
    height: menu.offsetHeight
  });
  menu.style.left = `${place.left + host.scrollLeft}px`;
  menu.style.top = `${place.top + host.scrollTop}px`;
  anchor.setAttribute("aria-expanded", "true");
  const entries = [...menu.querySelectorAll('[role="menuitem"]')];
  entries[0].focus({ preventScroll: true });

  return new Promise(resolve => {
    let closed = false;
    const close = (choice, { refocus = true } = {}) => {
      if (closed) return;
      closed = true;
      if (closeOpenMenu === close) closeOpenMenu = null;
      gone.disconnect();
      document.removeEventListener("pointerdown", outside, true);
      menu.remove();
      anchor.removeAttribute("aria-expanded");
      if (refocus && anchor.isConnected) anchor.focus({ preventScroll: true });
      resolve(choice);
    };
    const outside = event => {
      if (menu.contains(event.target)) return;
      const own = anchor.contains(event.target);
      if (own) Object.assign(closedBy, { anchor, at: Date.now() });
      // A press elsewhere (the canvas, another window) keeps the focus where it went.
      close(null, { refocus: own });
    };
    closeOpenMenu = close;
    // A redraw replaces the menu's host. The caller is waiting on this promise, so a menu that left the page answers
    // "nothing chosen" instead of keeping the console busy.
    const gone = new MutationObserver(() => {
      if (!menu.isConnected) close(null);
    });
    gone.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("pointerdown", outside, true);
    menu.addEventListener("click", event => {
      const entry = event.target.closest('[role="menuitem"]');
      if (!entry) return;
      event.stopPropagation();
      close(entry.dataset.menuId);
    });
    menu.addEventListener("keydown", event => {
      const at = entries.indexOf(document.activeElement),
        last = entries.length - 1;
      let to = null;
      if (event.key === "Escape" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        return close(null);
      }
      if (event.key === "ArrowDown") to = at >= last ? 0 : at + 1;
      else if (event.key === "ArrowUp") to = at <= 0 ? last : at - 1;
      else if (event.key === "Home") to = 0;
      else if (event.key === "End") to = last;
      else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && event.key !== " ") {
        const letter = event.key.toLocaleLowerCase(),
          order = [...entries.slice(at + 1), ...entries.slice(0, at + 1)],
          found = order.find(entry => entry.textContent.trim().toLocaleLowerCase().startsWith(letter));
        if (found) to = entries.indexOf(found);
      }
      if (to === null) return;
      event.preventDefault();
      event.stopPropagation();
      entries[to].focus({ preventScroll: true });
    });
  });
}
