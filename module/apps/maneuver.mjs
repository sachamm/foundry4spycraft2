import { countNoun, loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { restraintActionBlock } from "../rules/restraints.mjs";
import { actorUnableToAct } from "../rules/condition-context.mjs";
import { isThreateningOpponent } from "../rules/combat-movement.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { actorToken } from "./map.mjs";
import { tokenSeen } from "./sight.mjs";
import { evaluateOpposedEligibility, resolveTargetToken } from "./opposed-picker.mjs";
import { inspectRouteAdjacency } from "./token-movement.mjs";
import { isLeadGM } from "../writers.mjs";
import { queueResources } from "../services/transactions.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { same } from "../rules/equal.mjs";

export function maneuverPair(first, second) {
  const a = first?.flags?.spycraft2,
    b = second?.flags?.spycraft2;
  if (!a?.maneuver && !b?.maneuver) return null;
  if (
    !a?.maneuver ||
    !b?.maneuver ||
    a.maneuver.action !== b.maneuver.action ||
    a.maneuver.other.uuid !== b.maneuver.own.uuid ||
    b.maneuver.other.uuid !== a.maneuver.own.uuid ||
    a.maneuver.other.actorUuid !== b.actorUuid ||
    b.maneuver.other.actorUuid !== a.actorUuid ||
    a.superseded ||
    b.superseded ||
    first.isContentVisible === false ||
    second.isContentVisible === false ||
    (a.maneuver.action !== "grapple" && a.checkId.startsWith("resist-") === b.checkId.startsWith("resist-"))
  )
    throw changed();
  verifyManeuver(a.maneuver);
  verifyManeuver(b.maneuver);
  return {
    operationId: [first.uuid, second.uuid].sort().join("/"),
    action: a.maneuver.action,
    rolls: [first, second].map(m => {
      const c = m.flags.spycraft2;
      return {
        uuid: m.uuid,
        total: c.effectiveTotal,
        dice: c.boostSpent ?? 0,
        criticalCost: c.criticalActivation?.cost ?? 0
      };
    })
  };
}
const fields = new Map([
  ["bull-rush", ["bullRushAttack", "bull-rush"]],
  ["resist-bull-rush", ["bullRush", "bull-rush"]],
  ["trip", ["tripAttack", "trip"]],
  ["counter-trip", ["tripAttack", "trip"]],
  ["resist-trip", ["trip", "trip"]],
  ["grapple", ["grapple", "grapple"]],
  ["restraint-escape", ["grapple", "grapple"]]
]);
const changed = () => new Refusal(loc`The participants or route changed. Review the opposed checks with the GC.`);
const position = t => ({ x: t.x, y: t.y, elevation: t.elevation, level: t.level });
function participant(t, action) {
  const actor = t.actor,
    s = actor.system;
  if (
    actorUnableToAct(actor) ||
    t.combatant?.isDefeated ||
    restraintActionBlock(s, { grapple: action === "grapple" }) ||
    s.postureMovement?.[action === "bull-rush" ? "bullRush" : action] === false
  )
    throw changed();
  if (
    action === "bull-rush" &&
    (actor.type === "vehicle" || s.mounted || s.vehicleOperator || t.flags?.spycraft2?.mountUuid)
  )
    throw new Refusal(loc`Resolve a mounted or vehicle Bull Rush separately.`);
  return {
    uuid: t.uuid,
    actorUuid: actor.uuid,
    ...position(t),
    width: t.width,
    height: t.height,
    size: s.size,
    posture: s.posture ?? null,
    restraints: ["held", "pinned", "sprawled", "prone"].filter(k => actor.statuses?.has(k)),
    equipment: [...(actor.items ?? [])]
      .filter(i => i.system?.equipped && i.system.carried !== false && !i.system.reserve)
      .map(i => [i.type, i.system.useHands ?? 0, !!i.system.destroyed].join("-"))
      .sort()
  };
}

export function maneuverFacts(actor, input, check) {
  const [prefix, action] = fields.get(check?.id) ?? [];
  const id = prefix && input[prefix + "OpponentUuid"];
  if (!id) return {};
  const own = actorToken(actor),
    target = globalThis.fromUuidSync?.(id),
    other = resolveTargetToken(target);
  if (!own || !other) return {};
  if (!tokenSeen(other) || other.actor?.uuid !== id || actor.uuid === id) throw changed();
  const role = check.id.startsWith("resist-") ? "defender" : "attacker";
  const { eligible, map } = evaluateOpposedEligibility(actor, target, action, {
    attackerToken: own,
    targetToken: other,
    role,
    checkId: check.id
  });
  if (!eligible || map.sizeDifference === null || map.los === false) throw changed();
  const a = own.document,
    b = other.document;
  if (a.elevation !== b.elevation || a.level !== b.level) throw changed();
  const proof = {
    action,
    checkId: check.id,
    own: participant(a, action),
    other: participant(b, action),
    threatens: isThreateningOpponent(b, a),
    threatened: isThreateningOpponent(a, b)
  };
  const patch = check.id === "restraint-escape" ? {} : { [prefix + "SizeDifference"]: map.sizeDifference };
  if (action === "trip") patch[prefix + "Adjacent"] = map.adjacent;
  if (action === "bull-rush") {
    const attacker = role === "attacker" ? a : b,
      defender = attacker === a ? b : a;
    const path = inspectRouteAdjacency(
      attacker,
      { origin: position(attacker), passed: { waypoints: [position(defender)] } },
      { bullRushTargetId: defender.id }
    );
    if (path.occupiedError || path.adjacentThreateningOpponent || path.passesThreateningAdjacency) throw changed();
    patch[prefix + "OnFootConfirmed"] = true;
    if (role === "attacker")
      Object.assign(patch, {
        bullRushAttackDistanceFeet: canvas.grid.measurePath([own.center, other.center]).distance,
        bullRushAttackOtherThreatAdjacency: false,
        bullRushAttackPassesOtherThreat: false,
        bullRushAttackTargetThreatening: proof.threatened
      });
  }
  return { patch, proof };
}
export function verifyManeuver(proof) {
  if (!proof) return;
  const actor = fromUuidSync(proof.own.actorUuid);
  const prefix = fields.get(proof.checkId)?.[0];
  const live = maneuverFacts(actor, { [prefix + "OpponentUuid"]: proof.other.actorUuid }, { id: proof.checkId });
  if (!same(live.proof, proof)) throw changed();
}
export function rushOutcome(a, d, delta) {
  const margin = a.effectiveTotal - d.effectiveTotal;
  if (!Number.isSafeInteger(margin) || !Number.isSafeInteger(delta) || delta < -1) throw changed();
  const win = a.criticalSuccess || d.criticalFailure,
    loss = d.criticalSuccess || a.criticalFailure;
  if ((win && loss) || (!win && !loss && !margin && !["won", "lost"].includes(a.opposed?.outcome))) throw changed();
  if (loss || (!win && (margin < 0 || (!margin && a.opposed.outcome === "lost"))))
    return { push: 0, back: 1, reeling: !!loss };
  return {
    push: (win ? 2 : 1) + Math.floor(Math.abs(margin) / (win ? 2 : 4)) + Math.max(delta, 0),
    back: 0,
    reeling: false
  };
}

// Sample the straight line at grid intervals. Validate both footprints at every
// step, including contact and the attacker's follow-through.
export function rushMoves(a, b, result, size, clear) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    n = Math.max(Math.abs(dx), Math.abs(dy)) / size;
  if (!Number.isSafeInteger(n) || !n || !Number.isSafeInteger(result.push) || result.push < 0 || result.push > 1000)
    throw changed();
  if (result.push && (!Number.isInteger(dx / size) || !Number.isInteger(dy / size))) throw changed();
  const point = k => ({
    x: a.x + Math.round((k * dx) / n / size) * size,
    y: a.y + Math.round((k * dy) / n / size) * size
  });
  function move(t, start, end) {
    let from = { x: t.x, y: t.y };
    for (let i = start + 1; i <= end; i++) {
      const to = point(i);
      if (!clear(t, from, to))
        throw new Refusal(loc`The Bull Rush path is obstructed. Resolve the collision with the GC (p.354).`);
      from = to;
    }
    return { uuid: t.uuid, from: position(t), to: from };
  }
  let contact = 1;
  while (contact < n && !intersects(a, point(contact), b, b, size)) contact++;
  if (intersects(a, a, b, b, size)) throw changed();
  const attacker = move(a, 0, contact);
  const defender = move(b, n, n + result.push);
  // Follow with the same displacement as the defender, starting from the
  // last non-overlapping position. On failure the attacker returns there.
  const adjacent = point(contact - 1);
  attacker.to = adjacent;
  for (let i = 1; i <= result.push; i++) {
    const p = point(n + i);
    const next = { x: adjacent.x + p.x - b.x, y: adjacent.y + p.y - b.y };
    if (!clear(a, attacker.to, next)) throw changed();
    attacker.to = next;
  }
  if (intersects(a, attacker.to, b, defender.to, size)) throw changed();
  return [attacker, defender];
}
function intersects(a, p, b, q, size) {
  return (
    p.x < q.x + (b.width ?? 1) * size &&
    q.x < p.x + (a.width ?? 1) * size &&
    p.y < q.y + (b.height ?? 1) * size &&
    q.y < p.y + (a.height ?? 1) * size
  );
}
export function rushDestinationClear(a, b, t, to, size) {
  return ![...a.parent.tokens].some(
    o => o !== a && o !== b && o.level === t.level && o.elevation === t.elevation && intersects(t, to, o, o, size)
  );
}
function plan(a, b, outcome) {
  const size = canvas.grid.size;
  if (a.parent !== canvas.scene || b.parent !== a.parent || canvas.grid.type !== 1 || canvas.grid.distance !== 5)
    throw changed();
  return rushMoves(a, b, outcome, size, (t, from, to) => {
    const w = t.width * size,
      h = t.height * size;
    if (
      !canvas.dimensions.sceneRect.contains(to.x, to.y) ||
      !canvas.dimensions.sceneRect.contains(to.x + w - 1, to.y + h - 1)
    )
      return false;
    if (!rushDestinationClear(a, b, t, to, size)) return false;
    for (let x = 0; x < w; x += size)
      for (let y = 0; y < h; y += size) {
        const center = p => ({ x: p.x + x + Math.min(size, w - x) / 2, y: p.y + y + Math.min(size, h - y) / 2 });
        if (
          CONFIG.Canvas.polygonBackends.move.testCollision(center(from), center(to), { type: "move", mode: "any" }) !==
          false
        )
          return false;
      }
    return true;
  });
}
const flags = m => m?.flags?.spycraft2;
export function validateComparison(pair, ...cards) {
  if (
    !pair ||
    pair.rolls?.length !== 2 ||
    cards.some(card => {
      const row = pair.rolls.find(r => r.uuid === card.uuid),
        live = flags(card);
      return (
        !row ||
        row.total !== live.effectiveTotal ||
        row.dice !== (live.boostSpent ?? 0) ||
        row.criticalCost !== (live.criticalActivation?.cost ?? 0)
      );
    })
  )
    throw new Refusal(loc`The rolls changed. Compare the two checks again before moving.`);
}
export async function settleRush(message, undo) {
  const check = flags(message),
    defense = fromUuidSync(check.opposed.messageUuid),
    d = flags(defense);
  const proof = check.maneuver;
  const a = fromUuidSync(proof.own.uuid),
    b = fromUuidSync(proof.other.uuid);
  if (
    !isLeadGM() ||
    !a?.actor ||
    !b?.actor ||
    !d?.bullRushDefense ||
    !check.bullRushAttack ||
    d.actorUuid !== b.actor.uuid ||
    check.actorUuid !== a.actor.uuid ||
    d.maneuver?.other.uuid !== a.uuid ||
    d.maneuver.own.uuid !== b.uuid ||
    d.superseded ||
    check.superseded ||
    message.visible === false ||
    defense.visible === false
  )
    throw changed();
  const result = undo ? check.rushGroup.result : rushOutcome(check, d, check.bullRushAttack.sizeDifference);
  if (
    !(await systemDialog.input({
      window: { title: undo ? loc`Undo Bull Rush` : loc`Apply Bull Rush` },
      rejectClose: false,
      content: `<p>${result.push ? loc`Push the defender ${result.push} ${countNoun(result.push, loc`square`, loc`squares`)} and apply Sprawled.` : result.reeling ? loc`The attacker falls back, sprawled and reeling.` : loc`The attacker falls back one square and becomes sprawled.`}</p>`
    }))
  )
    return;
  return queueResources(
    [a.actor, b.actor],
    async () => {
      const saved = flags(message).rushGroup;
      const stamp = async record => {
        for (const card of record.state === "undone" ? [defense, message] : [message, defense])
          await card.update({ "flags.spycraft2.rushGroup": record });
      };
      if (
        !isLeadGM() ||
        flags(message).opposed.messageUuid !== defense.uuid ||
        (!undo && !same(result, rushOutcome(flags(message), flags(defense), check.bullRushAttack.sizeDifference)))
      )
        throw changed();
      if (flags(defense).rushGroup && flags(defense).rushGroup.operationId !== saved?.operationId) throw changed();
      const loser = result.push ? b.actor : a.actor;
      if (undo) {
        if (
          !saved ||
          !["applied", "undoing"].includes(saved.state) ||
          saved.moves.length !== 2 ||
          saved.attack !== message.uuid ||
          saved.defense !== defense.uuid ||
          !same(saved.result, result)
        )
          throw changed();
        if (saved.state === "applied") await stamp({ ...saved, state: "undoing" });
        const restored = saved.moves.every((m, i) => {
          const t = [a, b][i];
          return m.uuid === t.uuid && t.flags?.spycraft2?.rushRestored === saved.operationId;
        });
        if (!restored) {
          const moves = saved.moves.map(m => {
            const t = fromUuidSync(m.uuid);
            if (
              ![a, b].includes(t) ||
              t.x !== m.to.x ||
              t.y !== m.to.y ||
              t.parent !== canvas.scene ||
              t.level !== m.from.level ||
              t.elevation !== m.from.elevation ||
              !rushDestinationClear(a, b, t, m.from, canvas.grid.size) ||
              !same(m.from, t.flags?.spycraft2?.rushOrigin) ||
              t.flags.spycraft2.rushOperation !== saved.operationId
            )
              throw changed();
            return {
              _id: t.id,
              x: m.from.x,
              y: m.from.y,
              "flags.spycraft2.rushRestored": saved.operationId,
              "flags.spycraft2.rushOperation": null,
              "flags.spycraft2.rushOrigin": null
            };
          });
          if (moves[0]._id !== a.id || moves[1]._id !== b.id || intersects(a, moves[0], b, moves[1], canvas.grid.size))
            throw changed();
          await a.parent.updateEmbeddedDocuments("Token", moves);
        }
        for (const e of [...loser.effects])
          if (e.flags?.spycraft2?.conditionOperation === saved.operationId) await e.delete();
        await stamp({ ...saved, state: "undone" });
        return;
      }
      if (saved && saved.state !== "prepared") throw changed();
      validateComparison(flags(message).opposed?.pair, message, defense);
      const group = saved ?? {
        operationId: foundry.utils.randomID(),
        state: "prepared",
        attack: message.uuid,
        defense: defense.uuid,
        totals: [check.effectiveTotal, d.effectiveTotal],
        result,
        moves: plan(a, b, result)
      };
      if (!same(group.result, result) || !same(group.totals, [check.effectiveTotal, d.effectiveTotal])) throw changed();
      if (!saved) {
        group.pair = maneuverPair(message, defense);
        await stamp(group);
      }
      const moved = group.moves.every(m => {
        const t = fromUuidSync(m.uuid);
        return t?.flags?.spycraft2?.rushOperation === group.operationId && t.x === m.to.x && t.y === m.to.y;
      });
      if (!moved) {
        verifyManeuver(proof);
        verifyManeuver(d.maneuver);
        validateComparison(flags(message).opposed?.pair, message, defense);
        const moves = plan(a, b, result);
        if (!same(group.moves, moves)) throw changed();
        await a.parent.updateEmbeddedDocuments(
          "Token",
          moves.map(m => ({
            _id: fromUuidSync(m.uuid).id,
            ...m.to,
            "flags.spycraft2.rushRestored": null,
            "flags.spycraft2.rushOperation": group.operationId,
            "flags.spycraft2.rushOrigin": m.from
          }))
        );
      }
      for (const condition of result.reeling ? ["sprawled", "reeling"] : ["sprawled"])
        await setConditionStatus(loser, condition, true, { operationId: group.operationId });
      await stamp({ ...group, state: "applied" });
    },
    { messages: [message, defense] }
  );
}
rollPipeline.register({
  id: "mappedManeuver",
  kinds: ["skill"],
  order: 1495,
  record: ["maneuver"],
  validate: ({ options }) => verifyManeuver(options.maneuver),
  chatControls({ message, check }) {
    if (
      !isLeadGM() ||
      !check.bullRushAttack ||
      !check.maneuver ||
      !check.opposed?.messageUuid ||
      check.rushGroup?.state === "undone"
    )
      return null;
    const undo = ["applied", "undoing"].includes(check.rushGroup?.state);
    return [{ label: undo ? loc`Undo Bull Rush` : loc`Apply Bull Rush`, run: () => settleRush(message, undo) }];
  }
});
