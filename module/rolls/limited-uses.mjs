import { Refusal } from "../error-notices.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { useReservation, currentUseReservation, validateUseReservations } from "../rules/use-reservations.mjs";
import { scopedUseSpec } from "../rules/manual-uses.mjs";
import { loc } from "../i18n.mjs";

rollPipeline.register({
  id: "limitedUseReceipts",
  order: -100,
  acquire({ actor, options }) {
    if (options.rerollOf) return null;
    const requests = [...new Map((options.additionalUses ?? []).map(row => [row.id, row])).values()];
    const pending = requests.filter(row => !useReservation(actor, row.id));
    if (!pending.length) return null;
    if (currentUseReservation(actor))
      throw new Refusal(loc`This roll omitted a required shared ability use. Reopen its control before spending.`);
    const [first, ...others] = pending;
    return next =>
      actor.useLimitedAbility(first.id, () => next({}), { workflow: first.workflow, additionalUses: others });
  },
  validate({ actor, options }) {
    if (options.rerollOf) return;
    validateUseReservations(actor);
    const trick = options.limitedTrickUse;
    if (!trick) return;
    if (options.attackContext?.unarmedTrick?.key !== trick.kind)
      throw new Refusal(loc`The counted unarmed trick changed before rolling.`);
    if (trick.kind === "vitalize") {
      const source = actor.system.limitedUses?.find(row => row.id === "vitalize");
      const target = options.attackContext?.characterTarget?.actorUuid || options.attackContext?.targetActorUuid;
      if (
        !source ||
        target !== trick.targetActorUuid ||
        scopedUseSpec(source, target).id !== trick.sourceId ||
        !useReservation(actor, trick.sourceId)
      )
        throw new Refusal(loc`The Vitalize target or its reserved scene use changed.`);
    } else if (trick.kind === "hurricaneKick") {
      const use = useReservation(actor, "hurricaneKickAttacks"),
        declaration = actor.system.resourceUses?.hurricaneKick;
      if (!use || declaration?.epoch !== use.epoch || declaration.used !== 1 || use.used > 5)
        throw new Refusal(loc`Hurricane Kick needs its current round declaration and one of its five attacks.`);
    } else throw new Refusal(loc`Unknown counted unarmed trick.`);
  },
  flags({ actor, options }) {
    if (options.rerollOf) return {};
    const lease = currentUseReservation(actor),
      trick = options.limitedTrickUse;
    return {
      ...(lease ? { limitedUseReceipt: { id: lease.id, sources: lease.records } } : {}),
      ...(trick
        ? {
            limitedTrickUse: {
              kind: trick.kind,
              sourceId: trick.sourceId,
              targetActorUuid: trick.targetActorUuid ?? null,
              ...(trick.kind === "hurricaneKick"
                ? { attack: useReservation(actor, "hurricaneKickAttacks")?.used ?? null }
                : {})
            }
          }
        : {})
    };
  }
});
