/**
 * Dialogs the conditions actor methods open when called without input. They live in the app layer and register
 * with module/documents/actor/prompts.mjs, so the document mixin keeps only the rules and the persistence.
 */
import { fieldsMarkup, optionsMarkup, raw } from "../dialog-kit.mjs";
import { systemDialog } from "../dialog-theme.mjs";
import { registerActorPrompts } from "../../documents/actor/prompts.mjs";
import { loc } from "../../i18n.mjs";

registerActorPrompts({
  "conditions.setReviewedCondition": (actor, { rule, condition }) =>
    systemDialog.input({
      window: { title: rule.label },
      rejectClose: false,
      ok: { label: loc`Set condition` },
      // A missing tick keeps the dialog open on its box; the choice is not lost.
      validate: values =>
        values.confirmed === true ? null : { reason: loc`Tick the box once the GC has agreed.`, field: "confirmed" },
      content: fieldsMarkup([
        raw(
          `<label>${loc`Condition`} <select name="active"><option value="true"${actor.system.conditionContext?.[condition] ? "" : " selected"}>${loc`Apply ${rule.label}`}</option><option value="false"${actor.system.conditionContext?.[condition] ? " selected" : ""}>${loc`Clear ${rule.label}`}</option></select></label>`
        ),
        {
          check: "confirmed",
          label: loc`The GC has agreed at the table that this applies, or that its cause has ended`,
          agreed: true
        },
        raw(`<p>${rule.text}</p>`),
        raw(`<p class="hint">`),
        raw(
          condition === "prone"
            ? loc`This is a correction and spends no action. To drop prone or stand up as your own move, use the button on the Your turn strip.`
            : loc`This is a correction and spends no action.`
        ),
        raw(`</p>`)
      ])
    }),
  "conditions.wakeFromSleep": actor =>
    systemDialog.input({
      window: { title: loc`Wake from sleep` },
      rejectClose: false,
      content: fieldsMarkup([
        raw(
          `<label>${loc`New event`} <select name="cause"><option value="newTouch">${loc`New touch`}</option><option value="damage">${loc`Damage received`}</option></select></label>`
        ),
        {
          check: "confirmed",
          label: loc`The GC confirms this new event occurred after this sleep began`,
          agreed: true
        },
        {
          note: loc`Ongoing contact is not a new touch. Successful Notice/Awareness wakes through its outcome. Source-specific effects remain subject to their own rules (p.342).`
        }
      ])
    }),
  "conditions.sufferInitiativeLoss": (actor, { own, esc }) =>
    systemDialog.input({
      window: { title: loc`Apply Initiative Count loss` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            select: "combatantId",
            label: loc`Combatant`,
            optionsHtml: raw(own.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join(""))
          },
          { number: "loss", label: loc`Listed loss`, min: 0, step: 1, value: 1 },
          {
            check: "selfInflicted",
            label: loc`This penalty is inflicted by my own action (Uncanny Dodge does not halve it)`
          },
          { check: "confirmed", label: loc`The GC confirms this loss and its source`, agreed: true },
          { note: loc`Incoming losses are halved, rounded down, with Uncanny Dodge IV. No action die is spent.` }
        ]
      })
    }),
  "conditions.rollDrunkReposition": actor =>
    systemDialog.input({
      window: { title: loc`Drunk round-start reposition` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          raw(
            `<label>${loc`At the start of this round`} <select name="standing"><option value="true">${loc`Standing — roll the five-foot reposition`}</option><option value="false">${loc`Not standing — no reposition this round`}</option></select></label>`
          ),
          {
            check: "roundStartConfirmed",
            label: loc`The GC confirms this round-start condition and posture`,
            agreed: true
          },
          {
            note: loc`Direction 1 points to the top of the scene; 2–8 proceed clockwise. This involuntary movement does not count against allowed movement. The GC resolves the position, walls and hazards; recording a roll alone does not move a token.`
          }
        ]
      })
    }),
  "conditions.applyDrunkReposition": (actor, { tokens, esc }) =>
    systemDialog.input({
      window: { title: loc`Apply Drunk five-foot reposition` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            select: "tokenUuid",
            label: loc`Token`,
            optionsHtml: raw(
              tokens.map(t => `<option value="${esc(t.uuid)}">${esc(t.name)} (${esc(t.parent.name)})</option>`).join("")
            )
          },
          {
            check: "routeConfirmed",
            label: loc`The GC confirms the direction and forced movement path; obstacles and hazards are resolved`,
            agreed: true
          },
          {
            note: loc`The selected token moves exactly five feet in the frozen direction without spending allowed movement. Other grids and unresolved paths use manual reposition confirmation.`
          }
        ]
      })
    }),
  "conditions.confirmDrunkReposition": (actor, { input }) =>
    systemDialog.input({
      window: { title: loc`Confirm Drunk reposition` },
      rejectClose: false,
      content: fieldsMarkup([
        raw(
          actor.system.drunkRepositions?.find(r => r.id === input.id)?.state === "moving"
            ? `<label><input data-sc2-agreed name="interruptedMovementReviewed" type="checkbox" /> ${loc`The GC reviewed the interrupted token movement and its resolution`}</label>`
            : ""
        ),
        {
          check: "movementConfirmed",
          label: loc`The GC confirms the five-foot movement actually occurred and did not reduce allowed movement; obstacles and hazards were resolved`,
          agreed: true
        }
      ])
    }),
  "conditions.beginFatigueRest": (actor, { restKind, available, restKey }) =>
    systemDialog.input({
      window: { title: restKind === "drunk" ? loc`Begin Drunk sleep` : loc`Begin fatigue recovery` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            select: "condition",
            label: loc`Recovery`,
            optionsHtml: raw(
              available
                .map(
                  c =>
                    `<option value="${c}">${c === "drunk" ? loc`Drunk — 4 full hours asleep` : c === "exhausted" ? loc`Exhausted — 1 full hour asleep` : loc`Fatigued — 8 hours of inactive rest`}</option>`
                )
                .join("")
            )
          },
          {
            check: "ordinaryRuleConfirmed",
            label: loc`This condition uses its ordinary recovery rule; any special source restrictions are met`
          },
          { check: "confirmed", label: loc`The GC confirms the required sleep/rest begins now`, agreed: true },
          raw(
            actor.system[restKey]?.completedAt === null
              ? `<label><input name="restart" type="checkbox" /> ${loc`Restart the tracked rest period from now`}</label>`
              : ""
          ),
          { note: loc`Sleep/rest must be confirmed after enough game time has passed. Natural healing is separate.` }
        ]
      })
    }),
  "conditions.completeFatigueRest": (actor, { restKind }) =>
    systemDialog.input({
      window: { title: restKind === "drunk" ? loc`Confirm Drunk recovery` : loc`Confirm fatigue recovery` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><label><input data-sc2-agreed name="fullRecoveryConfirmed" type="checkbox" /> ${loc`The GC confirms the full required period of sleep or inactive rest was completed`}</label><p>${loc`The game clock must also reach the required duration. This clears only the tracked ordinary condition; other conditions and health remain unchanged.`}</p></div>`
    }),
  "conditions.applyFatigue": actor =>
    systemDialog.input({
      window: { title: loc`Apply fatigue or exhaustion` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          raw(
            `<label>${loc`Incoming condition`} <select name="kind"><option value="fatigued">${loc`Fatigued`}</option><option value="exhausted">${loc`Exhausted`}</option></select></label>`
          ),
          { text: "source", label: loc`Source of this application`, required: true },
          {
            check: "confirmed",
            label: loc`The GC confirms this is a new application of the selected condition`,
            agreed: true
          },
          {
            note: loc`A second fatigue replaces Fatigued with Exhausted. Fatigue or exhaustion received while already Exhausted causes unconsciousness (pp.340–342). No action die is spent.`
          }
        ]
      })
    }),
  "conditions.recordFatigueEscalation": actor =>
    systemDialog.input({
      window: { title: loc`Repeated fatigue / exhaustion` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Receiving fatigue or exhaustion while already exhausted causes unconsciousness (p.341).`}</p><label><input data-sc2-agreed name="confirmed" type="checkbox" /> ${loc`The GC confirmed another application while this character is already exhausted`}</label></div>`
    }),
  "conditions.startMentalLeapSleep": (actor, { newCauses, beforeInput, esc }) =>
    systemDialog.input({
      window: { title: loc`Unconsciousness sleep requirements` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Each applicable new cause receives a frozen 2d4-hour sleep requirement. The GC decides whether another application can affect an already unconscious character (p.340). Existing rolled requirements remain in force.`
          },
          raw(
            newCauses
              .map(
                (c, i) =>
                  `<label><input name="cause${i}" type="checkbox" checked /> ${loc`${esc(c.label)} — apply a new sleep duration`}</label>`
              )
              .join("")
          ),
          raw(
            beforeInput?.completedAt === null && !Array.isArray(beforeInput.causeKeys)
              ? `<label><input name="reviewLegacyNoNewCause" type="checkbox" /> ${loc`The GC confirms all current causes were already covered when the earlier tracked sleep began`}</label>`
              : ""
          ),
          raw(
            beforeInput?.completedAt === null
              ? `<label><input name="restart" type="checkbox" /> ${loc`Restart the current tracked sleep period from now`}</label>`
              : ""
          ),
          {
            check: "confirmed",
            label: loc`The GC confirms these causes and the beginning or continuation of sleep`,
            agreed: true
          }
        ]
      })
    }),
  "conditions.completeMentalLeapSleep": (actor, { requirements, sleep }) =>
    systemDialog.input({
      window: { title: loc`Confirm full sleep recovery` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          raw(
            requirements.map(r => `<p>${loc`Retained requirement: ${r.requiredHours} full hours asleep.`}</p>`).join("")
          ),
          {
            check: "fullSleepConfirmed",
            label: loc`The GC confirms all required sleep for every retained requirement was completed`,
            agreed: true
          },
          raw(
            sleep && !Array.isArray(sleep.causeKeys)
              ? `<label><input name="reviewLegacyNoNewCause" type="checkbox" /> ${loc`The GC confirms no additional cause was omitted from this earlier sleep record`}</label>`
              : ""
          ),
          raw(
            sleep?.legacyReviewRequired ||
              (sleep &&
                !Array.isArray(sleep.requirements) &&
                sleep.previousDueAt > sleep.at + sleep.requiredHours * 3600)
              ? `<label><input data-sc2-agreed name="earlierRequirementsConfirmed" type="checkbox" /> ${loc`The GC reviewed and satisfied all earlier retained sleep requirements`}</label>`
              : ""
          ),
          { note: loc`The game clock must also reach every deadline. Other conditions and health remain separate.` }
        ]
      })
    }),
  "conditions.rollWisdomCollapse": actor =>
    systemDialog.input({
      window: { title: loc`Wisdom-collapse episode` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`The GC determines a new Frenzied/Terrified episode with equal probability every 2d10 minutes while Wisdom is zero or lower. This records the roll; the GC applies the condition and tracks the next episode.`
          },
          { check: "sleeping", label: loc`Currently asleep` },
          { check: "stunned", label: loc`Currently stunned` },
          { check: "unconscious", label: loc`Currently unconscious` },
          { check: "confirmed", label: loc`The GC confirmed a new episode is due now`, agreed: true }
        ]
      })
    })
});
