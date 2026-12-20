/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * What the views of the new GC Console register with its shell (workstream I, plan v17 section 5.2). Pure: no Foundry.
 *
 * `registerConsoleView(id, definition)`: one of the four views. `id` is one of `SHELL_VIEWS`. The definition:
 * - `template`  system path of the view's Handlebars template, drawn inside the shell's tab panel;
 * - `prepare(shell)`  the template's context (may be async). `shell` is the shell's own context: `view`, `state`,
 *   `record` (the mission in play, or null), `strip`, `primary` (`{ action, missionId }` or null: the view gives its
 *   button with that `data-action` the `gc-primary` class), `missionId` (the mission open in Prep), `narrow` (the
 *   300px sidebar tab) and `app`;
 * - `actions`  `{ name: (event, target, app) => … }` for the template's `data-action` buttons. The shell runs one at
 *   a time, flushes waiting writes first, shows a refusal as a notice and redraws afterwards. Names are shared by all
 *   views and panels, so each is registered once;
 * - `title`  the tab's name (text or function), when the shell's own does not fit;
 * - `find()`  search entries this view answers from any view: `[{ words, label, action?, missionId? }]`;
 * - `onRender(element, context, app)`  wiring after the view is drawn; `element` is the tab panel.
 *
 * `registerConsolePanel(id, definition)`: a block the shell draws above the view in every view while `when(shell)`
 * holds (the fight's turn bar and acting block). Same `template`, `prepare`, `actions` and `onRender`.
 *
 * `registerConsoleActions(owner, { name: handler })`: actions that belong to no view or panel (dialogs opened from
 * buttons in other views' templates).
 *
 * `registerConsoleFact(name, read)`: a fact the one filled button depends on that another workstream owns. Names
 * read by the shell: `guide` (`{ shown, nextStep }`), `anyStarted`, `standingUnpaid`, `missions`
 * (`[{ id, name, state, order }]`), `liveLine` (the line said to a screen reader when it changes; `console.mjs`).
 */

export const SHELL_VIEWS = ["campaign", "prep", "play", "wrapup"];

/** Returned by a non-blocking menu/dialog action when dismissed with no change, skipping a redundant redraw. */
export const NO_REDRAW = Symbol("sc2.noRedraw");

const views = new Map(),
  panels = new Map(),
  facts = new Map(),
  actions = new Map();
let loader = null;

/** Register an async callback that loads lazy console views/actions before the first render. */
export function setConsoleLoader(fn) {
  loader = typeof fn === "function" ? fn : null;
}

/** Ensure lazy console modules have loaded when a loader was registered. */
export async function ensureConsoleLoaded() {
  if (loader) await loader();
}

function checked(kind, id, definition) {
  if (typeof definition?.template !== "string" || !definition.template)
    throw new TypeError(`Console ${kind} "${id}" needs a template path.`);
  for (const key of ["prepare", "find", "onRender", "when"])
    if (definition[key] !== undefined && typeof definition[key] !== "function")
      throw new TypeError(`Console ${kind} "${id}": ${key} must be a function.`);
  return {
    ...definition,
    prepare: definition.prepare ?? (() => ({})),
    id,
    actions: { ...(definition.actions ?? {}) }
  };
}

/** Each action name belongs to one owner; registering an owner again replaces its own actions. */
/** The frame's own action names: a view's action of the same name would never be reached. */
export const SHELL_ACTIONS = ["shellView", "shellFind", "shellFindGo", "consoleWindow"];

function claimActions(owner, definition) {
  // Checked whole before anything changes, so a registration that fails leaves the owner's actions as they were.
  for (const [name, handler] of Object.entries(definition.actions)) {
    if (typeof handler !== "function") throw new TypeError(`Console action "${name}" must be a function.`);
    if (SHELL_ACTIONS.includes(name)) throw new RangeError(`Console action "${name}" is the frame's own.`);
    const known = actions.get(name);
    if (known && known.owner !== owner)
      throw new RangeError(`Console action "${name}" is already registered by ${known.owner}.`);
  }
  for (const [name, known] of actions) if (known.owner === owner) actions.delete(name);
  for (const [name, handler] of Object.entries(definition.actions)) actions.set(name, { owner, handler });
}

export function registerConsoleView(id, definition) {
  if (!SHELL_VIEWS.includes(id)) throw new RangeError(`The console has no view "${id}": ${SHELL_VIEWS.join(", ")}.`);
  const view = checked("view", id, definition);
  claimActions(`view:${id}`, view);
  views.set(id, view);
  return view;
}

export function registerConsolePanel(id, definition) {
  const panel = checked("panel", id, definition);
  claimActions(`panel:${id}`, panel);
  const kept = { ...panel, when: panel.when ?? (() => true) };
  panels.set(id, kept);
  return kept;
}

/**
 * Actions with no view or panel of their own (Start mission and Begin session open dialogs): the buttons that
 * carry these names sit in other views' templates. `owner` names the registering workstream's folder.
 */
export function registerConsoleActions(owner, handlers) {
  claimActions(`actions:${owner}`, { actions: { ...handlers } });
}

export function registerConsoleFact(name, read) {
  if (typeof read !== "function") throw new TypeError(`Console fact "${name}" must be a function.`);
  facts.set(name, read);
}

export const consoleView = id => views.get(id) ?? null;
export const consolePanels = () => [...panels.values()];
export const consoleAction = name => actions.get(name)?.handler ?? null;

/**
 * A registered fact's value, or the fallback when nobody registered it or reading it failed. Anything after the
 * fallback goes to the reader: the frame passes `{ missionId }`, the mission open in Prep in the console it draws.
 */
export function consoleFact(name, fallback = null, ...args) {
  try {
    return facts.has(name) ? (facts.get(name)(...args) ?? fallback) : fallback;
  } catch {
    return fallback;
  }
}

/** For tests: forget everything registered. */
export function resetConsoleRegistry() {
  for (const map of [views, panels, facts, actions]) map.clear();
}
