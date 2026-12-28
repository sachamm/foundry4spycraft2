import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
const conditionWrites = new WeakMap();

/** Hooks can request the same change before a native document response arrives. Read sources in write order. */
export function setConditionStatus(actor, id, active, options = {}) {
  const previous = conditionWrites.get(actor) ?? Promise.resolve();
  const pending = previous.catch(() => {}).then(() => applyConditionStatus(actor, id, active, options));
  conditionWrites.set(actor, pending);
  const clear = () => {
    if (conditionWrites.get(actor) === pending) conditionWrites.delete(actor);
  };
  pending.then(clear, clear);
  return pending;
}

/** Change one explicitly reviewed condition, preserving independent effect data and item-owned sources. */
async function applyConditionStatus(
  actor,
  id,
  active,
  {
    label = id,
    aliases = [],
    operationId = null,
    duration = null,
    quiet = false,
    independentTimed = false,
    independentSource = false
  } = {}
) {
  if (
    typeof active !== "boolean" ||
    typeof id !== "string" ||
    !id ||
    !Array.isArray(aliases) ||
    aliases.some(a => typeof a !== "string" || !a)
  )
    throw new Refusal(loc`Choose the condition state.`);
  const ids = new Set([id, ...aliases]),
    hasStatus = effect => [...ids].some(key => effect.statuses?.has(key));
  const before = [...ids].some(key => actor.statuses?.has(key));
  const timed = Number.isSafeInteger(duration?.value) && duration.value > 0 && typeof duration.units === "string";
  const independent = active && independentTimed && timed && operationId;
  if (before === active && !independent && !(active && independentSource)) return { active, changed: false };
  const own = [...(actor.effects ?? [])],
    applied = actor.appliedEffects ?? own.filter(e => e.active ?? (!e.disabled && !e.isSuppressed));
  if (!active && applied.some(e => hasStatus(e) && !own.includes(e)))
    throw new Refusal(
      loc`${label} is still supplied by an item or another source. Review that source before clearing the condition.`
    );
  if (active) {
    const status = globalThis.CONFIG?.statusEffects?.find(e => e.id === id);
    if (!status) throw new Refusal(loc`This condition is not configured.`);
    if (independent && own.some(e => hasStatus(e) && e.flags?.spycraft2?.conditionOperation === operationId))
      return { active, changed: false };
    const operation = operationId ?? globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2);
    try {
      const [effect] = await actor.createEmbeddedDocuments(
        "ActiveEffect",
        [
          {
            name: globalThis.game?.i18n?.localize(status.name) ?? label,
            img: status.img,
            statuses: [id],
            // In combat, a round completes when the originating Count returns, rather than at the round boundary.
            // Foundry records that Count in effect.start and gates expiry on its turnStart event.
            ...(timed
              ? {
                  duration: {
                    value: duration.value,
                    units: duration.units,
                    expiry: Object.hasOwn(duration, "expiry")
                      ? duration.expiry
                      : duration.units === "rounds"
                        ? "turnStart"
                        : null
                  }
                }
              : {}),
            flags: { spycraft2: { conditionOperation: operation, ...(timed ? { timed: true } : {}) } }
          }
        ],
        quiet ? { animate: false, spycraft2QuietStatus: true } : {}
      );
      if (!effect || !actor.statuses?.has(id)) throw new Error(loc`The condition was not applied.`);
      return { active: true, changed: true, effectId: effect.id };
    } catch (error) {
      const created = [...(actor.effects ?? [])]
        .filter(e => e.flags?.spycraft2?.conditionOperation === operation && !own.some(old => old.id === e.id))
        .map(e => e.id);
      if (created.length)
        try {
          await actor.deleteEmbeddedDocuments("ActiveEffect", created);
        } catch (rollback) {
          throw new AggregateError(
            [error, rollback],
            loc`Condition creation could not be rolled back; review its current status before retrying.`,
            { cause: rollback }
          );
        }
      throw error;
    }
  }
  const matching = own.filter(e => (e.active ?? (!e.disabled && !e.isSuppressed)) && hasStatus(e));
  if (!matching.length)
    throw new Refusal(loc`${label} has no directly editable status source. Review its originating effect.`);
  const updates = [],
    removed = [];
  for (const effect of matching) {
    const data = effect.toObject(),
      statuses = [...effect.statuses].filter(s => !ids.has(s));
    if (!statuses.length && !(effect.changes ?? data.changes ?? []).length) removed.push(data);
    else updates.push({ effect, before: [...effect.statuses], after: statuses });
  }
  const deleted = [];
  try {
    if (updates.length)
      await actor.updateEmbeddedDocuments(
        "ActiveEffect",
        updates.map(row => ({ _id: row.effect.id, statuses: row.after }))
      );
    for (const data of removed) {
      // An effect already gone (removed by another client a moment before) is what was wanted.
      if (actor.effects?.has?.(data._id) === false) continue;
      try {
        await actor.deleteEmbeddedDocuments("ActiveEffect", [data._id]);
      } catch (error) {
        if (!/does not exist/.test(String(error?.message ?? error))) throw error;
        continue;
      }
      deleted.push(data);
    }
    if ([...ids].some(key => actor.statuses?.has(key)))
      throw new Refusal(loc`${label} remains supplied by another active source. Review that source.`);
    return { active: false, changed: true };
  } catch (error) {
    const failures = [];
    // Restore just statuses, preserving independent attribute/metadata edits made meanwhile.
    for (const row of updates) {
      const current = actor.effects.get?.(row.effect.id) ?? [...actor.effects].find(e => e.id === row.effect.id);
      if (current) {
        const now = [...current.statuses];
        if (JSON.stringify(now) === JSON.stringify(row.after))
          try {
            await actor.updateEmbeddedDocuments("ActiveEffect", [{ _id: current.id, statuses: row.before }]);
          } catch (e) {
            failures.push(e);
          }
        else if (JSON.stringify(now) !== JSON.stringify(row.before))
          failures.push(new Error(loc`The condition source changed again; preserve it for review.`));
      }
    }
    // Also reconcile a deletion which committed before its caller reported failure.
    for (const data of removed)
      if (![...actor.effects].some(e => e.id === data._id) && !deleted.some(e => e._id === data._id))
        deleted.push(data);
    if (deleted.length)
      try {
        await actor.createEmbeddedDocuments("ActiveEffect", deleted, { keepId: true });
      } catch (e) {
        failures.push(e);
      }
    if (failures.length)
      throw new AggregateError(
        [error, ...failures],
        loc`Condition removal could not be fully restored; review its sources before retrying.`,
        { cause: error }
      );
    throw error;
  }
}
