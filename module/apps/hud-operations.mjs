import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
import { queueResources } from "../services/transactions.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { presetDuration } from "../rules/timers.mjs";
import { shakenStateFromActor } from "../rules/shaken.mjs";
import { standUpPlan } from "../rules/combat-movement.mjs";
import { actorUnableToAct } from "../rules/condition-context.mjs";
import { combatStamp, staleStampReason } from "./turn-guard.mjs";
import { recordReplacementPatch } from "../rules/record-patch.mjs";
import { snapshot, undoEntry, postUndo, withUndo } from "./undo.mjs";
import { spendWeaponShots } from "./ammunition-use.mjs";
import { actingCombatantFor, triggeredReadied, giveBackAction, sameReadySpend } from "../rules/action-budget.mjs";

export const postures = ["crouched", "prone", "sprawled"];
export const canUse = actor => actor?.isOwner === true && ["agent", "npc"].includes(actor.type);
export function guardActor(actor, stamp, gc = false) {
  if (!canUse(actor) || (gc && !game.user.isGM)) throw new Refusal(loc`You no longer have permission for this action.`);
  const stale = staleStampReason(stamp);
  if (stale || JSON.stringify(stamp) !== JSON.stringify(combatStamp(actor)))
    throw new Refusal(stale || loc`The fight changed. Choose again.`);
}

export function postureChoices(actor, stamp) {
  if (!canUse(actor) || actorUnableToAct(actor) || (stamp && stamp.actingId !== stamp.combatantId)) return [];
  const plan = standUpPlan(actor),
    choices = [];
  if (!stamp || stamp.halfActionsLeft > 0) {
    if (!plan.fromPostures.includes("crouched")) choices.push({ id: "crouched", label: loc`Crouch`, cost: "half" });
    if (!plan.fromPostures.includes("prone")) choices.push({ id: "prone", label: loc`Drop prone`, cost: "half" });
  }
  if (plan.canStandUp && (!stamp || stamp.halfActionsLeft > 0 || plan.actionCost === "free"))
    choices.push({ id: "standing", label: loc`Stand up`, cost: plan.actionCost });
  return choices;
}

// A bare actor status can be edited. Never rewrite item grants, compound effects or a rule's source ledger.
function editable(actor, id) {
  const sources = [...(actor.appliedEffects ?? actor.effects ?? [])].filter(
    e => !e.disabled && !e.isSuppressed && e.statuses?.has(id)
  );
  const [effect] = sources;
  if (
    sources.length !== 1 ||
    ![...(actor.effects ?? [])].includes(effect) ||
    effect.origin ||
    effect.statuses.size !== 1 ||
    effect.changes?.length ||
    effect.flags?.spycraft2?.shakenApplication
  )
    throw new Refusal(loc`Review the originating effects before changing this condition.`);
  return effect;
}
const status = id => CONFIG.statusEffects.find(e => e.id === id);
export const conditionName = id => game.i18n.localize(status(id)?.name ?? id);

export async function changePosture(actor, stamp, { id, label, cost }, override = false) {
  const { standUp } = await import("./combat-actions.mjs");
  const { clearActionFlatFooted, spendTurnAction } = await import("./gc/combat.mjs");
  return queueResources([actor], async () => {
    guardActor(actor, stamp, override);
    if (
      ![...postures, "standing"].includes(id) ||
      (!override && !postureChoices(actor, stamp).some(p => p.id === id && p.cost === cost))
    )
      throw new Refusal(loc`That posture change is no longer available.`);
    const old = standUpPlan(actor).fromPostures.filter(p => p !== id);
    const originals = old.map(p => editable(actor, p).toObject());
    const record = (actors, title, work) =>
      withUndo(actors, title, async () => {
        const transition = async () => {
          try {
            return await work();
          } catch (error) {
            const missing = originals.filter(data => ![...actor.effects].some(e => e.id === data._id));
            if (missing.length) await actor.createEmbeddedDocuments("ActiveEffect", missing, { keepId: true });
            throw error;
          }
        };
        if (override || !stamp || cost === "free") return transition();
        const combat = actor.participatingCombat,
          c = combat?.combatant;
        if (!c?.isOwner || c.id !== stamp.combatantId || combat.id !== stamp.combatId)
          throw new Refusal(loc`That posture change is no longer available.`);
        const before = structuredClone(c.flags?.spycraft2?.actions ?? null);
        const payment = await spendTurnAction(c, cost, { label });
        if (!payment?.ok) throw new Refusal(loc`That posture change is no longer available.`);
        const sameTurn = () =>
          combat.started && combat.round === stamp.round && combat.turn === stamp.turn && combat.combatant === c;
        try {
          if (!sameTurn() || !canUse(actor)) throw new Refusal(loc`That posture change is no longer available.`);
          await transition();
        } catch (error) {
          if (sameTurn() && JSON.stringify(c.flags?.spycraft2?.actions) === JSON.stringify(payment.state))
            await c.update({ "flags.spycraft2.actions": before });
          throw error;
        }
        if (id !== "standing" && sameTurn()) await clearActionFlatFooted(actor, combat);
      });
    if (!override && id === "standing") return standUp(actor, { locked: true, record });
    return record([actor], label, async () => {
      for (const p of old) await setConditionStatus(actor, p, false, { label: conditionName(p) });
      if (id !== "standing") await setConditionStatus(actor, id, true, { label: conditionName(id) });
    });
  });
}

export function scopeFor(actor, controlled, all) {
  const tokens = all ? controlled : [];
  const actors = all ? tokens.map(t => t.actor) : [actor];
  if (!actors.length || !actors.every(canUse)) throw new Refusal(loc`Choose only tokens you own.`);
  return [...new Map(actors.map(a => [a.uuid, a])).values()].map(a => ({ actor: a, stamp: combatStamp(a) }));
}

export function gradeLabel(actor) {
  const state = shakenStateFromActor(actor);
  return state.needsReview ? state.label : loc`Shaken ${["0", "I", "II", "III", "IV"][state.grade]} of IV`;
}

function planStep(actor, delta) {
  const { needsReview, grade, sources, totalGrade } = shakenStateFromActor(actor);
  if (needsReview || totalGrade > 4) throw new Refusal(loc`Review the Shaken sources first.`);
  if (grade + delta < 0 || grade + delta > 4) return null;
  const own = [...(actor.effects ?? [])].find(
    e =>
      sources.some(s => s.id === e.id) &&
      !e.origin &&
      !e.flags?.spycraft2?.shakenApplication &&
      !e.disabled &&
      !e.isSuppressed &&
      e.statuses?.size === 1 &&
      !e.changes?.length
  );
  if (!own) {
    if (delta < 0) throw new Refusal(loc`Review the source that grants Shaken.`);
    return () =>
      setConditionStatus(actor, "shaken-1", true, { label: conditionName("shaken-1"), independentSource: true });
  }
  const next = sources.find(s => s.id === own.id).grade + delta;
  if (!next) return () => actor.deleteEmbeddedDocuments("ActiveEffect", [own.id]);
  const id = "shaken-" + next;
  return () =>
    own.update({ statuses: [id], name: conditionName(id), img: status(id).img, "flags.spycraft2.shakenGrade": next });
}

export async function applyPalette(scope, { id, active, duration, delta }, validate = () => {}) {
  if (
    delta !== 1 &&
    delta !== -1 &&
    (!status(id) || postures.includes(id) || id.startsWith("shaken-") || typeof active !== "boolean")
  )
    throw new Refusal(loc`Choose a condition from the list.`);
  const label = delta ? loc`Shaken` : conditionName(id);
  return queueResources(
    scope.map(row => row.actor),
    async () => {
      validate();
      const plans = scope.map(({ actor, stamp }) => {
        guardActor(actor, stamp);
        if (delta) return planStep(actor, delta);
        if (active && duration && actor.statuses.has(id))
          throw new Refusal(loc`Remove the existing condition before applying a timer.`);
        if (!active) {
          // Aggregate flags also include ordinary statuses. Only the underlying causes prevent removal.
          const leap = actor.system.mentalLeapState;
          if (
            (id === "exhausted" && leap?.rows?.some(row => row.phase === "exhausted")) ||
            (id === "unconscious" && leap?.unconsciousCauses?.length)
          )
            throw new Refusal(loc`Review Mental Leap before clearing this condition.`);
          if (actor.statuses.has(id)) editable(actor, id);
        }
        return () => setConditionStatus(actor, id, active, { label, duration: presetDuration(duration) });
      });
      for (const [i, { actor, stamp }] of scope.entries()) {
        validate();
        guardActor(actor, stamp);
        if (plans[i]) await withUndo([actor], label, plans[i]);
      }
    }
  );
}

async function refundReservation(c, round, id) {
  const { reconcileActionRefund } = await import("./gc/combat.mjs");
  let state = c.flags?.spycraft2?.actions;
  if (state?.round !== round) return;
  const indices = [];
  for (let i = state.used - 1; i >= 0; i--) {
    if (state.reservations?.[i] !== id) continue;
    indices.push(i);
    state = giveBackAction(state, i);
  }
  if (!indices.length) return;
  await c.update({ "flags.spycraft2.actions": state });
  for (const index of indices) await reconcileActionRefund(c, index, round);
}

// Reserve the final declared cost before posting. The roll pipeline takes its own
// actor locks, so release ours while it runs. A failed post may only undo our mark.
export async function commitHudAttack(actor, stamp, cost, post, validate) {
  const { spendTurnAction, clearActionFlatFooted } = await import("./gc/combat.mjs");
  validate();
  if (!stamp || !cost) return post();
  const combat = actor.participatingCombat,
    interrupted = combat?.combatant,
    c = actingCombatantFor(combat),
    ready = triggeredReadied(c, combat);
  const label = loc`Attack`;
  const stale = () => new Refusal(loc`The attack time changed. Check this turn’s actions.`);
  const sameTurn = () =>
    combat?.started && combat.round === stamp.round && combat.turn === stamp.turn && combat.combatant === interrupted;
  const reservation = await queueResources(
    [actor],
    async () => {
      validate();
      if (
        !sameTurn() ||
        !c?.isOwner ||
        c !== actingCombatantFor(combat) ||
        ready !== triggeredReadied(c, combat) ||
        c.id !== stamp.combatantId ||
        (ready ? 1 : stamp.halfActionsLeft) < (cost === "full" ? 2 : 1)
      )
        throw stale();
      const before = snapshot(actor);
      const id = globalThis.foundry?.utils?.randomID?.() ?? globalThis.crypto.randomUUID();
      const fired = ready
        ? { ...structuredClone(c.flags.spycraft2.readiedTriggered), used: true, hudAttackId: id }
        : null;
      const result = await spendTurnAction(c, cost, {
        label,
        reservation: id,
        extraUpdate: ready ? { "flags.spycraft2.readiedTriggered.hudAttackId": id } : null
      });
      if (!result?.ok) throw stale();
      return {
        id,
        fired,
        before: ready ? [] : before.combatants,
        after: ready ? [] : snapshot(actor).combatants
      };
    },
    { throwBusy: true }
  );
  let posted, payment, ammoEntry;
  try {
    if (!sameTurn()) throw stale();
    posted = await post((id, shots, options) => {
      payment = { id, shots, options };
    });
    if (posted && payment) {
      await queueResources(
        [actor],
        async () => {
          const weapon = actor.items.get(payment.id);
          if (!actor.isOwner || !weapon?.isOwner) throw stale();
          await spendWeaponShots(weapon, payment.shots, {
            ...payment.options,
            onPaid: entry => {
              ammoEntry = entry;
            }
          });
        },
        { throwBusy: true }
      );
    }
    return posted;
  } finally {
    if (!posted) {
      await queueResources(
        [actor],
        async () => {
          const flags = c.flags?.spycraft2;
          if (!sameTurn()) throw stale();
          if (ready) {
            if (!sameReadySpend(flags?.readiedTriggered, reservation.fired)) throw stale();
            return c.update({
              "flags.spycraft2.readiedTriggered.used": false,
              "flags.spycraft2.readiedTriggered.hudAttackId": null
            });
          }
          // Refund only this attack, even when another refund shifted its pips.
          await refundReservation(c, stamp.round, reservation.id);
        },
        { throwBusy: true }
      );
    } else {
      // Only the clearing step belongs to this note. The posted roll may have changed other resources.
      const before = snapshot(actor);
      if (!ready && sameTurn()) await clearActionFlatFooted(actor, combat);
      const entry = undoEntry(
        actor,
        { ...before, combatants: reservation.before },
        { ...snapshot(actor), combatants: reservation.after },
        ready
          ? { combat: combat.id, id: c.id, readySpend: { interrupted: stamp.actingId, fired: reservation.fired } }
          : null
      );
      const entries = [ammoEntry, entry].filter(Boolean);
      if (entries.length) await postUndo(label, entries).catch(error => ui.notifications.warn(error.message));
    }
  }
}

/** Aim and Brace reserve their own pips before writing the stance. Only this receipt can be rolled back. */
export async function commitHudStance(actor, stamp, state, validate, key = "aim") {
  const { spendTurnAction, clearActionFlatFooted } = await import("./gc/combat.mjs");
  return queueResources(
    [actor],
    async () => {
      validate();
      const combat = actor.participatingCombat,
        c = combat?.combatant,
        cost = state.actionCost,
        need = cost === "full" ? 2 : 1;
      const stale = () =>
        new Refusal(
          key === "brace"
            ? loc`The fight changed. Choose again.`
            : loc`The turn or Aim cost changed. Choose the target again on the current turn.`
        );
      const current = () =>
        stamp &&
        canUse(actor) &&
        c?.isOwner &&
        combat.started &&
        actor.participatingCombat === combat &&
        combat.id === stamp.combatId &&
        combat.round === stamp.round &&
        combat.turn === stamp.turn &&
        combat.combatant === c &&
        actingCombatantFor(combat) === c &&
        c.id === stamp.combatantId &&
        !triggeredReadied(c, combat);
      if (!current() || stamp.halfActionsLeft < need) throw stale();
      const before = snapshot(actor),
        label = key === "brace" ? loc`Brace` : loc`Aim`;
      const read = () => actor.getFlag("spycraft2", key);
      const prior = structuredClone(read());
      const id = globalThis.foundry?.utils?.randomID?.() ?? globalThis.crypto.randomUUID();
      const next = { ...state, actionReceipt: { ...state.actionReceipt, receiptId: id } };
      const matches = () =>
        Object.entries(next).every(([key, value]) => JSON.stringify(read()?.[key]) === JSON.stringify(value));
      const actions = () => c.flags?.spycraft2?.actions;
      const paid = () =>
        actions()?.round === stamp.round &&
        Array.from({ length: need }, (_, i) => state.actionReceipt.firstPip + i).every(
          i => actions().reservations?.[i] === id
        );
      let recorded;
      try {
        const payment = await spendTurnAction(c, cost, { label, reservation: id });
        if (!payment?.ok || !current() || !paid() || JSON.stringify(read()) !== JSON.stringify(prior)) throw stale();
        recorded = snapshot(actor).combatants;
        await actor.setFlag("spycraft2", key, structuredClone(next));
        if (!current() || !paid() || !matches()) throw stale();
      } catch (error) {
        try {
          if (matches()) await actor.update(recordReplacementPatch("flags.spycraft2." + key, prior, read()));
        } finally {
          await refundReservation(c, stamp.round, id);
        }
        throw error;
      }
      await clearActionFlatFooted(actor, combat);
      // Undo must not acquire any unrelated pips spent while the flag write was in flight.
      const entry = undoEntry(actor, before, { ...snapshot(actor), combatants: recorded });
      if (entry) await postUndo(label, [entry]).catch(error => ui.notifications.warn(error.message));
    },
    { throwBusy: true }
  );
}
