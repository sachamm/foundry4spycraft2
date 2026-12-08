import { optionsMarkup, raw } from "./dialog-kit.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { withUndo } from "./undo.mjs";
import { queueResources } from "../services/transactions.mjs";
import { COUNTER_PERIODS, manualUsePeriods, validateCounterDefinition } from "../rules/manual-uses.mjs";
import { loc } from "../i18n.mjs";
import { esc } from "../html.mjs";
const requireGC = actor => {
  if (!game.user?.isGM || !actor?.isOwner) throw Error(loc`Only an owning GC can configure ability counters.`);
};

export async function configureAbilityCounter(actor, id = "", options = {}) {
  requireGC(actor);
  if (id && !/^[A-Za-z0-9_-]+$/.test(id))
    throw Error(loc`This imported counter has an invalid identifier. Correct its definition before use.`);
  const existing = actor.system.manualUseDefinitions?.find(row => row.id === id);
  if (id && !existing) throw Error(loc`This counter definition no longer exists.`);
  let input = options;
  if (!Object.hasOwn(input, "name")) {
    const row = existing ?? { limit: 1, cost: 0, period: "session" };
    input = await systemDialog.input({
      window: { title: existing ? loc`Edit ability counter` : loc`Track another limited benefit` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Use this for a custom or table-adjudicated benefit. It records uses; it grants no ability or effect. Definitions and resets require the GC.`
          },
          raw(
            `<label>${loc`Benefit name`} <input name="name" maxlength="120" value="${esc(row.name ?? "")}" required /></label>`
          ),
          raw(
            `<label>${loc`Printed source or GC ruling`} <input name="source" maxlength="500" value="${esc(row.source ?? "")}" required /></label>`
          ),
          raw(
            `<label>${loc`Uses per period`} <input name="limit" type="number" min="0" step="1" value="${row.limit}" required /></label>`
          ),
          raw(
            `<label>${loc`Action-die cost per use`} <input name="cost" type="number" min="0" step="1" value="${row.cost ?? 0}" required /></label>`
          ),
          {
            select: "period",
            label: loc`Replenishes`,
            optionsHtml: raw(
              COUNTER_PERIODS.map(
                period =>
                  `<option value="${period}"${row.period === period ? " selected" : ""}>${esc(period === "never" ? loc`Never` : period === "custom" ? loc`Only when the GC starts its custom period` : period)}</option>`
              ).join("")
            )
          },
          raw(
            `<label>${loc`Owned source item (optional)`} <select name="itemId"><option value="">${loc`Other source`}</option>${[...(actor.items ?? [])].map(item => `<option value="${esc(item.id)}"${item.id === row.itemId ? " selected" : ""}>${esc(item.name)}</option>`).join("")}</select></label>`
          ),
          raw(
            `<label>${loc`Per-target or task ID label (optional)`} <input name="scope" maxlength="80" value="${esc(row.scope ?? "")}" /></label>`
          )
        ]
      })
    });
    if (!input) return null;
  }
  const definition = {
    ...validateCounterDefinition(input, [...(actor.items ?? [])]),
    id: id || foundry.utils.randomID(),
    configuredBy: game.user.id,
    configuredAt: Date.now()
  };
  return queueResources([actor], async () => {
    requireGC(actor);
    if (JSON.stringify(actor.system.manualUseDefinitions?.find(row => row.id === id)) !== JSON.stringify(existing))
      throw Error(loc`This counter changed while it was being edited.`);
    const definitions = [
      ...(actor.system.manualUseDefinitions ?? []).filter(row => row.id !== definition.id),
      definition
    ];
    if (
      definitions.some(
        row =>
          row.id !== definition.id &&
          row.name.toLowerCase() === definition.name.toLowerCase() &&
          row.source === definition.source &&
          row.itemId === definition.itemId
      )
    )
      throw Error(loc`This benefit already has a counter. Edit its existing definition.`);
    const patch = { "system.manualUseDefinitions": definitions };
    // Changing a reset policy carries already-spent uses forward; editing a definition is never a refill.
    if (existing && existing.period !== definition.period) {
      const periods = {
        ...actor.usagePeriods,
        ...manualUsePeriods({ ...actor.system, manualUseDefinitions: definitions })
      };
      const period = definition.period === "custom" ? `custom:${definition.id}` : definition.period;
      if (period === "day" && !periods.day) throw Error(loc`Set a campaign date before choosing daily replenishment.`);
      const prefix = `customUse_${id}`;
      for (const [key, record] of Object.entries(actor.system.resourceUses ?? {}))
        if (key === prefix || key.startsWith(`${prefix}__scope_`)) {
          if (!record || !Number.isSafeInteger(record.used) || record.used < 0)
            throw Error(loc`Correct this counter's saved history before changing its period.`);
          patch[`system.resourceUses.${key}`] = { ...record, epoch: String(periods[period] ?? "initial") };
        }
    }
    await withUndo([actor], loc`Configure ability counter: ${definition.name}`, () => actor.update(patch));
    return definition;
  });
}

export async function resetCustomAbilityPeriod(actor, id, options = {}) {
  requireGC(actor);
  if (!/^[A-Za-z0-9_-]+$/.test(id))
    throw Error(loc`This imported counter has an invalid identifier. Correct its definition before use.`);
  const definition = actor.system.manualUseDefinitions?.find(row => row.id === id);
  const previousEpoch = actor.system.manualUsePeriods?.[id] ?? "initial";
  if (definition?.period !== "custom")
    throw Error(loc`Only a custom-period counter can be reset here. Other periods follow their own boundaries.`);
  let input = options;
  if (!input.reason) {
    input = await systemDialog.input({
      window: { title: loc`Start a custom period: ${definition.name}` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`This replenishes this benefit's allowance for every target or task. It does not change any other counter.`}</p><label>${loc`Source or reason this period has ended`} <input name="reason" required /></label><label><input data-sc2-agreed name="confirmed" type="checkbox" required /> ${loc`The GC confirms a new period`}</label></div>`
    });
    if (!input) return null;
  }
  if (!input.confirmed || !String(input.reason).trim())
    throw Error(loc`Confirm the new custom period and record its reason.`);
  return queueResources([actor], async () => {
    requireGC(actor);
    if ((actor.system.manualUsePeriods?.[id] ?? "initial") !== previousEpoch)
      throw Error(loc`This custom period already changed. Review it before starting another.`);
    if (JSON.stringify(actor.system.manualUseDefinitions?.find(row => row.id === id)) !== JSON.stringify(definition))
      throw Error(loc`The counter definition changed before the reset.`);
    return withUndo([actor], loc`New custom period for ${definition.name}: ${String(input.reason).trim()}`, () =>
      actor.update({ [`system.manualUsePeriods.${id}`]: foundry.utils.randomID() })
    );
  });
}
