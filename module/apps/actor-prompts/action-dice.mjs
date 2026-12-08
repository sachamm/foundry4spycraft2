/**
 * Dialogs the action-dice actor methods open when called without input. They live in the app layer and register
 * with module/documents/actor/prompts.mjs, so the document mixin keeps only the rules and the persistence.
 */
import { optionsMarkup, raw } from "../dialog-kit.mjs";
import { systemDialog } from "../dialog-theme.mjs";
import { registerActorPrompts } from "../../documents/actor/prompts.mjs";
import { loc } from "../../i18n.mjs";
import { mixedHealingFundingControl } from "../healing-payments.mjs";
import { missionSettlementDefaults } from "../gc/mission-defaults.mjs";

registerActorPrompts({
  "action-dice.healWithActionDice": actor =>
    systemDialog.input({
      window: { title: loc`Heal outside combat with action dice` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          raw(actor.actionDiceFundingControl()),
          raw(actor.actionDiceSurchargeControl()),
          {
            note: loc`Choose all healing benefit dice for this use. The Shaken surcharge is paid once for this healing use and restores no health.`
          },
          { number: "vitalityDice", label: loc`Benefit dice for vitality`, min: 0, value: 1 },
          { number: "woundDice", label: loc`Benefit dice for wounds (2 points each)`, min: 0, value: 0 },
          raw(mixedHealingFundingControl(actor)),
          {
            note: loc`Vitality dice explode normally. Healing cannot exceed the current maximum. Combat healing requires Refresh.`
          }
        ]
      })
    }),
  "action-dice.refreshWithActionDie": (actor, { waiting }) =>
    systemDialog.input({
      window: { title: loc`Refresh: full round, then wait until next initiative` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options">${actor.actionDiceFundingControl()}${actor.actionDiceSurchargeControl()}<p>${loc`Payment occurs only when you complete Refresh.`}</p>
        <label>${loc`Step`} <select name="phase"><option value="start" ${waiting ? "" : "selected"}>${loc`Begin Refresh`}</option><option value="complete" ${waiting ? "selected" : ""}>${loc`Complete at next initiative`}</option><option value="targeted">${loc`Record an attack during the wait`}</option><option value="cancel">${loc`Cancel pending Refresh`}</option></select></label>
        <label><input type="checkbox" name="forfeitActions" /> ${loc`Beginning: forfeit this round’s chance to act`}</label>
        <label><input type="checkbox" name="atStartOfInitiative" /> ${loc`Completing: this is the start of my next initiative`}</label>
        <label><input type="checkbox" name="notTargeted" /> ${loc`Completing: no attack targeted me since Refresh began, including misses`}</label>
        <label>${loc`Recover`} <select name="resource"><option value="vitality">${loc`One action die’s result in vitality`}</option><option value="wounds">${loc`2 wounds`}</option></select></label>
        <p>${loc`Begin with no conditions. Complete at the start of your next initiative. The GC confirms action timing. Attack targeting is confirmed manually, including attacks made outside this system.`}</p></div>`
    }),
  "action-dice.boostDefenseWithActionDie": (actor, { validate, roundStart }) =>
    systemDialog.input({
      window: { title: loc`Boost Defense for rolled rounds` },
      rejectClose: false,
      validate,
      content: optionsMarkup({
        fields: [
          raw(actor.actionDiceFundingControl()),
          raw(actor.actionDiceSurchargeControl()),
          { note: loc`Spend one benefit die for +2 Defense. The selected die's result determines duration in rounds.` },
          raw(
            `<label><input name="atStartOfRound" type="checkbox"${roundStart ? " checked" : ""} /> ${loc`This is the start of the combat round`}</label>`
          ),
          { check: "replaceExisting", label: loc`Replace any existing action-die Defense boost` },
          raw(
            actor.system.coreClassIds?.includes("transporter")
              ? `<p>${loc`Watchful Initiative is resolved by the GC while its roll interpretation is pending.`}</p>`
              : ""
          )
        ]
      })
    }),
  "action-dice.reviewActionDiceSettlement": (actor, { esc, saved, current }) =>
    systemDialog.input({
      window: { title: loc`Review interrupted action-die use` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: raw(
              loc`${esc(saved.payment.label)}; current health ${current.vitality} vitality / ${current.wounds} wounds. If health needs correction, close this dialog, correct health on Main, and reopen this review before confirming.`
            )
          },
          raw(`<p>${esc(saved.reason)}</p>`),
          raw(
            `<label>${loc`Confirmed action-die balance`} <input name="balance" type="number" min="0" step="1" value="${current.balance ?? 0}" /></label>`
          ),
          raw(
            saved.limitedUseSettlement?.length
              ? `<label><input name="restoreLimitedUses" type="checkbox" /> ${loc`No replacement result or other activation effect remains; restore this activation’s logged limited uses`}</label>`
              : ""
          ),
          { text: "resolution", label: loc`Resolution`, required: true },
          {
            check: "healthReviewed",
            label: loc`The GC reviewed health, action state and action-die balances and completed any required corrections`,
            agreed: true
          }
        ]
      })
    }),
  "action-dice.awardActionDice": actor =>
    systemDialog.input({
      window: { title: loc`Award roleplay action dice` },
      rejectClose: false,
      content: `<p>${loc`Ordinary GC awards add player dice, one GC die per awarded die, and counts for mission XP settlement. Bonus dice from abilities use their own rules.`}</p><label>${loc`Dice awarded`} <input name="count" type="number" min="1" step="1" value="1" required /></label><label>${loc`Reason`} <input name="reason" required /></label>`
    }),
  "action-dice.reviewActionDieAward": (actor, { esc, saved, current }) =>
    systemDialog.input({
      window: { title: loc`Review interrupted award` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          raw(`<p>${esc(saved.reason)}</p>`),
          {
            note: loc`Review the player dice, logged award, GC action dice and any posted card. Initialize this session’s GC action dice first if the session changed.`
          },
          raw(
            `<label>${loc`Award`} <select name="retainAward"><option value="retain">${loc`Retain this award in the mission XP ledger`}</option><option value="cancel">${loc`Cancel this award in the mission XP ledger`}</option></select></label>`
          ),
          raw(
            `<label>${loc`Confirmed player dice`} <input name="playerBalance" type="number" min="0" step="1" value="${current.player}" /></label>`
          ),
          raw(
            `<label>${loc`Confirmed GC dice`} <input name="gcBalance" type="number" min="0" step="1" value="${current.gc?.value ?? 0}" /></label>`
          ),
          { text: "resolution", label: loc`Resolution`, required: true },
          { check: "confirmed", label: loc`The GC reviewed the award, balances and card`, agreed: true }
        ]
      })
    }),
  "action-dice.settleMissionXP": (actor, { xpPolicy }) =>
    systemDialog.input({
      window: { title: loc`Settle mission XP — p.440` },
      ok: { label: loc`Settle mission XP` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Base mission XP gains 25 per awarded action die, capped at 25 × Career Level. Multiply that combined base by the lower of Career Level and Threat Level. Current award count: ${actor.system.actionDieAwardSummary?.count ?? 0}.`
          },
          raw(
            `<label>${loc`Base mission XP before action-die awards`} <input type="number" name="baseXP" min="0" value="${missionSettlementDefaults().baseXP}" required /></label>`
          ),
          raw(
            `<label>${loc`Team Threat Level`} <input type="number" name="threatLevel" min="1" value="${missionSettlementDefaults().threatLevel ?? Math.max(1, actor.system.level)}" required /></label>`
          ),
          { number: "additionalXP", label: loc`Other post-multiplier XP (exclude Crossroads)`, min: 0, value: 0 },
          raw(
            `<label>${loc`Source of additional XP`} <input name="modifierReason" placeholder="${loc`GC-calculated Triumph or other bonus`}" /></label>`
          ),
          {
            note: loc`Crossroads adds ${xpPolicy.percent}% of the multiplied base automatically, rounded up. A title first earned this mission starts its XP benefit next mission. Enter Triumph and other separately calculated modifiers as other XP; exclude Crossroads from that amount.`
          },
          raw(
            xpPolicy.percent > 0
              ? `<label><input type="checkbox" name="additionalExcludesCrossroads" /> ${loc`If other XP is entered, it excludes the automatic Crossroads bonus`}</label>`
              : ""
          ),
          {
            check: "missionCompleteConfirmed",
            label: loc`The mission has ended; all post-multiplier modifiers were reviewed and included`,
            required: true
          }
        ]
      })
    }),
  "action-dice.reviewMissionXP": (actor, { saved }) =>
    systemDialog.input({
      window: { title: loc`Review interrupted mission XP` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          raw(`<p>${foundry.utils.escapeHTML(saved.reason)}</p>`),
          raw(
            `<label>${loc`Mission reward`} <select name="retainSettlement"><option value="retain">${loc`Retain the mission settlement`}</option><option value="cancel">${loc`Cancel this settlement`}</option></select></label>`
          ),
          raw(
            `<label>${loc`Confirmed total XP`} <input name="xp" type="number" min="0" step="1" value="${actor.system.xp}" /></label>`
          ),
          { text: "resolution", label: loc`Resolution`, required: true },
          { check: "confirmed", label: loc`The GC reviewed XP, mission reward and any posted card`, agreed: true },
          { note: loc`This sets the confirmed XP balance; it does not add the reward again.` }
        ]
      })
    })
});
