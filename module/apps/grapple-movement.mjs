/**
 * Grapple forced movement on the map (p.356–357). A grapple card's button shows the legal squares on the scene; the
 * user then drags the token there, or clicks a highlighted square (a throw is always a click, since the thrower does
 * not own the opponent's token). The plan comes from the card's record, never from positions the client sends; a
 * player asks the GC's client to move tokens the player does not own, and the GC's client plans the move again.
 */
import {
  GRAPPLE_BENEFIT_MOVES,
  grappleBenefitMoves,
  grappleLeadToken,
  grappleMoveButtonText,
  grappleMoveHint,
  grappleMoveOptions,
  grappleMovePlan,
  grappleOptionAt,
  grappleTokenCentre,
  grappleWallBlocks
} from "../rules/grapple-movement.mjs";
import { combatMovementRules } from "../rules/combat-movement.mjs";
import { Refusal, refuse, refuseOrThrow } from "../error-notices.mjs";
import { askGC, gcAvailable, registerRelay } from "./gc-relay.mjs";
import { movementInterceptors } from "./movement-interceptors.mjs";
import { esc } from "../html.mjs";
import { loc } from "../i18n.mjs";

const record = message => message?.flags?.spycraft2 ?? {};
const HIGHLIGHT = "spycraft2.grappleMove";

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
    name: token.name,
    x: token.x,
    y: token.y,
    width: token.width,
    height: token.height,
    statuses: [...(token.actor?.statuses ?? [])]
  };
}

/** How the scene counts diagonal steps. */
function diagonalRule(scene) {
  const modes = globalThis.CONST?.GRID_DIAGONALS ?? {},
    rule = scene.grid?.diagonals;
  return [modes.ALTERNATING_1, modes.ALTERNATING_2, modes.EXACT, modes.APPROXIMATE].includes(rule)
    ? "alternating"
    : "equal";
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
async function grappleContext(messageUuid, key, sceneUuid) {
  const message = await fromUuid(messageUuid);
  if (!message) throw new Refusal(loc`The grapple card is no longer there.`);
  const who = grappleMoveParticipants(message, key);
  const scene = (sceneUuid ? await fromUuid(sceneUuid) : null) ?? globalThis.canvas?.scene;
  if (!scene) throw new Refusal(loc`Show the grapple's scene before moving tokens.`);
  const moverToken = tokenOf(scene, who.moverUuid),
    targetToken = tokenOf(scene, who.targetUuid),
    carriedTokens = who.carriedUuids.map(uuid => tokenOf(scene, uuid));
  if (!moverToken) throw new Refusal(loc`Place this character's token on the scene shown.`);
  if ((who.targetUuid && !targetToken) || carriedTokens.some(t => !t))
    throw new Refusal(loc`Place the opponent's token on the scene shown.`);
  const involved = new Set([moverToken, targetToken, ...carriedTokens].filter(Boolean).map(t => t.uuid));
  const d = scene.dimensions,
    grid = scene.grid;
  return {
    message,
    who,
    scene,
    input: {
      grid: { type: grid.type, size: grid.size, distance: grid.distance, units: grid.units },
      sceneRect: { x: d.sceneX, y: d.sceneY, width: d.sceneWidth, height: d.sceneHeight },
      mover: snapshot(moverToken),
      target: targetToken ? snapshot(targetToken) : null,
      carried: carriedTokens.map(snapshot),
      others: scene.tokens.filter(t => !involved.has(t.uuid)).map(snapshot),
      speed: combatMovementRules(moverToken.actor?.system ?? {}).speed ?? 0,
      diagonal: diagonalRule(scene)
    }
  };
}

/**
 * Plan a grapple movement on a scene from a card entry and the chosen square.
 * @param {object} request { messageUuid, key, kind, dx, dy, sceneUuid }
 */
export async function planGrappleMove(request) {
  const context = await grappleContext(request.messageUuid, request.key, request.sceneUuid);
  if (!context.who.kinds.includes(request.kind)) throw new Refusal(loc`Choose a movement this grapple benefit allows.`);
  const plan = grappleMovePlan(request.kind, { ...context.input, dx: Number(request.dx), dy: Number(request.dy) });
  const stopped = wallStopped(context.scene, plan);
  if (stopped) throw new Refusal(loc`A wall blocks ${stopped.name}'s path. Choose another square.`);
  return { plan, scene: context.scene, message: context.message };
}

/** A short report of a planned movement, for the chat and the GC's question. */
export function grappleMoveLine(plan) {
  const names = plan.moves.map(m => esc(m.name)).join(", ");
  if (plan.kind === "enter") return loc`${names} steps into the opponent's square.`;
  if (plan.kind === "throw") return loc`${names} is thrown 5 ft. and lands sprawled.`;
  if (plan.kind === "escape") return loc`${names} escapes ${plan.feet} ft.`;
  return loc`${names} move ${plan.feet} ft. together.`;
}

/** Move the planned tokens in one update and mark the card entry done. Runs on a client allowed to do both. */
async function applyGrappleMove({ plan, scene, message }, key, user) {
  await scene.updateEmbeddedDocuments(
    "Token",
    plan.moves.map(m => ({ _id: scene.tokens.find(t => t.uuid === m.uuid).id, x: m.to.x, y: m.to.y }))
  );
  const mark = { kind: plan.kind, dx: plan.dx, dy: plan.dy, userId: user?.id ?? "", at: game.time?.worldTime ?? 0 };
  if (message.isOwner || game.user?.isGM) await message.update({ [`flags.spycraft2.grappleMoved.${key}`]: mark });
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

/** Make one planned movement: directly when this user owns every moved token, otherwise through the GC. */
async function makeGrappleMove(message, key, option) {
  const moverUuid = grappleMoveParticipants(message, key).moverUuid;
  const request = {
    messageUuid: message.uuid,
    key,
    kind: option.kind,
    dx: option.dx,
    dy: option.dy,
    sceneUuid: canvas.scene?.uuid ?? ""
  };
  const planned = await planGrappleMove(request);
  const owned = planned.plan.moves.every(m => planned.scene.tokens.find(t => t.uuid === m.uuid)?.isOwner);
  if (owned) await applyGrappleMove(planned, key, game.user);
  else if (gcAvailable()) await askGC("grappleMove", request);
  else throw new Refusal(loc`No GC is online to move the opponent's token. Move it by hand.`);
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

/** The movement waiting for a square: { message, key, options, lead, kinds, gridSize }. */
let armed = null;
let listeners = null;
/** Tokens sharing the lead token's square, made click-through while it waits so a drag picks the lead: [[token, mode]]. */
let passThrough = [];

/** Stop waiting for a square and clear the highlights. */
export function disarmGrappleMove() {
  armed = null;
  for (const [token, mode] of passThrough) if (!token.destroyed) token.eventMode = mode;
  passThrough = [];
  try {
    canvas?.interface?.grid?.destroyHighlightLayer?.(HIGHLIGHT);
  } catch {
    /* The canvas is already gone. */
  }
  if (listeners) {
    canvas?.stage?.off?.("pointerdown", listeners.click);
    globalThis.removeEventListener?.("keydown", listeners.key);
    listeners = null;
  }
}

/** Make the movement for the chosen square, once; after a refusal the button shows the squares again. */
async function chooseOption(option) {
  const current = armed;
  if (!current || !option) return null;
  try {
    disarmGrappleMove();
    return await makeGrappleMove(current.message, current.key, option);
  } catch (error) {
    return refuseOrThrow(error);
  }
}

function highlight(options, lead, size) {
  const grid = canvas.interface.grid;
  grid.destroyHighlightLayer(HIGHLIGHT);
  grid.addHighlightLayer(HIGHLIGHT);
  for (const option of options)
    for (let i = 0; i < lead.width; i++)
      for (let j = 0; j < lead.height; j++)
        grid.highlightPosition(HIGHLIGHT, {
          x: option.lead.x + i * size,
          y: option.lead.y + j * size,
          color: 0x3aa655,
          border: 0x1f6b33
        });
}

/**
 * Show the legal squares for one card entry and wait for a drag or click there.
 * @returns {Promise<object[]|null>} the legal plans shown
 */
export async function armGrappleMove(message, key) {
  try {
    disarmGrappleMove();
    if (!globalThis.canvas?.ready || !canvas.scene) throw new Refusal(loc`Show the grapple's scene first.`);
    const context = await grappleContext(message.uuid, key, canvas.scene.uuid);
    const options = grappleMoveOptions(context.who.kinds, context.input, plan => !!wallStopped(context.scene, plan));
    if (!options.length)
      throw new Refusal(loc`No square is open for this grapple movement. The GC moves the tokens by hand.`);
    const kind = context.who.kinds[0],
      lead = grappleLeadToken(kind, context.input),
      size = context.input.grid.size;
    highlight(options, lead, size);
    armed = { message, key, options, lead, kind, size };
    if (kind !== "throw") {
      // Grapplers share a square, so the opponent's token may sit on top of the one to drag.
      const own = canvas.tokens.placeables.find(p => p.document.uuid === lead.uuid);
      passThrough = canvas.tokens.placeables
        .filter(p => p !== own && p.document.x === lead.x && p.document.y === lead.y)
        .map(p => [p, p.eventMode]);
      for (const [token] of passThrough) token.eventMode = "none";
      own?.control?.({ releaseOthers: true });
    }
    listeners = {
      click: event => {
        if (event.button !== 0 || !armed) return;
        const option = grappleOptionAt(armed.options, event.getLocalPosition(canvas.stage), armed.lead, armed.size);
        if (option) {
          event.stopPropagation?.();
          chooseOption(option);
        }
      },
      key: event => {
        if (event.key === "Escape") disarmGrappleMove();
      }
    };
    canvas.stage.on("pointerdown", listeners.click);
    globalThis.addEventListener?.("keydown", listeners.key);
    ui.notifications?.info(grappleMoveHint(kind));
    return options;
  } catch (error) {
    return refuseOrThrow(error);
  }
}

/** A drag of the armed lead token: onto a highlighted square it makes the grapple movement, elsewhere it is refused. */
export function grappleDragIntercept(token, movement) {
  if (!armed || armed.kind === "throw" || token.uuid !== armed.lead.uuid) return undefined;
  const to = movement.destination ?? {};
  const option = armed.options.find(o => o.lead.x === to.x && o.lead.y === to.y);
  if (!option) {
    refuse(loc`Drop the token on a highlighted square, or press Esc to move it normally.`);
    return false;
  }
  chooseOption(option);
  return false;
}
movementInterceptors.add(grappleDragIntercept);
globalThis.Hooks?.on?.("canvasTearDown", disarmGrappleMove);

/** Card buttons that show the squares: Step into the square on an opening card, Move, Throw or Escape on a benefits card. */
export const grappleMovementContributor = {
  id: "grappleMovement",
  order: 9602,
  chatControls({ actor, message, check }) {
    if (!actor?.isOwner) return null;
    const done = check.grappleMoved ?? {};
    if (check.checkKind === "grappleSettle" && check.grappleEnter?.moverUuid === actor.uuid && !done.enter)
      return [
        {
          label: grappleMoveButtonText("enter"),
          placement: "card",
          emphasis: "primary",
          run: () => armGrappleMove(message, "enter")
        }
      ];
    const award = check.checkKind === "grappleBenefits" ? check.grappleBenefits : null;
    if (!award || award.winnerUuid !== actor.uuid) return null;
    return grappleBenefitMoves(award, done).map(row => ({
      label: grappleMoveButtonText(row.benefit),
      placement: "card",
      run: () => armGrappleMove(message, `benefit-${row.index}`)
    }));
  }
};
