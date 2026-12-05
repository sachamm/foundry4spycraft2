import { loc } from "./i18n.mjs";

const heard = new Set(),
  queued = [];
let timer;

/** One region survives sheet and chat redraws; repeated delivery of the same event stays silent. */
export function announce(text, { key } = {}) {
  if (!text || (key && heard.has(key))) return "";
  if (key) {
    heard.add(key);
    if (heard.size > 500) heard.delete(heard.values().next().value);
  }
  const doc = globalThis.document;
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
  if (!queued.includes(text)) queued.push(text);
  clearTimeout(timer);
  timer = setTimeout(() => {
    live.textContent = queued.splice(0).join(" ");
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
  const resolve = uuid => {
    if (!uuid) return null;
    try {
      return lookup?.(uuid);
    } catch {
      return null;
    }
  };
  const actor = resolve(check.actorUuid),
    target = resolve(check.attackResolution?.targetUuid || check.attackContext?.targetActorUuid);
  const audience = user.isGM || message.isAuthor || owned(actor, user) || owned(target, user);
  if (!audience) return [];
  const name = actor?.isOwner || actor?.visible ? actor.name : message.speaker?.alias || loc`Unknown attacker`;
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
  if (user.isGM && check.incomingDefense?.targetUuid && Number.isSafeInteger(check.incomingDefense.total))
    result.push({
      key: `${id}:defense:${JSON.stringify(check.incomingDefense)}`,
      text: loc`${resolve(check.incomingDefense.targetUuid)?.name || loc`The target`} sent checked Defense ${check.incomingDefense.total}.`
    });
  return result;
}

export function installAnnouncements() {
  const readMessage = message => {
    for (const entry of messageAnnouncements(message)) announce(entry.text, { key: entry.key });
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
    if (parts.length) announce(loc`${actor.name}: ${parts.join(". ")}.`);
  });
  for (const [hook, ended] of [
    ["createActiveEffect", false],
    ["deleteActiveEffect", true]
  ])
    Hooks.on(hook, effect => {
      const actor = effect.parent;
      if (!owned(actor, game.user) || actor?.documentName !== "Actor") return;
      for (const status of effect.statuses ?? []) {
        const label = globalThis.CONFIG?.statusEffects?.find(row => row.id === status)?.name ?? status;
        announce(
          ended
            ? loc`${actor.name}: ${game.i18n.localize(label)} ended.`
            : loc`${actor.name}: ${game.i18n.localize(label)}.`,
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
      announce(loc`${combatant.name || combatant.actor.name}: Initiative Count ${change.initiative}.`);
  });
}
