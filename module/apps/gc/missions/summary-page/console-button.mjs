/**
 * The Mission summary's one button: it opens the GC Console on the mission, in the view the button names. Kept on
 * its own, with no import, so the layout tests can load it in a page.
 */

/**
 * Open the GC Console on a mission and view, as Alt+G does. The new console registers its own opener; until it
 * has, today's console opens.
 */
export function openMissionConsole({ missionId, view }) {
  const gc = globalThis.game?.spycraft2?.gc;
  if (typeof gc?.missions?.openConsole === "function") return gc.missions.openConsole({ missionId, view });
  return gc?.open?.();
}

/** One click listener per root, so the button still works after the body is redrawn in place. */
export function bindConsoleButton(root) {
  if (!root || root.dataset.missionConsoleBound) return;
  root.dataset.missionConsoleBound = "true";
  root.addEventListener("click", event => {
    const button = event.target?.closest?.("button[data-mission-console]");
    if (!button || !root.contains(button)) return;
    event.preventDefault();
    const missionId = button.closest("[data-mission-summary]")?.dataset.missionSummary || root.dataset.missionSummary;
    openMissionConsole({ missionId, view: button.dataset.missionConsole });
  });
}
