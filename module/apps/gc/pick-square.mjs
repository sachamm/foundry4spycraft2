/**
 * After Add NPC or Place ×N, the GC clicks the spot on the map where the tokens go (W5.3). Hovering previews the
 * legal free-square formation; Escape cancels cleanly with zero side effects. Right-drag still pans, so the GC can
 * move the view before clicking.
 */
import { beginMapPick, guardPick } from "../map-picker.mjs";
import { themeColor } from "../token-movement.mjs";

/** What a pick resolves to when a newer pick or a scene change replaced it: nothing is placed. */
export const PICK_CANCELLED = Symbol("pick cancelled");

/** What a pick resolves to when the GC pressed Escape: cancelled cleanly with zero side effects. */
export const PICK_ESCAPED = Symbol("pick escaped");

let activePick = null;

/**
 * Wait for one left click on the board, or Escape. Only one pick listens at a time: starting another cancels the
 * one before it, so a single click never places two NPCs.
 * @param {{board: EventTarget, root: EventTarget, toCanvas: (client: {x:number,y:number}) => {x:number,y:number},
 *   onMove?: (point: {x:number,y:number}) => void, onEnd?: () => void}} parts
 *   `root` sees events before the board does (the document), so a click that places is not also taken by the map.
 * @returns {Promise<{x:number,y:number}|symbol>} The clicked point in scene pixels, PICK_ESCAPED after Escape, or
 *   PICK_CANCELLED once replaced.
 */
export function pickPoint({ board, root, toCanvas, onMove = null, onEnd = null }) {
  activePick?.(PICK_CANCELLED);
  return new Promise((resolve, reject) => {
    const finish = (value, error) => {
      root.removeEventListener("pointerdown", onPointer, true);
      if (onMove) root.removeEventListener("pointermove", onPointerMove, true);
      root.removeEventListener("keydown", onKey, true);
      if (activePick === finish) activePick = null;
      try {
        onEnd?.();
      } catch {
        // Preview cleanup never blocks resolution.
      }
      if (error) reject(error);
      else resolve(value);
    };
    activePick = finish;
    const fail = error => finish(null, error);
    const onPointer = guardPick(event => {
      if (event.target !== board || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      finish(toCanvas({ x: event.clientX, y: event.clientY }));
    }, fail);
    const onPointerMove = guardPick(event => {
      if (event.target !== board) return;
      onMove(toCanvas({ x: event.clientX, y: event.clientY }));
    }, fail);
    const onKey = event => {
      // An Escape typed in a field (chat, a search) is that field's own; only one meant for the map cancels.
      const target = event.composedPath?.()[0] ?? event.target;
      if (event.key !== "Escape" || target?.isContentEditable || target?.closest?.("input, textarea, select")) return;
      event.preventDefault();
      event.stopPropagation();
      finish(PICK_ESCAPED);
    };
    root.addEventListener("pointerdown", onPointer, true);
    if (onMove) root.addEventListener("pointermove", onPointerMove, true);
    root.addEventListener("keydown", onKey, true);
  });
}

/** Cancel a pick still waiting, e.g. when the scene it was for is torn down. */
export function cancelPick() {
  activePick?.(PICK_CANCELLED);
}

/**
 * Draw and dispose a lightweight PIXI ghost formation preview for legal free squares during placement.
 * Safe when PIXI or canvas layers are absent (e.g. headless tests or noCanvas).
 */
function createGhostPreview(preview, snap) {
  const Graphics = globalThis.PIXI?.Graphics;
  const host = canvas?.controls ?? canvas?.interface?.grid ?? canvas?.stage ?? null;
  if (typeof preview !== "function" || !Graphics || !host?.addChild) return { update: null, clear: () => {} };
  const graphics = new Graphics();
  graphics.eventMode = "none";
  host.addChild(graphics);
  let lastOrigin = null;
  let lastPoint = null;
  let cleared = false;
  let rafId = null;
  let pendingPoint = null;
  const draw = point => {
    if (cleared) return;
    lastPoint = point;
    const origin = snap(point);
    if (lastOrigin && origin.x === lastOrigin.x && origin.y === lastOrigin.y) return;
    const state = preview(point, origin);
    if (!state) return;
    lastOrigin = origin;
    graphics.clear();
    const w = (state.width ?? 1) * (state.gridSize ?? 100);
    const h = (state.height ?? 1) * (state.gridSize ?? 100);
    const goodColor = themeColor("--sc2-good", 0x1d7a6e);
    const warnColor = themeColor("--sc2-warn", 0xc87d1a);
    const dangerColor = themeColor("--sc2-danger", 0xb5342a);
    const color = state.complete ? goodColor : state.available > 0 ? warnColor : dangerColor;
    if (state.corners?.length) {
      graphics.lineStyle(2, color, 0.9);
      graphics.beginFill(color, 0.25);
      for (const corner of state.corners) graphics.drawRect(corner.x, corner.y, w, h);
      graphics.endFill();
    } else if (state.origin) {
      graphics.lineStyle(2, dangerColor, 0.9);
      graphics.beginFill(dangerColor, 0.18);
      graphics.drawRect(state.origin.x, state.origin.y, w, h);
      graphics.endFill();
    }
    if (!state.complete) {
      // Cross out each ghost when the requested group cannot be placed.
      graphics.lineStyle(3, color, 1);
      for (const { x, y } of state.corners?.length ? state.corners : [origin]) {
        graphics.moveTo(x, y);
        graphics.lineTo(x + w, y + h);
        graphics.moveTo(x + w, y);
        graphics.lineTo(x, y + h);
      }
    }
  };
  const update = point => {
    if (cleared) return;
    if (typeof globalThis.requestAnimationFrame !== "function") {
      draw(point);
      return;
    }
    pendingPoint = point;
    if (rafId !== null) return;
    rafId = globalThis.requestAnimationFrame(() => {
      rafId = null;
      const next = pendingPoint;
      pendingPoint = null;
      if (!next || cleared) return;
      try {
        draw(next);
      } catch (error) {
        cancelPick();
        throw error;
      }
    });
  };
  const invalidate = () => {
    lastOrigin = null;
    if (lastPoint && !pendingPoint) update(lastPoint);
  };
  const hooks = [
    "createToken",
    "updateToken",
    "deleteToken",
    "createWall",
    "updateWall",
    "deleteWall",
    "updateScene"
  ].map(name => [name, Hooks.on(name, invalidate)]);
  const clear = () => {
    if (cleared) return;
    cleared = true;
    pendingPoint = null;
    if (rafId !== null) {
      globalThis.cancelAnimationFrame?.(rafId);
      rafId = null;
    }
    for (const [name, id] of hooks) Hooks.off(name, id);
    try {
      graphics.parent?.removeChild?.(graphics);
      graphics.destroy?.();
    } catch {
      // Canvas may already be torn down.
    }
  };
  return { update, clear };
}

/**
 * Ask the GC for a spot on the current scene; PICK_ESCAPED after Escape, PICK_CANCELLED when no map is drawn or
 * when a newer pick or a scene change replaced it.
 */
export async function pickScenePoint(prompt, { preview = null, snap = point => point } = {}) {
  const board = canvas?.app?.canvas ?? canvas?.app?.view ?? document.getElementById("board");
  if (!board || !canvas?.ready) return PICK_CANCELLED;
  const toCanvas = client =>
    canvas.canvasCoordinatesFromClient?.(client) ?? canvas.stage.worldTransform.applyInverse(client);
  const ghost = createGhostPreview(preview, snap);
  const note = ui.notifications.info(prompt, { permanent: true });
  // A scene change while waiting ends the pick: the click was meant for the old scene.
  const hook = Hooks.once("canvasTearDown", cancelPick);
  const endPick = beginMapPick();
  try {
    return await pickPoint({ board, root: document, toCanvas, onMove: ghost.update, onEnd: ghost.clear });
  } finally {
    endPick();
    ghost.clear();
    Hooks.off("canvasTearDown", hook);
    if (note) ui.notifications.remove?.(note);
  }
}
