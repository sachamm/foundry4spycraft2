import { loc } from "../i18n.mjs";
import { plainErrorMessage } from "../error-notices.mjs";

/** Settle independent targets in order. A failed target never discards earlier outcomes or stops later ones. */
export async function settleDamageBatch(
  inputs,
  { resolveTarget, applyTarget, labelTarget, receiptFor = () => null, reportFor = () => [] }
) {
  const outcomes = [];
  for (const input of inputs) {
    let target = null,
      reason = "",
      result = false,
      before = null;
    try {
      target = input?.targetUuid ? await resolveTarget(input.targetUuid) : null;
      if (!target) reason = loc`The target is unavailable.`;
      else {
        before = receiptFor(target)?.state ?? null;
        result = before === "complete" ? true : await applyTarget(input, target);
        if (!result) reason = loc`The damage was cancelled or refused. Review this target’s result before retrying.`;
      }
    } catch (error) {
      reason = plainErrorMessage(error);
    }
    const receipt = target ? receiptFor(target) : null;
    const status =
      receipt?.state === "complete"
        ? before === "complete"
          ? "alreadyApplied"
          : "applied"
        : ["applying", "needsReview", "undoing"].includes(receipt?.state)
          ? "review"
          : result
            ? "applied"
            : "notApplied";
    const label = input?.hideTargetName ? loc`the target` : target ? labelTarget(target) : loc`an unavailable target`;
    const reported = target ? reportFor(target) : [];
    let report = Array.isArray(reported) ? reported.filter(line => typeof line === "string") : [];
    if (input?.hideTargetName && target) {
      for (const name of [...new Set([labelTarget(target), target.name].filter(Boolean))].sort(
        (a, b) => b.length - a.length
      )) {
        reason = reason.split(name).join(loc`the target`);
        report = report.map(line => line.split(name).join(loc`the target`));
      }
    }
    outcomes.push({ targetUuid: input?.targetUuid ?? null, label, status, reason, report });
  }
  return damageBatchResult(outcomes);
}
export function damageBatchResult(outcomes) {
  return {
    done: outcomes.filter(row => ["applied", "alreadyApplied"].includes(row.status)).map(row => row.label),
    missed: outcomes.filter(row => !["applied", "alreadyApplied"].includes(row.status)).map(row => row.label),
    outcomes
  };
}
export function alreadyAppliedBatch(entries, targets, hiddenTargets = []) {
  return damageBatchResult(
    targets.map(targetUuid => {
      const entry = entries.findLast(row => row.targetUuid === targetUuid);
      return {
        targetUuid,
        label: hiddenTargets.includes(targetUuid) ? loc`the target` : (entry?.name ?? loc`the target`),
        status: "alreadyApplied",
        reason: "",
        report: hiddenTargets.includes(targetUuid) ? [] : (entry?.report ?? [])
      };
    })
  );
}
export function damageBatchLines(result) {
  if (result?.outcomes?.length)
    return result.outcomes.map(row => {
      const detail = row.report?.length ? " " + row.report.join(" ") : "";
      if (row.status === "alreadyApplied") return loc`Already applied to ${row.label}.` + detail;
      if (row.status === "applied") return loc`Applied to ${row.label}.` + detail;
      if (row.status === "review") return loc`Damage to ${row.label} needs GC review: ${row.reason}`;
      return loc`Not applied to ${row.label}: ${row.reason}`;
    });
  const lines = [
    ...(result?.done ?? []).map(label => loc`Applied to ${label}.`),
    ...(result?.missed ?? []).map(label => loc`Not applied to ${label}.`)
  ];
  return lines.length ? lines : [loc`No damage targets were changed.`];
}
