import { Refusal } from "../error-notices.mjs";
import {
  queueResourceScope,
  GC_RESOURCE_LOCK_ID,
  JOURNAL_RESOURCE_LOCK_ID,
  nativeResourceTransactionsEnabled,
  refreshWorldSetting,
  recoverResourceTransaction
} from "./transactions.mjs";
import { loc } from "../i18n.mjs";
import { systemDialog } from "../apps/dialog-theme.mjs";
import { same } from "../rules/equal.mjs";
import { esc, raw } from "../html.mjs";
import { fieldsMarkup } from "../dialog-fields.mjs";
export const playerAttendanceHint = () =>
  loc`Count the player characters in this session, guests included, and adjust the suggested team count for absences. Token owners and duplicates don't change it.`;
/** Session-scoped Game Control action dice, pp.397–398. They have no fixed die type. */
let queue = Promise.resolve();
const serialize = work => {
  const next = queue.then(work);
  queue = next.catch(() => {});
  return next;
};
const requireGC = () => {
  if (!game.user?.isGM) throw new Refusal(loc`Only the GC can manage this action-die pool.`);
};
const epoch = () => String(game.settings.get("spycraft2", "usagePeriods")?.session ?? "initial");
export function gcDiceStatus() {
  const stored = game.settings.get("spycraft2", "gcActionDice") ?? {},
    session = epoch(),
    current = stored.session === session;
  const counterReview = current && (!Number.isSafeInteger(stored.value) || stored.value < 0);
  return {
    ...stored,
    current,
    value: current && !counterReview ? stored.value : 0,
    session,
    ...(counterReview ? { counterReview: true } : {})
  };
}
export function startingGCDice(playersPresent, caliber) {
  if (
    !Number.isSafeInteger(playersPresent) ||
    playersPresent < 0 ||
    !Number.isSafeInteger(caliber) ||
    caliber < 1 ||
    caliber > 5
  )
    throw new Refusal(loc`Enter the number of player characters present and a mission Caliber from I to V.`);
  const value = playersPresent + 2 * caliber;
  if (!Number.isSafeInteger(value)) throw new Refusal(loc`The GC starting balance exceeds a safe whole number.`);
  return value;
}
const pendingSettlement = () => {
  const stored = game.settings.get("spycraft2", "gcActionDice")?.settlementReview;
  return stored?.needsReview ? stored : (game.spycraft2?.pendingGCDiceReview ?? stored);
};
const requireSettledGC = () => {
  if (pendingSettlement()?.needsReview)
    throw new Refusal(loc`Review the interrupted GC payment before changing the pool.`);
};
const requireValidBalance = (pool, { allowAwardReview = false } = {}) => {
  requireSettledGC();
  const periodReview = game.settings.get("spycraft2", "usagePeriodReview");
  if (periodReview?.needsReview || game.spycraft2?.pendingUsagePeriodReview?.needsReview)
    throw new Refusal(loc`Review the interrupted start before changing the GC action dice.`);
  if (!allowAwardReview && [...(game.actors ?? [])].some(a => a.flags?.spycraft2?.actionDieAwardReview?.needsReview))
    throw new Refusal(loc`Review the interrupted player award before changing the GC action dice.`);
  if (pool.counterReview)
    throw new Refusal(
      loc`Review the saved GC action-die balance before spending, awarding or adjusting it. Explicit pool replacement can correct it.`
    );
};
const oldestActor = (world = globalThis.game) => {
  const actors = world?.actors;
  const list =
    typeof actors?.values === "function"
      ? [...actors.values()]
      : typeof actors?.[Symbol.iterator] === "function"
        ? [...actors]
        : [];
  return (
    list
      .filter(actor => actor && !actor.isToken)
      .sort(
        (a, b) =>
          (a._stats?.createdTime ?? 0) - (b._stats?.createdTime ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      )[0] ?? null
  );
};
/** The fixed bookkeeping parent avoids introducing a dummy Actor or privileged socket handler. */
export function gcDiceController({ required = true, world = globalThis.game } = {}) {
  if (!nativeResourceTransactionsEnabled(world)) return null;
  const id = world?.settings?.get?.("spycraft2", "gcActionDice")?.controllerId,
    actor = id ? world?.actors?.get?.(id) : oldestActor(world);
  if (!actor && required)
    throw new Refusal(
      id
        ? loc`The GC resource bookkeeping actor was removed. Recover GC bookkeeping before continuing.`
        : loc`Create a character before running tracked GC operations.`
    );
  return actor ?? null;
}
export async function refreshGCDiceTransaction(controller, { allowRebind = false, world = globalThis.game } = {}) {
  if (!nativeResourceTransactionsEnabled(world)) return;
  await refreshWorldSetting("spycraft2", "usagePeriods", world);
  await refreshWorldSetting("spycraft2", "usagePeriodReview", world);
  await refreshWorldSetting("spycraft2", "gcActionDice", world);
  if (!allowRebind && controller) {
    const current = gcDiceController({ required: true, world });
    if (current.id !== controller.id)
      throw new Refusal(loc`GC resource bookkeeping changed; retry using the current controller.`);
  }
}
async function guarded(work) {
  requireGC();
  if (game.ready && !nativeResourceTransactionsEnabled())
    throw new Refusal(loc`The GC resource transaction service is unavailable. Reload the world before spending.`);
  if (!nativeResourceTransactionsEnabled()) return serialize(() => work(null));
  const controller = gcDiceController();
  return queueResourceScope(controller, GC_RESOURCE_LOCK_ID, async () => {
    await refreshGCDiceTransaction(controller);
    return work(controller);
  });
}
/**
 * Run a usage-period change under the GC pool's lock. A pool another GC's client is changing is thrown as a busy
 * refusal, never resolved as null: this always runs inside queueResources, which shows it or passes it on.
 */
export async function withGCPeriodLock(work) {
  const run = async controller => {
    await refreshGCDiceTransaction(controller);
    requireSettledGC();
    return work();
  };
  if (!nativeResourceTransactionsEnabled()) return run(null);
  const controller = gcDiceController({ required: false });
  return controller
    ? queueResourceScope(controller, GC_RESOURCE_LOCK_ID, () => run(controller), { throwBusy: true })
    : run(null);
}
/** Run a character award and its one-for-one GC gain under the shared-pool lock. */
export function withGCDicePool(work, { allowAwardReview = false } = {}) {
  return guarded(async controller => {
    const pool = withController(gcDiceStatus(), controller);
    requireValidBalance(pool, { allowAwardReview });
    if (!pool.current) throw new Refusal(loc`Set up the GC action dice for this session before awarding dice.`);
    delete pool.current;
    return work(pool, controller);
  });
}
const withController = (pool, controller) => (controller ? { ...pool, controllerId: controller.id } : pool);
export function initializeGCDice({ playersPresent, caliber, replaceExisting = false } = {}) {
  return guarded(async controller => {
    requireSettledGC();
    const periodReview = game.settings.get("spycraft2", "usagePeriodReview");
    if (periodReview?.needsReview || game.spycraft2?.pendingUsagePeriodReview?.needsReview)
      throw new Refusal(loc`Review the interrupted start before changing the GC action dice.`);
    const before = gcDiceStatus();
    if (before.current && !replaceExisting)
      throw new Refusal(
        loc`This session’s pool is already initialized. Explicitly replace it to correct the starting pool.`
      );
    const value = startingGCDice(playersPresent, caliber),
      pool = withController(
        {
          value,
          session: epoch(),
          playersPresent,
          caliber,
          lastReason: "Session start",
          startedAt: Date.now(),
          ...(before.current && before.undoRefunds ? { undoRefunds: structuredClone(before.undoRefunds) } : {}),
          ...(before.current && before.spendReceipts ? { spendReceipts: structuredClone(before.spendReceipts) } : {})
        },
        controller
      );
    await game.settings.set("spycraft2", "gcActionDice", pool);
    return pool;
  });
}
export function adjustGCDice(amount, reason) {
  return guarded(async controller => {
    const before = gcDiceStatus();
    requireValidBalance(before);
    if (!before.current) throw new Refusal(loc`Set up the GC action dice for this session first.`);
    if (!Number.isSafeInteger(amount) || !amount || !String(reason ?? "").trim())
      throw new Refusal(loc`Enter a whole-number adjustment and its rules reason.`);
    if (before.value + amount < 0) throw new Refusal(loc`Not enough GC action dice remain.`);
    if (!Number.isSafeInteger(before.value + amount))
      throw new Refusal(loc`The GC balance exceeds a safe whole number.`);
    const pool = withController(
      { ...before, value: before.value + amount, lastReason: String(reason).trim() },
      controller
    );
    delete pool.current;
    await game.settings.set("spycraft2", "gcActionDice", pool);
    return pool;
  });
}
const rawPool = () => game.settings.get("spycraft2", "gcActionDice") ?? {};
/**
 * A spend made by a step that may run again (a repaired mission operation): the debit and a receipt named for that
 * step go in one pool write, so a second run finds the receipt and charges nothing. Resolves to the receipt
 * (`{ sourceUuid, count, session }`), the earlier one when this step already paid. `session` and `scene`, when given, are the
 * play session and scene period the spend belongs to: once another has begun, it is refused.
 */
export function spendGCDiceOnce({ sourceUuid, count, reason, session = null, scene = null }) {
  return guarded(async controller => {
    if (!String(sourceUuid ?? "").trim() || !Number.isSafeInteger(count) || count < 1 || !String(reason ?? "").trim())
      throw new Refusal(loc`Enter a whole-number adjustment and its rules reason.`);
    const before = gcDiceStatus();
    requireValidBalance(before);
    if (!before.current) throw new Refusal(loc`Set up the GC action dice for this session first.`);
    const receipts = before.spendReceipts ?? [];
    if (!Array.isArray(receipts)) throw new Refusal(loc`Review the saved GC refund cards before changing this pool.`);
    const old = receipts.find(r => r.sourceUuid === sourceUuid);
    if (old) return { ...old, fresh: false };
    // Checked inside the pool's queue: a session that began while this waited is never charged for it.
    if (session !== null && String(before.session) !== String(session))
      throw new Refusal(loc`A new session has begun; this spend belongs to the one before.`);
    const sceneNow = game.settings.get("spycraft2", "usagePeriods")?.scene ?? "";
    if (scene !== null && String(sceneNow) !== String(scene))
      throw new Refusal(loc`Another scene has begun; this spend belongs to the one before.`);
    if (before.value < count) throw new Refusal(loc`Not enough GC action dice remain.`);
    const receipt = { sourceUuid, count, session: before.session };
    const pool = withController(
      {
        ...before,
        value: before.value - count,
        spendReceipts: [...receipts, receipt],
        lastReason: String(reason).trim()
      },
      controller
    );
    delete pool.current;
    await writePool(pool);
    return { ...receipt, fresh: true };
  });
}
/** A GC-reviewed legacy refund uses a durable receipt, including an explicit decision not to credit it. */
export function reviewUndoGCDice({ sourceUuid, count, session, credit, note }) {
  return guarded(async controller => {
    if (
      !String(sourceUuid ?? "").trim() ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      !String(session ?? "").trim() ||
      typeof credit !== "boolean" ||
      !String(note ?? "").trim()
    )
      throw new Refusal(loc`Confirm the original Undo card, session, amount and GC review note.`);
    const before = gcDiceStatus();
    requireValidBalance(before);
    if (!before.current)
      throw new Refusal(loc`Initialize the GC's action dice for this session before reviewing this refund.`);
    if (session !== before.session) return { sourceUuid, count, session, credit: false, outcome: "earlierSession" };
    const receipts = before.undoRefunds ?? [];
    if (!Array.isArray(receipts)) throw new Refusal(loc`Review the saved GC refund cards before changing this pool.`);
    const old = receipts.find(r => r.sourceUuid === sourceUuid);
    if (old) {
      if (old.count !== count || old.session !== session || old.credit !== credit)
        throw new Refusal(loc`This Undo refund already has a different GC decision. Review the pool.`);
      return old;
    }
    const value = before.value + (credit ? count : 0);
    if (!Number.isSafeInteger(value)) throw new Refusal(loc`The GC balance exceeds a safe whole number.`);
    const receipt = {
      sourceUuid,
      count,
      session,
      credit,
      outcome: credit ? "credited" : "declined",
      note: String(note).trim(),
      reviewerId: game.user.id
    };
    const pool = withController(
      { ...before, value, undoRefunds: [...receipts, receipt], lastReason: String(note).trim() },
      controller
    );
    delete pool.current;
    await writePool(pool);
    return receipt;
  });
}
async function writePool(pool) {
  try {
    await game.settings.set("spycraft2", "gcActionDice", pool);
  } catch (error) {
    if (!same(rawPool(), pool)) throw error;
  }
}
async function holdPayment(review, reason) {
  const held = { ...review, needsReview: true, reason: String(reason) };
  if (game.spycraft2) game.spycraft2.pendingGCDiceReview = held;
  try {
    await writePool({ ...rawPool(), settlementReview: held });
  } catch (error) {
    globalThis.ui?.notifications?.warn(loc`GC payment recovery could not be saved. Resolve it before reloading.`);
  }
}
export function spendGCDice(count, perform, { purpose = "Critical activation", messageUuid = null } = {}) {
  return guarded(async controller => {
    const before = gcDiceStatus();
    requireValidBalance(before);
    if (!before.current) throw new Refusal(loc`Set up the GC action dice for this session first.`);
    if (!Number.isSafeInteger(count) || count < 1 || count > before.value)
      throw new Refusal(loc`Choose an available positive whole number of GC action dice.`);
    const original = structuredClone(rawPool());
    const id = globalThis.foundry?.utils?.randomID?.() ?? "gc-" + Date.now() + "-" + Math.random();
    const review = {
      id,
      needsReview: true,
      session: before.session,
      before: before.value,
      count,
      purpose: String(purpose),
      messageUuid,
      at: Date.now()
    };
    const reserved = withController(
      { ...before, value: before.value - count, lastReason: purpose, settlementReview: review },
      controller
    );
    delete reserved.current;
    try {
      await writePool(reserved);
    } catch (error) {
      if (!same(rawPool(), original)) await holdPayment(review, error.message);
      throw error;
    }
    let result;
    try {
      result = await perform();
    } catch (error) {
      const current = gcDiceStatus();
      if (
        error.actionDiceSettlementReview ||
        !current.current ||
        current.session !== before.session ||
        current.counterReview ||
        !Number.isSafeInteger(current.value + count) ||
        current.settlementReview?.id !== id
      ) {
        await holdPayment(review, error.message);
        throw error;
      }
      const refund = {
        ...current,
        value: current.value + count,
        lastReason: "Refund failed transaction",
        settlementReview: { ...review, needsReview: false, outcome: "refunded" }
      };
      delete refund.current;
      try {
        await writePool(refund);
      } catch (refundError) {
        await holdPayment(review, loc`Refund could not be confirmed: ${refundError.message}`);
        throw new AggregateError([error, refundError], loc`GC payment needs review.`, { cause: refundError });
      }
      throw error;
    }
    const current = gcDiceStatus();
    if (
      !current.current ||
      current.session !== before.session ||
      current.counterReview ||
      current.settlementReview?.id !== id
    ) {
      await holdPayment(review, loc`Effect completed but payment evidence changed.`);
      throw new Refusal(loc`The effect completed; review its GC payment before further activity.`);
    }
    const settled = { ...current, settlementReview: { ...review, needsReview: false, outcome: "spent" } };
    delete settled.current;
    try {
      await writePool(settled);
    } catch (error) {
      await holdPayment(review, loc`Effect completed but final payment record could not be confirmed.`);
      throw error;
    }
    return result;
  });
}
/** p.398: a helpful ordinary hint grants the GC one die and changes no character resources. */
export async function recordGCHint(options = {}) {
  requireGC();
  let input = options;
  if (!Object.keys(input).length) {
    input = await systemDialog.input({
      window: { title: loc`Offer a helpful GC hint` },
      rejectClose: false,
      content: `<p>${loc`A helpful ordinary hint grants the GC one action die (p.398). Use the character’s free-hint response for origin or Intuition benefits instead.`}</p><label>${loc`Hint`} <textarea name="text"></textarea></label>`
    });
    if (!input) return null;
  }
  const text = String(input.text ?? "").trim();
  if (!text) throw new Refusal(loc`Enter the hint.`);
  return withGCDicePool(async pool => {
    if (!Number.isSafeInteger(pool.value + 1)) throw new Refusal(loc`The GC balance exceeds a safe whole number.`);
    const original = structuredClone(rawPool()),
      id = foundry.utils.randomID?.() ?? "hint-" + Date.now() + "-" + Math.random();
    const receipt = {
        id,
        needsReview: true,
        session: pool.session,
        before: pool.value,
        units: 1,
        direction: "gain",
        purpose: "GC hint",
        text,
        at: Date.now()
      },
      credited = { ...pool, value: pool.value + 1, lastReason: "Helpful hint", settlementReview: receipt };
    try {
      await writePool(credited);
    } catch (error) {
      if (!same(rawPool(), original)) await holdPayment(receipt, error.message);
      throw error;
    }
    let message;
    try {
      requireGC();
      message = await ChatMessage.create({
        content: "<p>" + foundry.utils.escapeHTML(text) + "</p>",
        flags: { spycraft2: { checkKind: "gcHint", receiptId: id, session: pool.session, actionDiceAllowed: false } }
      });
    } catch (error) {
      message = [...(game.messages ?? [])].find(
        m => m.flags?.spycraft2?.checkKind === "gcHint" && m.flags.spycraft2.receiptId === id
      );
      if (!message) {
        const current = gcDiceStatus();
        if (
          !current.current ||
          current.session !== pool.session ||
          current.counterReview ||
          current.value < 1 ||
          current.settlementReview?.id !== id
        ) {
          await holdPayment(receipt, error.message);
          throw error;
        }
        const restored = {
          ...current,
          value: current.value - 1,
          lastReason: "Cancelled hint",
          settlementReview: { ...receipt, needsReview: false, outcome: "cancelled" }
        };
        delete restored.current;
        try {
          await writePool(restored);
        } catch (rollback) {
          await holdPayment(receipt, loc`Hint credit restoration could not be confirmed.`);
          throw new AggregateError([error, rollback], loc`The GC hint needs review.`, { cause: rollback });
        }
        throw error;
      }
    }
    const current = gcDiceStatus();
    if (
      !current.current ||
      current.session !== pool.session ||
      current.counterReview ||
      current.settlementReview?.id !== id
    ) {
      await holdPayment(
        { ...receipt, messageUuid: message.uuid ?? message.id },
        loc`Hint was posted but its credit evidence changed.`
      );
      throw new Refusal(loc`The hint was posted; review its GC credit.`);
    }
    const settled = {
      ...current,
      settlementReview: { ...receipt, needsReview: false, outcome: "credited", messageUuid: message.uuid ?? message.id }
    };
    delete settled.current;
    try {
      await writePool(settled);
    } catch (error) {
      await holdPayment(
        { ...receipt, messageUuid: message.uuid ?? message.id },
        loc`Hint was posted but its final credit record could not be confirmed.`
      );
      throw error;
    }
    return message;
  });
}
export function reviewGCDiceSettlement(options = {}) {
  return guarded(async () => {
    const review = structuredClone(pendingSettlement());
    if (!review?.needsReview) throw new Refusal(loc`There is no interrupted GC payment to review.`);
    const before = structuredClone(rawPool()),
      session = epoch(),
      message = () =>
        game.messages?.get?.(
          String(review.messageUuid ?? "")
            .split(".")
            .at(-1)
        )?.flags?.spycraft2 ?? null,
      messageBefore = structuredClone(message());
    let input = options;
    if (!Object.keys(input).length) {
      input = await systemDialog.input({
        window: { title: loc`Review interrupted GC payment` },
        rejectClose: false,
        content: fieldsMarkup([
          {
            note: `${String(review.purpose ?? loc`GC payment`)}: ${String(review.reason ?? loc`Payment was interrupted.`)}`
          },
          {
            note: loc`Review the effect and current GC action dice. This sets the confirmed balance without adding a refund.`
          },
          {
            number: "value",
            label: loc`Confirmed current GC dice`,
            min: 0,
            value: Number.isSafeInteger(before.value) ? before.value : 0
          },
          { text: "resolution", label: loc`Resolution` }
        ])
      });
      if (!input) return null;
    }
    requireGC();
    if (
      !same(rawPool(), before) ||
      !same(pendingSettlement(), review) ||
      !same(message(), messageBefore) ||
      epoch() !== session
    )
      throw new Refusal(loc`GC payment evidence changed; reopen the review.`);
    const value =
      typeof input.value === "number"
        ? input.value
        : typeof input.value === "string" && input.value.trim()
          ? Number(input.value)
          : NaN;
    if (!Number.isSafeInteger(value) || value < 0 || !String(input.resolution ?? "").trim())
      throw new Refusal(loc`Confirm the reviewed whole-die balance and resolution.`);
    const pool = {
      ...before,
      value,
      session,
      settlementReview: {
        ...review,
        needsReview: false,
        outcome: "reviewed",
        resolution: String(input.resolution).trim(),
        reviewedBy: game.user.id,
        reviewedAt: Date.now()
      }
    };
    await writePool(pool);
    if (game.spycraft2) delete game.spycraft2.pendingGCDiceReview;
    return pool;
  });
}
export async function recoverGCBookkeeping({ confirmed = false } = {}) {
  requireGC();
  if (!confirmed) throw new Refusal(loc`Confirm that all GC resource actions have stopped before recovery.`);
  const previous = gcDiceController({ required: false }),
    controller = oldestActor();
  if (!controller) throw new Refusal(loc`Create a character before recovering GC bookkeeping.`);
  if (previous?.items.has(GC_RESOURCE_LOCK_ID))
    await recoverResourceTransaction(previous, { confirmed: true, scope: GC_RESOURCE_LOCK_ID });
  if (previous?.items.has(JOURNAL_RESOURCE_LOCK_ID))
    await recoverResourceTransaction(previous, { confirmed: true, scope: JOURNAL_RESOURCE_LOCK_ID });
  return queueResourceScope(controller, GC_RESOURCE_LOCK_ID, async () => {
    await refreshGCDiceTransaction(controller, { allowRebind: true });
    const pool = { ...(game.settings.get("spycraft2", "gcActionDice") ?? {}) };
    delete pool.current;
    pool.controllerId = controller.id;
    await game.settings.set("spycraft2", "gcActionDice", pool);
    return pool;
  });
}
/**
 * Compute attendance and Caliber suggestions for GC Action Dice setup (W5.2): separates the active mission roster from
 * distinct connected player characters, flags discrepancies explicitly, never falls back to all player-owned agents
 * when the roster is empty, and never invents silent 1/1 defaults when inputs are unknown.
 */
export function gcDiceAttendanceProposal({ mission = null, actors = null, users = null } = {}) {
  const allActors = [...(actors ?? globalThis.game?.actors ?? [])].filter(
    actor => actor?.type === "agent" && !actor.isToken && !actor.system?.companionOf?.ownerUuid
  );
  const allUsers = [...(users ?? globalThis.game?.users ?? [])];
  const teamIds = mission?.active && Array.isArray(mission?.team) ? [...new Set(mission.team)] : [];
  const rosterActors = teamIds.map(id => allActors.find(a => a.id === id)).filter(Boolean);
  const connectedIds = new Set();
  const connectedActors = [];
  for (const user of allUsers) {
    if (!user?.active || user.isGM) continue;
    const assigned =
      user.character && typeof user.character === "object"
        ? user.character
        : user.character
          ? allActors.find(a => a.id === user.character)
          : null;
    if (!assigned || assigned.type !== "agent" || assigned.system?.companionOf?.ownerUuid) continue;
    if (connectedIds.has(assigned.id)) continue;
    connectedIds.add(assigned.id);
    connectedActors.push(assigned);
  }
  const rosterCount = rosterActors.length;
  const connectedCount = connectedActors.length;
  const rosterIds = new Set(rosterActors.map(a => a.id));
  const rosterMismatch =
    rosterCount > 0 &&
    connectedCount > 0 &&
    (rosterCount !== connectedCount || connectedActors.some(a => !rosterIds.has(a.id)));
  const caliberVal = Number(mission?.caliber);
  const suggestedCaliber =
    mission?.active && Number.isSafeInteger(caliberVal) && caliberVal >= 1 && caliberVal <= 5 ? caliberVal : null;
  let suggestedPlayers = null;
  let discrepancy = "";
  if (rosterCount > 0 && connectedCount === 0) {
    suggestedPlayers = rosterCount;
  } else if (rosterCount === 0 && connectedCount > 0) {
    suggestedPlayers = connectedCount;
  } else if (rosterCount > 0 && connectedCount > 0) {
    suggestedPlayers = rosterMismatch ? connectedCount : rosterCount;
    if (rosterMismatch) {
      discrepancy = loc`Mission roster lists ${rosterCount}, while ${connectedCount} assigned player characters are connected. Confirm who is playing this session.`;
    }
  }
  return {
    rosterCount,
    connectedCount,
    rosterNames: rosterActors.map(a => a.name),
    connectedNames: connectedActors.map(a => a.name),
    suggestedPlayers,
    suggestedCaliber,
    discrepancy,
    needsExplicitEntry: suggestedPlayers === null || suggestedCaliber === null
  };
}

/** Whether a blocking UI (Welcome Tour or open modal dialog) is visible on screen (W5.2). */
export function blockingUIVisible(doc = globalThis.document) {
  if (globalThis.game?.tours?.activeTour) return true;
  if (!doc?.querySelector) return false;
  return Boolean(doc.querySelector("#tour, .tour, .tour-overlay, dialog[open], .application.dialog:not(.minimized)"));
}

const offeredSessionPeriods = new Set();
let pendingSessionOffer = false;
let pendingOfferWatcher = null;

/** Whether an uninitialized GC dice setup offer is waiting nonmodally (e.g. while Welcome Tour is visible). */
export function hasPendingGCDiceOffer() {
  return pendingSessionOffer && !gcDiceStatus().current;
}

/** Reset session-offer tracking (for tests). */
export function resetGCDiceOfferState() {
  offeredSessionPeriods.clear();
  pendingSessionOffer = false;
  if (pendingOfferWatcher) {
    clearInterval(pendingOfferWatcher);
    pendingOfferWatcher = null;
  }
}

/**
 * Queue at most one lead-GC Action Dice setup offer per session period (W5.2). Defers automatically while Welcome Tour
 * or another modal is open, surfaces a nonmodal console button meanwhile, and re-reads mission, Caliber, session
 * period, pool, and attendance after blocking UI clears and before commit.
 */
export async function offerSessionGCDiceSetup({
  isLead = () =>
    globalThis.game?.user?.isGM === true && globalThis.game?.users?.activeGM?.id === globalThis.game?.user?.id,
  missionFn = () => ({}),
  actorsFn = () => globalThis.game?.actors ?? [],
  usersFn = () => globalThis.game?.users ?? [],
  renderConsole = () => globalThis.ui?.gc?.render?.(),
  doc = globalThis.document
} = {}) {
  if (!isLead()) return null;
  const status = gcDiceStatus();
  if (status.current) {
    pendingSessionOffer = false;
    return null;
  }
  const sessionKey = status.session ?? "__default__";
  if (offeredSessionPeriods.has(sessionKey)) return null;
  offeredSessionPeriods.add(sessionKey);

  const openNow = async () => {
    if (!isLead()) {
      pendingSessionOffer = false;
      renderConsole?.();
      return null;
    }
    const freshStatus = gcDiceStatus();
    if (freshStatus.current || (freshStatus.session ?? "__default__") !== sessionKey) {
      pendingSessionOffer = false;
      renderConsole?.();
      return null;
    }
    pendingSessionOffer = false;
    const mission = missionFn();
    const proposal = gcDiceAttendanceProposal({ mission, actors: actorsFn(), users: usersFn() });
    const result = await setUpGCDice({
      playersPresent: proposal.suggestedPlayers,
      caliber: proposal.suggestedCaliber,
      attendanceNote: proposal.discrepancy
    });
    renderConsole?.();
    return result;
  };

  if (blockingUIVisible(doc)) {
    pendingSessionOffer = true;
    renderConsole?.();
    if (pendingOfferWatcher) {
      clearInterval(pendingOfferWatcher);
      pendingOfferWatcher = null;
    }
    if (typeof globalThis.setInterval === "function") {
      pendingOfferWatcher = setInterval(() => {
        if (gcDiceStatus().current || !pendingSessionOffer) {
          clearInterval(pendingOfferWatcher);
          pendingOfferWatcher = null;
          pendingSessionOffer = false;
          renderConsole?.();
          return;
        }
        if (!blockingUIVisible(doc)) {
          clearInterval(pendingOfferWatcher);
          pendingOfferWatcher = null;
          openNow().catch(error => globalThis.ui?.notifications?.warn?.(error.message));
        }
      }, 400);
    }
    return { deferred: true, session: sessionKey };
  }
  return openNow();
}

/**
 * Setting up the session's pool when a fight starts: only the two numbers it needs, the starting count worked out
 * as they change, and a notice once it is done. Unknown inputs remain blank and required rather than guessing 1/1.
 */
export async function setUpGCDice(defaults = {}) {
  requireGC();
  const status = gcDiceStatus();
  if (status.current) return null;
  // Opening the setup dialog (whether from the offer or manually) consumes any pending deferred auto-offer and stops
  // its watcher so cancelling the dialog never reopens it automatically.
  pendingSessionOffer = false;
  if (pendingOfferWatcher) {
    clearInterval(pendingOfferWatcher);
    pendingOfferWatcher = null;
  }
  offeredSessionPeriods.add(status.session ?? "__default__");
  const rawPlayers = "playersPresent" in defaults ? defaults.playersPresent : status.playersPresent;
  const rawCaliber = "caliber" in defaults ? defaults.caliber : status.caliber;
  const hasPlayers =
    rawPlayers !== null && rawPlayers !== undefined && rawPlayers !== "" && Number.isFinite(Number(rawPlayers));
  const hasCaliber =
    rawCaliber !== null && rawCaliber !== undefined && rawCaliber !== "" && Number.isFinite(Number(rawCaliber));
  const players = hasPlayers ? Math.max(0, Math.trunc(Number(rawPlayers))) : "";
  const caliber = hasCaliber ? Math.min(5, Math.max(1, Math.trunc(Number(rawCaliber)))) : "";
  const initialTotal = hasPlayers && hasCaliber ? String(startingGCDice(players, caliber)) : "—";
  const attendanceNote = String(defaults.attendanceNote ?? "").trim();
  // A roll dialog opens centred and as wide as this one. Standing left of centre, this offer still shows when the
  // GC opens an NPC's roll before answering it; in the centre the roll's dialog covered it whole.
  const viewport = Number(globalThis.window?.innerWidth) || 0,
    left = viewport ? { left: Math.max(16, Math.round((viewport - 560) / 2) - 320) } : {};
  const input = await systemDialog.input({
    window: { title: loc`Set up the GC's action dice` },
    position: { width: 560, ...left },
    rejectClose: false,
    ok: { label: loc`Set up GC action dice` },
    render: (_event, dialog) => {
      const root = dialog.element,
        total = root?.querySelector("[data-gc-dice-total]");
      const update = () => {
        const pRaw = root.querySelector('[name="playersPresent"]')?.value;
        const cRaw = root.querySelector('[name="caliber"]')?.value;
        const p = pRaw === "" || pRaw == null ? NaN : Number(pRaw),
          c = cRaw === "" || cRaw == null ? NaN : Number(cRaw);
        let count = "—";
        try {
          count = String(startingGCDice(p, c));
        } catch {
          // A number out of range shows a dash until it is corrected.
        }
        if (total) total.textContent = count;
      };
      root?.addEventListener("input", update);
      update();
    },
    content: `<p>${loc`This session's GC action dice are not set up yet. You spend them to boost NPC rolls and to activate critical hits and errors.`} ${loc`It starts with one die per player character present plus two per point of mission Caliber (p.397).`}</p>
 ${attendanceNote ? `<p class="hint" role="status">${esc(attendanceNote)}</p>` : ""}
 <label data-tooltip="${esc(playerAttendanceHint())}">${loc`Player characters present`} <input type="number" name="playersPresent" min="0" step="1" value="${players}" required /></label>
 <label data-tooltip="${esc(loc`Caliber I to V is how demanding the mission is; it is set on the mission record.`)}">${loc`Mission Caliber`} <input type="number" name="caliber" min="1" max="5" step="1" value="${caliber}" required /></label>
 <p role="status">${loc`Starting dice:`} <strong data-gc-dice-total>${initialTotal}</strong></p>`
  });
  if (!input) return null;
  if (gcDiceStatus().current) return null;
  const parsedPlayers =
    input.playersPresent === "" || input.playersPresent === null || input.playersPresent === undefined
      ? NaN
      : Number(input.playersPresent);
  const parsedCaliber =
    input.caliber === "" || input.caliber === null || input.caliber === undefined ? NaN : Number(input.caliber);
  if (
    !Number.isSafeInteger(parsedPlayers) ||
    parsedPlayers < 0 ||
    !Number.isSafeInteger(parsedCaliber) ||
    parsedCaliber < 1 ||
    parsedCaliber > 5
  ) {
    throw new Refusal(loc`Enter the number of player characters present (0 or more) and mission Caliber (1 to 5).`);
  }
  const pool = await initializeGCDice({ playersPresent: parsedPlayers, caliber: parsedCaliber });
  if (pool) ui.notifications.info(loc`GC action dice set up: ${pool.value}.`);
  return pool;
}

/** @param {object} [defaults] { playersPresent, caliber } for a pool not yet set up this session */
export async function manageGCDice(defaults = {}) {
  requireGC();
  const status = gcDiceStatus();
  const players = status.current ? status.playersPresent : (defaults.playersPresent ?? status.playersPresent),
    caliber = status.current ? status.caliber : (defaults.caliber ?? status.caliber);
  const input = await systemDialog.input({
    window: { title: loc`GC action dice` },
    rejectClose: false,
    content: fieldsMarkup([
      {
        note: loc`${pendingSettlement()?.needsReview ? loc`An interrupted GC payment needs review before further pool changes. ` : ""}Current session: ${status.counterReview ? loc`saved balance needs review` : status.current ? status.value + " dice" : loc`pool not initialized`}. Starting dice = player characters present + twice mission Caliber (p.397).`
      },
      {
        select: "action",
        label: loc`Action`,
        selected: status.current ? "adjust" : "initialize",
        options: [
          ["initialize", loc`Initialize this session`],
          ["adjust", loc`Adjust current pool`],
          ["hint", loc`Offer a helpful hint`],
          ["review", loc`Review interrupted GC payment`],
          ["recover", loc`Recover interrupted GC bookkeeping`]
        ]
      },
      raw(
        `<label data-tooltip="${esc(playerAttendanceHint())}">${loc`Player characters present`} <input type="number" name="playersPresent" min="0" value="${players ?? 1}" /></label>`
      ),
      { number: "caliber", label: loc`Mission Caliber`, min: 1, max: 5, value: caliber ?? 1 },
      { check: "replaceExisting", label: loc`Replace an already initialized pool` },
      { number: "amount", label: loc`Adjustment (positive gain or negative spend)`, value: 1 },
      { text: "reason", label: loc`Adjustment reason` },
      { check: "confirmed", label: loc`Recovery only: all GC resource actions have stopped` },
      {
        note: loc`Examples: helpful hint +1; player action-die award +1; each mission Caliber raise +2. Other costs follow their rules. A new session ends the old pool.`
      }
    ])
  });
  if (!input) return null;
  if (input.action === "hint") return recordGCHint();
  if (input.action === "review") return reviewGCDiceSettlement();
  if (input.action === "recover") return recoverGCBookkeeping({ confirmed: !!input.confirmed });
  return input.action === "initialize"
    ? initializeGCDice({
        playersPresent: Number(input.playersPresent),
        caliber: Number(input.caliber),
        replaceExisting: !!input.replaceExisting
      })
    : adjustGCDice(Number(input.amount), input.reason);
}
