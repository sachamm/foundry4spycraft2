/**
 * After Add NPC, the GC clicks the spot on the map where the tokens go (XG1-05). Escape keeps the old behaviour:
 * the tokens go around the centre of the view. Right-drag still pans, so the GC can move the view before clicking.
 */

/** What a pick resolves to when a newer pick or a scene change replaced it: nothing is placed. */
export const PICK_CANCELLED = Symbol("pick cancelled");

let activePick = null;

/**
 * Wait for one left click on the board, or Escape. Only one pick listens at a time: starting another cancels the
 * one before it, so a single click never places two NPCs.
 * @param {{board: EventTarget, root: EventTarget, toCanvas: (client: {x:number,y:number}) => {x:number,y:number}}} parts
 *   `root` sees events before the board does (the document), so a click that places is not also taken by the map.
 * @returns {Promise<{x:number,y:number}|null|symbol>} The clicked point in scene pixels, null after Escape, or
 *   PICK_CANCELLED once replaced.
 */
export function pickPoint({ board, root, toCanvas }) {
  activePick?.(PICK_CANCELLED);
  return new Promise(resolve => {
    const finish = value => {
      root.removeEventListener("pointerdown", onPointer, true);
      root.removeEventListener("keydown", onKey, true);
      if (activePick === finish) activePick = null;
      resolve(value);
    };
    activePick = finish;
    const onPointer = event => {
      if (event.target !== board || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      finish(toCanvas({ x: event.clientX, y: event.clientY }));
    };
    const onKey = event => {
      // An Escape typed in a field (chat, a search) is that field's own; only one meant for the map places.
      const target = event.composedPath?.()[0] ?? event.target;
      if (event.key !== "Escape" || target?.isContentEditable || target?.closest?.("input, textarea, select")) return;
      event.preventDefault();
      event.stopPropagation();
      finish(null);
    };
    root.addEventListener("pointerdown", onPointer, true);
    root.addEventListener("keydown", onKey, true);
  });
}

/** Cancel a pick still waiting, e.g. when the scene it was for is torn down. */
export function cancelPick() {
  activePick?.(PICK_CANCELLED);
}

/**
 * Ask the GC for a spot on the current scene; null after Escape or when no map is drawn, PICK_CANCELLED when a newer
 * pick or a scene change replaced it.
 */
export async function pickScenePoint(prompt) {
  const board = canvas?.app?.canvas ?? canvas?.app?.view ?? document.getElementById("board");
  if (!board || !canvas?.ready) return null;
  const toCanvas = client =>
    canvas.canvasCoordinatesFromClient?.(client) ?? canvas.stage.worldTransform.applyInverse(client);
  const note = ui.notifications.info(prompt, { permanent: true });
  // A scene change while waiting ends the pick: the click was meant for the old scene.
  const hook = Hooks.once("canvasTearDown", cancelPick);
  try {
    return await pickPoint({ board, root: document, toCanvas });
  } finally {
    Hooks.off("canvasTearDown", hook);
    if (note) ui.notifications.remove?.(note);
  }
}
