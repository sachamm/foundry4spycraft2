/**
 * Lightweight target-response hooks and standing-line checks so startup and idle sheet opens do not pull
 * `target-response.mjs` (and its full damage-application / incoming-defense stack) into the eager bundle.
 */
import { loadLazyUI } from "./gc/gm-loader.mjs";
import { appliedDamageEntries } from "../rules/damage-application.mjs";
import { loc } from "../i18n.mjs";

const WAITING_DEFENSE_WINDOW_MS = 60 * 60 * 1000;

let loadedTargetResponse = null;

/** Register the full target-response module once `lazy-ui.mjs` loads. */
export function registerTargetResponseModule(mod) {
  loadedTargetResponse = mod;
}

const hiddenFromUser = (message, user) => {
  const whisper = [...(message.whisper ?? [])];
  return message.blind || message.visible === false || (whisper.length > 0 && !whisper.includes(user?.id));
};

/**
 * Attacks on this character still waiting for its player's Defense check, newest first.
 * Fast-paths when no matching open attack cards exist so cold sheet renders avoid loading lazy UI.
 */
export function waitingDefenseChecks(
  actor,
  { user = globalThis.game?.user, messages = globalThis.game?.messages } = {}
) {
  if (loadedTargetResponse) return loadedTargetResponse.waitingDefenseChecks(actor, { user, messages });
  if (!actor?.uuid || actor.type !== "agent" || !actor.isOwner || user?.isGM) return [];
  const waiting = [];
  const combat = globalThis.game?.combat;
  const fightStart = combat?.started ? Number(combat._stats?.createdTime) || 0 : Date.now() - WAITING_DEFENSE_WINDOW_MS;
  for (const message of [...(messages ?? [])].reverse()) {
    if (fightStart && (message?.timestamp ?? 0) < fightStart) break;
    const check = message?.flags?.spycraft2;
    if (check?.checkKind !== "attack" || check.attackContext?.targetActorUuid !== actor.uuid) continue;
    if (hiddenFromUser(message, user)) continue;
    if (check.resolved || check.superseded || check.attackResolution) continue;
    if (check.incomingDefense?.targetUuid === actor.uuid) continue;
    if (check.actorUuid === actor.uuid) continue;
    waiting.push({
      messageId: message.id,
      attacker: message.speaker?.alias || loc`An attacker`,
      run: async (...args) => {
        const mod = (await loadLazyUI()).targetResponse;
        const fresh = mod.waitingDefenseChecks(actor, { user, messages }).find(e => e.messageId === message.id);
        return fresh?.run?.(...args) ?? null;
      }
    });
  }
  return waiting;
}

/**
 * Damage rolled against this character that its player has still to apply, newest first.
 * Fast-paths when no matching open damage cards exist; triggers lazy hydration when one is waiting.
 */
export function waitingDamageHandoffs(
  actor,
  { user = globalThis.game?.user, messages = globalThis.game?.messages } = {}
) {
  if (loadedTargetResponse) return loadedTargetResponse.waitingDamageHandoffs(actor, { user, messages });
  if (!actor?.uuid || actor.type !== "agent" || !actor.isOwner || user?.isGM) return [];
  const waiting = [];
  const combat = globalThis.game?.combat;
  const fightStart = combat?.started ? Number(combat._stats?.createdTime) || 0 : Date.now() - WAITING_DEFENSE_WINDOW_MS;
  for (const message of [...(messages ?? [])].reverse()) {
    const check = message?.flags?.spycraft2;
    if (fightStart && (message?.timestamp ?? 0) < fightStart) break;
    if (check?.checkKind !== "damage" || check.superseded) continue;
    if (hiddenFromUser(message, user)) continue;
    const targetUuid = check.targetUuid || check.attackContext?.targetActorUuid || "";
    if (targetUuid !== actor.uuid) continue;
    if (check.actorUuid === actor.uuid) continue;
    const applied = appliedDamageEntries(check);
    if (applied.some(entry => entry.targetUuid === actor.uuid)) continue;
    if (check.resolved && !applied.length) continue;
    waiting.push({
      messageId: message.id,
      line: loc`Pending: damage from ${message.speaker?.alias || loc`an attacker`} is waiting for you.`,
      label: loc`Apply damage`,
      run: async (...args) => {
        const mod = (await loadLazyUI()).targetResponse;
        const fresh = mod.waitingDamageHandoffs(actor, { user, messages }).find(e => e.messageId === message.id);
        return fresh?.run?.(...args) ?? null;
      }
    });
  }
  if (waiting.length) {
    loadLazyUI()
      .then(() => {
        if (actor.sheet?.rendered) actor.sheet.render(false);
      })
      .catch(() => null);
  }
  return waiting;
}

/** Lightweight target notice hooks; only loads `lazy-ui.mjs` when an actual attack or damage card arrives. */
export function installTargetNotices() {
  Hooks.on("createChatMessage", message => {
    const check = message?.flags?.spycraft2;
    if (!check || check.checkKind !== "attack" || globalThis.game?.user?.isGM) return;
    if (loadedTargetResponse) {
      loadedTargetResponse.notifyAttackTarget(message);
      return;
    }
    loadLazyUI()
      .then(mod => mod.targetResponse.notifyAttackTarget(message))
      .catch(() => null);
  });
  for (const hook of ["createChatMessage", "updateChatMessage", "deleteChatMessage"]) {
    Hooks.on(hook, message => {
      const check = message?.flags?.spycraft2;
      if (check?.checkKind !== "damage") return;
      if (loadedTargetResponse) {
        loadedTargetResponse.damageTargetSheet(message)?.render();
        return;
      }
      loadLazyUI()
        .then(mod => mod.targetResponse.damageTargetSheet(message)?.render())
        .catch(() => null);
    });
  }
}
