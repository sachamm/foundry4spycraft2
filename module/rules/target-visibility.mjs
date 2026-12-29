import { loc } from "../i18n.mjs";
import { characterName } from "./token-numbers.mjs";

const values = c => (typeof c?.values === "function" ? [...c.values()] : Array.isArray(c) ? c : []);

function viewedOrActiveScene() {
  return (
    globalThis.canvas?.scene ??
    globalThis.game?.scenes?.viewed ??
    globalThis.game?.scenes?.get?.(globalThis.game?.user?.viewedScene) ??
    globalThis.game?.scenes?.active ??
    null
  );
}

/** Find token documents/objects associated with `actor` on the relevant scene. */
function findTargetTokens(actor, { tokenUuid = "" } = {}) {
  const found = [];
  if (tokenUuid) {
    try {
      const tok = globalThis.fromUuidSync?.(tokenUuid);
      if (tok) found.push(tok.document ?? tok);
    } catch {
      /* ignore invalid uuid */
    }
  }
  if (!found.length && actor?.token) {
    found.push(actor.token);
  }
  if (!found.length && actor) {
    const scene = viewedOrActiveScene();
    for (const token of values(scene?.tokens)) {
      if (token?.actor?.uuid === actor.uuid || (actor.id && !actor.isToken && token?.actorId === actor.id)) {
        found.push(token);
      }
    }
  }
  if (!found.length && typeof actor?.getActiveTokens === "function") {
    for (const token of actor.getActiveTokens() ?? []) {
      if (token) found.push(token);
    }
  }
  return found;
}

/** Whether `actor` is represented only by hidden combatant(s) in active combat on the current scene. */
export function isHiddenCombatant(actor) {
  if (!actor?.uuid) return false;
  const sceneId = viewedOrActiveScene()?.id ?? null;
  const activeCombat = globalThis.game?.combat ?? null;
  const combats = [activeCombat, ...values(globalThis.game?.combats)].filter(
    (combat, idx, arr) => combat && arr.indexOf(combat) === idx && (combat === activeCombat || combat.started === true)
  );
  let sawAny = false;
  let sawVisible = false;
  for (const combat of combats) {
    if (sceneId && combat.scene?.id && combat.scene.id !== sceneId) continue;
    for (const combatant of values(combat.combatants ?? combat.turns)) {
      if (combatant?.actor?.uuid !== actor.uuid) continue;
      sawAny = true;
      if (combatant.hidden !== true) sawVisible = true;
    }
  }
  return sawAny && !sawVisible;
}

function isOwnerFor(actor, user) {
  if (!actor) return false;
  if (user && user !== globalThis.game?.user && typeof actor.testUserPermission === "function") {
    return actor.testUserPermission(user, "OWNER") === true;
  }
  return actor.isOwner === true || (!!user && actor.testUserPermission?.(user, "OWNER") === true);
}

/**
 * Whether `user` can currently see `actor` (so cards rendered for `user` may show `actor`'s name).
 * - The GC and owners always see the target.
 * - Hidden tokens, hidden combatants, and tokens out of sight under token vision are hidden from non-GC players.
 * - Before `canvas.ready` on a token-vision scene, non-GC players do not see token names until vision resolves.
 */
export function canUserSeeTarget(actor, { user = globalThis.game?.user, tokenUuid = "" } = {}) {
  if (!actor) return false;
  if (user?.isGM === true) return true;
  if (isOwnerFor(actor, user)) return true;
  if (isHiddenCombatant(actor)) return false;
  const tokens = findTargetTokens(actor, { tokenUuid });
  if (tokens.length) {
    const canvasRef = globalThis.canvas;
    for (const tok of tokens) {
      const doc = tok.document ?? tok;
      const obj = tok.document ? tok : tok.object;
      if (doc.hidden === true) continue;
      const scene = doc.parent ?? viewedOrActiveScene();
      const onViewedScene = !scene || !canvasRef?.scene || scene === canvasRef.scene || scene.id === canvasRef.scene.id;
      const visionLimited = onViewedScene
        ? (canvasRef?.visibility?.tokenVision ?? scene?.tokenVision) === true
        : scene?.tokenVision === true;
      if (visionLimited) {
        if (canvasRef?.ready === false) continue;
        if (obj?.visible === true) return true;
      } else {
        if (obj && obj.visible === false) continue;
        return true;
      }
    }
    return false;
  }
  if (actor.visible === false) return false;
  return true;
}

/**
 * Whether `actor`'s name may be stored in a shared ChatMessage document (flavor, flags, reports).
 * Returns true only when every non-GC player could see the target; otherwise callers must store neutral
 * wording and let each client that can see the target resolve the name locally.
 */
export function targetNameVisibleToAllPlayers(actor, { tokenUuid = "" } = {}) {
  if (!actor) return false;
  if (isHiddenCombatant(actor)) return false;
  const tokens = findTargetTokens(actor, { tokenUuid });
  if (tokens.length) {
    const canvasRef = globalThis.canvas;
    const players = values(globalThis.game?.users).filter(u => u && !u.isGM);
    for (const tok of tokens) {
      const doc = tok.document ?? tok;
      if (doc.hidden === true) continue;
      const scene = doc.parent ?? viewedOrActiveScene();
      const onViewedScene = !scene || !canvasRef?.scene || scene === canvasRef.scene || scene.id === canvasRef.scene.id;
      const visionLimited = onViewedScene
        ? (canvasRef?.visibility?.tokenVision ?? scene?.tokenVision) === true
        : scene?.tokenVision === true;
      if (!visionLimited) return true;
      if (players.length > 0 && players.every(u => actor.testUserPermission?.(u, "OWNER") === true)) return true;
    }
    return false;
  }
  if (actor.token?.hidden === true) return false;
  if (actor.visible === false) return false;
  return true;
}

const escapeHtml = v => String(v).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const escapeRegex = v => String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replace a target's known name variants in `text` with a neutral phrase, respecting word boundaries. */
export function maskTargetName(text, target, { replacement = loc`the target`, html = false } = {}) {
  let out = String(text ?? "");
  if (!out || !target) return out;
  const names = [
    ...new Set([characterName(target), target.token?.name, target.name, target.system?.codename].filter(Boolean))
  ].sort((a, b) => b.length - a.length);
  for (const name of names) {
    const needle = html ? escapeHtml(name) : name;
    if (!needle) continue;
    const prefix = /^\w/.test(needle) ? "\\b" : "";
    const suffix = /\w$/.test(needle) ? "\\b" : "";
    out = out.replace(new RegExp(`${prefix}${escapeRegex(needle)}${suffix}`, "g"), () => replacement);
  }
  return out;
}

/** Restore a neutral placeholder in stored text with `targetName` for a viewer who can see the target. */
export function unmaskTargetName(text, targetName, { placeholder = loc`the target` } = {}) {
  const out = String(text ?? "");
  if (!out || !targetName || !placeholder) return out;
  return out.split(placeholder).join(targetName);
}
