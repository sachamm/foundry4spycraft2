import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { attackCharacterTargetChoices } from "./character-target.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { feintActingSkill } from "../rules/feint.mjs";
import { loc } from "../i18n.mjs";
export function feintContent(key, actor) {
  const acting = feintActingSkill(key, actor?.system);
  if (!acting && key !== "notice") return "";
  const esc = foundry.utils.escapeHTML;
  return fieldsMarkup([
    raw(`<details><summary>`),
    raw(acting ? loc`Feint action` : loc`Resist Feint`),
    raw(`</summary>`),
    {
      note: loc`Choose ${acting ? (key === "impress" ? loc`Feint Action (Impress/CHA through Fan Service, Vision)` : loc`Feint Action (Sleight of Hand/DEX, Hands-On and Vision)`) : loc`Resist Feint (Notice/WIS, Vision)`} above. Both checks add action error+1. ${acting ? loc`The ordinary action requires one half action during your Initiative Count.` : loc`This rolls only your opposed response.`} Fencing Basics with a readied one-handed FIN sword or Flail Basics with a readied flail supplies +2 gear; these bonuses do not stack.`
    },
    raw(
      `<label>${loc`Opposing character`} <select name="feintOpponentUuid"><option value="">${loc`Unrecorded opponent (manual outcomes)`}</option>${attackCharacterTargetChoices()
        .filter(a => a.uuid !== actor?.uuid)
        .map(a => `<option value="${esc(a.uuid)}">${esc(a.name)}</option>`)
        .join("")}</select></label>`
    ),
    { text: "feintOpponentName", label: loc`Unrecorded opponent name`, maxlength: 200 },
    { check: "feintAdjacent", label: loc`The opponent is adjacent` },
    {
      check: "feintTargetEligibleConfirmed",
      label: acting
        ? loc`The GC confirms the opponent has not already been targeted by a successful Feint this round`
        : loc`The GC confirms you have not already been targeted by a successful Feint this round`,
      agreed: true
    },
    {
      check: "feintLegalConfirmed",
      label: loc`The GC confirms the participants and ${acting ? loc`the legal half action is available now` : loc`this is a legal incoming Feint`}`,
      agreed: true
    },
    {
      note: loc`For a logged opponent, confirm and resolve both participant checks in chat, then use Feint outcomes on Main. Unrecorded opponents retain manual outcomes. A critical next-attack bonus requires the opponent on that attack. Alternative skills and free actions require their separate workflows.`
    },
    raw(`</details>`)
  ]);
}

export function feintTargetInput(input, actor) {
  const uuid = input.feintOpponentUuid ?? "";
  if (!uuid) return {};
  const target = attackCharacterTargetChoices().find(a => a.uuid === uuid && a.uuid !== actor.uuid);
  if (!target) throw Error(loc`Choose a currently observed opposing character for Feint.`);
  return { feintOpponentUuid: target.uuid, feintOpponentName: target.name };
}
export function validateFeintTarget(actor, proof) {
  if (!proof?.opponentUuid) return;
  const target = attackCharacterTargetChoices().find(a => a.uuid === proof.opponentUuid && a.uuid !== actor.uuid);
  if (!target || target.name !== proof.opponentName) throw Error(loc`The Feint opponent changed before posting.`);
  const victim = proof.role === "attacker" ? target : actor;
  for (const row of victim.system.feintHistory ?? []) {
    if (
      row?.version !== 1 ||
      typeof row.sourceMessage !== "string" ||
      typeof row.combatId !== "string" ||
      !Number.isSafeInteger(row.round)
    )
      throw Error(loc`Review the successful Feint history.`);
    if (row.combatId === proof.combat.id && row.round === proof.combat.round)
      throw Error(loc`This character has already been targeted by a successful Feint this round.`);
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
