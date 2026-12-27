import { Refusal } from "../error-notices.mjs";
import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { attackCharacterTargetChoices, observedAttackTargetChoices } from "./character-target.mjs";
import { opposedPickerMarkup } from "./opposed-picker.mjs";
import { responseOwnSize } from "../rules/trip.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
export function tripAttackContent(key, actor) {
  if (key !== "acrobatics") return "";
  const esc = foundry.utils.escapeHTML;
  return (
    `<details><summary>${loc`Trip action (attacking)`}</summary><p>${loc`Choose Trip Action above: half action, opposed Acrobatics (Dex), armor check penalty, error +1. Larger: +4 per Size; the target may be 1 Size larger at most.`}</p><p>${loc`My current Size:`} ` +
    esc(responseOwnSize(actor?.system) ?? loc`GC review`) +
    `</p>` +
    opposedPickerMarkup({
      actor,
      action: "trip",
      role: "attacker",
      selectName: "tripAttackOpponentUuid",
      label: loc`Opposing character`,
      nameField: "tripAttackOpponentName",
      nameLabel: loc`Someone not on the map`,
      showSize: true
    }) +
    fieldsMarkup([
      {
        number: "tripAttackSizeDifference",
        label: loc`My Size categories minus the target’s`,
        min: -1,
        max: 11,
        step: 1,
        value: 0
      },
      { check: "tripAttackAdjacent", label: loc`The opponent is adjacent` },
      {
        note: loc`Finish both checks, then use Main's Trip outcomes. A critical Trip win earns a final attack at −4, a critical defense a Counter-Trip; never a third Trip.`
      },
      raw(`</details>`)
    ])
  );
}
export function tripAttackTargetInput(input, actor, { key, check } = {}) {
  if (key !== "acrobatics" || !["trip", "counter-trip"].includes(check?.id)) return {};
  const uuid = input.tripAttackOpponentUuid ?? "";
  if (typeof uuid !== "string") throw new Refusal(loc`Choose the opposing character.`);
  if (!uuid) return { tripAttackOpponentUuid: "", tripAttackOpponentSize: null };
  const visible = observedAttackTargetChoices(actor, { world: true }).find(a => a.uuid === uuid);
  const readable = attackCharacterTargetChoices().find(a => a.uuid === uuid && a.uuid !== actor.uuid);
  const target = visible ?? readable;
  if (!target) throw new Refusal(loc`Choose a currently observed other character for Trip.`);
  const targetActor = readable ?? globalThis.fromUuidSync?.(uuid) ?? null;
  return {
    tripAttackOpponentUuid: target.uuid,
    tripAttackOpponentName: target.name,
    tripAttackOpponentSize: targetActor ? responseOwnSize(targetActor.system) : null
  };
}
export function validateTripAttackTarget(actor, proof) {
  if (!proof?.opponentUuid) return;
  const visible = observedAttackTargetChoices(actor, { world: true }).find(a => a.uuid === proof.opponentUuid);
  const readable = attackCharacterTargetChoices().find(a => a.uuid === proof.opponentUuid && a.uuid !== actor.uuid);
  if (!visible && !readable) throw new Refusal(loc`The Trip opponent or current Size changed before posting.`);
  const targetActor = readable ?? globalThis.fromUuidSync?.(proof.opponentUuid) ?? null;
  const currentSize = targetActor ? responseOwnSize(targetActor.system) : null;
  if (currentSize !== proof.opponentSize)
    throw new Refusal(loc`The Trip opponent or current Size changed before posting.`);
}

// Roll pipeline: how this rule takes part in a roll (see module/rules/roll-pipeline.mjs).
rollPipeline.register({
  id: "tripAttackTarget",
  order: 1480,
  validate: ({ actor, options }) => validateTripAttackTarget(actor, options.tripAttack)
});

// Roll pipeline: this rule's section of the "skill" dialog.
rollPipeline.register({
  id: "tripAttackContent:skill",
  dialogs: ["skill"],
  dialog: ({ actor, key }) => [{ at: 290, html: tripAttackContent(key, actor) }]
});
