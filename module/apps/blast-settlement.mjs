import { INCAPACITATED_OCCUPANT_CONDITIONS } from "../rules/combat-movement.mjs";
import { stoneColdSavePlan } from "../rules/stone-cold.mjs";
import { drForAttack } from "../rules/damage-application.mjs";
import { OperationJournal, createMemoryJournalStore, isLeadGC } from "../services/operation-journal.mjs";
import { sealGCAdjudicationSecret, readGCAdjudicationSecret } from "./gc/client-secrets.mjs";
import { queueResources } from "../services/transactions.mjs";
import { boxOf, wallCheck } from "./map.mjs";
import { escapeSquares } from "../rules/staged-blast.mjs";
import { actorUnableToAct } from "../rules/condition-context.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { CONDITION_STATUS_ALIASES, normalizeConditionStatusId } from "../rules/system-statuses.mjs";
import { sameValues } from "../rules/equal.mjs";
import { Refusal } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";
import { blastEffects } from "./blast-effects.mjs";
import { validateStillStandingSaveProof } from "../rules/still-standing.mjs";
import { deletionEntry, replacementEntry } from "../rules/record-patch.mjs";
import { derivedMovementReasons } from "../rules/derived-movement.mjs";
import { automaticFluidCombatant } from "./gc/combat.mjs";
import { addFluidModifier, fluidModifier } from "../rules/gc/fluid-initiative.mjs";
import { blastIncrementFeet } from "../rules/combat-actions.mjs";
import { currentCampaignRules } from "../rules/gc/campaign.mjs";
import { evasionSaveContext } from "../rules/save-avoidance.mjs";
import { damageSaveState } from "./gc/npc-damage-save.mjs";

export const rollLocal = async formula => (await new Roll(formula).evaluate()).total;
const pause = () => new Refusal(loc`The target or escape path changed. Review the frozen blast before continuing.`);
export function assertWriter() {
  if (!isLeadGC()) throw new Refusal(loc`The active GC resolves the blast.`);
}

export async function openBlast(message, frozen = null) {
  assertWriter();
  let sealed = message.flags.spycraft2.stagedBlast;
  let data;
  if (!sealed) {
    if (!frozen) throw pause();
    data = { frozen, plans: {}, journal: null };
    sealed = await sealGCAdjudicationSecret(foundry.utils.randomID(), data);
    if ((await readGCAdjudicationSecret(sealed)).status !== "ok") throw pause();
    await message.setFlag("spycraft2", "stagedBlast", sealed);
  } else {
    if (sealed.sealedBy !== game.user.id) throw pause();
    data = (await readGCAdjudicationSecret(sealed)).payload;
    if (!data) throw new Refusal(loc`Reopen the blast in the recording GC's browser profile.`);
  }
  const persist = async () => {
    assertWriter();
    if (!sameValues(message.flags.spycraft2.stagedBlast, sealed)) throw pause();
    await sealGCAdjudicationSecret(sealed.operationId, data);
  };
  const memory = createMemoryJournalStore(data.journal);
  const journal = new OperationJournal({
    store: {
      read: memory.read,
      async write(next, options) {
        data.journal = await memory.write(next, options);
        await persist();
        return data.journal;
      }
    }
  });
  return { data, journal, persist, message };
}

export function assertCurrentBlast(message, g) {
  const check = message.flags.spycraft2;
  if (
    check.superseded ||
    (check.effectiveTotal ?? message.rolls?.[0]?.total) !== g.rolled ||
    blastIncrementFeet(check.weaponQualities, currentCampaignRules().effects) !== g.increment ||
    canvas.scene.uuid !== g.scene ||
    canvas.grid.size !== g.size ||
    (canvas.grid.distance ?? 5) !== g.square
  )
    throw new Refusal(
      loc`The original blast result or increment changed during review. Review the card before applying it.`
    );
}

export function resolveToken(row) {
  const token = canvas.tokens.placeables.find(t => t.document.uuid === row.tokenUuid);
  if (!token?.actor || token.actor.uuid !== row.uuid) throw pause();
  return token;
}
const others = token =>
  canvas.tokens.placeables
    .filter(t => t !== token)
    .map(t => {
      const a = token.document.disposition ?? 0,
        b = t.document.disposition ?? 0;
      return {
        ...boxOf(t),
        occupantRelation: [-1, 0, 1].includes(a) && [-1, 0, 1].includes(b) && a * b >= 0 ? "ally" : "opponent",
        occupantIncapacitated:
          t.document.combatant?.isDefeated === true ||
          t.combatant?.isDefeated === true ||
          INCAPACITATED_OCCUPANT_CONDITIONS.some(id => t.actor?.statuses?.has?.(id))
      };
    });
export function exits(geometry, row) {
  const token = resolveToken(row);
  if (
    token.actor.type === "vehicle" ||
    actorUnableToAct(token.actor) ||
    derivedMovementReasons(token.actor.system).immobileReasons.length ||
    token.document.combatant?.isDefeated ||
    ["bound", "held", "pinned", "immobilized", "stunned", "stun", "paralyzed", "paralysis"].some(s =>
      token.actor.statuses?.has(s)
    )
  )
    return [];
  const rect = canvas.dimensions.sceneRect,
    scale = geometry.square / canvas.grid.size;
  const bounds = { x: rect.x * scale, y: rect.y * scale, width: rect.width * scale, height: rect.height * scale };
  return escapeSquares(geometry, row, {
    bounds,
    occupied: others(token),
    clear: (a, b) => wallCheck(a, b, "move").blocked === false
  });
}
const location = token => ({ x: token.document.x, y: token.document.y });
function fluidState(token) {
  const c = automaticFluidCombatant(token.actor, token.document);
  return c ? { uuid: c.uuid, round: c.parent.round, value: structuredClone(c.flags?.spycraft2?.fluid ?? null) } : null;
}
async function writeFluid(token, expected, value) {
  const c = automaticFluidCombatant(token.actor, token.document);
  if (!c || !sameValues(fluidState(token), expected) || c.flags?.spycraft2?.fluidSettlement?.state === "effectsPending")
    throw pause();
  await c.update(
    value
      ? { "flags.spycraft2.fluid": structuredClone(value) }
      : Object.fromEntries([deletionEntry("flags.spycraft2.fluid")])
  );
  if (!sameValues(fluidState(token), { ...expected, value })) throw pause();
}
function snapshot(token, plan) {
  const actor = token.actor,
    values = {};
  for (const key of Object.keys(plan.patch)) {
    values[key] = structuredClone(foundry.utils.getProperty(actor, key) ?? null);
  }
  return {
    ...(plan.woundLoss ? { fluid: fluidState(token) } : {}),
    conditionId: plan.conditionId,
    uuid: actor.uuid,
    box: boxOf(token),
    position: location(token),
    values,
    effects: [...(actor.effects ?? [])].map(e => e.toObject())
  };
}
async function move(token, position) {
  await token.document.update({ ...position }, { animate: false });
  if (!sameValues(location(token), position)) throw new Refusal(loc`The token did not reach the chosen square.`);
}
const partialRollbackError = error => {
  console.warn("Field Agent's Handbook | Blast rollback left partial changes:", error);
  return new Refusal(
    loc`The target was only partly restored after the blast failed. Review the target before continuing.`
  );
};
const partialUndoError = error => {
  console.warn("Field Agent's Handbook | Blast Undo left partial changes:", error);
  return new Refusal(
    loc`The target was only partly restored while undoing the blast. Review the target before continuing.`
  );
};
const isPlainObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
function exactPatch(entries, actor) {
  const update = {};
  for (const [path, value] of entries) {
    if (path.startsWith("flags.spycraft2.") && value === null) {
      Object.assign(update, Object.fromEntries([deletionEntry(path)]));
    } else if (isPlainObject(value) || isPlainObject(foundry.utils.getProperty(actor, path))) {
      Object.assign(update, Object.fromEntries([replacementEntry(path, structuredClone(value))]));
    } else {
      update[path] = structuredClone(value);
    }
  }
  return update;
}

async function restore(token, before, written, undo = false, fluidAfter = null) {
  const { actor } = token;
  const verify = () => {
    if (
      undo &&
      Object.entries(written).some(([key, value]) => !sameValues(foundry.utils.getProperty(actor, key) ?? null, value))
    )
      throw pause();
  };
  if (!sameValues(before.position, location(token))) {
    const box = before.box;
    if (
      others(token).some(
        b =>
          b.elevation === box.elevation &&
          b.x < box.x + box.width &&
          box.x < b.x + b.width &&
          b.y < box.y + box.height &&
          box.y < b.y + b.height
      )
    )
      throw pause();
    await move(token, before.position);
  }
  verify();
  const remove = [...(actor.effects ?? [])]
    .filter(
      e =>
        !before.effects.some(old => old._id === e.id) && e.flags?.spycraft2?.conditionOperation === before.conditionId
    )
    .map(e => e.id);
  if (remove.length) await actor.deleteEmbeddedDocuments("ActiveEffect", remove);
  if (fluidAfter && !sameValues(before.fluid, fluidAfter)) await writeFluid(token, fluidAfter, before.fluid.value);
  verify();
  const entries = [];
  for (const [path, value] of Object.entries(before.values)) {
    const current = foundry.utils.getProperty(actor, path) ?? null;
    if (!undo && (!Object.hasOwn(written, path) || !sameValues(current, written[path]))) continue;
    entries.push([path, value]);
  }
  const update = exactPatch(entries, actor);
  if (Object.keys(update).length) await actor.update(update);
}

// Capture mutable health inputs before the first die, including totals used by a later secondary roll.
function planningState(actor, geometry) {
  const s = actor.system;
  if (actor.type === "vehicle") return { failed: s.failedSaves, bonus: s.damageSaveNow ?? s.damageSave };
  return structuredClone({
    npcType: s.npcType,
    stoneCold: stoneColdSavePlan(s, "will", actor.mentalLeapCombatContext?.()),
    reduction: drForAttack(s, geometry?.attackKind, geometry?.weaponProficiency),
    vitality: s.vitality?.value,
    wounds: s.wounds?.value,
    max: s.wounds?.max,
    track: s.damageTrack,
    ledger: s.accumulatedDamage,
    nonLethal: actor.flags?.spycraft2?.nonLethal,
    events: actor.flags?.spycraft2?.damageEvents,
    statuses: [...(actor.statuses ?? [])].sort(),
    npc: actor.type === "npc" ? damageSaveState(actor) : null,
    evasion: evasionSaveContext(s),
    campaign: currentCampaignRules().effects,
    defenses: [
      s.dr,
      s.armorDRByAttack,
      s.survivalStats?.resistances,
      s.deathThreshold,
      s.armor?.resistances,
      s.qualityEffects?.damageReduction,
      s.stressThreshold,
      s.subdualThreshold
    ],
    saves: ["ref", "fort", "will"].map(k => s.saves?.[k]?.total ?? null)
  });
}

export function staleBlastPlan(saved, row, geometry) {
  if (!saved) return false;
  const token = resolveToken(row);
  return (
    !sameValues(planningState(token.actor, geometry), saved.state) ||
    !sameValues(snapshot(token, saved.plan), saved.before) ||
    (saved.trapped && exits(geometry, row).length > 0)
  );
}

const targetQueues = new Map();
function serializeTarget(key, work) {
  const previous = (targetQueues.get(key) ?? Promise.resolve()).catch(() => {});
  const pending = previous.then(work);
  const cleanup = pending.catch(() => {});
  targetQueues.set(key, cleanup);
  cleanup.finally(() => {
    if (targetQueues.get(key) === cleanup) targetQueues.delete(key);
  });
  return pending;
}

function fluidChange(before) {
  if (!before?.fluid) return null;
  const { round, value } = before.fluid;
  const state = value?.round === round ? value : { round, modifiers: [], delayed: 0, pressed: false };
  const added = addFluidModifier(state.modifiers, fluidModifier("woundLoss"));
  return added.added ? { ...state, modifiers: added.list } : null;
}

function plannedConditions(conditions = {}) {
  const normalized = new Map();
  for (const [rawStatus, rounds] of Object.entries(conditions)) {
    const status = normalizeConditionStatusId(rawStatus);
    const prev = normalized.get(status);
    normalized.set(status, prev === undefined ? rounds : !prev || !rounds ? 0 : Math.max(prev, rounds));
  }
  return [...normalized.entries()];
}

function planWrites(plan, before) {
  return Boolean(
    plan.move || Object.keys(plan.patch).length || Object.keys(plan.conditions).length || fluidChange(before)
  );
}

export async function settleTarget(session, index, destination, confirmTrapped = false, confirmReplan = false) {
  const { data, journal, persist } = session,
    geometry = data.frozen,
    row = geometry.targets[index],
    id = `target-${index}`;
  const blastId = session.message?.flags?.spycraft2?.stagedBlast?.operationId ?? session.message?.id ?? "";
  return serializeTarget(`${blastId}:${id}`, async () => {
    const previous = await journal.get(id);
    if (!row.damage || (previous && (previous.state !== "declined" || previous.receipts?.length))) return;
    const sealed = session.message?.flags?.spycraft2?.stagedBlast;
    if (sealed) {
      const stored = (await readGCAdjudicationSecret(sealed)).payload;
      if (!stored) throw pause();
      const storedEntry = stored.journal?.entries?.[id];
      if (storedEntry && (storedEntry.state !== "declined" || storedEntry.receipts?.length)) return;
      if (
        !sameValues(storedEntry ?? null, data.journal?.entries?.[id] ?? null) ||
        !sameValues(stored.evidence?.[id] ?? [], data.evidence?.[id] ?? []) ||
        !sameValues(stored.plans?.[id] ?? null, data.plans?.[id] ?? null)
      )
        throw pause();
    }
    const token = resolveToken(row),
      actor = token.actor;
    const check = () => {
      assertWriter();
      assertCurrentBlast(session.message, geometry);
      if (
        resolveToken(row) !== token ||
        !sameValues(boxOf(token), row.box) ||
        canvas.scene.uuid !== geometry.scene ||
        canvas.grid.size !== geometry.size
      )
        throw pause();
    };
    check();
    const saved = data.plans[id];
    const stale = staleBlastPlan(saved, row, geometry);
    if (stale && !confirmReplan) throw pause();
    const moving = actor.type !== "vehicle" && geometry.type === "explosive" && !row.cannotMove;
    const available = moving ? exits(geometry, row) : [];
    const trapped = moving && !available.length;
    if (trapped && !confirmTrapped) throw pause();
    if (moving && !trapped && (!saved || stale || saved.plan.move) && !available.some(d => sameValues(d, destination)))
      throw pause();
    if (!saved || trapped || stale) {
      const state = planningState(actor, geometry);
      // A retry may introduce a new save. Keep each die attached to its original purpose.
      data.evidence ??= {};
      const dice = (data.evidence[id] ??= []);
      const occurrences = new Map();
      const plan = await blastEffects(
        actor,
        trapped ? { ...row, cannotMove: true } : row,
        geometry,
        async (formula, purpose) => {
          const occurrence = occurrences.get(purpose) ?? 0;
          occurrences.set(purpose, occurrence + 1);
          const prior = dice.find(d => d.purpose === purpose && d.occurrence === occurrence && d.formula === formula);
          if (prior) return prior.total;
          const total = await rollLocal(formula);
          dice.push({ formula, purpose, occurrence, total });
          await persist();
          return total;
        }
      );
      check();
      if (!sameValues(planningState(actor, geometry), state)) throw pause();
      plan.conditionId = foundry.utils.randomID();
      data.plans[id] = {
        plan,
        state,
        before: snapshot(token, plan),
        trapped,
        priorReflex: saved?.plan.saves[0] ?? null
      };
      await persist();
    }
    const { plan, before, state } = data.plans[id];
    const verifiedAfter = () => {
      const after = snapshot(token, plan);
      if (!sameValues(after.values, plan.patch)) throw pause();
      return after;
    };
    const guard = () => {
      check();
      for (const save of plan.saves)
        validateStillStandingSaveProof(actor.system, save.stillStandingSave, {
          checkKind: "save",
          checkId: save.key
        });
      if (staleBlastPlan(data.plans[id], row, geometry)) throw pause();
      if (moving && !trapped) {
        const live = exits(geometry, row);
        if (!live.length || (plan.move && !live.some(d => sameValues(d, destination)))) throw pause();
      }
    };
    guard();
    const writes = planWrites(plan, before);
    const commitTarget = async () => {
      guard();
      let partialRestore = false;
      const commit = await journal.execute({
        operationId: id,
        eventId: id,
        kind: "blast",
        captureBefore: () => before,
        captureAfter: writes ? verifiedAfter : () => before,
        work: async ({ recordReceipt }) => {
          guard();
          if (writes) {
            let movedTo = null,
              fluidAfter = null,
              written = {},
              mutated = false;
            try {
              if (plan.move) {
                const scale = geometry.size / geometry.square;
                movedTo = { x: destination.x * scale, y: destination.y * scale };
                await move(token, movedTo);
                mutated = true;
                assertCurrentBlast(session.message, geometry);
                const current = snapshot(token, plan);
                if (
                  resolveToken(row) !== token ||
                  !sameValues(planningState(actor, geometry), state) ||
                  !sameValues(current.values, before.values) ||
                  !sameValues(current.effects, before.effects)
                )
                  throw pause();
              }
              if (Object.keys(plan.patch).length) {
                await actor.update(exactPatch(Object.entries(plan.patch), actor));
                mutated = true;
                written = snapshot(token, plan).values;
              }
              for (const [status, rounds] of plannedConditions(plan.conditions)) {
                await setConditionStatus(actor, status, true, {
                  aliases: CONDITION_STATUS_ALIASES[status] ?? [],
                  duration: rounds ? { value: rounds, units: "rounds" } : null,
                  quiet: true,
                  independentTimed: rounds > 0,
                  operationId: plan.conditionId
                });
                mutated = true;
              }
              const nextFluid = fluidChange(before);
              if (nextFluid) {
                await writeFluid(token, before.fluid, nextFluid);
                mutated = true;
                fluidAfter = { ...before.fluid, value: nextFluid };
              }
              verifiedAfter();
            } catch (error) {
              const position = movedTo && sameValues(location(token), movedTo) ? before.position : location(token);
              let rollbackError = null;
              try {
                await restore(token, { ...before, position }, written, false, fluidAfter);
              } catch (restoreFailure) {
                rollbackError = restoreFailure;
              }
              const afterRollback = snapshot(token, plan);
              const restored = !rollbackError && sameValues(afterRollback, before);
              const blastReverted =
                !rollbackError &&
                sameValues(afterRollback.position, before.position) &&
                (!Object.keys(written).length || sameValues(afterRollback.values, before.values)) &&
                (!fluidAfter || sameValues(afterRollback.fluid, before.fluid)) &&
                sameValues(afterRollback.effects, before.effects);
              delete data.plans[id];
              await persist();
              if (restored) {
                const detail = error instanceof Refusal ? String(error.message ?? "").trim() : "";
                if (!detail)
                  console.warn("Field Agent's Handbook | Blast changes rolled back after write error:", error);
                throw new Refusal(
                  detail
                    ? loc`The blast changes were rolled back (${detail}). Reopen the card to retry with the original rolls.`
                    : loc`The blast changes could not be saved and were rolled back. Reopen the card to retry with the original rolls.`
                );
              }
              if ((mutated && !blastReverted) || rollbackError) {
                partialRestore = true;
                await recordReceipt({ stepId: "partial-rollback", status: "complete", data: { partial: true } });
              }
              throw rollbackError ?? error;
            }
          }
          await recordReceipt({ stepId: "settle", data: { ...plan, destination: plan.move ? destination : null } });
          return { index };
        }
      });
      if (commit.status !== "complete") {
        if (partialRestore) throw partialRollbackError(commit.error ?? commit.reason);
        if (commit.error instanceof Refusal) throw commit.error;
        if (commit.error instanceof Error) throw partialRollbackError(commit.error);
        if (commit.reason) throw new Refusal(String(commit.reason));
        throw new Refusal(loc`The blast did not complete. Reopen the card to review it before continuing.`);
      }
      return commit.entry;
    };
    return writes ? queueResources([actor], commitTarget, { throwBusy: true }) : commitTarget();
  });
}

export async function undoBlast(session, only = null) {
  const entries = Object.values((await session.journal.readAll()).entries)
    .filter(e => e.state === "complete" && (only === null || e.result.index === only))
    .sort((a, b) => b.commitOrder - a.commitOrder);
  for (const entry of entries) {
    assertWriter();
    const index = entry.result.index,
      token = resolveToken(session.data.frozen.targets[index]),
      plan = session.data.plans[entry.operationId].plan;
    const writes = planWrites(plan, entry.before);
    const undo = () =>
      session.journal.undo(entry.operationId, {
        ...(writes ? { readCurrentState: () => snapshot(token, plan) } : {}),
        applyRestore: async (_, before) => {
          if (!writes) return;
          try {
            await restore(token, before, entry.after.values, true, entry.after.fluid);
          } catch (error) {
            if (error instanceof Refusal) throw error;
            throw partialUndoError(error);
          }
          if (!sameValues(snapshot(token, plan), before)) throw pause();
        }
      });
    const result = writes ? await queueResources([token.actor], undo) : await undo();
    if (result?.status !== "undone") {
      if (result?.error instanceof Refusal) throw result.error;
      if (result?.error instanceof Error) throw partialUndoError(result.error);
      if (result?.reason) throw new Refusal(String(result.reason));
      throw pause();
    }
  }
}
