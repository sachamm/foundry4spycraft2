import { resourceStatus } from "./limited-uses.mjs";
import { scopedUseSpec } from "./manual-uses.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";

export function limitedAttackUse(system, periods, options = {}) {
  const kind = options.unarmedTrick;
  if (!["vitalize", "hurricaneKick"].includes(kind)) return null;
  const find = id => system.limitedUses?.find(row => row.id === id);
  if (kind === "vitalize") {
    const target = options.characterTarget?.actorUuid || options.targetActorUuid;
    if (!target || options.vitalizeTeammateConfirmed !== true)
      throw new Refusal(loc`Choose and confirm the teammate for Vitalize before rolling.`);
    const source = find("vitalize");
    if (!source) throw new Refusal(loc`Vitalize is not currently available.`);
    const spec = scopedUseSpec(source, target);
    return { kind, targetActorUuid: target, sourceId: spec.id, uses: [{ id: spec.id, workflow: spec.workflow }] };
  }
  const declaration = find("hurricaneKick"),
    attacks = find("hurricaneKickAttacks");
  if (!declaration || !attacks) throw new Refusal(loc`Hurricane Kick is not currently available.`);
  const declared = resourceStatus(declaration, system.resourceUses, periods),
    used = resourceStatus(attacks, system.resourceUses, periods);
  if (declared.counterReview || used.counterReview || declared.used > 1 || (!declared.used && used.used))
    throw new Refusal(loc`Review this round's Hurricane Kick declaration and attack history.`);
  if (!used.remaining) throw new Refusal(loc`All five Hurricane Kick attacks have been used this round.`);
  return {
    kind,
    sourceId: attacks.id,
    first: used.used === 0,
    uses: [
      { id: attacks.id, workflow: attacks.workflow },
      ...(!declared.used ? [{ id: declaration.id, workflow: declaration.workflow }] : [])
    ]
  };
}

export function oneWarningUse(system, evidence) {
  if (evidence?.target?.oneWarning !== true) return null;
  const spec = system.limitedUses?.find(row => row.id === "oneWarning");
  if (!spec) throw new Refusal(loc`One Warning is not currently available.`);
  const target = String(evidence.opponentName ?? "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
  const scoped = scopedUseSpec(spec, target);
  return { id: scoped.id, workflow: scoped.workflow };
}
