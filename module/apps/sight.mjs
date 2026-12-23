/**
 * What this user can see of the scene on view. Target and opponent pickers offer a player only the characters whose
 * tokens they can see now, so a list never names someone behind a wall or hidden by the GC, and nothing is measured
 * to them. The GC sees everything. With no scene, or on a scene without token vision, only hidden tokens are held
 * back: there is nothing else to hide.
 */
const isGM = () => globalThis.game?.user?.isGM === true;
const viewedScene = () => (globalThis.canvas?.ready ? (globalThis.canvas.scene ?? null) : null);
const values = c => (typeof c?.values === "function" ? [...c.values()] : Array.isArray(c) ? c : []);

/** Whether token vision limits what this user sees: a player on a scene that uses it. */
export function sightLimited() {
  const scene = viewedScene();
  if (isGM() || !scene) return false;
  return (globalThis.canvas.visibility?.tokenVision ?? scene.tokenVision) === true;
}

/**
 * Whether this user can see a token now. Takes a token on the canvas or its document.
 * A token on another scene has nothing drawn to see or measure, so it is not held back here.
 */
export function tokenSeen(token) {
  if (isGM() || !token) return true;
  const doc = token.document ?? token,
    object = token.document ? token : token.object;
  if (doc.hidden === true) return false;
  if (!sightLimited()) return true;
  const scene = viewedScene();
  if (doc.parent && doc.parent !== scene && doc.parent.id !== scene.id) return true;
  return object?.visible === true;
}

/**
 * The characters with a token on the scene on view, by uuid: `onScene` has all of them, `unseen` those with no
 * token this user can see. A character with several tokens is seen when any one of them is.
 */
export function sceneSight() {
  const onScene = new Set(),
    seen = new Set();
  for (const token of values(viewedScene()?.tokens)) {
    const uuid = token.actor?.uuid;
    if (!uuid) continue;
    onScene.add(uuid);
    if (tokenSeen(token)) seen.add(uuid);
  }
  return { onScene, unseen: new Set([...onScene].filter(uuid => !seen.has(uuid))) };
}
