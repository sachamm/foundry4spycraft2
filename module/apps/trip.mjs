import { Refusal } from "../error-notices.mjs";
import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { attackCharacterTargetChoices, observedAttackTargetChoices } from "./character-target.mjs";
import { opposedPickerMarkup } from "./opposed-picker.mjs";
import { responseOwnSize } from "../rules/trip.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
export function tripDefenseContent(key, actor) {
  if (key !== "acrobatics") return "";
  const esc = foundry.utils.escapeHTML;
  return (
    `<details><summary>${loc`Resist Trip (ordinary incoming action)`}</summary><p>${loc`Choose Resist Trip above: Acrobatics (Dex), armor check penalty, error +1. Equilibrium Mastery adds its dodge bonus unless vulnerable; larger: +4 per Size.`}</p><p>${loc`My current Size:`} ` +
    esc(responseOwnSize(actor?.system) ?? loc`GC review`) +
    `</p>` +
    opposedPickerMarkup({
      actor,
      action: "trip",
      role: "defender",
      selectName: "tripOpponentUuid",
      label: loc`Attacking character`,
      nameField: "tripOpponentName",
      nameLabel: loc`Someone not on the map`,
      showSize: true
    }) +
    fieldsMarkup([
      { check: "tripAdjacent", label: loc`The attacker is adjacent` },
      {
        number: "tripSizeDifference",
        label: loc`My Size categories minus the attacker’s`,
        min: -11,
        max: 1,
        step: 1,
        value: 0
      },
      {
        note: loc`Finish both cards, then use Main's Trip outcomes. A critical attack win earns a final attack at −4, a critical defense a Counter-Trip; never a third Trip.`
      },
      raw(`</details>`)
    ])
  );
}

export function tripDefenseTargetInput(input, actor, { key, check } = {}) {
  if (key !== "acrobatics" || check?.id !== "resist-trip") return {};
  const uuid = input.tripOpponentUuid ?? "";
  if (typeof uuid !== "string") throw new Refusal(loc`Choose the Trip attacker.`);
  if (!uuid) return { tripOpponentUuid: "", tripOpponentSize: null };
  const visible = observedAttackTargetChoices(actor, { world: true }).find(a => a.uuid === uuid);
  const readable = attackCharacterTargetChoices().find(a => a.uuid === uuid && a.uuid !== actor.uuid);
  const target = visible ?? readable;
  if (!target) throw new Refusal(loc`Choose a currently observed other character as the Trip attacker.`);
  const targetActor = readable ?? globalThis.fromUuidSync?.(uuid) ?? null;
  return {
    tripOpponentUuid: target.uuid,
    tripOpponentName: target.name,
    tripOpponentSize: targetActor ? responseOwnSize(targetActor.system) : null
  };
}
export function validateTripDefenseTarget(actor, proof) {
  if (proof?.version !== 3) return;
  const visible = observedAttackTargetChoices(actor, { world: true }).find(a => a.uuid === proof.opponentUuid);
  const readable = attackCharacterTargetChoices().find(a => a.uuid === proof.opponentUuid && a.uuid !== actor.uuid);
  if (!visible && !readable) throw new Refusal(loc`The Trip attacker or current Size changed before posting.`);
  const targetActor = readable ?? globalThis.fromUuidSync?.(proof.opponentUuid) ?? null;
  const currentSize = targetActor ? responseOwnSize(targetActor.system) : null;
  if (currentSize !== proof.opponentSize)
    throw new Refusal(loc`The Trip attacker or current Size changed before posting.`);
}

// Roll pipeline: how this rule takes part in a roll (see module/rules/roll-pipeline.mjs).
rollPipeline.register({
  id: "tripDefenseTarget",
  order: 1500,
  validate: ({ actor, options }) => validateTripDefenseTarget(actor, options.tripDefense)
});

// Roll pipeline: this rule's section of the "skill" dialog.
rollPipeline.register({
  id: "tripDefenseContent:skill",
  dialogs: ["skill"],
  dialog: ({ actor, key }) => [{ at: 300, html: tripDefenseContent(key, actor) }]
});
