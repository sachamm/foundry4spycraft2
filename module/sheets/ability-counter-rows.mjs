import { loc } from "../i18n.mjs";
import { pageReference } from "../rules/references.mjs";
import { manualUsePeriods } from "../rules/manual-uses.mjs";

export const useCounterContext = row => ({
  ...row,
  hideCount: !!row.manualScope && !row.scopeKey && row.scopeLimit === undefined,
  periodText:
    row.period === "never" ? loc`Does not replenish` : row.period?.startsWith("custom:") ? loc`Custom period` : "",
  spentTooltip:
    row.period === "never"
      ? loc`No uses left; does not replenish.`
      : row.period?.startsWith("custom:")
        ? loc`No uses left until the GC starts a new custom period.`
        : loc`No uses left this ${row.period}.`
});

export function abilityCounterRows(actor) {
  return (actor.limitedUseStatus ?? [])
    .filter(row => row.limit !== Number.MAX_SAFE_INTEGER)
    .map(row => ({
      ...useCounterContext(row),
      counterReviewHint:
        row.period === "day" && !actor.usagePeriods?.day
          ? loc`Set a campaign date on the clock to use a daily counter.`
          : "",
      showCount: !row.manualScope || !!row.scopeKey || row.scopeLimit !== undefined,
      manual: row.workflow === "manual",
      recordLabel: loc`Record use: ${row.name}`,
      tableRecordLabel: loc`Record resolved use: ${row.name}`,
      tableRecordable:
        row.workflow !== "manual" &&
        !["surgeOfSpeedRound", "littleDetailsRound", "safeHouseScene", "hurricaneKickAttacks"].includes(row.id),
      correctionLabel: loc`Correct uses: ${row.name}`,
      configureLabel: loc`Edit counter: ${row.name}`,
      resetLabel: loc`Start custom period: ${row.name}`,
      customPeriod: row.customCounter && row.period.startsWith("custom:"),
      reference: row.page ? pageReference([row.page]) : (row.source ?? "")
    }));
}
export function refreshCounterDay(sheet) {
  const day = manualUsePeriods(sheet.actor.system).day ?? null;
  if (sheet._abilityCounterDay === day) return;
  sheet._abilityCounterDay = day;
  if (sheet.actor.system.manualUseDefinitions?.some(row => row.period === "day")) return sheet.render();
}
