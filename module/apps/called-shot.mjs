import { characterName } from "../rules/token-numbers.mjs";
/** The Called Shot's Initiative Count cost on the attack card (see module/rules/called-shot.mjs). */
import { shiftCount, countRequestReason, countRequest } from "./dueling.mjs";
import { countClaims } from "../documents/actor/count-shifts.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
import { chatActionRunning } from "./chat-action-feedback.mjs";
import { distanceFeet } from "../rules/map.mjs";
import {
  aimAfterActionRefund,
  braceAfterActionRefund,
  reconcileStanceAfterMovementUndo,
  revalidateAimState,
  revalidateBraceState
} from "../rules/combat-actions.mjs";
import { actionBudget } from "../rules/action-budget.mjs";
import { primaryWriterFor } from "../writers.mjs";

/** Recently invalidated Aim/Brace records by actor UUID so a movement Undo can restore them cleanly. */
const invalidatedStances = new Map();

/** Reconcile cached invalidated Aim/Brace entries when their originating action pip is refunded (P2 #7). */
export function reconcileInvalidatedStancesAfterRefund(actorUuid, refundInfo) {
  const entry = invalidatedStances.get(actorUuid);
  if (!entry) return;
  if (entry.aim) {
    const next = aimAfterActionRefund(entry.aim, refundInfo);
    if (!next) delete entry.aim;
    else entry.aim = next;
  }
  if (entry.brace) {
    const next = braceAfterActionRefund(entry.brace, refundInfo);
    if (!next) delete entry.brace;
    else entry.brace = next;
  }
  if (!entry.aim && !entry.brace) invalidatedStances.delete(actorUuid);
}

function actionsUsedForStance(stance, combat) {
  const receipt = stance?.actionReceipt ?? stance?.actionOrigin;
  if (!receipt?.combatantUuid || !combat) return null;
  const combatant =
    combat.combatants?.find?.(c => c?.uuid === receipt.combatantUuid) ??
    globalThis.fromUuidSync?.(receipt.combatantUuid) ??
    null;
  if (!combatant) return null;
  return actionBudget(combatant.flags?.spycraft2?.actions, { round: combat.round }).used;
}

function sceneDiagonalMode(grid) {
  const rule = grid?.diagonals,
    modes = globalThis.CONST?.GRID_DIAGONALS ?? {};
  return rule === undefined
    ? "equal"
    : [modes.ALTERNATING_1, modes.ALTERNATING_2].includes(rule)
      ? "alternating"
      : [modes.EXACT, modes.APPROXIMATE].includes(rule)
        ? "exact"
        : "equal";
}

function tokenDistanceFn(grid) {
  const size = grid?.size || 100,
    feet = grid?.distance || 5,
    diagonal = sceneDiagonalMode(grid);
  const box = at => ({
    x: (at.x / size) * feet,
    y: (at.y / size) * feet,
    width: feet,
    height: feet,
    elevation: Number(at.elevation) || 0
  });
  return (from, to) => distanceFeet(box(from), box(to), { square: feet, diagonal });
}

function combatForStance(stance, fallbackCombat = null) {
  if (!stance) return fallbackCombat;
  if (stance.combatId && globalThis.game?.combats?.get) {
    return globalThis.game.combats.get(stance.combatId) ?? null;
  }
  if (stance.combatUuid && globalThis.fromUuidSync) {
    return globalThis.fromUuidSync(stance.combatUuid) ?? null;
  }
  return fallbackCombat;
}

/**
 * Reconcile a persisted Aim or Brace flag after a page reload or action-budget update.
 * Resolves each stance's own recorded combat so viewing another combat never clears a valid stance.
 */
export async function reconcileAimBraceOnReload(
  actor,
  { combat = null, tokens = [], actionsUsed = null, grid = globalThis.canvas?.grid } = {}
) {
  if (!actor?.getFlag || !actor?.unsetFlag) return { aimValid: false, braceValid: false };
  const dist = tokenDistanceFn(grid);
  const tokenByUuid = uuid =>
    tokens.find(t => t && (t.uuid === uuid || t.document?.uuid === uuid)) ?? globalThis.fromUuidSync?.(uuid) ?? null;
  const posOf = tok => {
    const doc = tok?.document ?? tok;
    if (!doc || !Number.isFinite(doc.x) || !Number.isFinite(doc.y)) return null;
    return { x: doc.x, y: doc.y, elevation: Number(doc.elevation) || 0 };
  };

  let aimValid = false;
  const aim = actor.getFlag("spycraft2", "aim");
  if (aim) {
    const aimCombat = combat ?? combatForStance(aim, null);
    const targetTok =
      aim.targetTokenUuid || aim.targetAt?.uuid ? tokenByUuid(aim.targetTokenUuid || aim.targetAt?.uuid) : null;
    const res = revalidateAimState(aim, {
      combat: aimCombat,
      requireCombat: true,
      targetPos: targetTok ? posOf(targetTok) : null,
      distanceFn: dist,
      actionsUsed: actionsUsed ?? actionsUsedForStance(aim, aimCombat)
    });
    if (!res.valid && res.ended) {
      await actor.unsetFlag("spycraft2", "aim").catch(() => null);
    } else {
      aimValid = res.valid;
    }
  }

  let braceValid = false;
  const brace = actor.getFlag("spycraft2", "brace");
  if (brace) {
    const braceCombat = combat ?? combatForStance(brace, null);
    const atkTok = brace.attackerTokenUuid ? tokenByUuid(brace.attackerTokenUuid) : null;
    const res = revalidateBraceState(brace, {
      combat: braceCombat,
      requireCombat: true,
      attackerPos: atkTok ? posOf(atkTok) : null,
      distanceFn: dist,
      actionsUsed: actionsUsed ?? actionsUsedForStance(brace, braceCombat)
    });
    if (!res.valid && res.ended) {
      await actor.unsetFlag("spycraft2", "brace").catch(() => null);
    } else {
      braceValid = res.valid;
    }
  }
  return { aimValid, braceValid };
}

/**
 * Reconcile recently invalidated Aim/Brace records when a movement Undo restores a token back to its prior position.
 */
export async function reconcileAimBraceAfterMovementUndo(
  actor,
  tokenPos,
  { kind = "both", combat = globalThis.game?.combat ?? null, actionsUsed = null, grid = globalThis.canvas?.grid } = {}
) {
  if (!actor?.uuid || !tokenPos) return { restoredAim: false, restoredBrace: false };
  const entry = invalidatedStances.get(actor.uuid);
  if (!entry) return { restoredAim: false, restoredBrace: false };
  const dist = tokenDistanceFn(grid);
  let restoredAim = false;
  let restoredBrace = false;
  if ((kind === "both" || kind === "aim") && entry.aim && !actor.getFlag?.("spycraft2", "aim")) {
    const restored = reconcileStanceAfterMovementUndo({
      kind: "aim",
      cleared: entry.aim,
      currentPos: tokenPos,
      combat,
      requireCombat: true,
      actionsUsed,
      distanceFn: dist
    });
    if (restored) {
      await actor.setFlag("spycraft2", "aim", restored).catch(() => null);
      delete entry.aim;
      restoredAim = true;
    }
  }
  if ((kind === "both" || kind === "brace") && entry.brace && !actor.getFlag?.("spycraft2", "brace")) {
    const restored = reconcileStanceAfterMovementUndo({
      kind: "brace",
      cleared: entry.brace,
      currentPos: tokenPos,
      combat,
      requireCombat: true,
      actionsUsed,
      distanceFn: dist
    });
    if (restored) {
      await actor.setFlag("spycraft2", "brace", restored).catch(() => null);
      delete entry.brace;
      restoredBrace = true;
    }
  }
  if (!entry.aim && !entry.brace) invalidatedStances.delete(actor.uuid);
  return { restoredAim, restoredBrace };
}

/** Attack cards whose Called Shot Count cost this client has already sent. */
const sentCalledShots = new Set();

rollPipeline.register({
  id: "calledShotControl",
  kinds: ["attack"],
  order: 9769,
  chatControls({ message, check, actor }) {
    const called = check.attackContext?.calledShot;
    if (!called || check.superseded || check.calledShotCount || !actor?.isOwner) return null;
    const reason = countRequestReason(message, actor, "calledShotCount");
    if (reason) return [{ label: reason, disabled: reason, run: () => null }];
    // Once sent (by the attack card itself or a press), a second press would ask the GC twice.
    const key = `${check.countContext?.triggerId}-calledShotCount`;
    // A claim only reserved has not reached the Count yet (a write failed part way): the button stays to finish it.
    const claim = countClaims(actor)[key];
    if (
      (sentCalledShots.has(message.id) && !countRequest(message, actor, "calledShotCount")) ||
      (claim && claim.state !== "reserved")
    )
      return [
        {
          label: loc`Called Shot: Initiative Count −${called.countCost}`,
          disabled: loc`Already queued for this round.`,
          run: () => null
        }
      ];
    return [
      {
        label: loc`Called Shot: Initiative Count −${called.countCost}`,
        run: () => {
          sentCalledShots.add(message.id);
          // A review cancelled, or nothing sent, leaves the button to press again.
          const reopen = () => {
            sentCalledShots.delete(message.id);
            globalThis.ui?.chat?.updateMessage?.(message);
          };
          return shiftCount(message, actor, -called.countCost, "calledShotCount", "Called Shot").then(
            result => {
              if (!result) reopen();
              return result;
            },
            error => {
              reopen();
              throw error;
            }
          );
        }
      }
    ];
  }
});

// The Count cost is part of the Called Shot: it is recorded once the attack card is posted, not left to a later press.
// The owner records this cost directly. The button stays for a card where this did not run.
globalThis.Hooks?.on?.("createChatMessage", async message => {
  const check = message?.flags?.spycraft2,
    called = check?.attackContext?.calledShot;
  if (!called?.countCost || check.superseded || check.calledShotCount || !check.countContext?.triggerId) return;
  if (message.author && message.author.id !== globalThis.game?.user?.id) return;
  const actor = globalThis.fromUuidSync?.(check.actorUuid ?? "");
  if (!actor?.isOwner) return;
  sentCalledShots.add(message.id);
  globalThis.ui?.chat?.updateMessage?.(message);
  try {
    await shiftCount(message, actor, -called.countCost, "calledShotCount", loc`Called Shot`);
  } catch (error) {
    console.warn("spycraft2 | Called Shot Count cost not recorded", error);
    // Not sent after all: the button is offered again.
    sentCalledShots.delete(message.id);
    globalThis.ui?.chat?.updateMessage?.(message);
  }
});

/*
 * An untrained attack drops the attacker's Initiative Count by 4 (p.328). It is queued as the Called Shot's cost is:
 * when the card posts if a GC is connected, else from a button on the card once one joins.
 */
const UNTRAINED_COUNT = 4;
const sentUntrained = new Set();
const untrainedDue = (check, actor) =>
  check?.checkKind === "attack" &&
  check.attackContext?.trained === false &&
  !check.superseded &&
  !check.untrainedCount &&
  !!actor?.isOwner &&
  !!actor.participatingCombat?.started;

rollPipeline.register({
  id: "untrainedCountControl",
  kinds: ["attack"],
  order: 9768,
  chatControls({ message, check, actor }) {
    if (!untrainedDue(check, actor)) return null;
    const reason = countRequestReason(message, actor, "untrainedCount");
    if (reason) return [{ label: reason, disabled: reason, run: () => null }];
    const key = `${check.countContext?.triggerId}-untrainedCount`;
    const claim = countClaims(actor)[key];
    const label = loc`Untrained: Initiative Count −${UNTRAINED_COUNT}`;
    if (
      (sentUntrained.has(message.id) && !countRequest(message, actor, "untrainedCount")) ||
      (claim && claim.state !== "reserved")
    )
      return [{ label, disabled: loc`Already sent to the GC.`, run: () => null }];
    return [
      {
        label,
        run: () => {
          sentUntrained.add(message.id);
          const reopen = () => {
            sentUntrained.delete(message.id);
            globalThis.ui?.chat?.updateMessage?.(message);
          };
          return shiftCount(message, actor, -UNTRAINED_COUNT, "untrainedCount", loc`Untrained attack`).then(
            result => {
              if (!result) reopen();
              return result;
            },
            error => {
              reopen();
              throw error;
            }
          );
        }
      }
    ];
  }
});

globalThis.Hooks?.on?.("createChatMessage", async message => {
  const check = message?.flags?.spycraft2;
  if (check?.checkKind !== "attack" || check.attackContext?.trained !== false || !check.countContext?.triggerId) return;
  if (message.author && message.author.id !== globalThis.game?.user?.id) return;
  const actor = globalThis.fromUuidSync?.(check.actorUuid ?? "");
  if (!untrainedDue(check, actor)) return;
  sentUntrained.add(message.id);
  globalThis.ui?.chat?.updateMessage?.(message);
  try {
    await shiftCount(message, actor, -UNTRAINED_COUNT, "untrainedCount", loc`Untrained attack`);
  } catch (error) {
    console.warn("spycraft2 | Untrained attack Count cost not recorded", error);
    sentUntrained.delete(message.id);
    globalThis.ui?.chat?.updateMessage?.(message);
  }
});

// Aim taken from the Your turn strip lasts while its target moves no more than 5 ft. (p.354): the first
// aimed attack names the target.
globalThis.Hooks?.on?.("createChatMessage", async message => {
  const check = message?.flags?.spycraft2;
  if (check?.checkKind !== "attack" || !check.attackContext?.aimed) return;
  if (message.author && message.author.id !== globalThis.game?.user?.id) return;
  const actor = globalThis.fromUuidSync?.(check.actorUuid ?? "");
  const aim = actor?.getFlag?.("spycraft2", "aim"),
    target = check.attackResolution?.targetUuid || check.attackContext?.targetActorUuid || "";
  if (!aim || !actor.isOwner || !target || aim.targetUuid) return;
  const token = globalThis.fromUuidSync?.(target)?.getActiveTokens?.()?.[0]?.document;
  await actor
    .setFlag("spycraft2", "aim", {
      ...aim,
      weaponUuid: aim.weaponUuid || check.weaponUuid || "",
      combatUuid: aim.combatUuid || globalThis.game?.combat?.uuid || "",
      targetUuid: target,
      targetTokenUuid: token?.uuid ?? aim.targetTokenUuid ?? "",
      origin: aim.origin ?? (token ? { x: token.x, y: token.y, elevation: Number(token.elevation) || 0 } : null),
      targetAt: token ? { uuid: token.uuid, x: token.x, y: token.y, elevation: Number(token.elevation) || 0 } : null
    })
    .catch(() => null);
});
// The target moving more than 5 ft. from where it stood ends Aim (p.354); the attacker moving ends Brace (p.355).
// A movement Undo (options.isUndo === true) reconciles and restores recently invalidated Aim/Brace when legal.
export function handleTokenMoveStances(token, changed, options = {}) {
  const moved = token.actor?.uuid;
  if (!moved || !["x", "y", "elevation"].some(key => key in (changed ?? {}))) return;
  const grid = token.parent?.grid ?? globalThis.canvas?.grid;
  const dist = tokenDistanceFn(grid);
  // Where the token is going, not where an animated move still draws it.
  const to = {
    x: changed.x ?? token._source?.x ?? token.x,
    y: changed.y ?? token._source?.y ?? token.y,
    elevation: changed.elevation ?? token._source?.elevation ?? token.elevation
  };
  // World actors and the scene's unlinked token actors, whose Aim/Brace is kept on the token's own actor.
  const actors = new Map(
    [...(globalThis.game?.actors ?? []), ...[...(token.parent?.tokens ?? [])].map(t => t.actor)]
      .filter(Boolean)
      .map(a => [a.uuid, a])
  );
  for (const actor of actors.values()) {
    if (!actor.isOwner) continue;
    const stashed = invalidatedStances.get(actor.uuid);
    if (options?.isUndo === true && stashed && primaryWriterFor(actor)?.id === globalThis.game?.user?.id) {
      if (stashed.aim && (!stashed.aim.targetTokenUuid || stashed.aim.targetTokenUuid === token.uuid)) {
        const aimCombat = combatForStance(stashed.aim, null);
        reconcileAimBraceAfterMovementUndo(actor, to, {
          kind: "aim",
          combat: aimCombat,
          actionsUsed: actionsUsedForStance(stashed.aim, aimCombat),
          grid
        }).catch(() => null);
      }
      if (
        stashed.brace &&
        (stashed.brace.attackerTokenUuid === token.uuid || (!stashed.brace.attackerTokenUuid && actor.uuid === moved))
      ) {
        const braceCombat = combatForStance(stashed.brace, null);
        reconcileAimBraceAfterMovementUndo(actor, to, {
          kind: "brace",
          combat: braceCombat,
          actionsUsed: actionsUsedForStance(stashed.brace, braceCombat),
          grid
        }).catch(() => null);
      }
    }
    const aim = actor.getFlag?.("spycraft2", "aim");
    if (aim?.targetAt && aim.targetUuid === moved) {
      // The aimed token itself: another token of the same linked actor moving leaves the Aim alone.
      if (!aim.targetAt.uuid || aim.targetAt.uuid === token.uuid) {
        const res = revalidateAimState(aim, { targetPos: to, distanceFn: dist });
        if (!res.valid && res.ended) {
          const stash = invalidatedStances.get(actor.uuid) ?? {};
          stash.aim = aim;
          invalidatedStances.set(actor.uuid, stash);
          if (primaryWriterFor(actor)?.id === globalThis.game.user.id)
            actor.unsetFlag("spycraft2", "aim").catch(() => null);
          globalThis.ui?.notifications?.info?.(
            loc`${characterName(actor)}'s Aim at ${token.name} has ended: the target moved more than 5 ft. (p.354).`
          );
        }
      }
    }
    const brace = actor.getFlag?.("spycraft2", "brace");
    if (
      brace?.origin &&
      (brace.attackerTokenUuid === token.uuid || (!brace.attackerTokenUuid && actor.uuid === moved))
    ) {
      const res = revalidateBraceState(brace, { attackerPos: to, distanceFn: dist });
      if (!res.valid && res.ended) {
        const stash = invalidatedStances.get(actor.uuid) ?? {};
        stash.brace = brace;
        invalidatedStances.set(actor.uuid, stash);
        if (primaryWriterFor(actor)?.id === globalThis.game.user.id)
          actor.unsetFlag("spycraft2", "brace").catch(() => null);
        globalThis.ui?.notifications?.info?.(
          loc`${characterName(actor)}'s Brace has ended: the attacker moved (p.355).`
        );
      }
    }
  }
}
globalThis.Hooks?.on?.("updateToken", handleTokenMoveStances);
// Revalidate persisted Aim/Brace on load after a client reload (world actors and unlinked token actors).
globalThis.Hooks?.once?.("ready", () => {
  const tokens = [...(globalThis.canvas?.tokens?.placeables ?? [])];
  const sceneActors = [...(globalThis.game?.scenes ?? [])].flatMap(s =>
    [...(s?.tokens ?? [])].map(t => t?.actor).filter(Boolean)
  );
  const allActors = new Map([...(globalThis.game?.actors ?? []), ...sceneActors].filter(Boolean).map(a => [a.uuid, a]));
  for (const actor of allActors.values()) {
    if (!actor?.isOwner) continue;
    if (actor.getFlag?.("spycraft2", "aim") || actor.getFlag?.("spycraft2", "brace")) {
      if (primaryWriterFor(actor)?.id === globalThis.game?.user?.id) {
        const grid = actor.token?.parent?.grid ?? globalThis.canvas?.grid;
        reconcileAimBraceOnReload(actor, { tokens, grid }).catch(() => null);
      }
    }
  }
});
// The aimer moving does not end Aim (p.354): only the target moving more than 5 ft. does.

// Card buttons that wait on a GC (a player's Count change) say so while none is connected: a GC joining or leaving
// redraws the system's cards drawn in the log, so those buttons follow at once.
globalThis.Hooks?.on?.("userConnected", user => {
  if (!user?.isGM || globalThis.game?.user?.isGM) return;
  const drawn = new Set(
    [...(globalThis.document?.querySelectorAll?.(".chat-message[data-message-id]") ?? [])].map(
      node => node.dataset.messageId
    )
  );
  for (const id of drawn) {
    // A card whose step is still running here keeps its "Waiting for the GC…" line and its spent button: the
    // request may be with a GC who is still connected, and its answer redraws the card.
    if (chatActionRunning(id)) continue;
    const message = globalThis.game?.messages?.get?.(id);
    const card = message?.flags?.spycraft2;
    if (
      (card?.calledShotCount === undefined && card?.attackContext?.calledShot) ||
      (card?.aimCountPending && !card.aimCount) ||
      // An untrained attack's Count −4 waits for a GC too: its button comes alive now.
      (card?.attackContext?.trained === false && !card.untrainedCount) ||
      // A damage card waiting on the GC to apply it offers its apply step again.
      card?.checkKind === "damage"
    )
      globalThis.ui?.chat?.updateMessage?.(message);
  }
});
