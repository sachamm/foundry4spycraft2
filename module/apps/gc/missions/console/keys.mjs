/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Keyboard rules the console's views share (plan v17 section 9), wired once by the shell on its root element.
 *
 * **Lists** (missions, story scenes): one Tab stop.
 *
 *   <div role="grid" aria-label="Missions" data-grid="missions" data-reorder="reorderMission">
 *     <div role="row" data-key="pm" data-name="Paper Moon">
 *       <div role="gridcell"><button type="button" data-action="openMission" data-key="pm">Paper Moon</button></div>
 *       <div role="gridcell"><button type="button" data-row-menu data-action="missionMenu" data-key="pm">…</button></div>
 *     </div>
 *   </div>
 *
 * Up and Down move between rows, Home and End to the first and last, Left and Right between a row's controls (Right
 * reaches the menu cell), Enter presses the focused control (the first one opens the row), Shift+F10 presses the
 * row's `[data-row-menu]`, a letter jumps to the next row whose `data-name` starts with it. With `data-reorder`,
 * Alt+Up and Alt+Down run that registered action as `(event, row, app, { key, delta, to })`; the move is announced,
 * unless the action threw or returned false. An action may return `{ to, of }` (`to` from 0) to say where the row
 * landed when that is not its place among the grid's rows.
 *
 * **State choices** (At stake rows): one Tab stop per row.
 *
 *   <div role="radiogroup" aria-label="Alarm grid" data-key="sec1" data-choice="setRowState">
 *     <button type="button" role="radio" aria-checked="true" data-value="counted">Counted</button>
 *     <button type="button" role="radio" aria-checked="false" data-value="overcome">Overcome</button>
 *   </div>
 *
 * Left and Right (and a click) move and select at once; the choice is announced ("Alarm grid: Overcome") and
 * written by the registered `data-choice` action, `(event, group, app, { key, value })`, after a 400 ms pause or
 * when the focus leaves the row. The shell saves a waiting choice before any other action.
 */
import { loc } from "../../../../i18n.mjs";
import { refuse } from "../../../../error-notices.mjs";
import { consoleAction } from "./registry.mjs";
import { deferWrite, flushWrites } from "./writes.mjs";

const CONTROLS = "button, input, select, textarea, a[href]";
const usable = control =>
  !control.disabled &&
  control.type !== "hidden" &&
  control.getAttribute("aria-disabled") !== "true" &&
  !control.closest("[hidden], [data-find-hidden]");
const everyRow = grid =>
  [...grid.querySelectorAll('[role="row"]')].filter(row => row.closest('[role="grid"]') === grid);
const controlsOf = row => [...row.querySelectorAll(CONTROLS)].filter(usable);
/** The rows the keyboard can reach: shown (Find may hide some) and with a control to land on. */
const rowsOf = grid => everyRow(grid).filter(row => controlsOf(row).length > 0);
const gridId = grid => grid.dataset.grid ?? grid.getAttribute("aria-label") ?? "";

/** Where a reorder lands: the new index, or null when the row is already first or last. */
export function reorderTarget(index, delta, total) {
  const to = index + Math.sign(delta);
  return to < 0 || to >= total ? null : to;
}

/** The next row, after `from`, whose name starts with the letter typed; wraps round; -1 when none does. */
export function letterJump(names, from, letter) {
  const wanted = String(letter).toLocaleLowerCase();
  for (let step = 1; step <= names.length; step++) {
    const at = (from + step) % names.length;
    if (
      String(names[at] ?? "")
        .trim()
        .toLocaleLowerCase()
        .startsWith(wanted)
    )
      return at;
  }
  return -1;
}

/** State choices shown but not yet saved, by write key: a redraw in between must not show the old one again. */
const unsaved = new Map();
const writeKeyOf = group => `choice:${gridId(group)}:${group.dataset.key}`;

/**
 * After a draw: each list is one Tab stop (the row the GC was on, else the first), and each state choice's stop is
 * its chosen option. `current` remembers each list's row by `data-grid`.
 */
export function roveTabStops(root, current = {}) {
  for (const grid of root.querySelectorAll('[role="grid"]')) {
    const rows = rowsOf(grid),
      wanted = current[gridId(grid)],
      kept = (wanted === undefined ? null : rows.find(row => row.dataset.key === wanted)) ?? rows[0];
    // Every row's controls, a hidden row's too: only the kept row's first usable control is a Tab stop.
    const stop = kept ? controlsOf(kept)[0] : null;
    for (const row of everyRow(grid))
      for (const control of row.querySelectorAll(CONTROLS)) control.tabIndex = control === stop ? 0 : -1;
  }
  for (const group of root.querySelectorAll('[role="radiogroup"]')) {
    const options = [...group.querySelectorAll('[role="radio"]')],
      open = options.filter(usable),
      waiting = unsaved.get(writeKeyOf(group));
    if (waiting && options.some(option => option.dataset.value === waiting.value))
      for (const option of options) option.setAttribute("aria-checked", String(option.dataset.value === waiting.value));
    const chosen = open.find(option => option.getAttribute("aria-checked") === "true") ?? open[0];
    for (const option of options) option.tabIndex = option === chosen ? 0 : -1;
  }
}

/** Make `control` its list's one Tab stop: only the controls of the grid's own rows are touched. */
const setStop = (grid, control) => {
  for (const row of everyRow(grid)) for (const other of row.querySelectorAll(CONTROLS)) other.tabIndex = -1;
  control.tabIndex = 0;
};
const moveStop = (grid, control) => {
  setStop(grid, control);
  control.focus();
  control.scrollIntoView?.({ block: "nearest" });
};

function gridKey(event, app, current) {
  const grid = event.target.closest?.('[role="grid"]'),
    row = event.target.closest?.('[role="row"]');
  if (!grid || !row || event.ctrlKey || event.metaKey) return false;
  const rows = rowsOf(grid),
    at = rows.indexOf(row),
    controls = controlsOf(row),
    cell = Math.max(0, controls.indexOf(event.target.closest(CONTROLS)));
  const go = (to, column = 0) => {
    const next = rows[to],
      control = next && (controlsOf(next)[column] ?? controlsOf(next)[0]);
    if (!control) return true;
    current[gridId(grid)] = next.dataset.key;
    moveStop(grid, control);
    return true;
  };
  if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
    const handler = consoleAction(grid.dataset.reorder),
      delta = event.key === "ArrowUp" ? -1 : 1,
      // A reorder is by the row's place among all the grid's rows, shown or not.
      all = everyRow(grid),
      to = reorderTarget(all.indexOf(row), delta, all.length),
      name = row.dataset.name ?? row.textContent.trim();
    if (!handler) return false;
    if (to === null) app.announce(delta < 0 ? loc`${name} is already first.` : loc`${name} is already last.`);
    else {
      app
        .runAction(
          (e, target) => {
            // Set here, so a press dropped while another action runs does not move that action's focus.
            current[gridId(grid)] = row.dataset.key;
            const within = grid.dataset.grid ? `[data-grid="${CSS.escape(grid.dataset.grid)}"] ` : "";
            app.focusAfter(
              `${within}[role="row"][data-key="${CSS.escape(row.dataset.key)}"] :is(${CONTROLS}):not(:disabled)`
            );
            return handler.call(app, e, target, app, { key: row.dataset.key, delta, to });
          },
          event,
          row
        )
        .then(done => {
          // Nothing moved (refused, or the handler returned false): nothing is said. A handler whose list is not
          // the grid's rows (a fixed first row, say) returns its own `{ to, of }`.
          if (done === false) return;
          const place = Number.isInteger(done?.to) ? done.to : to,
            of = Number.isInteger(done?.of) ? done.of : all.length;
          app.announce(loc`${name} moved to ${place + 1} of ${of}.`);
        });
    }
    return true;
  }
  if (event.altKey) return false;
  // A field keeps the keys it edits with: the caret's in a text field, the option's in a select or a number.
  const field = event.target.closest("input, select, textarea"),
    text = field?.matches("textarea, input:not([type]), input:is([type=text], [type=search], [type=number])"),
    steps = field?.matches("select, textarea, input[type=number]");
  // Esc leaves the field for the control beside it, where the arrows move by cell and by row again.
  if ((text || steps) && event.key === "Escape") {
    const beside = controls[cell + 1] ?? controls[cell - 1];
    if (!beside) return false;
    moveStop(grid, beside);
    return true;
  }
  if (text && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return false;
  if (steps && ["ArrowUp", "ArrowDown"].includes(event.key)) return false;
  if (event.key === "ArrowDown") return go(Math.min(at + 1, rows.length - 1), cell);
  if (event.key === "ArrowUp") return go(Math.max(at - 1, 0), cell);
  if (event.key === "Home") return go(0);
  if (event.key === "End") return go(rows.length - 1);
  if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    const next = controls[cell + (event.key === "ArrowRight" ? 1 : -1)];
    if (next) moveStop(grid, next);
    return true;
  }
  if ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") {
    const menu = row.querySelector("[data-row-menu]");
    if (!menu || !usable(menu)) return false;
    menu.click();
    return true;
  }
  // A letter jumps to the next row by name; not while typing in a field of the row.
  if (event.key.length === 1 && /\p{L}|\p{N}/u.test(event.key) && !event.target.matches("input, select, textarea")) {
    const to = letterJump(
      rows.map(entry => entry.dataset.name ?? entry.textContent),
      at,
      event.key
    );
    return to < 0 ? false : go(to);
  }
  return false;
}

/** Select an option of a state choice: shown and announced at once, written after a pause. */
function choose(group, option, app) {
  // An option that is switched off is neither chosen nor saved.
  // Nor is a choice taken while an action runs: its save would write the mission under that action.
  if (!option || !usable(option) || app.busy) return;
  if (option.getAttribute("aria-checked") === "true") return option.focus();
  for (const other of group.querySelectorAll('[role="radio"]')) {
    other.setAttribute("aria-checked", String(other === option));
    other.tabIndex = other === option ? 0 : -1;
  }
  option.focus();
  app.announce(loc`${group.getAttribute("aria-label") ?? ""}: ${option.textContent.trim()}`);
  const handler = consoleAction(group.dataset.choice),
    key = group.dataset.key,
    value = option.dataset.value;
  if (!handler) return;
  const scope = `[role="radiogroup"][data-key="${CSS.escape(key)}"]`;
  app.focusAfter(`${scope} [role="radio"][data-value="${CSS.escape(value)}"]`, { onlyFrom: scope });
  const writeKey = writeKeyOf(group),
    mine = { value };
  unsaved.set(writeKey, mine);
  deferWrite(
    writeKey,
    async () => {
      // A choice that could not be saved: the redraw shows the row as it really is, and whoever waits on the save
      // (an action, a change of view) is stopped and says why.
      try {
        // A handler that answers `false` did not save: whoever waits on this save is stopped like on a failure.
        if ((await handler.call(app, null, group, app, { key, value })) === false)
          throw new RangeError(loc`That choice was not saved.`);
      } finally {
        // Saved or refused, the row now shows what is stored, unless a newer choice is waiting its turn.
        if (unsaved.get(writeKey) === mine) unsaved.delete(writeKey);
        // The keyboard goes to whichever option the redraw shows as chosen: the stored one if this was refused.
        app.focusAfter(`${scope} [role="radio"][aria-checked="true"]`, { onlyFrom: scope });
        // Awaited, so whoever flushed this save does not start its own redraw over this one.
        await Promise.resolve(app.render()).catch(error =>
          console.error("spycraft2 | the console could not be redrawn", error)
        );
      }
    },
    undefined,
    error => refuse(error.message)
  );
}

function choiceKey(event, app) {
  const group = event.target.closest?.('[role="radiogroup"]');
  if (!group || event.altKey || event.ctrlKey || event.metaKey) return false;
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (!step) return false;
  const options = [...group.querySelectorAll('[role="radio"]')].filter(usable),
    at = options.indexOf(event.target.closest('[role="radio"]'));
  choose(group, options[(at + step + options.length) % options.length], app);
  return true;
}

/** Wire the shared keys on the console's root, once. `current` is the shell's memory of each list's row. */
export function wireConsoleKeys(root, app, current = {}) {
  if (root.dataset.sc2ConsoleKeys) return;
  root.dataset.sc2ConsoleKeys = "true";
  root.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing) return;
    if (choiceKey(event, app) || gridKey(event, app, current)) {
      event.preventDefault();
      event.stopPropagation();
    }
  });
  // A click on an option selects it; it is not one of the shell's actions.
  root.addEventListener("click", event => {
    const option = event.target.closest?.('[role="radiogroup"] [role="radio"]');
    if (option && !option.disabled) choose(option.closest('[role="radiogroup"]'), option, app);
  });
  // The row a click or Tab lands in becomes its list's Tab stop.
  root.addEventListener("focusin", event => {
    const row = event.target.closest?.('[role="grid"] [role="row"]');
    if (!row) return;
    const grid = row.closest('[role="grid"]'),
      control = event.target.closest(CONTROLS);
    current[gridId(grid)] = row.dataset.key;
    // A click moves the stop too, redraw or not: Shift+Tab then leaves the list instead of going to the old row.
    if (control && row.contains(control) && usable(control)) setStop(grid, control);
  });
  // Leaving a state choice's row saves it without waiting out the pause.
  root.addEventListener("focusout", event => {
    const group = event.target.closest?.('[role="radiogroup"]');
    if (!group || group.contains(event.relatedTarget)) return;
    // Onto a console button: its action saves first and does not run if the save fails; else the pause saves.
    // Onto another row's choice or a fold: saving now would redraw under the click and lose it; the pause saves.
    if (event.relatedTarget?.closest?.('[data-action], [role="radio"], summary') && root.contains(event.relatedTarget))
      return;
    flushWrites(writeKeyOf(group)).catch(error => refuse(error.message));
  });
}
