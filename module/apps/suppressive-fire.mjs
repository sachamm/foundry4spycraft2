import { actorToken } from "./map.mjs";
import { pickSquares, squareFacts, overlaps } from "./fire-squares.mjs";
import { askGC, registerRelay, gcAvailable } from "./gc-relay.mjs";
import { spendWeaponShots, weaponAmmunition, weaponHasUnlimitedAmmunition } from "./ammunition-use.mjs";
import { finalWeaponReady, limitedFinalAttack } from "./final-attack.mjs";
import { actorUnableToAct } from "../rules/condition-context.mjs";
import { isLeadGM } from "../writers.mjs";
import { loc } from "../i18n.mjs";
import { Refusal, refuse } from "../error-notices.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { SUPPRESSIVE_FIRE, steelRainWeapon } from "../rules/combat-actions.mjs";

const fireOf = doc => doc?.flags?.spycraft2?.suppression;
const active = f => f?.placement === "paid" && !f.ended && !f.undone;
const paymentKey = card => "suppression-" + card.id;
const wasCharged = (card, weapon) =>
  weapon?.flags?.spycraft2?.mobAmmoReceipts?.[paymentKey(card)] === SUPPRESSIVE_FIRE.shots;
async function reconcilePlacement(card) {
  const f = fireOf(card);
  if (f.placement !== "pending" || f.ended || f.undone) return;
  const weapon = fromUuidSync(f.weaponUuid);
  if (wasCharged(card, weapon)) {
    await card.update({ "flags.spycraft2.suppression.placement": "paid" });
    return;
  }
  // No receipt means the declaration never committed. Roll back the provisional
  // zone rather than spending ammunition on behalf of a disconnected player.
  const region = f.regionUuid && fromUuidSync(f.regionUuid);
  if (region && fireOf(region)?.messageUuid === card.uuid) await region.delete();
  await card.update({
    "flags.spycraft2.suppression.placement": "cancelled",
    "flags.spycraft2.suppression.ended": true
  });
}
const ammoId = w => w.system.loadedAmmoId || w.id;
const stock = w => (weaponHasUnlimitedAmmunition(w) ? Infinity : weaponAmmunition(w)?.loaded);
const invalid = () => new Refusal(loc`Check the shooter, weapon, ammunition and combat turn before firing.`);
const atHeight = (p, f) =>
  p.elevation >= f.elevationBottom && p.elevation < f.elevationTop && (!f.levels.length || f.levels.includes(p.level));
export function expired(f, c) {
  if (!c?.started || c.id !== f.combatId) return true;
  const turn = c.turns.findIndex(t => t.token?.uuid === f.tokenUuid);
  return c.round > f.expiresRound || (c.round === f.expiresRound && c.turn >= (turn < 0 ? f.expiresTurn : turn));
}
function source(f, n = 1) {
  const token = fromUuidSync(f.tokenUuid),
    actor = token?.actor,
    weapon = fromUuidSync(f.weaponUuid);
  if (
    !actor ||
    actor.uuid !== f.actorUuid ||
    actorUnableToAct(actor) ||
    actor.system?.incapacitatedForMovement === true ||
    token.combatant?.isDefeated ||
    !finalWeaponReady(weapon) ||
    weapon.parent !== actor ||
    ammoId(weapon) !== f.ammoSourceId ||
    (weapon.system.loadedAmmoId && !actor.items.get(f.ammoSourceId)) ||
    !(stock(weapon) >= n) ||
    !atHeight(token, f) ||
    expired(f, game.combats.get(f.combatId))
  )
    throw invalid();
  return { token, actor, weapon };
}

// Intersect the moving footprint with the open square. An edge touch alone is not an entry.
export function crossings(token, movement, f) {
  if (!movement?.id || !movement.passed?.waypoints?.length || movement.preview) return [];
  const path = [movement.origin, ...movement.passed.waypoints].filter(Boolean);
  const result = [];
  let inside = false;
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1],
      b = path[k];
    let lo = 0,
      hi = 1;
    if (
      b.teleport ||
      (f.levels.length && (!f.levels.includes(a.level ?? token.level) || !f.levels.includes(b.level ?? token.level)))
    ) {
      inside = false;
      continue;
    }
    const z = a.elevation ?? token.elevation,
      dz = (b.elevation ?? token.elevation) - z;
    if (!dz) {
      if (z < f.elevationBottom || z >= f.elevationTop) hi = -1;
    } else {
      const lower = (f.elevationBottom - z) / dz,
        upper = (f.elevationTop - z) / dz;
      lo = Math.max(lo, Math.min(lower, upper));
      hi = Math.min(hi, Math.max(lower, upper));
    }
    for (const [axis, length] of [
      ["x", token.width],
      ["y", token.height]
    ]) {
      const d = b[axis] - a[axis],
        min = f[axis] - length * f.size,
        max = f[axis] + f.size;
      if (!d) {
        if (a[axis] <= min || a[axis] >= max) hi = -1;
        continue;
      }
      const u = (min - a[axis]) / d,
        v = (max - a[axis]) / d;
      lo = Math.max(lo, Math.min(u, v));
      hi = Math.min(hi, Math.max(u, v));
    }
    if (lo < hi && !inside && !(z >= f.elevationBottom && z < f.elevationTop && overlaps(aWithSize(a), f, f.size)))
      result.push({ movementId: movement.id, crossingIndex: result.length });
    inside = z + dz >= f.elevationBottom && z + dz < f.elevationTop && overlaps(aWithSize(b), f, f.size);
  }
  function aWithSize(p) {
    return { ...p, width: token.width, height: token.height };
  }
  return result;
}
const records = () => [...game.messages].filter(m => m.author?.isGM && fireOf(m) && !fireOf(m).undone);
let tail = Promise.resolve();
function serial(work) {
  const next = tail.then(work);
  tail = next.catch(() => {});
  return next;
}
export async function suppressiveFire(actor, item) {
  if (!gcAvailable()) return refuse(loc`A GC must be connected to place Suppressive Fire.`);
  const token = actorToken(actor);
  const cells = await pickSquares(token, 1);
  if (!cells) return null;
  const uuid = await askGC("suppressSquare", {
    tokenUuid: token.document.uuid,
    actorUuid: actor.uuid,
    weaponUuid: item.uuid,
    ammoSourceId: ammoId(item),
    offset: cells[0]
  });
  return uuid ? { fireAction: "suppressiveFire" } : null;
}
export async function placeFire(
  { tokenUuid, actorUuid, weaponUuid, ammoSourceId, offset },
  user,
  { stillAsked = () => {} } = {}
) {
  stillAsked();
  const c = game.combat,
    t = fromUuidSync(tokenUuid);
  const turn = c?.turns.findIndex(row => row.token?.uuid === tokenUuid);
  if (
    !game.user.isGM ||
    !c?.started ||
    turn < 0 ||
    turn !== c.turn ||
    t?.parent !== canvas.scene ||
    !t.object ||
    !t.actor?.testUserPermission(user, "OWNER") ||
    !Number.isSafeInteger(offset?.i) ||
    !Number.isSafeInteger(offset?.j) ||
    canvas.grid.type !== 1 ||
    canvas.grid.distance !== 5
  )
    throw invalid();
  const f = {
    tokenUuid,
    actorUuid,
    weaponUuid,
    ammoSourceId,
    offset: { i: offset.i, j: offset.j },
    combatId: c.id,
    expiresRound: c.round + 1,
    expiresTurn: turn,
    elevationBottom: t.elevation,
    elevationTop: t.elevation + 5,
    levels: t.level ? [t.level] : [],
    size: canvas.grid.size
  };
  const { weapon, actor } = source(f, SUPPRESSIVE_FIRE.shots);
  const preview = actor.weaponAttack(weapon);
  if (!preview.firearm && !steelRainWeapon(actor.system, weapon.system)) throw invalid();
  const { corner } = squareFacts(t.object, f.offset, preview.maximumRange);
  Object.assign(f, { x: corner.x, y: corner.y });
  if ([...canvas.scene.tokens].some(doc => atHeight(doc, f) && overlaps(doc, f, f.size)))
    throw new Refusal(loc`Choose an empty square in range.`);
  const card = await ChatMessage.create({
    whisper: game.users.filter(u => u.isGM).map(u => u.id),
    content: `<p>${loc`Suppressive Fire · 5 shots. Crossers take −4 to attacks and skill checks until the shooter's next turn.`}</p>`,
    flags: {
      spycraft2: {
        suppression: { ...f, placement: "pending", crossers: [], before: weaponAmmunition(weapon)?.loaded ?? null }
      }
    }
  });
  f.messageUuid = card.uuid;
  let region;
  try {
    const checkPlacement = () => {
      stillAsked();
      source(f, 5);
      if (
        t.parent !== canvas.scene ||
        game.combat !== c ||
        c.round + 1 !== f.expiresRound ||
        c.turn !== turn ||
        !t.actor.testUserPermission(user, "OWNER")
      )
        throw invalid();
      squareFacts(t.object, f.offset, actor.weaponAttack(weapon).maximumRange);
      if ([...t.parent.tokens].some(doc => atHeight(doc, f) && overlaps(doc, f, f.size))) throw invalid();
    };
    checkPlacement();
    [region] = await t.parent.createEmbeddedDocuments("Region", [
      {
        name: loc`Suppressive Fire`,
        shapes: [{ type: "rectangle", x: f.x, y: f.y, width: f.size, height: f.size }],
        elevation: { bottom: f.elevationBottom, top: f.elevationTop },
        levels: f.levels,
        flags: { spycraft2: { suppression: f } }
      }
    ]);
    await card.update({ "flags.spycraft2.suppression.regionUuid": region.uuid });
    checkPlacement();
    if (!weaponHasUnlimitedAmmunition(weapon)) {
      await spendWeaponShots(weapon, 5, { declarationId: paymentKey(card) });
      if (!wasCharged(card, weapon)) throw invalid();
    }
    await card.update({ "flags.spycraft2.suppression.placement": "paid" });
  } catch (error) {
    if (wasCharged(card, weapon)) {
      await reconcilePlacement(card);
      return card.uuid;
    }
    await region?.delete();
    await card.delete();
    throw error;
  }
  return card.uuid;
}
registerRelay("suppressSquare", {
  describe: () => loc`Place Suppressive Fire and spend 5 shots?`,
  run: (data, user, context) => serial(() => placeFire(data, user, context))
});

function eligible(f, target) {
  if (!active(f)) throw invalid();
  const { token, actor, weapon } = source(f);
  if (
    !target?.actor ||
    target.parent !== token.parent ||
    target.actor.uuid === actor.uuid ||
    token.disposition * target.disposition !== -1 ||
    !atHeight(target, f)
  )
    throw invalid();
  if (!token.object || token.parent !== canvas.scene) throw invalid();
  const { distance } = squareFacts(token.object, f.offset, actor.weaponAttack(weapon).maximumRange);
  return { actor, weapon, distance };
}
async function enter(card, target, entries) {
  const f = fireOf(card);
  if (!entries.length || !target.actor || !active(f) || !fromUuidSync(f.regionUuid)) return;
  const { token } = source(f);
  if (target.disposition * token.disposition !== -1 || target.actor.uuid === token.actor.uuid) return;
  const existing = f.crossers.find(row => row.actorUuid === target.actor.uuid);
  const fresh = entries.filter(
    e => !existing?.entries.some(r => r.movementId === e.movementId && r.crossingIndex === e.crossingIndex)
  );
  if (!fresh.length && !existing?.effectPending) return;
  const row = {
    actorUuid: target.actor.uuid,
    tokenUuid: target.uuid,
    ...existing,
    entries: [...(existing?.entries ?? []), ...fresh],
    effectPending: true
  };
  await card.update({ "flags.spycraft2.suppression.crossers": [...f.crossers.filter(x => x !== existing), row] });
  await ensurePenalty(card, row, target.actor);
}
async function ensurePenalty(card, row, actor) {
  if (!actor || !active(fireOf(card)) || expired(fireOf(card), game.combats.get(fireOf(card).combatId))) return;
  if (![...actor.effects].some(e => e.flags?.spycraft2?.suppressionSource === card.uuid))
    await actor.createEmbeddedDocuments("ActiveEffect", [
      {
        name: loc`Suppressive Fire (−4)`,
        img: "icons/svg/downgrade.svg",
        flags: { spycraft2: { coverFire: card.uuid, suppressionSource: card.uuid } }
      }
    ]);
  await markAttack(card, row.tokenUuid, { effectPending: false });
}
export async function onCommittedMove(token, movement) {
  if (!isLeadGM()) return;
  for (const region of token.parent.regions) {
    const f = fireOf(region);
    if (!f) continue;
    const card = fromUuidSync(f.messageUuid);
    if (!card?.author?.isGM || fireOf(card)?.regionUuid !== region.uuid) continue;
    try {
      await enter(card, token, crossings(token, movement, f));
    } catch (error) {
      if (!(error instanceof Refusal)) console.warn("Suppression crossing failed", error);
      continue;
    }
  }
}
export async function suppressiveAttack(card, id) {
  const f = fireOf(card),
    row = f.crossers.find(x => x.tokenUuid === id);
  if (
    !isLeadGM() ||
    !card.author?.isGM ||
    !row ||
    row.used ||
    row.pending ||
    row.effectPending ||
    !active(f) ||
    !fromUuidSync(f.regionUuid)
  )
    throw invalid();
  const target = fromUuidSync(id);
  const { actor, weapon, distance } = eligible(f, target);
  if (target.actor.uuid !== row.actorUuid) throw invalid();
  const suppressionId = card.id + "-" + target.id;
  await markAttack(card, id, { pending: suppressionId });
  const validate = () => {
    const live = fromUuidSync(id);
    if (!isLeadGM() || live?.actor?.uuid !== row.actorUuid || !fromUuidSync(f.regionUuid) || !active(fireOf(card)))
      throw invalid();
    eligible(f, live);
  };
  let message;
  try {
    message = await limitedFinalAttack(actor, "finalAttackRound", {
      weaponId: weapon.id,
      receipt: {
        id: suppressionId,
        source: "suppressiveFinal",
        name: loc`Suppressive Fire final attack`,
        opponentUuid: row.actorUuid,
        weaponId: weapon.id,
        weaponUuid: weapon.uuid
      },
      check: validate,
      changed: () => false,
      changedMessage: loc`The final attack allowance changed. Review the round again.`,
      options: {
        freeFinalAttack: true,
        suppressionId,
        fireAction: "suppressiveFinal",
        attackAction: "other",
        aimed: false,
        targetActorUuid: row.actorUuid,
        targetOpponentConfirmed: true,
        distanceFeet: distance,
        shotsRemaining: stock(weapon),
        declarationId: suppressionId,
        validateAttackContext: validate
      }
    });
  } finally {
    // A client can lose the response after Foundry already created the roll.
    await reconcileAttack(card, { ...row, pending: suppressionId }, message);
  }
}
function markAttack(card, id, patch) {
  return card.update({
    "flags.spycraft2.suppression.crossers": fireOf(card).crossers.map(x =>
      x.tokenUuid === id ? { ...x, ...patch } : x
    )
  });
}
async function reconcileAttack(card, row, message) {
  const f = fireOf(card);
  const posted =
    message ||
    [...game.messages].find(
      m =>
        m.author?.isGM &&
        m.flags?.spycraft2?.attackContext?.suppressionId === row.pending &&
        m.flags.spycraft2.actorUuid === f.actorUuid &&
        m.flags.spycraft2.weaponUuid === f.weaponUuid
    );
  const charged = fromUuidSync(f.weaponUuid)?.flags?.spycraft2?.mobAmmoReceipts?.[row.pending];
  await markAttack(card, row.tokenUuid, {
    pending: null,
    used: !!posted || !!charged,
    attackUuid: posted?.uuid ?? null
  });
}
async function clearEffects(card) {
  for (const row of fireOf(card).crossers) {
    const actor = fromUuidSync(row.actorUuid);
    for (const e of actor?.effects ?? []) if (e.flags?.spycraft2?.suppressionSource === card.uuid) await e.delete();
  }
}
// Deleting a card while no GC was online can leave both scene and actor documents.
// Check those independent links at startup and GC handoff, outside the movement path.
export async function recoverFire() {
  if (!isLeadGM()) return;
  for (const card of records()) await reconcilePlacement(card);
  const actors = new Set(game.actors ?? []);
  for (const scene of game.scenes ?? []) {
    for (const region of [...scene.regions]) {
      const f = fireOf(region);
      if (f?.messageUuid) {
        const card = fromUuidSync(f.messageUuid);
        if (!active(fireOf(card)) || fireOf(card).regionUuid !== region.uuid) await region.delete();
      }
    }
    for (const token of scene.tokens) if (!token.actorLink && token.actor) actors.add(token.actor);
  }
  for (const actor of actors)
    for (const effect of [...(actor.effects ?? [])]) {
      const id = effect.flags?.spycraft2?.suppressionSource;
      if (id) {
        const f = fireOf(fromUuidSync(id));
        if (
          !f ||
          f.undone ||
          f.ended ||
          !f.crossers.some(r => r.actorUuid === actor.uuid) ||
          expired(f, game.combats.get(f.combatId))
        )
          await effect.delete();
      }
    }
  for (const card of records().filter(card => active(fireOf(card))))
    for (const row of fireOf(card).crossers) {
      if (row.effectPending) await ensurePenalty(card, row, fromUuidSync(row.actorUuid));
      if (row.pending) await reconcileAttack(card, row);
    }
  await cleanupFire();
}
export async function cleanupFire() {
  if (!isLeadGM()) return;
  for (const card of records()) {
    const f = fireOf(card);
    if (!active(f)) continue;
    const end = expired(f, game.combats.get(f.combatId));
    try {
      source(f);
    } catch {
      if (f.regionUuid) await fromUuidSync(f.regionUuid)?.delete();
    }
    if (end) {
      await clearEffects(card);
      await card.update({ "flags.spycraft2.suppression.ended": true });
    }
  }
}
async function undo(card) {
  const f = fireOf(card),
    w = fromUuidSync(f.weaponUuid);
  if (!isLeadGM() || !card.author.isGM || f.placement !== "paid" || f.undone) throw invalid();
  if (
    f.before !== null &&
    (!w || ammoId(w) !== f.ammoSourceId || stock(w) !== f.before - 5 - f.crossers.filter(x => x.used).length)
  )
    throw invalid();
  if (!f.regionUuid) throw invalid();
  await fromUuidSync(f.regionUuid)?.delete();
  await clearEffects(card);
  if (f.before !== null) await w.update({ "system.shotsLoaded": f.before });
  await card.update({ "flags.spycraft2.suppression.undone": true });
}
export function renderFire(card, html) {
  const f = fireOf(card);
  if (!isLeadGM() || !card.author?.isGM || f?.placement !== "paid" || f.undone) return;
  const add = (label, work) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => serial(work).catch(e => refuse(e.message)));
    html.querySelector(".message-content")?.append(button);
  };
  if (!f.ended && f.regionUuid && fromUuidSync(f.regionUuid)) {
    for (const row of f.crossers) {
      if (row.used || row.pending || row.effectPending) continue;
      try {
        const target = fromUuidSync(row.tokenUuid);
        eligible(f, target);
        add(loc`Final attack against ${target.name} (−4, 1 shot)`, () => suppressiveAttack(card, row.tokenUuid));
      } catch {
        continue;
      }
    }
    add(loc`Check targeted crosser`, async () => {
      const [target] = game.user.targets;
      if (game.user.targets.size !== 1 || !overlaps(target.document, f, f.size)) throw invalid();
      eligible(f, target.document);
      if (
        !(await systemDialog.input({
          window: { title: loc`Confirm crossing` },
          rejectClose: false,
          content: `<p>${loc`Apply the penalty for a completed move through this square?`}</p>`
        }))
      )
        return;
      return enter(card, target.document, [{ movementId: "manual", crossingIndex: 0 }]);
    });
  }
  if (f.regionUuid)
    add(loc`Undo Suppressive Fire`, async () => {
      if (
        await systemDialog.confirm({
          window: { title: loc`Undo Suppressive Fire` },
          content: `<p>${loc`Remove the firing zone and its penalties and restore the shots? Review any resulting damage separately.`}</p>`,
          rejectClose: false
        })
      )
        await undo(card);
    });
}
let fireHooksInstalled = false;
export function queueFireMove(token, movement) {
  return serial(() => onCommittedMove(token, movement)).catch(e => refuse(e.message));
}
export function installFire() {
  if (fireHooksInstalled) return;
  fireHooksInstalled = true;
  const run = work => serial(work).catch(e => refuse(e.message));
  Hooks.on("moveToken", (token, movement) => queueFireMove(token, movement));
  for (const hook of [
    "updateCombat",
    "deleteCombat",
    "deleteCombatant",
    "updateCombatant",
    "updateToken",
    "deleteToken",
    "updateItem",
    "deleteItem",
    "updateActor",
    "createActiveEffect",
    "canvasReady"
  ])
    Hooks.on(hook, () => run(cleanupFire));
  Hooks.on("deleteChatMessage", card => {
    if (!card.author?.isGM || !fireOf(card)) return;
    run(async () => {
      if (!isLeadGM()) return;
      const id = fireOf(card).regionUuid;
      if (id && fireOf(fromUuidSync(id))?.messageUuid === card.uuid) await fromUuidSync(id).delete();
      await clearEffects(card);
    });
  });
  Hooks.on("userConnected", () => run(recoverFire));
  Hooks.on("renderChatMessageHTML", renderFire);
  run(recoverFire);
}
