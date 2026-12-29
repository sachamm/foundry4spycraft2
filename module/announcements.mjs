import { characterName, combatantName } from "./rules/token-numbers.mjs";
import { canRevealHiddenTargetTo, isAttackTargetHidden } from "./rules/target-visibility.mjs";
import { loc } from "./i18n.mjs";
import { appliedDamageEntries, reportText } from "./rules/damage-application.mjs";

const docStates = new WeakMap();
const fallbackState = { heard: new Set(), queued: [], timer: null };

function stateFor(doc) {
  if (!doc || typeof doc !== "object") return fallbackState;
  let state = docStates.get(doc);
  if (!state) {
    state = { heard: new Set(), queued: [], timer: null, cleanupRegistered: false };
    docStates.set(doc, state);
  }
  const win = doc.defaultView;
  if (!state.cleanupRegistered && win?.addEventListener && doc !== globalThis.document) {
    state.cleanupRegistered = true;
    const cleanup = () => {
      if (state.timer !== null) {
        (win.clearTimeout ?? clearTimeout)(state.timer);
        state.timer = null;
      }
      state.queued.length = 0;
      docStates.delete(doc);
    };
    win.addEventListener("pagehide", cleanup, { once: true });
  }
  return state;
}

/** One region per owning document survives sheet and chat redraws; repeated delivery of the same event stays silent. */
export function announce(text, { key, doc = globalThis.document } = {}) {
  const state = stateFor(doc);
  if (!text || (key && state.heard.has(key))) return "";
  if (key) {
    state.heard.add(key);
    if (state.heard.size > 500) state.heard.delete(state.heard.values().next().value);
  }
  if (!doc?.body?.append) return text;
  let live = doc.getElementById("sc2-announcements");
  if (!live) {
    live = doc.createElement("p");
    live.id = "sc2-announcements";
    live.className = "spycraft2 sc2-visually-hidden";
    live.setAttribute("role", "status");
    live.setAttribute("aria-live", "polite");
    live.setAttribute("aria-atomic", "true");
    doc.body.append(live);
  }
  if (!state.queued.includes(text)) state.queued.push(text);
  const win = doc.defaultView;
  const clear = win?.clearTimeout?.bind(win) ?? clearTimeout;
  const schedule = win?.setTimeout?.bind(win) ?? setTimeout;
  if (state.timer !== null) clear(state.timer);
  state.timer = schedule(() => {
    state.timer = null;
    if (live.isConnected !== false) live.textContent = state.queued.splice(0).join(" ");
  }, 30);
  return text;
}

const owned = (actor, user) => actor?.testUserPermission?.(user, "OWNER") ?? actor?.isOwner === true;
const visible = (message, user) =>
  message.visible !== false &&
  message.isContentVisible !== false &&
  (!message.blind || user?.isGM) &&
  (!message.whisper?.length || user?.isGM || [...message.whisper].includes(user?.id));

/** Public event words only; a hidden Defense or an unseen attacker is never read aloud. */
export function messageAnnouncements(message, { user = globalThis.game?.user, lookup = globalThis.fromUuidSync } = {}) {
  const check = message?.flags?.spycraft2;
  if (!user || !check || !visible(message, user)) return [];
  if (typeof check.combatStartNotice === "string")
    return [{ key: `${message.uuid ?? message.id}:combatStart`, text: check.combatStartNotice.slice(0, 400) }];
  const resolve = uuid => {
    if (!uuid) return null;
    try {
      return lookup?.(uuid);
    } catch {
      return null;
    }
  };
  const actor = resolve(check.actorUuid),
    target = resolve(
      check.attackResolution?.targetUuid || check.attackContext?.targetActorUuid || check.sourceAttack?.targetUuid
    ),
    applied = appliedDamageEntries(check);
  const audience =
    user.isGM ||
    message.isAuthor ||
    owned(actor, user) ||
    owned(target, user) ||
    applied.some(entry => owned(resolve(entry.targetUuid), user));
  if (!audience) return [];
  const name =
    actor?.isOwner || actor?.visible ? characterName(actor) : message.speaker?.alias || loc`Unknown attacker`;
  const result = [],
    id = message.uuid ?? message.id;
  if (check.checkKind === "attack" && Number.isFinite(check.effectiveTotal)) {
    const outcome = check.criticalFailure
      ? loc`critical miss`
      : check.criticalSuccess
        ? loc`critical hit`
        : check.attackResolution
          ? check.attackResolution.hit
            ? loc`hit`
            : check.attackResolution.hitsCover
              ? loc`hit the cover`
              : loc`miss`
          : loc`waiting for Defense`;
    const rolled = (check.checkMethod ?? "roll") === "roll" && Number.isFinite(check.naturalDie);
    const error =
      !check.cannotError &&
      (check.effectiveTotal < 0 || (rolled && check.error > 0 && check.naturalDie <= check.error));
    const threat = rolled && check.threat > 0 && check.naturalDie >= check.threat;
    const cue =
      check.criticalFailure || check.criticalSuccess ? "" : error ? loc` Error.` : threat ? loc` Threat.` : "";
    result.push({
      key: `${id}:attack:${check.effectiveTotal}:${outcome}:${cue}`,
      text: loc`${name}, attack ${check.effectiveTotal}: ${outcome}.` + cue
    });
  }
  if (check.checkKind === "damage" && Number.isFinite(check.effectiveTotal))
    result.push({ key: `${id}:damage:${check.effectiveTotal}`, text: loc`${name}, damage ${check.effectiveTotal}.` });
  if (
    check.checkKind === "damage" &&
    !check.resolved &&
    !check.superseded &&
    Number.isFinite(check.effectiveTotal) &&
    target &&
    owned(target, user) &&
    !applied.some(entry => entry.targetUuid === target.uuid)
  ) {
    // Damage rolled for a shot that struck cover is not on its way to the character yet: the cover is reviewed first.
    let atCover;
    try {
      const source = check.sourceAttack?.uuid ? globalThis.fromUuidSync?.(check.sourceAttack.uuid) : null,
        attack = source?.flags?.spycraft2;
      atCover =
        attack?.attackResolution?.hitsCover === true &&
        !(attack.attackResolution.hits > 0) &&
        !attack.coverInterception;
    } catch {
      atCover = false;
    }
    result.push({
      key: `${id}:damageWaiting:${target.uuid}:${check.effectiveTotal}`,
      text: atCover
        ? loc`${check.effectiveTotal} damage struck the cover protecting ${characterName(target)}: the GC reviews the cover first.`
        : loc`${characterName(target)}: ${check.effectiveTotal} damage before defenses is waiting to be applied.`,
      notify: true
    });
  }
  for (const [index, entry] of applied.entries()) {
    if (!user.isGM && !owned(resolve(entry.targetUuid), user) && !message.isAuthor && !owned(actor, user)) continue;
    for (const [lineIndex, text] of reportText(entry.report).entries())
      result.push({ key: `${id}:damageApplied:${index}:${lineIndex}:${text}`, text });
  }
  if (check.damageReport && (user.isGM || owned(actor, user)))
    for (const [index, text] of reportText(check.damageReport).entries())
      result.push({ key: `${id}:damageReport:${index}:${text}`, text });
  if (
    check.pendingSave &&
    !check.pendingSave.rolled &&
    Number.isFinite(check.pendingSave.dc) &&
    (user.isGM || owned(actor, user))
  )
    result.push({
      key: `${id}:saveDue:${check.pendingSave.saveKey}:${check.pendingSave.dc}`,
      text: loc`${characterName(actor) || loc`The target`}: ${{ fort: loc`Fortitude`, ref: loc`Reflex`, will: loc`Will` }[check.pendingSave.saveKey] ?? loc`Required`} save DC ${check.pendingSave.dc} is due. Use Roll save on this result card.`,
      notify: true
    });
  const cover = check.coverInterception?.record;
  const stopped = cover?.rows?.filter(row => row.result === "held").length ?? 0;
  if (stopped)
    result.push({
      key: `${id}:coverHeld:${cover.id}:${stopped}`,
      text: loc`Cover stopped ${stopped} shot${stopped === 1 ? "" : "s"} aimed at ${(isAttackTargetHidden(check) ? canRevealHiddenTargetTo(target, { user }) : target?.isOwner || target?.visible) ? characterName(target) : loc`the target`}.`,
      notify: true
    });
  if (user.isGM && check.incomingDefense?.targetUuid && Number.isSafeInteger(check.incomingDefense.total))
    result.push({
      key: `${id}:defense:${JSON.stringify(check.incomingDefense)}`,
      text: loc`${characterName(resolve(check.incomingDefense.targetUuid)) || loc`The target`} sent checked Defense ${check.incomingDefense.total}.`
    });
  return result;
}

export function installAnnouncements() {
  const readMessage = message => {
    for (const entry of messageAnnouncements(message)) {
      const fresh = announce(entry.text, { key: entry.key });
      if (fresh && entry.notify) globalThis.ui?.notifications?.info?.(entry.text);
    }
  };
  Hooks.on("createChatMessage", readMessage);
  Hooks.on("updateChatMessage", readMessage);
  const figures = new Map();
  const values = actor => ({
    vitality: actor.system?.vitality?.value,
    wounds: actor.system?.wounds?.value,
    stress: actor.system?.accumulatedDamage?.stress,
    subdual: actor.system?.accumulatedDamage?.subdual,
    pending: JSON.stringify(actor.system?.accumulatedDamage?.pending ?? [])
  });
  const seed = () => {
    for (const actor of game.actors ?? []) figures.set(actor.uuid, values(actor));
  };
  Hooks.once("spycraft2.ready", seed);
  Hooks.on("createActor", actor => figures.set(actor.uuid, values(actor)));
  Hooks.on("updateActor", actor => {
    const before = figures.get(actor.uuid),
      after = values(actor);
    figures.set(actor.uuid, after);
    if (!before || !owned(actor, game.user)) return;
    const parts = [];
    for (const [key, label] of [
      ["vitality", loc`Vitality`],
      ["wounds", loc`Wounds`],
      ["stress", loc`Stress`],
      ["subdual", loc`Subdual`]
    ])
      if (Number.isFinite(after[key]) && before[key] !== after[key]) parts.push(loc`${label} ${after[key]}`);
    if (after.pending !== before.pending && actor.system.accumulatedDamage?.pending?.length)
      parts.push(loc`A save is due. Use Roll save on the character's sheet.`);
    if (parts.length) announce(loc`${characterName(actor)}: ${parts.join(". ")}.`);
  });
  for (const [hook, ended] of [
    ["createActiveEffect", false],
    ["deleteActiveEffect", true]
  ])
    Hooks.on(hook, (effect, options) => {
      if (options?.spycraft2QuietStatus) return;
      const actor = effect.parent;
      if (!owned(actor, game.user) || actor?.documentName !== "Actor") return;
      for (const status of effect.statuses ?? []) {
        const label = globalThis.CONFIG?.statusEffects?.find(row => row.id === status)?.name ?? status;
        announce(
          ended
            ? loc`${characterName(actor)}: ${game.i18n.localize(label)} ended.`
            : loc`${characterName(actor)}: ${game.i18n.localize(label)}.`,
          { key: `${effect.uuid}:${status}:${ended}` }
        );
      }
    });
  Hooks.on("updateCombatant", (combatant, change) => {
    if (
      Number.isFinite(change.initiative) &&
      !change.flags?.spycraft2?.fluid?.delayed &&
      owned(combatant.actor, game.user)
    )
      announce(
        loc`${combatantName(combatant) || characterName(combatant.actor)}: Initiative Count ${change.initiative}.`
      );
  });
}
