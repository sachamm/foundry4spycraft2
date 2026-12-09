import { fieldsMarkup, optionsMarkup, raw } from "./dialog-kit.mjs";
import { refuseOrThrow } from "../error-notices.mjs";
import { stanceMovementSummary, stanceMovementSystem } from "./stance-movement.mjs";
import { combatMovementPlan, combatMovementRules } from "../rules/combat-movement.mjs";
import { loc } from "../i18n.mjs";
import { currentCampaignRules } from "../rules/gc/campaign.mjs";
import { campaignFallingDamageDivisor } from "../rules/campaign-combat.mjs";
import { trackFall } from "./falling-time.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { besideOpponent } from "./map.mjs";
import { halfActionsLeft } from "./gc/combat.mjs";
export async function checkCombatMovement(actor, input = {}) {
  if (actor.type !== "agent" || !actor.isOwner) return null;
  const wireFu = campaignFallingDamageDivisor(actor, currentCampaignRules().effects) === 2;
  const wireFields = wireFu
    ? fieldsMarkup([
        { note: loc`Wire Fu is active: this character can move through the air or along vertical surfaces.` },
        raw(
          `<label>${loc`Route direction`} <select name="routeDirection"><option value="ground">${loc`Ground`}</option><option value="air">${loc`Through the air`}</option><option value="vertical">${loc`Along a vertical surface`}</option></select></label>`
        ),
        { check: "endsOnStableSurface", label: loc`The movement ends on a stable surface`, checked: true }
      ])
    : "";
  // Withdraw leads beside an opponent only when the turn still has the full action it costs.
  const fight = actor.participatingCombat,
    ownTurn = fight?.started && fight.combatant?.actor?.uuid === actor.uuid,
    withdrawFirst = besideOpponent(actor) && (!ownTurn || halfActionsLeft(fight.combatant) >= 2);
  const rules = combatMovementRules(actor.system),
    stance = stanceMovementSummary(actor);
  // One reading of the entries for both the dialog's own check and the result, so a refused route keeps its entries.
  const planFrom = entered => {
    const distanceFeet =
      typeof entered.distanceFeet === "string" && entered.distanceFeet.trim()
        ? Number(entered.distanceFeet)
        : entered.distanceFeet;
    const text = String(entered.turnDegrees ?? "").trim(),
      turnDegrees = text ? text.split(",").map(x => (x.trim() ? Number(x) : NaN)) : [];
    // On the character's own turn, a full-action move with only a half action left does not fit, whatever the feet.
    const combat = actor.participatingCombat;
    const fullAction = ["run", "totalDefense", "withdraw"].includes(entered.action);
    let short = "";
    if (fullAction && combat?.started && combat.combatant?.actor?.uuid === actor.uuid) {
      const left = halfActionsLeft(combat.combatant);
      if (left < 2)
        short =
          left === 1
            ? loc`This move needs a full action, and one half action is left this turn. Ask the GC, or move next turn.`
            : loc`This move needs a full action, and no actions are left this turn.`;
    }
    // A player is refused; the GC is only warned, in the result.
    if (short && !globalThis.game?.user?.isGM) throw new Error(short);
    const plan = combatMovementPlan(stanceMovementSystem(actor), {
      stanceCombat: actor.mentalLeapCombatContext?.() ?? null,
      stanceDistanceFeet:
        typeof entered.stanceDistanceFeet === "string" && entered.stanceDistanceFeet.trim()
          ? Number(entered.stanceDistanceFeet)
          : entered.stanceDistanceFeet,
      action: entered.action,
      distanceFeet,
      turnDegrees,
      adjacentThreateningOpponent: entered.adjacentThreateningOpponent === true,
      withdrawClearsFirstSquare: entered.withdrawClearsFirstSquare === true,
      withdrawBetweenOpponents: entered.withdrawBetweenOpponents === true,
      passesThreateningAdjacency: entered.passesThreateningAdjacency === true,
      // A player's check is arithmetic only: the GC agrees the route at the table, so the player ticks nothing for
      // the GC and the result says it still needs that agreement.
      routeConfirmed: entered.routeConfirmed === true || !globalThis.game?.user?.isGM,
      wireFu,
      routeDirection: entered.routeDirection ?? "ground",
      endsOnStableSurface: wireFu ? entered.endsOnStableSurface !== false : true
    });
    if (short) plan.notes = [short, ...(plan.notes ?? [])];
    return plan;
  };
  if (!Object.hasOwn(input, "action"))
    input = await systemDialog.input({
      window: { title: loc`Check combat movement` },
      rejectClose: false,
      ok: { label: loc`Check the route` },
      // A route the check refuses keeps the dialog open with the reason in it, so the entries are not lost.
      validate: values => {
        try {
          planFrom(values);
          return "";
        } catch (error) {
          return error.message;
        }
      },
      content: optionsMarkup({
        fields: [
          raw(wireFields),
          {
            note: loc`Check a declared route against current Speed and movement feats. This does not move a token or take the action.`
          },
          raw(
            `<label>${loc`Action`} <select name="action"><option value="standardMove">${loc`Standard Move`}</option><option value="run">${loc`Run`}</option><option value="totalDefense">${loc`Total Defense`}</option><option value="withdraw"${withdrawFirst ? " selected" : ""}>${loc`Withdraw`}</option></select></label>`
          ),
          {
            number: "distanceFeet",
            label: loc`Counted distance, including diagonal/terrain costs (ft.)`,
            min: 0,
            step: "any",
            value: 0
          },
          ...(stance.cappedActive
            ? [
                {
                  number: "stanceDistanceFeet",
                  label: loc`Distance this route adds toward ${stance.stanceName}’s round limit (ft.)`,
                  min: 0,
                  max: stance.remainingFeet,
                  step: "any",
                  required: true
                },
                {
                  note: loc`Already moved ${stance.feet} /${stance.limitFeet} ft. this round; ${stance.remainingFeet} ft. remains. Enter distance toward the stance limit separately from terrain/diagonal movement costs above.`
                }
              ]
            : []),
          { text: "turnDegrees", label: loc`Run turns in degrees, comma separated`, placeholder: "90, 45" },
          raw(
            `<label><input name="adjacentThreateningOpponent" type="checkbox"${besideOpponent(actor) ? " checked" : ""} /> ${loc`Starting adjacent to a threatening opponent`}</label>`
          ),
          raw(`<label data-when="action=withdraw"><input name="withdrawBetweenOpponents" type="checkbox" /> `),
          raw(loc`Withdraw starts between two opponents (clear them within 10 ft.)`),
          raw(`</label><label data-when="action=withdraw"><input name="withdrawClearsFirstSquare" type="checkbox" /> `),
          raw(loc`Withdraw leaves no opponent adjacent within the first 5 ft. (10 ft. between two opponents)`),
          raw(`</label>`),
          {
            check: "passesThreateningAdjacency",
            label: loc`The route continues after entering adjacency with a threatening opponent`
          },
          raw(
            globalThis.game?.user?.isGM
              ? `<label><input data-sc2-agreed name="routeConfirmed" type="checkbox" /> ${loc`The GC confirms the route, counted distance, terrain and threatening opponents`}</label>`
              : ""
          ),
          {
            note: loc`Current Standard Move ${rules.standardMoveFeet ?? "unresolved"} ft.; Total Defense movement ${rules.totalDefenseMoveFeet ?? "unresolved"} ft.; Run ${rules.runFeet ?? "unresolved"} ft.; Withdraw ${rules.withdrawFeet ?? "unresolved"} ft. Run turns: ${rules.maximumRunTurns}, at most ${rules.maximumRunTurnDegrees}° each.`
          }
        ]
      })
    });
  if (!input) return null;
  if (!actor.isOwner) throw new Error(loc`You must own the character.`);
  if (wireFu !== (campaignFallingDamageDivisor(actor, currentCampaignRules().effects) === 2))
    throw Error(loc`The Wire Fu campaign quality changed. Review the movement route again.`);
  let plan;
  try {
    plan = planFrom(input);
  } catch (error) {
    return refuseOrThrow(error);
  }
  const esc = foundry.utils.escapeHTML;
  const completed = await foundry.applications.api.DialogV2.input({
    window: { title: loc`Combat movement — result` },
    rejectClose: false,
    ok: { label: loc`Close` },
    content: optionsMarkup({
      fields: [
        {
          note: raw(
            loc`${esc({ standardMove: loc`Standard Move`, run: loc`Run`, totalDefense: loc`Total Defense`, withdraw: loc`Withdraw` }[plan.action])}: ${plan.distanceFeet} / ${plan.maximumFeet} counted ft.; ${plan.actionCost}; error range increase +${plan.errorIncrease}.`
          )
        },
        raw(
          plan.action === "run"
            ? `<p>${loc`Becomes flat-footed from this Run: ${plan.becomesFlatFooted ? "yes" : "no"}.`}</p>`
            : ""
        ),
        raw(plan.dodgeBonus ? `<p>${loc`Dodge bonus from this action: +${plan.dodgeBonus}.`}</p>` : ""),
        raw(plan.notes.map(n => `<p>${esc(n)}</p>`).join("")),
        raw(
          globalThis.game?.user?.isGM
            ? ""
            : `<p class="hint">${loc`The numbers fit. The GC still agrees the route, terrain and threatening opponents at the table.`}</p>`
        ),
        raw(
          plan.startsFall
            ? `<label><input name="trackFallAfterMovement" type="checkbox" /> ${loc`The movement is finished; record the fall now`}</label>`
            : ""
        )
      ]
    })
  });
  if (plan.startsFall && completed?.trackFallAfterMovement === true) await trackFall(actor);
  return plan;
}
