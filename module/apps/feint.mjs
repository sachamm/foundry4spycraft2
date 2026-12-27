import { Refusal } from "../error-notices.mjs";
import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { attackCharacterTargetChoices, observedAttackTargetChoices } from "./character-target.mjs";
import { opposedPickerMarkup } from "./opposed-picker.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { feintActingSkill } from "../rules/feint.mjs";
import { loc } from "../i18n.mjs";
export function feintContent(key, actor) {
  const acting = feintActingSkill(key, actor?.system);
  if (!acting && key !== "notice") return "";
  return fieldsMarkup([
    raw(`<details><summary>`),
    raw(acting ? loc`Feint action` : loc`Resist Feint`),
    raw(`</summary>`),
    {
      note: loc`Choose ${acting ? (key === "impress" ? loc`Feint Action (Impress/CHA through Fan Service, Vision)` : loc`Feint Action (Sleight of Hand/DEX, Hands-On and Vision)`) : loc`Resist Feint (Notice/WIS, Vision)`} above; both checks add error +1. ${acting ? loc`The ordinary action requires one half action during your Initiative Count.` : loc`This rolls only your opposed response.`} Fencing Basics with a readied one-handed FIN sword, or Flail Basics with a flail, gives +2 gear (no stacking).`
    },
    raw(
      opposedPickerMarkup({
        actor,
        action: "feint",
        role: acting ? "attacker" : "defender",
        selectName: "feintOpponentUuid",
        label: loc`Opposing character`,
        nameField: "feintOpponentName",
        nameLabel: loc`Someone not on the map`
      })
    ),
    { check: "feintAdjacent", label: loc`The opponent is adjacent` },
    {
      note: loc`For a logged foe, resolve both checks in chat, then use Feint outcomes on Main. A critical next-attack bonus needs that foe on the attack.`
    },
    raw(`</details>`)
  ]);
}

export function feintTargetInput(input, actor) {
  const uuid = input.feintOpponentUuid ?? "";
  if (!uuid) return {};
  const visible = observedAttackTargetChoices(actor, { world: true }).find(a => a.uuid === uuid);
  const readable = attackCharacterTargetChoices().find(a => a.uuid === uuid && a.uuid !== actor.uuid);
  const target = visible ?? readable;
  if (!target) throw new Refusal(loc`Choose a currently observed opposing character for Feint.`);
  return { feintOpponentUuid: target.uuid, feintOpponentName: target.name };
}
export function validateFeintTarget(actor, proof) {
  if (!proof?.opponentUuid) return;
  const visible = observedAttackTargetChoices(actor, { world: true }).find(a => a.uuid === proof.opponentUuid);
  const readable = attackCharacterTargetChoices().find(a => a.uuid === proof.opponentUuid && a.uuid !== actor.uuid);
  const target = visible ?? readable;
  if (!target || (target.name !== proof.opponentName && readable?.name !== proof.opponentName))
    throw new Refusal(loc`The Feint opponent changed before posting.`);
  const targetActor = readable ?? globalThis.fromUuidSync?.(proof.opponentUuid) ?? null;
  const victim = proof.role === "attacker" ? targetActor : actor;
  for (const row of victim?.system?.feintHistory ?? []) {
    if (
      row?.version !== 1 ||
      typeof row.sourceMessage !== "string" ||
      typeof row.combatId !== "string" ||
      !Number.isSafeInteger(row.round)
    )
      throw new Refusal(loc`Review the successful Feint history.`);
    if (row.combatId === proof.combat.id && row.round === proof.combat.round)
      throw new Refusal(loc`This character has already been targeted by a successful Feint this round.`);
  }
}

// Roll pipeline: how this rule takes part in a roll (see module/rules/roll-pipeline.mjs).
rollPipeline.register({
  id: "feintTarget",
  order: 1170,
  record: ["feint"],
  validate: ({ actor, options }) => validateFeintTarget(actor, options.feint)
});

// Roll pipeline: this rule's section of the "skill" dialog.
rollPipeline.register({
  id: "feintContent:skill",
  dialogs: ["skill"],
  dialog: ({ actor, key }) => [{ at: 310, html: feintContent(key, actor) }]
});
