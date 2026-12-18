/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The new console's shortcuts (plan v17 section 9), GC only and rebindable under Configure Controls: Alt+Shift+N
 * presses Next story scene, and four keys, unbound by default, open the console on a view.
 */
import { locKey } from "../../../../i18n.mjs";
import { advanceClock } from "../../../game-clock.mjs";
import { consoleAction } from "./registry.mjs";

/** The console the GC is using: its own window when open, else the sidebar tab. */
const consoleInUse = () => (globalThis.ui?.gc?.popout?.rendered ? ui.gc.popout : (globalThis.ui?.gc ?? null));

/** Run a registered console action as its button would, wherever the keyboard is. False when there is none. */
export function pressConsoleAction(name) {
  const handler = consoleAction(name),
    app = consoleInUse();
  if (!handler || !app?.runAction || !globalThis.game?.user?.isGM) return false;
  const button = app.element?.querySelector?.(`[data-action="${CSS.escape(name)}"]`) ?? null;
  app.runAction(handler, { detail: 1 }, button);
  return true;
}

async function openView(view) {
  try {
    await globalThis.game?.spycraft2?.gc?.open?.();
    await consoleInUse()?.showView?.(view, { focus: `[role="tab"][data-view="${view}"]` });
  } catch (error) {
    console.error("spycraft2 | the console could not be opened", error);
  }
}

/** [id, name, hint, default keys, handler] */
const bindings = () => [
  [
    "nextStoryScene",
    locKey`Next story scene`,
    locKey`Goes on to the next story scene of the mission in play at once, as the Play view's button does.`,
    [{ key: "KeyN", modifiers: ["Alt", "Shift"] }],
    () => pressConsoleAction("nextStoryScene")
  ],
  [
    "consoleCampaign",
    locKey`GC Console: Campaign view`,
    locKey`Opens the GC Console on its Campaign view.`,
    [],
    () => (openView("campaign"), true)
  ],
  [
    "consolePrep",
    locKey`GC Console: Prep view`,
    locKey`Opens the GC Console on its Prep view.`,
    [],
    () => (openView("prep"), true)
  ],
  [
    "consolePlay",
    locKey`GC Console: Play view`,
    locKey`Opens the GC Console on its Play view.`,
    [],
    () => (openView("play"), true)
  ],
  [
    "consoleWrapup",
    locKey`GC Console: Wrap-up view`,
    locKey`Opens the GC Console on its Wrap-up view.`,
    [],
    () => (openView("wrapup"), true)
  ],
  [
    "gcRequestCheck",
    locKey`GC Console: Ask for a check`,
    locKey`Opens the Ask for a check dialog from anywhere.`,
    [{ key: "KeyK", modifiers: ["Alt"] }],
    () => pressConsoleAction("requestCheck")
  ],
  [
    "gcAdvanceRound",
    locKey`GC Console: Advance clock 1 round`,
    locKey`Advances the game clock by 1 combat round (6 seconds).`,
    [{ key: "KeyR", modifiers: ["Alt"] }],
    () => {
      if (!globalThis.game?.user?.isGM) return false;
      Promise.resolve(advanceClock(6)).catch(error => console.error("spycraft2 | advanceClock shortcut", error));
      return true;
    }
  ],
  [
    "gcCloseOpenRolls",
    locKey`GC Console: Close all open rolls`,
    locKey`Closes and clears all open rolls in the GC Console.`,
    [{ key: "KeyO", modifiers: ["Alt", "Shift"] }],
    () => pressConsoleAction("closeAllOpenRolls")
  ]
];

/** Called once in `init`. */
export function registerConsoleKeybindings() {
  const ids = [];
  for (const [id, name, hint, editable, onDown] of bindings()) {
    game.keybindings.register("spycraft2", id, { name, hint, editable, restricted: true, onDown });
    ids.push(id);
  }
  return ids;
}
