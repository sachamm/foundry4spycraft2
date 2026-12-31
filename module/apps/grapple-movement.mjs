/**
 * Grapple forced movement on the map (p.356–357). A grapple card's button shows the legal squares on the scene; the
 * user then drags the token there, clicks a highlighted square, or selects one with Arrow keys and Enter (a throw is
 * clicked or confirmed by keyboard, since the thrower does not own the opponent's token). The plan comes from the
 * card's record, never from positions the client sends; a player asks the GC's client to move tokens or mark a card
 * the player does not own, and the GC's client plans the move again.
 */
import { beginMapPick, guardPick } from "./map-picker.mjs";
import {
  GRAPPLE_BENEFIT_MOVES,
  grappleBenefitMoves,
  grappleLeadToken,
  grappleMoveButtonText,
  grappleMoveHint,
  grappleMoveOptions,
  grappleMovePlan,
  grappleNextOptionIndex,
  grappleOptionAt,
  grappleStanceRefusal,
  grappleTokenCentre,
  grappleUndoButtonText,
  grappleWallBlocks
} from "../rules/grapple-movement.mjs";
import { derivedMovementReasons, speedReasonLabel } from "../rules/derived-movement.mjs";
import { normalizeDiagonalRule } from "../rules/map.mjs";
import { combatMovementRules } from "../rules/combat-movement.mjs";
import { COMBAT_STANCES, combatStanceState } from "../rules/combat-stance.mjs";
import { stanceMovementState } from "../rules/stance-movement.mjs";
import { deletionEntry } from "../rules/record-patch.mjs";
import { Refusal, isRefusal, refuseOrThrow } from "../error-notices.mjs";
import { askGC, gcAvailable, registerRelay } from "./gc-relay.mjs";
import { movementInterceptors } from "./movement-interceptors.mjs";
import { stanceMovementSystem } from "./stance-movement.mjs";
import { themeColor } from "./token-movement.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { esc } from "../html.mjs";
import { loc } from "../i18n.mjs";

// The GC identifies the participants. Sharing a square alone does not establish a hold.
function exitState(check, index) {
  const escape = check.grappleMoved?.[`benefit-${index}`];
  if (check.grappleBenefits?.benefits?.[index] !== "escape" || escape?.kind !== "escape" || !escape.moves?.[0]?.from)
    return null;
  const group = check.grappleExits?.[index];
  const order = group?.order ?? [];
  let next = 0;
  while (next < order.length && check.grappleMoved?.[`exit-${index}-${next}`]) next++;
  return { escape, group, next };
}

function remainingTokens(scene, escape) {
  const { from, uuid } = escape.moves[0];
  return scene.tokens.filter(t => t.actor && !t.hidden && t.uuid !== uuid && t.x === from.x && t.y === from.y);
}

function checkHolds(tokens) {
  if (tokens.some(t => t.actor.statuses?.has("held") || t.actor.statuses?.has("pinned")))
    throw new Refusal(loc`Resolve all remaining holds before leaving the grapple square.`);
}

async function chooseExits(message, index) {
  const state = exitState(record(message), index),
    scene = globalThis.canvas?.scene;
  if (!game.user.isGM || !state || state.group || scene?.uuid !== state.escape.sceneUuid)
    throw new Refusal(loc`The GC must open the scene where the escape took place.`);
  const tokens = remainingTokens(scene, state.escape);
  if (tokens.length < 2)
    throw new Refusal(loc`Only the holder or leader stays. There are no other visible participants to move.`);
  const turns = game.combat?.turns ?? [];
  const rank = t => turns.findIndex(c => c.token?.uuid === t.uuid);
  const ordered = tokens.toSorted((a, b) => (rank(a) < 0 ? Infinity : rank(a)) - (rank(b) < 0 ? Infinity : rank(b)));
  const picked = await systemDialog.input({
    window: { title: loc`Leave the grapple square` },
    rejectClose: false,
    ok: { label: loc`Confirm exit order` },
    content:
      `<p>${loc`Check that all holds ended, including hidden ones. Use 0 for the holder or leader, 1 and up in Initiative order for exits. Leave others blank.`}</p>` +
      ordered
        .map(
          (t, i) =>
            `<label>${esc(t.name)} <input type="text" inputmode="numeric" name="rank${i}" value="${rank(t) < 0 ? "" : i + 1}"></label>`
        )
        .join("")
  });
  if (!picked) return null;
  const members = ordered
    .map((t, i) => ({ t, n: picked[`rank${i}`] }))
    .filter(({ n }) => n != null && n !== "")
    .sort((a, b) => Number(a.n) - Number(b.n));
  if (
    members.length < 2 ||
    Number(members[0].n) !== 0 ||
    members.some(({ n }, i) => !Number.isSafeInteger(Number(n)) || (i && Number(n) <= Number(members[i - 1].n)))
  )
    throw new Refusal(loc`Give one leader 0 and each departing participant a different positive number.`);
  checkHolds(members.map(m => m.t));
  const [leader, ...order] = members.map(({ t }) => ({ token: t.uuid, actor: t.actor.uuid }));
  await message.update({ [`flags.spycraft2.grappleExits.${index}`]: { leader, order } });
  return grappleMoveOnMap(message, `exit-${index}-0`);
}

const record = message => message?.flags?.spycraft2 ?? {};
const HIGHLIGHT = "spycraft2.grappleMove";

/**
 * Who moves for one entry on a grapple card:
 * { kinds, moverUuid, moverTokenUuid, targetUuid, targetTokenUuid, carriedUuids, carriedTokenUuids, eligibility }.
 * `key` is "enter" on an opening card, or "benefit-<index>" on a benefits card.
 */
export function grappleMoveParticipants(message, key) {
  const check = record(message);
  if (check.grappleMoved?.[key]) throw new Refusal(loc`This grapple movement has already been made.`);
  const exit = /^exit-(\d+)-(\d+)$/.exec(key);
  if (exit) {
    const state = exitState(check, exit[1]),
      member = state?.group?.order?.[state.next];
    if (!game.user.isGM || !member || key !== `exit-${exit[1]}-${state.next}`)
      throw new Refusal(loc`The GC moves the next participant in Initiative order.`);
    return { kinds: ["exit"], moverUuid: member.actor, moverTokenUuid: member.token, carriedUuids: [], state };
  }
  if (key === "enter") {
    const entry = check.checkKind === "grappleSettle" ? check.grappleEnter : null;
    if (!entry?.moverUuid || !entry.targetUuid) throw new Refusal(loc`This card does not offer grapple movement.`);
    return {
      kinds: ["enter"],
      moverUuid: entry.moverUuid,
      moverTokenUuid: entry.moverTokenUuid ?? "",
      targetUuid: entry.targetUuid,
      targetTokenUuid: entry.targetTokenUuid ?? "",
      carriedUuids: [],
      carriedTokenUuids: [],
      eligibility: null
    };
  }
  const award = check.checkKind === "grappleBenefits" ? check.grappleBenefits : null,
    index = Number(/^benefit-(\d+)$/.exec(key)?.[1]),
    benefit = award?.benefits?.[index],
    kinds = GRAPPLE_BENEFIT_MOVES[benefit];
  if (!kinds) throw new Refusal(loc`This card does not offer grapple movement.`);
  let eligibility = award.eligibility?.[index] ?? null;
  if (benefit === "second" && (!eligibility?.heldTarget || eligibility.pinnedTarget))
    throw new Refusal(loc`A second opponent requires a held, unpinned opponent.`);
  // Conditions are applied before the card appears. A later benefit on this card
  // can already have pinned or released the opponent. Otherwise require a live hold.
  if (
    benefit === "second" &&
    !award.benefits.some(
      (id, i) =>
        i > index &&
        (id === "pin" ||
          id === "throw" ||
          (id === "escape" && award.eligibility?.[i]?.recipientUuid === award.loserUuid))
    )
  )
    eligibility = null;
  if (benefit === "escape") {
    const recipient = eligibility?.recipientUuid;
    return {
      kinds,
      moverUuid: recipient || award.winnerUuid,
      moverTokenUuid: !recipient || recipient === award.winnerUuid ? (award.winnerTokenUuid ?? "") : "",
      targetUuid: "",
      targetTokenUuid: "",
      carriedUuids: [],
      carriedTokenUuids: [],
      eligibility
    };
  }
  if (benefit === "throw")
    return {
      kinds,
      moverUuid: award.winnerUuid,
      moverTokenUuid: award.winnerTokenUuid ?? "",
      targetUuid: award.loserUuid,
      targetTokenUuid: award.loserTokenUuid ?? "",
      carriedUuids: [],
      carriedTokenUuids: [],
      eligibility
    };
  return {
    kinds,
    moverUuid: award.winnerUuid,
    moverTokenUuid: award.winnerTokenUuid ?? "",
    targetUuid: "",
    targetTokenUuid: "",
    carriedUuids: [award.loserUuid],
    carriedTokenUuids: [award.loserTokenUuid ?? ""],
    eligibility
  };
}

/** Snapshot a token; when `eligibility` records the grapple's ordered hold/pin state, honor it over later benefits. */
function snapshot(token, eligibility = null) {
  let statuses = [...(token.actor?.statuses ?? [])];
  if (eligibility && typeof eligibility.heldTarget === "boolean") {
    statuses = statuses.filter(s => s !== "held" && s !== "pinned");
    if (eligibility.heldTarget) statuses.push("held");
    if (eligibility.pinnedTarget) statuses.push("pinned");
  }
  return {
    uuid: token.uuid,
    name: token.name,
    x: token.x,
    y: token.y,
    width: token.width,
    height: token.height,
    statuses
  };
}

/** How the scene counts diagonal steps: Spycraft 2.0 counts every second diagonal as 10 ft. (p.325) by default. */
function diagonalRule(scene) {
  return normalizeDiagonalRule(scene?.grid?.diagonals);
}

/**
 * A recorded token must still belong to its participant. Only cards without a token UUID may use the speaker,
 * a unique token or the single controlled copy.
 */
function resolveToken(scene, actorUuid, tokenUuid = "", message = null) {
  if (!actorUuid) return null;
  if (tokenUuid) return scene.tokens.find(t => t.uuid === tokenUuid && t.actor?.uuid === actorUuid) ?? null;
  const speakerToken = message?.speaker?.token;
  if (speakerToken && message?.speaker?.actor && actorUuid.endsWith(`.${message.speaker.actor}`)) {
    const bySpeaker = scene.tokens.find(t => t.id === speakerToken && t.actor?.uuid === actorUuid);
    if (bySpeaker) return bySpeaker;
  }
  const matches = scene.tokens.filter(t => t.actor?.uuid === actorUuid);
  if (matches.length <= 1) return matches[0] ?? null;
  const controlled = matches.filter(t => t.object?.controlled);
  if (controlled.length === 1) return controlled[0];
  throw new Refusal(
    loc`Multiple tokens for ${matches[0].name} are on this scene. Select the participating token first.`
  );
}

/** Whether a wall stops the straight path: the canvas's own test on the scene shown, the scene's walls elsewhere. */
function wallBetween(scene, from, to) {
  const backend = globalThis.CONFIG?.Canvas?.polygonBackends?.move;
  if (globalThis.canvas?.ready && canvas.scene?.id === scene.id && backend?.testCollision)
    return !!backend.testCollision(from, to, { type: "move", mode: "any" });
  return grappleWallBlocks(
    from,
    to,
    scene.walls.map(w => ({ c: w.c, move: w.move, door: w.door, ds: w.ds }))
  );
}

/** The first moved token a wall stops, or null. */
function wallStopped(scene, plan) {
  const size = scene.grid.size;
  for (const move of plan.moves) {
    const token = scene.tokens.find(t => t.uuid === move.uuid);
    if (wallBetween(scene, grappleTokenCentre(token, move.from, size), grappleTokenCentre(token, move.to, size)))
      return token;
  }
  return null;
}

/** Everything the plan needs for one card entry on a scene. */
async function grappleContext(messageUuid, key, sceneUuid, tokenOverrides = {}) {
  const message = await fromUuid(messageUuid);
  if (!message) throw new Refusal(loc`The grapple card is no longer there.`);
  const who = grappleMoveParticipants(message, key);
  const scene = (sceneUuid ? await fromUuid(sceneUuid) : null) ?? globalThis.canvas?.scene;
  if (!scene) throw new Refusal(loc`Show the grapple's scene before moving tokens.`);
  const moverToken = resolveToken(scene, who.moverUuid, who.moverTokenUuid || tokenOverrides.moverTokenUuid, message),
    targetToken = resolveToken(scene, who.targetUuid, who.targetTokenUuid || tokenOverrides.targetTokenUuid, message),
    carriedTokens = who.carriedUuids.map((uuid, i) =>
      resolveToken(scene, uuid, who.carriedTokenUuids?.[i] || tokenOverrides.carriedTokenUuids?.[i], message)
    );
  if (!moverToken) throw new Refusal(loc`Place this character's token on the scene shown.`);
  if ((who.targetUuid && !targetToken) || carriedTokens.some(t => !t))
    throw new Refusal(loc`Place the opponent's token on the scene shown.`);
  if (who.state) {
    const { escape, group, next } = who.state;
    const remaining = remainingTokens(scene, escape);
    const tokens = [group.leader, ...group.order.slice(next)].map(m =>
      remaining.find(t => t.uuid === m.token && t.actor.uuid === m.actor)
    );
    if (scene.uuid !== escape.sceneUuid || tokens.some(t => !t))
      throw new Refusal(loc`Review the participants still in the grapple square.`);
    checkHolds(tokens);
  }
  const involved = new Set([moverToken, targetToken, ...carriedTokens].filter(Boolean).map(t => t.uuid));
  const d = scene.dimensions,
    grid = scene.grid;
  const moverSystem = moverToken.actor?.system ?? {},
    moverStance = combatStanceState(moverSystem);
  // Check before filtering map squares and again when the choice is applied. Throw moves the opponent.
  if (moverSystem.postureMovement?.bonusStep === false && !who.kinds.includes("throw")) {
    const reasons = derivedMovementReasons(moverSystem).immobileReasons.map(speedReasonLabel);
    if (moverSystem.postureMovement.sprawled) reasons.push(loc`Sprawled`);
    if (reasons.length) throw new Refusal(loc`Cannot move (${reasons.join(", ")}).`);
  }
  // An agent's movement this round is recorded whatever its stance, as ordinary movement is, so a capped stance
  // entered later sees it; a capped stance (Striking, Power, Side, Stalking) also limits it now (p.187).
  const capped = !!COMBAT_STANCES[moverStance?.key]?.movementLimitFeet;
  let stanceRound = null;
  if (moverToken.actor?.type === "agent" || capped)
    try {
      stanceRound = stanceMovementState(
        stanceMovementSystem(moverToken.actor),
        moverToken.actor.mentalLeapCombatContext?.() ?? null
      );
    } catch (error) {
      if (capped || !isRefusal(error)) throw error;
    }
  // Rooted Stance holds even against forced movement, so a rooted opponent is not carried or thrown.
  const rooted = [targetToken, ...carriedTokens]
    .filter(t => t && combatStanceState(t.actor?.system ?? {})?.key === "rooted")
    .map(t => t.uuid);
  return {
    message,
    who,
    scene,
    tokens: {
      moverTokenUuid: moverToken.uuid,
      targetTokenUuid: targetToken?.uuid ?? "",
      carriedTokenUuids: carriedTokens.map(t => t.uuid)
    },
    input: {
      grid: { type: grid.type, size: grid.size, distance: grid.distance, units: grid.units },
      sceneRect: { x: d.sceneX, y: d.sceneY, width: d.sceneWidth, height: d.sceneHeight },
      mover: snapshot(moverToken),
      target: targetToken ? snapshot(targetToken) : null,
      carried: carriedTokens.map(t => snapshot(t, who.eligibility)),
      // A token the GC has hidden is left out on a player's client, so the highlights don't give it away; the GC's
      // client still counts it when it plans the move again, but never names it.
      others: scene.tokens
        .filter(t => !involved.has(t.uuid) && (!t.hidden || globalThis.game?.user?.isGM === true))
        .map(t => ({
          ...snapshot(t),
          character:
            ["agent", "npc"].includes(t.actor?.type) &&
            t.actor.uuid !== who.moverUuid &&
            !who.carriedUuids.includes(t.actor.uuid) &&
            !t.hidden,
          name: t.hidden ? "" : t.name
        })),
      speed: combatMovementRules(moverSystem).speed ?? 0,
      diagonal: diagonalRule(scene),
      stanceKey: moverStance?.key ?? "",
      posture: moverSystem.postureMovement ?? null,
      stanceRemainingFeet: stanceRound?.cappedActive ? stanceRound.remainingFeet : null,
      rooted
    },
    stanceRound
  };
}

/**
 * Plan a grapple movement on a scene from a card entry and the chosen square.
 * @param {object} request { messageUuid, key, kind, dx, dy, sceneUuid, moverTokenUuid?, targetTokenUuid?, carriedTokenUuids? }
 */
export async function planGrappleMove(request) {
  const context = await grappleContext(request.messageUuid, request.key, request.sceneUuid, request);
  if (!context.who.kinds.includes(request.kind)) throw new Refusal(loc`Choose a movement this grapple benefit allows.`);
  const plan = grappleMovePlan(request.kind, { ...context.input, dx: Number(request.dx), dy: Number(request.dy) });
  // The square the user chose, not only its offset: a token moved meanwhile would otherwise land somewhere else.
  if (request.leadTo) {
    const leadUuid = grappleLeadToken(request.kind, context.input)?.uuid,
      to = plan.moves.find(m => m.uuid === leadUuid)?.to;
    if (!to || to.x !== Number(request.leadTo.x) || to.y !== Number(request.leadTo.y))
      throw new Refusal(loc`A token moved after the squares were shown. Press the card button again.`);
  }
  const stopped = wallStopped(context.scene, plan);
  if (stopped) throw new Refusal(loc`A wall blocks ${stopped.name}'s path. Choose another square.`);
  return { plan, scene: context.scene, message: context.message, stanceRound: context.stanceRound };
}

/** A short report of a planned movement, for the chat and the GC's question. */
export function grappleMoveLine(plan) {
  const names = plan.moves.map(m => esc(m.name)).join(", ");
  if (plan.kind === "exit") return loc`${names} leaves the grapple square.`;
  if (plan.kind === "second")
    return loc`${names} moves to a second opponent. Make the new Grapple check with the −4 penalty.`;
  if (plan.kind === "enter") return loc`${names} steps into the opponent's square.`;
  if (plan.kind === "throw") return loc`${names} is thrown 5 ft. and lands sprawled.`;
  if (plan.kind === "escape") return loc`${names} escapes ${plan.feet} ft.`;
  return loc`${names} move ${plan.feet} ft. together.`;
}

/**
 * Move the planned tokens in one update and mark the card entry done with its before-image for GC undo. A scripted
 * update reaches the movement hooks with method "api", which never counts as Standard Move (token-movement.mjs).
 */
async function applyGrappleMove({ plan, scene, message, stanceRound }, key, user) {
  // One movement per card entry: a second request for the same entry while the first is being applied is refused.
  const slot = `${message.uuid}:${key}`;
  if (applying.has(slot) || record(message).grappleMoved?.[key])
    throw new Refusal(loc`This grapple movement has already been made.`);
  applying.add(slot);
  try {
    await settleStoppedMove(message, key, scene, user, { claimed: true });
    return await applyOnce({ plan, scene, message, stanceRound }, key, user);
  } finally {
    applying.delete(slot);
  }
}
const applying = new Set();

/** The tokens on a scene that carry a card entry's record: the ones an earlier try at that entry moved. */
const movedFor = (message, key, scene) =>
  (scene?.tokens ?? []).filter(t => t.flags?.spycraft2?.grappleMoves?.[entryOf(message, key)]);
/**
 * A card entry's name in a token's record of unsettled movements. Each entry has its own, so a later movement of
 * the same token never writes over one whose card is still unmarked.
 */
const entryOf = (message, key) => `${message.id}_${key}`;
/** Take a card entry's record off its tokens, once the card says the movement was made or it was undone. */
async function forgetMoved(message, key, scene) {
  const updates = movedFor(message, key, scene).map(t => ({
    _id: t.id,
    ...Object.fromEntries([deletionEntry(`flags.spycraft2.grappleMoves.${entryOf(message, key)}`)])
  }));
  // Left behind, a record only matters if the card's own mark goes too, and Undo takes both off.
  if (updates.length) await scene.updateEmbeddedDocuments("Token", updates).catch(() => null);
}

/**
 * An earlier try at this entry moved its tokens and stopped before the card was marked: mark the card from what the
 * tokens carry and refuse, so they never move a second time. Checked before any planning, since the tokens may have
 * no legal square left from where they now stand. Does nothing for an entry already marked or being applied here.
 */
async function settleStoppedMove(message, key, scene, user, { claimed = false } = {}) {
  const slot = `${message.uuid}:${key}`;
  if ((!claimed && applying.has(slot)) || record(message).grappleMoved?.[key]) return;
  const moved = movedFor(message, key, scene);
  if (!moved.length) return;
  // `claimed`: the caller already holds this entry's slot.
  if (!claimed) applying.add(slot);
  try {
    await message.update({
      [`flags.spycraft2.grappleMoved.${key}`]: markFromTokens(moved, scene, user, entryOf(message, key))
    });
    await forgetMoved(message, key, scene);
  } finally {
    if (!claimed) applying.delete(slot);
  }
  throw new Refusal(
    loc`The tokens already moved for this grapple movement, so the card now shows it. The GC can undo it from the card.`
  );
}

/** The same check from a relayed request's data. */
async function settleStoppedRequest(data, user) {
  const message = await fromUuid(data.messageUuid),
    scene = (data.sceneUuid ? await fromUuid(data.sceneUuid) : null) ?? globalThis.canvas?.scene;
  if (message && scene) await settleStoppedMove(message, data.key, scene, user);
}

/**
 * The card mark for a movement whose tokens moved but whose card was never marked. The stance movement is left out:
 * whether it was counted before the stop is not known, so Undo gives none back.
 */
function markFromTokens(tokens, scene, user, entry) {
  const first = tokens[0].flags.spycraft2.grappleMoves[entry];
  return {
    kind: first.kind,
    dx: first.dx,
    dy: first.dy,
    sceneUuid: scene.uuid,
    moves: tokens.map(t => {
      const { from, to } = t.flags.spycraft2.grappleMoves[entry];
      return { uuid: t.uuid, name: t.name, from, to };
    }),
    userId: user?.id ?? "",
    at: game.time?.worldTime ?? 0
  };
}

async function applyOnce({ plan, scene, message, stanceRound }, key, user) {
  // Each token records the card entry that moved it in the same write as the move, so a repeat after a stop between
  // this write and the card's finds the movement already made.
  await scene.updateEmbeddedDocuments(
    "Token",
    plan.moves.map(m => ({
      _id: scene.tokens.find(t => t.uuid === m.uuid).id,
      x: m.to.x,
      y: m.to.y,
      flags: {
        spycraft2: {
          grappleMoves: {
            [entryOf(message, key)]: { kind: plan.kind, dx: plan.dx, dy: plan.dy, from: m.from, to: m.to }
          }
        }
      }
    }))
  );
  // The mover's own movement counts toward a capped stance's round total; a throw moves only the opponent.
  let stance = null;
  if (stanceRound && plan.kind !== "throw") {
    const mover = scene.tokens.find(t => t.uuid === plan.moves[0]?.uuid)?.actor;
    if (mover) {
      stance = { actorUuid: mover.uuid, key: stanceRound.key, feet: plan.feet };
      await mover.update({
        // The same record ordinary movement writes (token-movement.mjs). Its key is "<combat>:<round>" (or the
        // world-time round), so a total from an earlier round is replaced, not added to.
        "system.stanceRoundMovement": { version: 1, key: stanceRound.key, feet: stanceRound.feet + plan.feet }
      });
    }
  }
  const mark = {
    kind: plan.kind,
    dx: plan.dx,
    dy: plan.dy,
    sceneUuid: scene.uuid,
    moves: plan.moves.map(m => ({ uuid: m.uuid, name: m.name, from: m.from, to: m.to })),
    userId: user?.id ?? "",
    at: game.time?.worldTime ?? 0,
    ...(stance ? { stance } : {})
  };
  await message.update({ [`flags.spycraft2.grappleMoved.${key}`]: mark });
  await forgetMoved(message, key, scene);
  return mark;
}

/** Restore tokens moved by a grapple card entry and reopen the entry on the card (GC only). */
export async function undoGrappleMove(message, key) {
  try {
    if (game.user?.isGM !== true) throw new Refusal(loc`Only the GC can undo a grapple movement.`);
    const mark = record(message).grappleMoved?.[key];
    const [, index, position] = key.split("-");
    const state = exitState(record(message), index);
    if (state?.next && (mark?.kind === "escape" || (mark?.kind === "exit" && Number(position) !== state.next - 1)))
      throw new Refusal(loc`Undo the latest departure first.`);
    if (!mark?.moves?.length || !mark.sceneUuid)
      throw new Refusal(loc`This grapple movement cannot be undone from the card.`);
    const scene = await fromUuid(mark.sceneUuid);
    if (!scene) throw new Refusal(loc`The grapple's scene is no longer available.`);
    const updates = [];
    for (const move of mark.moves) {
      const token = scene.tokens.find(t => t.uuid === move.uuid);
      if (!token || !move.from) continue;
      // A token moved again since would lose that later movement: the GC moves it back by hand instead.
      if (move.to && (token.x !== move.to.x || token.y !== move.to.y))
        throw new Refusal(loc`${token.name} has moved since this grapple movement. Move the tokens back by hand.`);
      // A record of this entry still on the token goes with the move back, so the reopened entry can be used again.
      const own = token.flags?.spycraft2?.grappleMoves?.[entryOf(message, key)];
      updates.push({
        _id: token.id,
        x: move.from.x,
        y: move.from.y,
        ...(own ? Object.fromEntries([deletionEntry(`flags.spycraft2.grappleMoves.${entryOf(message, key)}`)]) : {})
      });
    }
    if (updates.length) await scene.updateEmbeddedDocuments("Token", updates);
    // Give back the stance movement this entry counted, only while it is still the same round: the key names the
    // combat and round, so after the round advances it no longer matches and nothing is given back.
    const mover = mark.stance ? await fromUuid(mark.stance.actorUuid) : null,
      round = mover?.system?.stanceRoundMovement;
    if (mark.stance && round?.key === mark.stance.key)
      await mover.update({
        "system.stanceRoundMovement": { ...round, feet: Math.max(0, round.feet - mark.stance.feet) }
      });
    const deletions = [deletionEntry(`flags.spycraft2.grappleMoved.${key}`)];
    if (mark.kind === "escape" && state?.group) deletions.push(deletionEntry(`flags.spycraft2.grappleExits.${index}`));
    await message.update(Object.fromEntries(deletions));
    const names = mark.moves.map(m => esc(m.name)).join(", ");
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker(),
      content: `<p>${loc`Undid grapple movement: ${names} returned to prior positions.`}</p>`
    });
    return true;
  } catch (error) {
    return refuseOrThrow(error);
  }
}

/**
 * The characters whose owners may use an entry's movement: the one who moves, and for an Escape granted to someone
 * else, also the winner who granted it (the recipient's owner may not see the winner's card buttons).
 */
function entitledUuids(message, key) {
  const who = grappleMoveParticipants(message, key),
    winner = record(message).grappleBenefits?.winnerUuid;
  return who.kinds.includes("escape") && winner && winner !== who.moverUuid ? [who.moverUuid, winner] : [who.moverUuid];
}

/** A player may ask for an entry's movement only when the player owns a character entitled to it. */
async function assertRequester(data, user) {
  if (String(data.key).startsWith("exit-")) throw new Refusal(loc`Only the GC can direct grapple departures.`);
  const message = await fromUuid(data.messageUuid);
  if (!message) throw new Refusal(loc`The grapple card is no longer there.`);
  for (const uuid of entitledUuids(message, data.key))
    if ((await fromUuid(uuid))?.testUserPermission?.(user, "OWNER")) return;
  throw new Refusal(loc`Only the owner of the character who moves can ask for this grapple movement.`);
}

registerRelay("grappleMove", {
  async describe(data, user) {
    await assertRequester(data, user);
    await settleStoppedRequest(data, user);
    const { plan } = await planGrappleMove(data);
    return loc`${esc(user.name)}'s grapple: ${grappleMoveLine(plan)} Allow it?`;
  },
  async run(data, user) {
    await assertRequester(data, user);
    await settleStoppedRequest(data, user);
    const planned = await planGrappleMove(data);
    await applyGrappleMove(planned, data.key, user);
    return true;
  }
});

/** Make one planned movement: directly when this user owns every moved token AND the card, otherwise through the GC. */
async function makeGrappleMove(message, key, option, tokens = {}) {
  const moverUuid = grappleMoveParticipants(message, key).moverUuid;
  const request = {
    messageUuid: message.uuid,
    key,
    kind: option.kind,
    dx: option.dx,
    dy: option.dy,
    leadTo: { x: option.lead.x, y: option.lead.y },
    sceneUuid: canvas.scene?.uuid ?? "",
    ...tokens
  };
  const planned = await planGrappleMove(request);
  const canUpdateCard = message.isOwner === true || game.user?.isGM === true;
  const ownedTokens = planned.plan.moves.every(m => planned.scene.tokens.find(t => t.uuid === m.uuid)?.isOwner);
  // A player's plan leaves GC-hidden tokens out, so with any on the scene only the GC's re-plan can tell whether the
  // square is really free.
  const moved = new Set(planned.plan.moves.map(m => m.uuid));
  const hiddenElsewhere = game.user?.isGM !== true && planned.scene.tokens.some(t => t.hidden && !moved.has(t.uuid));
  if (canUpdateCard && ownedTokens && !hiddenElsewhere) await applyGrappleMove(planned, key, game.user);
  // askGC throws when the GC declines, the request expires or fails; anything but the relay's `true` is not a move.
  else if (gcAvailable()) {
    if ((await askGC("grappleMove", request)) !== true)
      throw new Refusal(loc`The GC's client did not make this grapple movement. Move the tokens by hand.`);
  } else throw new Refusal(loc`No GC is online to record this grapple movement. Move the tokens by hand.`);
  const mover = await fromUuid(moverUuid);
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: mover }),
    content: `<p>${grappleMoveLine(planned.plan)}</p>`
  });
  return planned.plan;
}

/* -------------------------------------------- */
/*  Choosing the square on the scene             */
/* -------------------------------------------- */

/** The movement waiting for a square: { message, key, options, lead, kind, size, tokens, selectedIndex }. */
let armed = null;
let listeners = null;
/** Tokens sharing the lead token's square, made click-through while it waits so a drag picks the lead: [[token, mode]]. */
let passThrough = [];

/**
 * How a card button's movement ends when no square was chosen (Esc, another movement button, the scene closing): said
 * beside the button, so the card never claims a movement that did not happen.
 */
const cancelledOutcome = () => ({ cardStatus: loc`Not moved: no square was chosen.` });

/** Stop waiting for a square and clear the highlights. A card button still waiting is told no square was chosen. */
export function disarmGrappleMove() {
  armed?.endPick?.();
  const settle = armed?.settle;
  armed = null;
  for (const [token, mode] of passThrough) if (!token.destroyed) token.eventMode = mode;
  passThrough = [];
  try {
    canvas?.interface?.grid?.destroyHighlightLayer?.(HIGHLIGHT);
  } catch {
    /* The canvas is already gone. */
  }
  if (listeners) {
    canvas?.stage?.off?.("pointerdown" + listeners.phase, listeners.press);
    canvas?.stage?.off?.("pointerup" + listeners.phase, listeners.click);
    globalThis.removeEventListener?.("keydown", listeners.key, true);
    listeners = null;
  }
  settle?.(cancelledOutcome());
}

/** A fault in a movement nobody awaits (a click with no card button waiting): shown and logged, never unhandled. */
function reportFailure(error) {
  globalThis.ui?.notifications?.error?.(error?.message ?? String(error));
  console.error(error);
}

/** Make the movement for the chosen square, once. After a refusal, pressing the card button shows the squares again. */
async function chooseOption(option) {
  const current = armed;
  if (!current || !option) return null;
  // The card button waiting on this choice hears how the movement ended, not that it was cancelled.
  const settle = current.settle;
  current.settle = null;
  disarmGrappleMove();
  let result;
  try {
    result = await makeGrappleMove(current.message, current.key, option, current.tokens);
  } catch (error) {
    if (settle && !isRefusal(error)) return settle({ error });
    result = refuseOrThrow(error);
  }
  settle?.(result);
  return result;
}

/**
 * Light the legal squares in the theme's colours (styles/tokens.css). The selected square is told apart by more than
 * colour: it is filled more strongly and carries a solid inner square, so it reads without colour vision.
 */
function highlight(options, lead, size, selectedIndex = -1) {
  const grid = canvas.interface.grid,
    open = themeColor("--sc2-good", 0x2c6440),
    chosen = themeColor("--sc2-warn", 0x8a6410),
    edge = themeColor("--sc2-ink", 0x1b2323);
  grid.destroyHighlightLayer(HIGHLIGHT);
  grid.addHighlightLayer(HIGHLIGHT);
  const Rectangle = globalThis.PIXI?.Rectangle;
  for (const [index, option] of options.entries()) {
    const selected = index === selectedIndex;
    for (let i = 0; i < lead.width; i++)
      for (let j = 0; j < lead.height; j++)
        grid.highlightPosition(HIGHLIGHT, {
          x: option.lead.x + i * size,
          y: option.lead.y + j * size,
          color: selected ? chosen : open,
          border: edge,
          alpha: selected ? 0.5 : 0.25
        });
    if (selected && Rectangle) {
      const w = lead.width * size,
        h = lead.height * size,
        inset = Math.min(w, h) / 3;
      grid.highlightPosition(HIGHLIGHT, {
        x: option.lead.x,
        y: option.lead.y,
        color: edge,
        border: edge,
        alpha: 0.9,
        shape: new Rectangle(option.lead.x + inset, option.lead.y + inset, w - 2 * inset, h - 2 * inset)
      });
    }
  }
}

const isEditableTarget = target =>
  !!target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/**
 * Keys pressed while focus is on a control elsewhere (a button or link in a sheet or the sidebar) keep their usual
 * meaning, so Tab, Space and Enter still work there; only Esc always cancels. Focus on the grapple card itself (its
 * button keeps focus after the press) or on the page or map sends the keys to the squares.
 */
const keepsKeys = (target, message) => {
  if (isEditableTarget(target)) return true;
  if (!target?.closest?.("button, a[href], [role='button']")) return false;
  return !target.closest(`[data-message-id="${message?.id}"]`);
};

/**
 * Show the legal squares for one card entry and wait for a drag, click, or keyboard selection (Arrow keys + Enter).
 * @returns {Promise<object[]|null>} the legal plans shown
 */
export async function armGrappleMove(message, key) {
  try {
    disarmGrappleMove();
    if (!globalThis.canvas?.ready || !canvas.scene) throw new Refusal(loc`Show the grapple's scene first.`);
    // A movement already made whose card was never marked is settled first, on the client that can mark the card.
    if (!record(message).grappleMoved?.[key] && movedFor(message, key, canvas.scene).length) {
      if (message.isOwner === true || game.user?.isGM === true)
        await settleStoppedMove(message, key, canvas.scene, game.user);
      else if (gcAvailable())
        await askGC("grappleMove", { messageUuid: message.uuid, key, sceneUuid: canvas.scene.uuid });
      else throw new Refusal(loc`No GC is online to record this grapple movement. Move the tokens by hand.`);
    }
    const context = await grappleContext(message.uuid, key, canvas.scene.uuid);
    const stanceBlocks = context.who.kinds.map(k => grappleStanceRefusal(k, context.input.stanceKey));
    if (stanceBlocks.every(Boolean)) throw new Refusal(stanceBlocks[0]);
    const options = grappleMoveOptions(context.who.kinds, context.input, plan => !!wallStopped(context.scene, plan));
    if (!options.length && context.who.state)
      throw new Refusal(loc`Wait for an adjacent square to open, then try this departure again.`);
    if (!options.length)
      throw new Refusal(loc`No square is open for this grapple movement. The GC moves the tokens by hand.`);
    const kind = context.who.kinds[0],
      lead = grappleLeadToken(kind, context.input),
      size = context.input.grid.size;
    // Another request may have finished arming while this one awaited its context.
    if (armed) disarmGrappleMove();
    armed = { message, key, options, lead, kind, size, tokens: context.tokens, selectedIndex: 0 };
    highlight(options, lead, size, armed.selectedIndex);
    if (kind !== "throw") {
      // Grapplers share a square, so the opponent's token may sit on top of the one to drag.
      const own = canvas.tokens.placeables.find(p => p.document.uuid === lead.uuid);
      passThrough = canvas.tokens.placeables
        .filter(p => p !== own && p.document.x === lead.x && p.document.y === lead.y)
        .map(p => [p, p.eventMode]);
      for (const [token] of passThrough) token.eventMode = "none";
      own?.control?.({ releaseOthers: true });
    }
    // A square is chosen on release, and only by a press that did not travel: pressing a large token to start a drag
    // lands inside squares that overlap its own, and must not choose one.
    let pressedAt = null;
    // Occupied destinations consume bubbling clicks on the token before the stage sees them.
    const phase = kind === "enter" || kind === "second" ? "capture" : "";
    listeners = {
      phase,
      press: event => {
        pressedAt = event.button === 0 && armed ? event.getLocalPosition(canvas.stage) : null;
      },
      click: event => {
        const from = pressedAt;
        pressedAt = null;
        if (event.button !== 0 || !armed || !from) return;
        const point = event.getLocalPosition(canvas.stage);
        if (Math.hypot(point.x - from.x, point.y - from.y) > armed.size / 4) return;
        const option = grappleOptionAt(armed.options, point, armed.lead, armed.size);
        if (option) {
          event.stopPropagation?.();
          chooseOption(option).catch(reportFailure);
        }
      },
      key: event => {
        if (!armed) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          disarmGrappleMove();
          return;
        }
        if (keepsKeys(event.target, armed.message)) return;
        if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab"].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
          armed.selectedIndex = grappleNextOptionIndex(armed.options, armed.selectedIndex, event.key, event.shiftKey);
          highlight(armed.options, armed.lead, armed.size, armed.selectedIndex);
          return;
        }
        if (event.key === "Enter" || event.key === " ") {
          const chosen = armed.options[armed.selectedIndex];
          if (!chosen) return;
          event.preventDefault();
          event.stopPropagation();
          chooseOption(chosen).catch(reportFailure);
        }
      }
    };
    const fail = error => {
      disarmGrappleMove();
      reportFailure(error);
    };
    for (const name of ["press", "click", "key"]) listeners[name] = guardPick(listeners[name], fail);
    canvas.stage.on("pointerdown" + listeners.phase, listeners.press);
    canvas.stage.on("pointerup" + listeners.phase, listeners.click);
    globalThis.addEventListener?.("keydown", listeners.key, true);
    ui.notifications?.info(grappleMoveHint(kind));
    armed.endPick = beginMapPick();
    return options;
  } catch (error) {
    return refuseOrThrow(error);
  }
}

/**
 * A card button's movement: show the squares, then wait until one is chosen and the tokens have moved, or the choice is
 * cancelled. The button's status line stays on "Working…" until then and says how it ended, beside the button.
 * @returns {Promise<object|false|null>} the movement made, false when refused, or a cancellation status
 */
export async function grappleMoveOnMap(message, key) {
  const options = await armGrappleMove(message, key);
  if (!options?.length || !armed) return options === false ? false : null;
  const outcome = await new Promise(resolve => (armed.settle = resolve));
  if (outcome?.error) throw outcome.error;
  return outcome;
}

/** A drag of the armed lead token: onto a highlighted square it makes the grapple movement, elsewhere it is refused. */
export function grappleDragIntercept(token, movement) {
  if (!armed || armed.kind === "throw" || token.uuid !== armed.lead.uuid) return undefined;
  // Only the user's own drag or keyboard move: scripted updates (a relayed grapple move, other system repositions)
  // pass through untouched.
  if (!["dragging", "keyboard"].includes(movement.method)) return undefined;
  const to = movement.destination ?? {};
  const option = armed.options.find(o => o.lead.x === to.x && o.lead.y === to.y);
  if (!option) {
    // Only a hint: the movement still waits for a square, so this is not the card button's result.
    globalThis.ui?.notifications?.warn(loc`Drop the token on a highlighted square, or press Esc to move it normally.`);
    return false;
  }
  chooseOption(option).catch(reportFailure);
  return false;
}
movementInterceptors.add(grappleDragIntercept);
globalThis.Hooks?.on?.("canvasTearDown", disarmGrappleMove);

/** Card buttons that show the squares (and GC Undo once moved). */
export const grappleMovementContributor = {
  id: "grappleMovement",
  order: 9602,
  chatControls({ actor, message, check, user }) {
    // Each button goes to whoever owns the character who moves for it (the GC sees them all), whoever rolled the card.
    const owns = uuid =>
      !!uuid &&
      (user?.isGM === true ||
        (uuid === actor?.uuid ? actor.isOwner : globalThis.fromUuidSync?.(uuid, { strict: false })?.isOwner) === true);
    const done = check.grappleMoved ?? {};
    if (check.checkKind === "grappleSettle" && check.grappleEnter?.moverUuid) {
      if (!owns(check.grappleEnter.moverUuid)) return null;
      if (!done.enter)
        return [
          {
            label: check.grappleEnter.joining ? loc`Join the grapple on the map` : grappleMoveButtonText("enter"),
            placement: "card",
            emphasis: "primary",
            run: () => grappleMoveOnMap(message, "enter")
          }
        ];
      if (user?.isGM && done.enter.moves?.length)
        return [
          {
            label: grappleUndoButtonText("enter"),
            placement: "card",
            run: () => undoGrappleMove(message, "enter")
          }
        ];
      return null;
    }
    const award = check.checkKind === "grappleBenefits" ? check.grappleBenefits : null;
    if (!award?.winnerUuid) return null;
    const mover = index =>
      (award.benefits?.[index] === "escape" && award.eligibility?.[index]?.recipientUuid) || award.winnerUuid;
    const controls = grappleBenefitMoves(award, done)
      .filter(row => owns(mover(row.index)) || (row.benefit === "escape" && owns(award.winnerUuid)))
      .map(row => ({
        label: grappleMoveButtonText(row.benefit),
        placement: "card",
        run: () => grappleMoveOnMap(message, `benefit-${row.index}`)
      }));
    if (user?.isGM) {
      for (const [index, benefit] of award.benefits.entries()) {
        if (!GRAPPLE_BENEFIT_MOVES[benefit]) continue;
        const state = exitState(check, index);
        if (state) {
          const { group, next } = state;
          if (!group)
            controls.push({
              label: loc`Set grapple exit order`,
              placement: "card",
              run: () => chooseExits(message, index)
            });
          else if (next < group.order.length)
            controls.push({
              label: loc`Move next participant (${next + 1} of ${group.order.length})`,
              placement: "card",
              run: () => grappleMoveOnMap(message, `exit-${index}-${next}`)
            });
          if (next) {
            controls.push({
              label: loc`Undo last departure`,
              placement: "card",
              run: () => undoGrappleMove(message, `exit-${index}-${next - 1}`)
            });
            continue;
          }
        }
        if (done[`benefit-${index}`]?.moves?.length)
          controls.push({
            label: grappleUndoButtonText(benefit),
            placement: "card",
            run: () => undoGrappleMove(message, `benefit-${index}`)
          });
      }
    }
    return controls.length ? controls : null;
  }
};
