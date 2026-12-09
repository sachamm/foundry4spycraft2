/**
 * Grapple forced movement on the map (p.356–357): buttons on the grapple cards that move the participants' tokens.
 * The plan comes from the card's record, never from positions the client sends; a player asks the GC's client to move
 * tokens the player does not own, and the GC's client plans the move again before applying it.
 */
import {
  GRAPPLE_DIRECTIONS,
  GRAPPLE_BENEFIT_MOVES,
  grappleBenefitMoves,
  grappleDirectionText,
  grappleMoveButtonText,
  grappleMovePlan,
  grappleMoveText,
  grappleTokenCentre,
  grappleWallBlocks
} from "../rules/grapple-movement.mjs";
import { combatMovementRules } from "../rules/combat-movement.mjs";
import { Refusal, refuseOrThrow } from "../error-notices.mjs";
import { askGC, gcAvailable, registerRelay } from "./gc-relay.mjs";
import { optionsMarkup } from "./dialog-kit.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { esc } from "../html.mjs";
import { loc } from "../i18n.mjs";

const record = message => message?.flags?.spycraft2 ?? {};

/**
 * Who moves for one entry on a grapple card: { kinds, moverUuid, targetUuid, carriedUuids }.
 * `key` is "enter" on an opening card, or "benefit-<index>" on a benefits card.
 */
export function grappleMoveParticipants(message, key) {
  const check = record(message);
  if (check.grappleMoved?.[key]) throw new Refusal(loc`This grapple movement has already been made.`);
  if (key === "enter") {
    const entry = check.checkKind === "grappleSettle" ? check.grappleEnter : null;
    if (!entry?.moverUuid || !entry.targetUuid) throw new Refusal(loc`This card does not offer grapple movement.`);
    return { kinds: ["enter"], moverUuid: entry.moverUuid, targetUuid: entry.targetUuid, carriedUuids: [] };
  }
  const award = check.checkKind === "grappleBenefits" ? check.grappleBenefits : null,
    index = Number(/^benefit-(\d+)$/.exec(key)?.[1]),
    benefit = award?.benefits?.[index],
    kinds = GRAPPLE_BENEFIT_MOVES[benefit];
  if (!kinds) throw new Refusal(loc`This card does not offer grapple movement.`);
  if (benefit === "escape")
    return {
      kinds,
      moverUuid: award.eligibility?.[index]?.recipientUuid || award.winnerUuid,
      targetUuid: "",
      carriedUuids: []
    };
  if (benefit === "throw") return { kinds, moverUuid: award.winnerUuid, targetUuid: award.loserUuid, carriedUuids: [] };
  return { kinds, moverUuid: award.winnerUuid, targetUuid: "", carriedUuids: [award.loserUuid] };
}

function snapshot(token) {
  return {
    uuid: token.uuid,
    id: token.id,
    name: token.name,
    x: token.x,
    y: token.y,
    width: token.width,
    height: token.height,
    statuses: [...(token.actor?.statuses ?? [])]
  };
}

/** The scene's grid and the part of it inside the padding. */
function sceneFrame(scene) {
  const grid = scene.grid,
    d = scene.dimensions;
  return {
    grid: { type: grid.type, size: grid.size, distance: grid.distance, units: grid.units },
    sceneRect: { x: d.sceneX, y: d.sceneY, width: d.sceneWidth, height: d.sceneHeight }
  };
}

const tokenOf = (scene, actorUuid) => (actorUuid ? scene.tokens.find(t => t.actor?.uuid === actorUuid) : null);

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

/**
 * Plan a grapple movement on a scene from a card entry and the mover's choices.
 * @param {object} request { messageUuid, key, kind, direction, squares, sceneUuid }
 */
export async function planGrappleMove(request) {
  const message = await fromUuid(request.messageUuid);
  if (!message) throw new Refusal(loc`The grapple card is no longer there.`);
  const who = grappleMoveParticipants(message, request.key);
  if (!who.kinds.includes(request.kind)) throw new Refusal(loc`Choose a movement this grapple benefit allows.`);
  const scene = (request.sceneUuid ? await fromUuid(request.sceneUuid) : null) ?? globalThis.canvas?.scene;
  if (!scene) throw new Refusal(loc`Show the grapple's scene before moving tokens.`);
  const moverToken = tokenOf(scene, who.moverUuid),
    targetToken = tokenOf(scene, who.targetUuid),
    carriedTokens = who.carriedUuids.map(uuid => tokenOf(scene, uuid));
  if (!moverToken) throw new Refusal(loc`Place this character's token on the scene shown.`);
  if (who.targetUuid && !targetToken) throw new Refusal(loc`Place the opponent's token on the scene shown.`);
  if (carriedTokens.some(t => !t)) throw new Refusal(loc`Place the opponent's token on the scene shown.`);
  const involved = new Set([moverToken, targetToken, ...carriedTokens].filter(Boolean).map(t => t.uuid));
  const frame = sceneFrame(scene);
  const plan = grappleMovePlan(request.kind, {
    ...frame,
    mover: snapshot(moverToken),
    target: targetToken ? snapshot(targetToken) : null,
    carried: carriedTokens.map(snapshot),
    others: scene.tokens.filter(t => !involved.has(t.uuid)).map(snapshot),
    direction: request.direction,
    squares: Number(request.squares),
    speed: combatMovementRules(moverToken.actor?.system ?? {}).speed ?? 0
  });
  for (const move of plan.moves) {
    const token = scene.tokens.find(t => t.uuid === move.uuid),
      from = grappleTokenCentre(token, move.from, frame.grid.size),
      to = grappleTokenCentre(token, move.to, frame.grid.size);
    if (wallBetween(scene, from, to))
      throw new Refusal(loc`A wall blocks ${token.name}'s path. Choose another direction, or the GC moves the tokens.`);
  }
  return { plan, scene, message };
}

/** A short report of a planned movement, for the chat and the GC's question. */
export function grappleMoveLine(plan) {
  const names = plan.moves.map(m => esc(m.name)).join(", ");
  if (plan.kind === "enter") return loc`${names} steps into the opponent's square.`;
  const way = esc(grappleDirectionText(plan.direction) ?? plan.direction);
  if (plan.kind === "throw") return loc`${names} is thrown 5 ft. ${way} and lands sprawled.`;
  if (plan.kind === "escape") return loc`${names} escapes ${plan.feet} ft. ${way}.`;
  return loc`${names} move ${plan.feet} ft. ${way} together.`;
}

/** Move the planned tokens in one update and mark the card entry done. Runs on a client allowed to do both. */
async function applyGrappleMove({ plan, scene, message }, key, user) {
  await scene.updateEmbeddedDocuments(
    "Token",
    plan.moves.map(m => ({ _id: scene.tokens.find(t => t.uuid === m.uuid).id, x: m.to.x, y: m.to.y }))
  );
  const mark = {
    kind: plan.kind,
    direction: plan.direction,
    squares: plan.squares,
    userId: user?.id ?? "",
    at: globalThis.game?.time?.worldTime ?? 0
  };
  if (message.isOwner || globalThis.game?.user?.isGM)
    await message.update({ [`flags.spycraft2.grappleMoved.${key}`]: mark });
  return mark;
}

/** A player may move tokens only from a card whose character the player owns. */
async function assertRequester(data, user) {
  const message = await fromUuid(data.messageUuid),
    actor = message ? await fromUuid(record(message).actorUuid) : null;
  if (!actor?.testUserPermission?.(user, "OWNER"))
    throw new Refusal(loc`Only the grapple winner's owner can ask for this movement.`);
}

registerRelay("grappleMove", {
  async describe(data, user) {
    await assertRequester(data, user);
    const { plan } = await planGrappleMove(data);
    return loc`${esc(user.name)}'s grapple: ${grappleMoveLine(plan)} Allow it?`;
  },
  async run(data, user) {
    await assertRequester(data, user);
    const planned = await planGrappleMove(data);
    await applyGrappleMove(planned, data.key, user);
    return true;
  }
});

/** Ask where to go: the movement kind (for Move), a direction and, for longer moves, how many squares. */
async function askGrappleMove(kinds, speed) {
  if (kinds.length === 1 && kinds[0] === "enter") return { kind: "enter", direction: "", squares: 1 };
  const most = Math.max(1, Math.floor((Number(speed) || 5) / 5));
  const answer = await systemDialog.input({
    window: { title: loc`Grapple movement` },
    rejectClose: false,
    ok: { label: loc`Move tokens` },
    content: optionsMarkup({
      fields: [
        kinds.length > 1
          ? { select: "kind", label: loc`Movement`, options: kinds.map(kind => [kind, grappleMoveText(kind)]) }
          : null,
        {
          select: "direction",
          label: loc`Direction`,
          options: GRAPPLE_DIRECTIONS.map(d => [d.id, grappleDirectionText(d.id)]),
          required: true
        },
        kinds.some(kind => kind === "standard" || kind === "escape")
          ? {
              number: "squares",
              label: loc`Squares (5 ft. each, up to ${most})`,
              min: 1,
              max: most,
              step: 1,
              value: 1,
              ...(kinds.length > 1 ? { when: "kind=standard" } : {})
            }
          : null,
        { note: loc`Walls and occupied squares are checked. The GC rules on hazards along the way.` }
      ]
    })
  });
  if (!answer) return null;
  return { kind: answer.kind ?? kinds[0], direction: answer.direction, squares: Number(answer.squares ?? 1) || 1 };
}

/** Run one grapple movement from a card button. */
export async function moveGrappleFromCard(message, key, options = {}) {
  try {
    const who = grappleMoveParticipants(message, key);
    const mover = await fromUuid(who.moverUuid);
    const choice =
      options.kind !== undefined
        ? options
        : await askGrappleMove(who.kinds, combatMovementRules(mover?.system ?? {}).speed);
    if (!choice) return null;
    const request = {
      messageUuid: message.uuid,
      key,
      kind: choice.kind,
      direction: choice.direction ?? "",
      squares: choice.squares ?? 1,
      sceneUuid: globalThis.canvas?.scene?.uuid ?? ""
    };
    const planned = await planGrappleMove(request);
    const owned = planned.plan.moves.every(m => planned.scene.tokens.find(t => t.uuid === m.uuid)?.isOwner);
    if (owned) await applyGrappleMove(planned, key, game.user);
    else if (gcAvailable()) await askGC("grappleMove", request);
    else throw new Refusal(loc`No GC is online to move the opponent's token. Move it by hand.`);
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: mover }),
      content: `<p>${grappleMoveLine(planned.plan)}</p>`
    });
    return planned.plan;
  } catch (error) {
    return refuseOrThrow(error);
  }
}

/** Card buttons: Step into the square on an opening card, and Move, Throw or Escape on a benefits card. */
export const grappleMovementContributor = {
  id: "grappleMovement",
  order: 9602,
  chatControls({ actor, message, check }) {
    if (!actor?.isOwner) return null;
    const done = check.grappleMoved ?? {};
    if (check.checkKind === "grappleSettle" && check.grappleEnter?.moverUuid === actor.uuid && !done.enter)
      return [
        {
          label: grappleMoveText("enter"),
          placement: "card",
          emphasis: "primary",
          run: () => moveGrappleFromCard(message, "enter")
        }
      ];
    const award = check.checkKind === "grappleBenefits" ? check.grappleBenefits : null;
    if (!award || award.winnerUuid !== actor.uuid) return null;
    return grappleBenefitMoves(award, done).map(row => ({
      label: grappleMoveButtonText(row.benefit),
      placement: "card",
      run: () => moveGrappleFromCard(message, `benefit-${row.index}`)
    }));
  }
};
