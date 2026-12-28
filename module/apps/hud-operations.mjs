import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
import { queueResources } from "../services/transactions.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { presetDuration } from "../rules/timers.mjs";
import { shakenStateFromActor } from "../rules/shaken.mjs";
import { standUpPlan } from "../rules/combat-movement.mjs";
import { actorUnableToAct } from "../rules/condition-context.mjs";
import { combatStamp, staleStampReason } from "./turn-guard.mjs";
import { withUndo } from "./undo.mjs";
import { actingCombatantFor, triggeredReadied, giveBackAction } from "../rules/action-budget.mjs";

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
        if (!active && actor.statuses.has(id)) {
          editable(actor, id);
          if (actor.system.mentalLeapState?.[id])
            throw new Refusal(loc`Review Mental Leap before clearing this condition.`);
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

// Reserve the final declared cost before posting. The roll pipeline takes its own
// actor locks, so release ours while it runs. A failed post may only undo our mark.
export async function commitHudAttack(actor, stamp, cost, post, validate) {
  const { spendTurnAction, clearActionFlatFooted } = await import("./gc/combat.mjs");
  const { snapshot, undoEntry, postUndo } = await import("./undo.mjs");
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
      const previous = structuredClone(c.flags?.spycraft2?.actions ?? null);
      const result = await spendTurnAction(c, cost, { label });
      if (!result?.ok) throw stale();
      const field = result.readied ? "readiedTriggered.used" : "actions";
      const after = result.readied ? structuredClone(c.flags.spycraft2.readiedTriggered) : result.state;
      return {
        field,
        after,
        previous: result.readied ? false : previous,
        entry: undoEntry(actor, before, snapshot(actor))
      };
    },
    { throwBusy: true }
  );
  let posted;
  try {
    if (!sameTurn()) throw stale();
    posted = await post();
    return posted;
  } finally {
    if (!posted) {
      await queueResources(
        [actor],
        async () => {
          const flags = c.flags?.spycraft2;
          const current = ready ? flags?.readiedTriggered : flags?.actions;
          if (!sameTurn()) throw stale();
          let refund = reservation.previous;
          if (JSON.stringify(current) !== JSON.stringify(reservation.after)) {
            const paid = reservation.after;
            if (
              ready ||
              current?.round !== paid.round ||
              current.used <= paid.used ||
              !paid.sources.every((source, i) => current.sources?.[i] === source)
            )
              throw stale();
            // Later marks are appended. Remove only the original reservation's pips.
            refund = current;
            for (
              let i = paid.used - 1;
              i >= (reservation.previous?.round === paid.round ? reservation.previous.used : 0);
              i--
            )
              refund = giveBackAction(refund, i);
          }
          await c.update({ ["flags.spycraft2." + reservation.field]: refund });
        },
        { throwBusy: true }
      );
    } else {
      if (!ready && sameTurn()) await clearActionFlatFooted(actor, combat);
      if (reservation.entry)
        await postUndo(label, [reservation.entry]).catch(error => ui.notifications.warn(error.message));
    }
  }
}
