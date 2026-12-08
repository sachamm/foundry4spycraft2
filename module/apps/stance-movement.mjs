import { optionsMarkup, raw } from "./dialog-kit.mjs";
import { stanceMovementState, stanceMovementReviewPlan } from "../rules/stance-movement.mjs";
import { queueRuleState } from "./rule-resource-scope.mjs";
import { loc } from "../i18n.mjs";
export const stanceMovementSystem = actor => ({
  ...actor.system,
  worldTime: globalThis.game?.time?.worldTime ?? actor.system.worldTime ?? 0
});
const number = value => (typeof value === "string" && value.trim() ? Number(value) : value);
export function stanceMovementSummary(actor) {
  return stanceMovementState(stanceMovementSystem(actor), actor.mentalLeapCombatContext?.() ?? null);
}
export async function reviewStanceMovement(actor, input = {}) {
  if (actor.type !== "agent" || !actor.isOwner) throw Error(loc`Only an owner may review this agent’s round movement.`);
  if (!Object.hasOwn(input, "roundMovementFeet")) {
    const state = stanceMovementSummary(actor);
    input = await foundry.applications.api.DialogV2.input({
      window: { title: loc`Record round movement` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Record the total distance this character has already moved in the current round, including earlier movement before entering a stance. Repeating the same total does not spend movement again. Returning to normal and re-entering a stance does not erase this total.`
          },
          raw(
            `<p>${state.cappedActive ? state.stanceName + ": " + state.limitFeet + loc` ft. maximum this round; ` + state.remainingFeet + loc` ft. remains.` : loc`No active stance movement cap. A capped stance cannot be entered after exceeding its round movement limit.`}</p>`
          ),
          raw(
            `<label>${loc`Total distance already moved this round (ft.)`} <input name="roundMovementFeet" type="number" min="${state.feet}" step="any" value="${state.feet}" required /></label>`
          ),
          {
            check: "roundMovementConfirmed",
            label: loc`The GC confirms this total includes all completed movement this round`,
            agreed: true
          },
          {
            note: loc`This records completed movement; check routes, move tokens and spend their actions at the table. A declared route check does not itself move the character or increase this total.`
          }
        ]
      })
    });
    if (!input) return null;
  }
  return queueRuleState(actor, async () => {
    const record = stanceMovementReviewPlan(stanceMovementSystem(actor), {
      combat: actor.mentalLeapCombatContext?.() ?? null,
      totalFeet: number(input.roundMovementFeet),
      confirmed: input.roundMovementConfirmed,
      enteringSide: input.enteringSide === true
    });
    await actor.update({ "system.stanceRoundMovement": record });
    return record;
  });
}
