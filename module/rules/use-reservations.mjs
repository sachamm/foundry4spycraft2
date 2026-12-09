import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
const active = new WeakMap();
export const useReservation = (actor, id) => active.get(actor)?.records.find(row => row.id === id) ?? null;
export const currentUseReservation = actor => active.get(actor) ?? null;
export async function withUseReservations(actor, specs, records, work) {
  const previous = active.get(actor);
  const lease = {
    id: globalThis.foundry?.utils?.randomID?.() ?? `${Date.now()}-${Math.random()}`,
    records: specs.map((spec, i) => ({
      id: spec.id,
      workflow: spec.workflow,
      period: spec.period,
      epoch: records[i].epoch,
      used: records[i].used
    }))
  };
  active.set(actor, lease);
  try {
    return await work();
  } finally {
    if (previous) active.set(actor, previous);
    else active.delete(actor);
  }
}
export function validateUseReservations(actor) {
  for (const expected of active.get(actor)?.records ?? []) {
    const record = actor.system.resourceUses?.[expected.id];
    const spec = actor.counterReviewSpec?.(expected.id);
    if (
      !spec ||
      spec.workflow !== expected.workflow ||
      record?.epoch !== expected.epoch ||
      record.used !== expected.used ||
      String(actor.usagePeriods[expected.period] ?? "initial") !== expected.epoch
    )
      throw new Refusal(loc`An ability source, period or reserved use changed before its roll completed.`);
  }
}
