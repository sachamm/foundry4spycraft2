import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { attackCharacterTargetChoices } from "./character-target.mjs";
import { responseOwnSize } from "../rules/trip.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
export function tripAttackContent(key, actor) {
  if (key !== "acrobatics") return "";
  const esc = foundry.utils.escapeHTML;
  return (
    `<details><summary>${loc`Trip action (attacking)`}</summary><p>${loc`Choose Trip Action above: a half action, opposed Acrobatics (Dex) with armor check penalty and error range +1. The larger side gains +4 per Size category; the target can be at most one Size larger.`}</p><p>${loc`My current Size:`} ` +
    esc(responseOwnSize(actor?.system) ?? loc`GC review`) +
    `</p><label>${loc`Opposing character`} <select name="tripAttackOpponentUuid"><option value="">${loc`Unrecorded character (manual outcomes)`}</option>` +
    attackCharacterTargetChoices()
      .filter(a => a.uuid !== actor?.uuid)
      .map(
        a =>
          '<option value="' +
          esc(a.uuid) +
          '">' +
          esc(a.name + " — Size " + (responseOwnSize(a.system) ?? "GC review")) +
          "</option>"
      )
      .join("") +
    fieldsMarkup([
      raw(`</select></label>`),
      { text: "tripAttackOpponentName", label: loc`Unrecorded opponent name`, maxlength: 200 },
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
        check: "tripAttackParticipantsConfirmed",
        label: loc`The GC confirms an opposing character and the participants’ Sizes`,
        agreed: true
      },
      {
        check: "tripAttackHalfActionConfirmed",
        label: loc`This legal half action is available now on my Initiative Count`,
        agreed: true
      },
      {
        note: loc`Finish both checks, then use Main’s Trip outcomes. A critical Trip win earns a final attack at −4; a critical defensive win earns a Counter-Trip. A second Trip never grants a third.`
      },
      raw(`</details>`)
    ])
  );
}
export function tripAttackTargetInput(input, actor, { key, check } = {}) {
  if (key !== "acrobatics" || !["trip", "counter-trip"].includes(check?.id)) return {};
  const uuid = input.tripAttackOpponentUuid ?? "";
  if (typeof uuid !== "string") throw Error(loc`Choose the opposing character.`);
  if (!uuid) return { tripAttackOpponentUuid: "", tripAttackOpponentSize: null };
  const target = attackCharacterTargetChoices().find(a => a.uuid === uuid && a.uuid !== actor.uuid);
  if (!target) throw Error(loc`Choose a currently observed other character for Trip.`);
  return {
    tripAttackOpponentUuid: target.uuid,
    tripAttackOpponentName: target.name,
    tripAttackOpponentSize: responseOwnSize(target.system)
  };
}
export function validateTripAttackTarget(actor, proof) {
  if (!proof?.opponentUuid) return;
  const target = attackCharacterTargetChoices().find(a => a.uuid === proof.opponentUuid && a.uuid !== actor.uuid);
  if (!target || responseOwnSize(target.system) !== proof.opponentSize)
    throw Error(loc`The Trip opponent or current Size changed before posting.`);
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
