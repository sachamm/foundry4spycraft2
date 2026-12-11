/**
 * After Add NPC, the GC clicks the spot on the map where the tokens go (XG1-05). Escape keeps the old behaviour:
 * the tokens go around the centre of the view. Right-drag still pans, so the GC can move the view before clicking.
 */

/**
 * Wait for one left click on the board, or Escape.
 * @param {{board: EventTarget, root: EventTarget, toCanvas: (client: {x:number,y:number}) => {x:number,y:number}}} parts
 *   `root` sees events before the board does (the document), so a click that places is not also taken by the map.
 * @returns {Promise<{x:number,y:number}|null>} The clicked point in scene pixels, or null after Escape.
 */
export function pickPoint({ board, root, toCanvas }) {
  return new Promise(resolve => {
    const finish = value => {
      root.removeEventListener("pointerdown", onPointer, true);
      root.removeEventListener("keydown", onKey, true);
      resolve(value);
    };
    const onPointer = event => {
      if (event.target !== board || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      finish(toCanvas({ x: event.clientX, y: event.clientY }));
    };
    const onKey = event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      finish(null);
    };
    root.addEventListener("pointerdown", onPointer, true);
    root.addEventListener("keydown", onKey, true);
  });
}

/** Ask the GC for a spot on the current scene; null after Escape or when no map is drawn. */
export async function pickScenePoint(prompt) {
  const board = canvas?.app?.canvas ?? canvas?.app?.view ?? document.getElementById("board");
  if (!board || !canvas?.ready) return null;
  const toCanvas = client =>
    canvas.canvasCoordinatesFromClient?.(client) ?? canvas.stage.worldTransform.applyInverse(client);
  const note = ui.notifications.info(prompt, { permanent: true });
  try {
    return await pickPoint({ board, root: document, toCanvas });
  } finally {
    if (note) ui.notifications.remove?.(note);
  }
}
