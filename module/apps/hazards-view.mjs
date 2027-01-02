/**
 * Read-only hazard sheet view-model helpers so actor sheets can render active hazards without pulling
 * the full interactive hazard / fire / damage-type runtime into the eager startup bundle.
 */
import { contagionDue, contagionSavePlan, hazardState } from "../rules/hazards.mjs";
import { DAMAGE_TYPE_LABELS, SURVIVAL_LABELS } from "../rules/damage-types.mjs";
import { acidInjuryDue } from "../rules/acid-sources.mjs";
import { contagiousDisease, transmissionRecords } from "../rules/contagion-transmission.mjs";
import { countNoun, loc } from "../i18n.mjs";

const now = () => game.time?.worldTime ?? 0;
const owned = actor => actor?.isOwner === true;

/** How long until a time, in the largest unit that fits. */
export function timeUntil(seconds) {
  if (seconds <= 0) return loc`now`;
  const units = [
    [31536000, n => loc`${n} ${countNoun(n, loc`year`, loc`years`)}`],
    [604800, n => loc`${n} ${countNoun(n, loc`week`, loc`weeks`)}`],
    [86400, n => loc`${n} ${countNoun(n, loc`day`, loc`days`)}`],
    [3600, n => loc`${n} ${countNoun(n, loc`hour`, loc`hours`)}`],
    [60, n => loc`${n} ${countNoun(n, loc`minute`, loc`minutes`)}`],
    [6, n => loc`${n} ${countNoun(n, loc`round`, loc`rounds`)}`]
  ];
  for (const [size, label] of units) if (seconds >= size) return label(Math.ceil(seconds / size));
  return loc`1 round`;
}

/** What a sheet shows for a character's hazards. */
export function hazardsView(actor) {
  const state = hazardState(actor.system),
    time = now(),
    pendingTransmissions =
      owned(actor) && game.user?.isGM
        ? Object.values(transmissionRecords(actor.uuid, game.messages)).filter(event => event.state !== "completed")
        : [];
  return {
    interruptedTransmissions: pendingTransmissions.map(event => ({
      id: event.id,
      label: event.contagion.name,
      targetName: event.targetName
    })),
    interrupted:
      owned(actor) && game.user?.isGM
        ? Object.entries(actor.flags?.spycraft2?.hazardResolutions ?? {})
            .filter(([id, row]) => /^[A-Za-z0-9_-]{1,80}$/.test(id) && row.state === "started")
            .map(([id, row]) => ({
              id,
              label: row.evidence?.save?.label ?? row.evidence?.save?.kind ?? loc`Hazard`,
              sourceMissing: !game.messages?.get?.(id)
            }))
        : [],
    contagions: Object.values(state.contagions).map(entry => {
      const plan = contagionSavePlan(entry);
      return {
        id: entry.id,
        canTransmit:
          owned(actor) &&
          game.user?.isGM &&
          contagiousDisease(entry) &&
          !pendingTransmissions.some(event => event.contagionId === entry.id),
        label: entry.label,
        doses: entry.doses,
        phase: entry.phase === "primary" ? loc`primary phase` : loc`secondary phase`,
        dc: plan.dc,
        effect: plan.effect,
        due: contagionDue(entry, time),
        dueIn: timeUntil(entry.dueAt - time)
      };
    }),
    fire: state.fire,
    fireSources: Object.entries(state.fireSources ?? {}).map(([id, source]) => ({
      ...source,
      id,
      due: source.suffered >= 25 && !source.scarChecked,
      canRoll: owned(actor) && source.suffered >= 25 && !source.scarChecked && !source.needsReview && !source.scarRoll,
      canReview: owned(actor) && game.user?.isGM === true
    })),
    fireSourceNeedsAttention: Object.values(state.fireSources ?? {}).some(
      source => source.needsReview || (!source.scarChecked && source.suffered >= 25)
    ),
    acid: state.acid,
    acidLegacyNeedsReview: !!state.acid && !Array.isArray(state.acid.sourceIds),
    acidCanReview: owned(actor) && game.user?.isGM === true,
    acidSources: Object.entries(state.acidSources ?? {}).map(([id, source]) => {
      const pending = source.roundAttempt?.state === "applying",
        review = source.needsReview || pending,
        active = source.damage > 0,
        due = acidInjuryDue(source);
      return {
        ...source,
        id,
        active,
        due,
        needsReview: review,
        canRound: owned(actor) && active && source.phase === "round" && !review,
        canEnd: owned(actor) && active && source.phase === "end" && !review,
        canWash: owned(actor) && active && !review,
        canInjury: owned(actor) && due && !review && !source.injuryRoll,
        injuryPending: due && !!source.injuryRoll,
        armorAffected: source.protection?.armorHit === true,
        canReview: owned(actor) && game.user?.isGM === true
      };
    }),
    acidNeedsAttention: Object.values(state.acidSources ?? {}).some(
      source =>
        source.damage > 0 || source.needsReview || source.roundAttempt?.state === "applying" || acidInjuryDue(source)
    ),
    exposure: state.exposure
      ? { ...state.exposure, label: DAMAGE_TYPE_LABELS[state.exposure.type] ?? state.exposure.type }
      : null,
    survival: Object.entries(state.survival).map(([kind, entry]) => ({
      kind,
      label: SURVIVAL_LABELS[kind] ?? kind,
      saves: entry.saves
    })),
    any:
      Object.keys(state.contagions).length > 0 ||
      !!state.fire ||
      !!state.acid ||
      !!state.exposure ||
      Object.keys(state.fireSources ?? {}).length > 0 ||
      pendingTransmissions.length > 0
  };
}
