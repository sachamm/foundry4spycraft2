/**
 * Dialogs the outcomes actor methods open when called without input. They live in the app layer and register
 * with module/documents/actor/prompts.mjs, so the document mixin keeps only the rules and the persistence.
 */
import { optionsMarkup, fieldsMarkup, raw } from "../dialog-kit.mjs";
import { systemDialog, formValues } from "../dialog-theme.mjs";
import { registerActorPrompts } from "../../documents/actor/prompts.mjs";
import { loc, countNoun } from "../../i18n.mjs";
import { paidBoostSurcharge } from "../../rules/boost-payments.mjs";
import { unrestrictedBonusPools, checkBonusBoostPlan, availableThreatBonusPools } from "../../rules/bonus-pools.mjs";
import { splitSurchargeFundingControl } from "../action-die-benefits.mjs";
import { openingRound } from "../chat-controls.mjs";
import { errorDecisionPending } from "../../rules/outcomes.mjs";
import { actionDieBoostPlan } from "../../rules/action-dice.mjs";
import { shakenRules, shakenActionDieCost } from "../../rules/shaken.mjs";
import { automaticSkillSuccessSources } from "../../rules/class-checks.mjs";
import { gcDiceStatus } from "../../services/gc-dice.mjs";
import { characterName } from "../../rules/token-numbers.mjs";
import { cleaveLegacyTargetEligible } from "../../rules/cleave.mjs";
import { criticalPlan } from "../../rules/criticals.mjs";
import { currentCampaignRules } from "../../rules/gc/campaign.mjs";
import { applyCriticalChoice } from "../../rules/critical-effects.mjs";
import { jinxCostPlan } from "../../rules/jinx.mjs";
import { criticalPresetContent, criticalOnlyPreset } from "../../documents/actor/outcomes.mjs";

registerActorPrompts({
  "outcomes.boostCheck": (actor, { input, check, pools, currentShaken, message, esc }) =>
    systemDialog.input({
      window: { title: loc`Boost result before its outcome is described` },
      rejectClose: false,
      // A boost the roll would refuse (an undecided error, too many dice) is said in the dialog, choices kept.
      validate: values => {
        const now = message.flags?.spycraft2 ?? check,
          count = Number(values.count ?? 1),
          plan = values.bonusPoolId
            ? checkBonusBoostPlan(actor.actionDiceFundingSystem, message, {
                ...values,
                count,
                periods: actor.usagePeriods
              })
            : actionDieBoostPlan(actor.system, now, { ...values, count });
        // A bonus pool asks about the error in its own step, after this one.
        if (values.bonusPoolId && /error/i.test(plan.reason ?? "") && errorDecisionPending(now)) return null;
        return plan.blocked ? plan.reason : null;
      },
      content: optionsMarkup({
        fields: [
          raw(`
          `),
          {
            select: "bonusPoolId",
            label: loc`Funding`,
            optionsHtml: raw(
              `<option value="" ${!input.bonusPoolId ? "selected" : ""} ${check.actionDiceAllowed === false ? "disabled" : ""}>${loc`Ordinary action dice`}</option>` +
                pools
                  .map(
                    pool =>
                      `<option value="${pool.id}" ${input.bonusPoolId === pool.id ? "selected" : ""}>${esc(pool.label)}: ${pool.remaining} d${pool.die}, ${esc(pool.restrictionLabel ?? (pool.unrestricted ? loc`until scene end` : loc`this check only`))}</option>`
                  )
                  .join("")
            )
          },
          ...(currentShaken.extraDice
            ? [
                {
                  note: loc`Shaken surcharge: ${Math.max(0, currentShaken.extraDice - paidBoostSurcharge(actor, message))} extra action dice for this check. Surcharge dice do not add to the result; later boosts of this check pay only any remaining surcharge.`
                },
                {
                  select: "surchargeBonusPoolId",
                  label: loc`Surcharge funding`,
                  options: [
                    ["same", loc`Boost source if unrestricted, otherwise ordinary dice`],
                    ["", loc`Ordinary action dice`],
                    ...unrestrictedBonusPools(actor.actionDiceFundingSystem, actor.usagePeriods)
                      .filter(p => p.available)
                      .map(p => [p.id, `${p.label}: ${p.available} d${p.die}`])
                  ]
                },
                currentShaken.extraDice > paidBoostSurcharge(actor, message) && raw(splitSurchargeFundingControl(actor))
              ]
            : []),
          raw(`
          <p class="hint">`),
          raw(
            loc`Action dice left: ${actor.system.actionDice?.value ?? 0} (d${actor.system.actionDice?.die ?? 4}). Each die spent adds its roll to this result.`
          ),
          raw(`</p>
          `),
          { number: "count", label: loc`Boosting dice (excluding surcharge)`, min: 1, value: 1 },
          raw(`
          `),
          raw(
            (actor.system.coreClassIds ?? []).includes("counterterrorist")
              ? `<label><input type="checkbox" name="openingRound"${openingRound() ? " checked" : ""} /> ${loc`Surprise round or first standard combat round`}</label>`
              : ""
          ),
          raw(`
          `),
          raw(
            game.user?.isGM && errorDecisionPending(check)
              ? `<label><input type="checkbox" name="errorDeclined" /> ${loc`Opponents declined to activate this error as a critical failure`}</label>`
              : ""
          ),
          raw(`
          `),
          raw(
            (actor.system.coreClassIds ?? []).includes("schemer")
              ? `<label><input type="checkbox" name="calculating" checked /> ${loc`Use Calculating if replacing the lowest action die improves the result`}</label>`
              : ""
          )
        ]
      })
    }),
  "outcomes.boostCheck2": actor =>
    systemDialog.input({
      window: { title: loc`Decide the error before spending the bonus` },
      rejectClose: false,
      content: `<p>${loc`Opponents decide whether to activate this error first. Close this dialog to resolve a critical failure.`}</p><label><input type="checkbox" name="errorDeclined" /> ${loc`Opponents declined to activate the error`}</label>`
    }),
  "outcomes.boostWithGenerous": (actor, { expectedPaid, donors, pools, message, esc }) =>
    systemDialog.input({
      window: { title: loc`Generous: one teammate action die` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options">
        ${
          shakenRules(actor.actionDiceFundingSystem).extraDice
            ? `<p>${loc`The receiving teammate must pay ${Math.max(0, shakenRules(actor.actionDiceFundingSystem).extraDice - expectedPaid)} remaining Shaken surcharge dice. Only the Pointman's one die is rolled; the fee is once per check.`}</p>${actor
                .actionDiceFundingControl()
                .replace('name="bonusPoolId"', 'name="surchargeBonusPoolId"')
                .replace(
                  `<label>${loc`Funding`}`,
                  `<label>${loc`Teammate surcharge funding`}`
                )}${shakenRules(actor.actionDiceFundingSystem).extraDice > expectedPaid ? splitSurchargeFundingControl(actor) : ""}`
            : ""
        }
        <label>${loc`Donor`} <select name="donorId">${donors.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select></label>
        <label>${loc`Funding from the donor`} <select name="funding"><option value="">${loc`Ordinary action dice`}</option>${pools}</select></label>
        <label><input type="checkbox" name="teammate" /> ${loc`Donor is a teammate`}</label>
        <label><input type="checkbox" name="perceivedAtRoll" /> ${loc`The acting character could see or hear the donor when this roll was made`}</label>
        ${game.user?.isGM && errorDecisionPending(message.flags.spycraft2) ? `<label><input type="checkbox" name="errorDeclined" /> ${loc`Opponents declined error activation before this boost`}</label>` : ""}
        <label><input type="checkbox" name="calculating" /> ${loc`Use the donor’s Calculating if applicable`}</label>
        <p>${loc`Only one Generous die may benefit a roll. The donor uses their own die and modifiers. The GC can resolve donations from other players’ actors.`}</p></div>`
    }),
  "outcomes.useCunningPlan": actor =>
    systemDialog.input({
      window: { title: loc`Cunning Plan` },
      rejectClose: false,
      content: `<p>${loc`Reduce this check’s error range by your Intelligence modifier (minimum zero). Its rolled result is retained; a negative result still operates like an error.`}</p><label><input data-sc2-required type="checkbox" name="freeActionConfirmed" /> ${loc`I spend the required free action before this check is resolved or a critical is activated`}</label>`
    }),
  "outcomes.confirmCheckOutcome": (actor, { message, savePreset }) =>
    systemDialog.input({
      window: { title: message.flags.spycraft2.damageSave ? loc`Confirm save` : loc`Confirm the check's outcome` },
      rejectClose: false,
      content: fieldsMarkup([
        raw(
          message.flags.spycraft2.damageSave
            ? `<p>${loc`Logged damage-event save DC ${Number(message.flags.spycraft2.damageSave.dc)}; final result ${Number(message.flags.spycraft2.effectiveTotal)}.`}</p>`
            : ""
        ),
        raw(
          `<label>${loc`GC-confirmed result`} <select name="outcome" required><option value="">${loc`Choose…`}</option>${savePreset !== "failure" ? `<option value="success"${savePreset === "success" ? " selected" : ""}>${loc`Succeeded`}</option>` : ""}${savePreset !== "success" ? `<option value="failure"${savePreset === "failure" ? " selected" : ""}>${loc`Failed`}</option>` : ""}</select></label>`
        ),
        raw(
          automaticSkillSuccessSources(actor.system, message.flags.spycraft2).length > 0
            ? `<label>${loc`GC-confirmed DC / final opposing result (required for a class automatic-success fallback)`} <input type="number" name="difficultyClass" step="1" /></label>`
            : ""
        ),
        {
          note: loc`A natural range is not an automatic success or failure. Negative skill, Knowledge and attack results operate like errors (pp.96–97,330).`
        }
      ])
    }),
  "outcomes.activateCritical": (
    actor,
    {
      defaultGC,
      errorOnly,
      check,
      esc,
      message,
      damageRolled,
      payers,
      threatPoolOptions,
      poolOptions,
      fundingActors,
      critical,
      splitFrom,
      preferredPayerUuid
    }
  ) =>
    systemDialog.input({
      window: { title: loc`Activate a confirmed critical result` },
      ok: { label: loc`Pay and activate` },
      rejectClose: false,
      validate: values => {
        // Number fields read as numbers, as the dialog will return them.
        const typed = Object.fromEntries(
          Object.entries(values).map(([key, value]) => [
            key,
            critical.form?.elements?.[key]?.type === "number" && value !== "" ? Number(value) : value
          ])
        );
        let applied;
        try {
          applied = applyCriticalChoice(message.flags.spycraft2, { ...typed, splitFunding: splitFrom(typed) });
        } catch (error) {
          return { reason: error.message, field: "preset" };
        }
        // The same payer and plan checks the activation makes, so a refusal keeps the dialog and its choices.
        const npcHit = applied.kind === "success" && actor.type === "npc",
          gcPays = (applied.kind === "failure" || npcHit) && applied.payerId === "gc";
        if (gcPays && !game.user?.isGM) return { reason: loc`Only the GC can spend GC action dice.`, field: "payerId" };
        if (gcPays && applied.kind === "failure" && actor.type === "npc")
          return {
            reason: loc`An NPC's error is paid by one of its opponents: choose the agent who pays.`,
            field: "payerId"
          };
        const chosen = gcPays ? null : applied.kind === "failure" ? game.actors?.get(applied.payerId) : actor;
        if (applied.kind === "failure" && !gcPays && !chosen)
          return { reason: loc`Choose the opponent who pays.`, field: "payerId" };
        const plan = criticalPlan(actor.system, message.flags.spycraft2, {
          ...applied,
          baseCost: Number(applied.baseCost ?? 1),
          samePayer: (npcHit && gcPays) || (!gcPays && chosen?.uuid === actor.uuid),
          available: Number.MAX_SAFE_INTEGER,
          campaignEffects: currentCampaignRules().effects
        });
        if (!plan.blocked) {
          // Paid from one wallet with no Jinx, the balance is known here: a cost it cannot meet is said before the
          // dialog closes. Bonus pools, split funding and Jinx are settled by the payment itself.
          const simple =
            (applied.kind === "success" || gcPays || !!chosen) &&
            !applied.funding &&
            !applied.jinx &&
            !applied.splitFunding?.length;
          let balance = null;
          try {
            balance = gcPays ? gcDiceStatus().value : chosen ? Number(chosen.system?.actionDice?.value ?? 0) : null;
          } catch {
            balance = null;
          }
          if (simple && Number.isFinite(balance) && plan.cost > balance)
            return {
              reason: loc`This effect costs ${plan.cost} ${countNoun(plan.cost, loc`action die`, loc`action dice`)} and the payer has ${balance}. Choose a cheaper effect, another payer or other funding.`,
              field: applied.preset ? "preset" : "baseCost"
            };
          return "";
        }
        const field =
          applied.kind === "failure" && !applied.opponent
            ? "opponent"
            : applied.kind === "failure" && !applied.lineOfSight
              ? "lineOfSight"
              : !applied.effectConfirmed
                ? "effectConfirmed"
                : !String(applied.effect ?? "").trim()
                  ? "effect"
                  : applied.kind === "success" && check.checkKind === "attack" && !applied.beforeDamage
                    ? "beforeDamage"
                    : null;
        return field ? { reason: plan.reason, field } : plan.reason;
      },
      render: (event, dialog) => {
        critical.form = (dialog?.element ?? event?.target)?.querySelector?.("form") ?? null;
        // When the GC picks a ready-made effect, its set cost goes with the GC's agreement. A player's box is the
        // player's own word that the GC agreed, so it is never ticked for them.
        const form = dialog?.element ?? event?.target;
        const preset = form?.querySelector?.('[name="preset"]'),
          agreed = form?.querySelector?.('[name="effectConfirmed"]');
        if (game.user?.isGM)
          preset?.addEventListener("change", () => {
            if (agreed && preset.value) agreed.checked = true;
          });
        // The base cost shown is the chosen effect's own, so the cost the dialog checks is the one on screen.
        const cost = form?.querySelector?.('[name="baseCost"]');
        const typed = { value: cost?.value ?? "" };
        const showCost = () => {
          const set = preset?.selectedOptions?.[0]?.dataset?.cost;
          if (!cost) return;
          // A custom effect gets back the cost typed for it (or the starting one), not the last preset's.
          if (set) {
            if (!cost.readOnly) typed.value = cost.value;
            cost.value = set;
          } else if (cost.readOnly) cost.value = typed.value;
          cost.readOnly = !!set;
        };
        preset?.addEventListener("change", showCost);
        showCost();
        const price = form?.querySelector?.(".sc2-critical-price");
        const showPrice = () => {
          if (!price || !critical.form) return;
          try {
            const values = formValues(critical.form);
            const applied = applyCriticalChoice(check, {
              ...values,
              baseCost: Number(values.baseCost),
              effect: values.effect || loc`Chosen effect`,
              effectConfirmed: true,
              beforeDamage: true
            });
            const gcPays = applied.payerId === "gc";
            const chosen = gcPays ? null : applied.kind === "failure" ? game.actors?.get(applied.payerId) : actor;
            let plan = criticalPlan(actor.system, check, {
              ...applied,
              samePayer: gcPays ? actor.type === "npc" : chosen?.uuid === actor.uuid,
              available: Number.MAX_SAFE_INTEGER,
              campaignEffects: currentCampaignRules().effects
            });
            if (!plan.blocked)
              plan = jinxCostPlan(gcPays ? {} : { ...chosen?.system, usagePeriods: chosen?.usagePeriods }, plan, {
                jinx: values.jinx === true,
                payerUuid: gcPays ? "GC" : chosen?.uuid,
                actingActorUuid: actor.uuid
              });
            const quote =
              !plan.blocked && chosen
                ? shakenActionDieCost(chosen.actionDiceFundingSystem, { baseCost: plan.cost })
                : plan;
            price.textContent = plan.blocked
              ? plan.reason
              : quote.blocked
                ? quote.reason
                : (quote.cost ?? plan.cost) === 1
                  ? loc`Final cost: 1 action die${plan.sources.length ? ` (${plan.sources.join(", ")})` : ""}.`
                  : loc`Final cost: ${quote.cost ?? plan.cost} ${countNoun(quote.cost ?? plan.cost, loc`action die`, loc`action dice`)}${plan.sources.length ? ` (${plan.sources.join(", ")})` : ""}.`;
            if (!plan.blocked && !quote.blocked && chosen) {
              const cost = quote.cost ?? plan.cost;
              price.textContent += " " + loc`${chosen.name} pays.`;
              if (!values.funding && !splitFrom(values).length && cost > 0 && cost === chosen.system.actionDice?.value)
                price.textContent += " " + loc`This leaves no ordinary action dice.`;
            }
          } catch (error) {
            price.textContent = error.message;
          }
        };
        form?.addEventListener("input", showPrice);
        form?.addEventListener("change", showPrice);
        showPrice();
        // Choosing who pays is the declaration that they may: both conditions start ticked and can be unticked.
        const payer = form?.querySelector?.('[name="payerId"]');
        payer?.addEventListener("change", () => {
          if (!payer.value) return;
          for (const name of ["opponent", "lineOfSight"]) {
            const box = form.querySelector(`[name="${name}"]`);
            if (box) box.checked = true;
          }
        });
      },
      content: optionsMarkup({
        fields: [
          raw(`
        <p class="hint">`),
          raw(
            defaultGC
              ? loc`GC action dice left: ${gcDiceStatus().value}. Choose the effect; who pays and from where are under the headings below.`
              : errorOnly
                ? loc`An opponent pays for this failure. Choose the effect; who pays and from where are under the headings below.`
                : loc`${characterName(actor)}'s action dice left: ${actor.system.actionDice?.value ?? 0}. Choose the effect; who pays and from where are under the headings below.`
          ),
          raw(`</p>
        `),
          {
            select: "kind",
            label: loc`Result`,
            selected: errorOnly ? "failure" : undefined,
            options: [
              ...(check.threatConfirmed
                ? [
                    [
                      "success",
                      check.checkKind === "attack"
                        ? loc`Critical hit (${characterName(actor)} pays)`
                        : loc`Critical success (${characterName(actor)} pays)`
                    ]
                  ]
                : []),
              ...(check.errorConfirmed
                ? [
                    [
                      "failure",
                      check.checkKind === "attack"
                        ? loc`Critical miss (an opponent pays)`
                        : loc`Critical failure (an opponent pays)`
                    ]
                  ]
                : [])
            ]
          },
          raw(`
        `),
          raw(
            message.flags.spycraft2.checkKind === "attack" &&
              typeof message.flags.spycraft2.attackContext?.vehicleMounted !== "boolean" &&
              (actor.system.classOptionSelections ?? []).some(e => e.classId === "wheelman" && e.name === "Most Lethal")
              ? `<label><input type="checkbox" name="vehicleMountedConfirmed" /> ${loc`Unrecorded attack platform: confirm this weapon was vehicle-mounted when the attack was rolled (Most Lethal)`}</label>`
              : ""
          ),
          raw(`
        `),
          raw(
            cleaveLegacyTargetEligible(actor.system, check)
              ? `<label><input type="checkbox" name="legacyStandardTargetConfirmed" /> ${loc`Unrecorded original target: the GC confirms this melee attack was against a standard character (Cleave Supremacy)`}</label>`
              : ""
          ),
          raw(`
        `),
          raw(criticalPresetContent(check)),
          raw(`
        `),
          raw(`<label>${loc`Or describe the effect`} <textarea name="effect"></textarea></label>`),
          raw(`
        `),
          { number: "baseCost", label: loc`Base action-die cost from the applicable effect`, min: 1, value: 1 },
          raw(`
        <p class="sc2-critical-price" role="status" aria-live="polite"></p>
          `),
          raw(
            check.checkKind === "attack" && check.threatConfirmed
              ? `<label><input type="checkbox" name="criticalInjuryConfirmed" data-sc2-choice /> ${loc`The custom effect inflicts a critical injury`}</label><p class="hint">${loc`Ready-made injury effects apply campaign costs automatically; use this box for a custom injury effect.`}</p>`
              : ""
          ),
          raw(`
        `),
          raw(
            `<label><input data-sc2-agreed type="checkbox" name="effectConfirmed"${criticalOnlyPreset(check) ? " checked" : ""} /> ${game.user?.isGM ? loc`The GC confirms this effect is possible and its base cost is correct before the automatic modifiers below` : loc`The GC has agreed this effect is possible and its base cost is correct before the automatic modifiers below`}</label>`
          ),
          raw(`
        `),
          raw(
            message.flags.spycraft2.checkKind === "attack" && check.threatConfirmed
              ? `<label><input type="checkbox" name="beforeDamage"${damageRolled ? "" : " checked"} /> ${loc`Critical hit: damage has not been rolled`}</label>`
              : ""
          ),
          raw(`
        `),
          raw(
            check.errorConfirmed
              ? `<details${errorOnly ? " open" : ""}><summary>${check.checkKind === "attack" ? loc`Who pays for a critical miss` : loc`Who pays for a critical failure`}</summary>${fieldsMarkup(
                  [
                    {
                      select: "payerId",
                      label: loc`Opponent paying for a failure`,
                      blank: loc`Choose opponent…`,
                      selected: defaultGC ? "gc" : payers.find(a => a.uuid === preferredPayerUuid)?.id,
                      options: [
                        ...(game.user?.isGM && !(errorOnly && actor.type === "npc")
                          ? [["gc", loc`GC action dice`]]
                          : []),
                        ...payers.map(a => [a.id, a.name])
                      ]
                    },
                    { check: "opponent", checked: errorOnly, label: loc`Failure payer is an opponent` },
                    {
                      check: "lineOfSight",
                      checked: errorOnly,
                      label: loc`Failure payer has line of sight to the acting character`
                    },
                    {
                      check: "jinx",
                      label: loc`Use the paying opponent’s earned Jinx (−1 cost, minimum 0; one Chance-based session use)`
                    }
                  ]
                )}</details>`
              : ""
          ),
          raw(`
        <details><summary>`),
          raw(loc`Pay from bonus dice or several wallets`),
          raw(`</summary>
        `),
          raw(
            `<label>${loc`Funding from the paying character`} <select name="funding"><option value="">${loc`Ordinary action dice / GC action dice`}</option>${threatPoolOptions}</select></label>`
          ),
          raw(`
        `),
          raw(
            `<label>${loc`Shaken surcharge funding`} <select name="feeFunding"><option value="same">${loc`Base source if unrestricted, otherwise ordinary dice`}</option><option value="">${loc`Paying character's ordinary dice`}</option>${poolOptions}</select></label>`
          ),
          raw(`
        `),
          {
            note: loc`If any contribution is entered, these fields replace both source selectors. Total the final cost after automatic reductions and the payer's Shaken surcharge; only the selected payer may contribute.`
          },
          raw(
            fundingActors
              .map(
                a =>
                  `<label>${loc`${esc(a.name)}: ordinary dice (${a.system.actionDice?.value ?? 0})`} <input name="criticalFund_${a.id}" type="number" min="0" value="0" /></label>${availableThreatBonusPools(
                    a.actionDiceFundingSystem,
                    message,
                    a.usagePeriods
                  )
                    .filter(p => p.available)
                    .map(
                      p =>
                        `<label>${esc(a.name)}: ${esc(p.label)} (${p.available} d${p.die}) <input name="criticalPool_${a.id}_${p.id}" type="number" min="0" value="0" /></label>`
                    )
                    .join("")}`
              )
              .join("")
          ),
          raw(`</details>
        <details><summary>`),
          raw(loc`How the cost is worked out`),
          raw(`</summary>`),
          {
            note: loc`Your feats and abilities that change a critical's cost apply automatically. Jinx makes the opponent pay 1 less (minimum 0). A Shaken payer adds the surcharge after that. The GC can pay from any character or the GC dice.`
          },
          raw(`</details>`)
        ]
      })
    }),
  "outcomes.activateCritical2": (actor, { quotedPayment, plan, payer }) =>
    systemDialog.confirm({
      window: { title: loc`Spend another character's action dice` },
      content: `<p>${loc`Spend ${quotedPayment.cost ?? plan.cost} of ${foundry.utils.escapeHTML(characterName(payer))}'s action dice to activate this critical effect on ${foundry.utils.escapeHTML(characterName(actor))}?`}</p>`,
      yes: { label: loc`Spend the dice` },
      no: { label: loc`Keep the dice`, default: true },
      rejectClose: false
    }),
  "outcomes.migrateBrightIdeaUses": (actor, { status, esc }) =>
    systemDialog.input({
      window: { title: loc`Allocate past Bright Idea uses` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`The old combined pool records ${status.legacyUsed} uses this session. Confirm which class supplied each use; the allocated total must match. This preserves past use and grants no dice.`
          },
          raw(
            status.sources
              .map(
                (s, index) =>
                  `<label>${loc`${esc(s.name)} (${s.remaining} allowance remaining)`} <input type="number" name="source_${index}" value="0" min="0" max="${s.remaining}" /></label>`
              )
              .join("")
          )
        ]
      })
    }),
  "outcomes.useManualAdjustment": actor =>
    systemDialog.input({
      window: { title: loc`Manual Adjustment: reverse a failed check` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Use after a failed eligible check, before any critical failure is activated. One half action reverses a retryable failure within effective class level +20, at the lowest positive grade. No action die is spent; one session use is consumed.`
          },
          { number: "difficultyClass", label: loc`GC-confirmed DC`, step: 1, required: true },
          { text: "device", label: loc`Target device`, required: true },
          { check: "retryConfirmed", label: loc`The GC confirms this check may be retried`, agreed: true },
          { check: "halfActionConfirmed", label: loc`Spend one half action`, required: true },
          { check: "whackConfirmed", label: loc`Give the target device a whack`, required: true }
        ]
      })
    }),
  "outcomes.recordHintResponse": (actor, { sources, esc, options }) =>
    systemDialog.input({
      window: { title: loc`Record free-hint response` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Record one request after the GC provides or refuses the hint. No action die is charged and the GC gains no die. A refusal grants the source’s bonus dice, without award XP.`
          },
          {
            select: "source",
            label: loc`Source`,
            optionsHtml: raw(
              sources
                .map(
                  spec =>
                    `<option value="${esc(spec.id)}" ${options.source === spec.id ? "selected" : ""}>${loc`${esc(spec.name)} (${spec.refusalDice} refusal dice)`}</option>`
                )
                .join("")
            )
          },
          raw(
            `<label>${loc`GC response`} <select name="outcome"><option value="provided">${loc`Hint provided`}</option><option value="refused">${loc`Hint refused`}</option></select></label>`
          ),
          raw(`<label>${loc`Hint / refusal note`} <textarea name="text"></textarea></label>`),
          { check: "minuteConfirmed", label: loc`The agent spends one minute (required for Intuition)` }
        ]
      })
    }),
  "outcomes.rerollCheck": (actor, { available, esc }) =>
    systemDialog.input({
      window: { title: loc`Reroll check` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options">
        ${actor.actionDiceFundingControl()}${actor.actionDiceSurchargeControl({ perBenefit: true, unrolled: true })}<label>${loc`Ability`} <select name="resource">${available.map(spec => `<option value="${esc(spec.id)}">${loc`${esc(spec.name)} (${spec.remaining}/${spec.limit}, ${spec.cost} ${countNoun(spec.cost, loc`action die`, loc`action dice`)})`}</option>`).join("")}</select></label>
        <label><input type="checkbox" name="failed" /> ${loc`The GC confirmed this check failed`}</label>
        <label><input type="checkbox" name="criticalFailure" /> ${loc`This is an activated critical failure`}</label></div>`
    })
});
