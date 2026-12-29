import { loc } from "../i18n.mjs";
import { characterName } from "./token-numbers.mjs";

const values = c => (typeof c?.values === "function" ? [...c.values()] : Array.isArray(c) ? c : []);

/** Distinct non-prose slot token used in stored templates for GC-hidden targets. */
export const TARGET_NAME_SLOT = "\uFFFC";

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

/**
 * Whether the GC has hidden `actor` (all of its tokens on the scene are GC-hidden, or it is a hidden
 * combatant in active combat). Out-of-sight tokens under token vision are NOT considered GC-hidden here.
 */
export function isTargetGCHidden(actor, { tokenUuid = "" } = {}) {
  if (!actor) return false;
  if (isHiddenCombatant(actor)) return true;
  const tokens = findTargetTokens(actor, { tokenUuid });
  if (tokens.length) {
    return tokens.every(tok => (tok.document ?? tok).hidden === true);
  }
  return actor.token?.hidden === true;
}

/** Whether `actor` has a non-hidden combatant in active combat on the current scene. */
function hasVisibleCombatant(actor) {
  if (!actor?.uuid) return false;
  const sceneId = viewedOrActiveScene()?.id ?? null;
  const activeCombat = globalThis.game?.combat ?? null;
  const combats = [activeCombat, ...values(globalThis.game?.combats)].filter(
    (combat, idx, arr) => combat && arr.indexOf(combat) === idx && (combat === activeCombat || combat.started === true)
  );
  for (const combat of combats) {
    if (sceneId && combat.scene?.id && combat.scene.id !== sceneId) continue;
    for (const combatant of values(combat.combatants ?? combat.turns)) {
      if (combatant?.actor?.uuid === actor.uuid && combatant.hidden !== true) return true;
    }
  }
  return false;
}

/**
 * Whether a card flagged `targetNameHidden: true` may show `actor`'s live name to `user`.
 * - Missing actors return false (everyone gets neutral wording).
 * - The GC always sees the live name.
 * - Non-GC players fail closed: the name is revealed only when the target is not a hidden combatant AND
 *   at least one located token (or an active combatant when no token is present) is positively visible.
 *   A deleted hidden token or a token on another scene therefore stays neutral for players.
 */
export function canRevealHiddenTargetTo(actor, { user = globalThis.game?.user, tokenUuid = "" } = {}) {
  if (!actor) return false;
  if (user?.isGM === true) return true;
  if (isHiddenCombatant(actor)) return false;
  const tokens = findTargetTokens(actor, { tokenUuid });
  if (tokens.length) {
    return tokens.some(tok => (tok.document ?? tok).hidden !== true);
  }
  return hasVisibleCombatant(actor);
}

/** Whether an attack check was recorded with a GC-hidden target. */
export function isAttackTargetHidden(check) {
  if (!check) return false;
  if (check.attackResolution) return check.attackResolution.targetNameHidden === true;
  return check.attackContext?.targetNameHidden === true || check.targetNameHidden === true;
}

const escapeHtml = v => String(v).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const escapeRegex = v => String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Replace a target's known name variants in `text` with a neutral phrase and return both the natural
 * stored `text` and a `template` with `TARGET_NAME_SLOT` placeholders (leaving prose uses of "the target" intact).
 */
export function maskTargetNameWithSlot(text, target, { replacement = loc`the target`, html = false } = {}) {
  let template = String(text ?? "");
  if (!template || !target) return { text: template, template };
  const names = [
    ...new Set([characterName(target), target.token?.name, target.name, target.system?.codename].filter(Boolean))
  ].sort((a, b) => b.length - a.length);
  for (const name of names) {
    const needle = html ? escapeHtml(name) : name;
    if (!needle) continue;
    const prefix = /^\w/.test(needle) ? "\\b" : "";
    const suffix = /\w$/.test(needle) ? "\\b" : "";
    template = template.replace(new RegExp(`${prefix}${escapeRegex(needle)}${suffix}`, "g"), () => TARGET_NAME_SLOT);
  }
  return {
    text: template.split(TARGET_NAME_SLOT).join(replacement),
    template
  };
}

/** Fill `TARGET_NAME_SLOT` placeholders in `template` with `targetName`, falling back to natural `fallbackText`. */
export function fillTargetNameSlot(template, targetName, fallbackText = "") {
  if (typeof template === "string" && template && targetName) {
    return template.split(TARGET_NAME_SLOT).join(targetName);
  }
  return String(fallbackText ?? "");
}
