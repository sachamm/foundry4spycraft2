/**
 * Dialogs the abilities actor methods open when called without input. They live in the app layer and register
 * with module/documents/actor/prompts.mjs, so the document mixin keeps only the rules and the persistence.
 */
import { systemDialog } from "../dialog-theme.mjs";
import { registerActorPrompts } from "../../documents/actor/prompts.mjs";
import { loc, countNoun } from "../../i18n.mjs";
import { resourceStatus } from "../../rules/limited-uses.mjs";
import { FREE_ACTION_FEATS, QUICK_DRAW_ACTIONS } from "../../rules/feat-free-actions.mjs";
import { characterName } from "../../rules/token-numbers.mjs";
import { pointmanLevel } from "../../rules/action-dice.mjs";

registerActorPrompts({
  "abilities.reviewLimitedUseCounter": (actor, { spec, esc, id }) =>
    systemDialog.input({
      window: { title: loc`Review saved uses: ${spec.name}` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`${resourceStatus(spec, actor.system.resourceUses, actor.usagePeriods).counterReview ? loc`This use history needs verification.` : loc`Review the uses already resolved, including uses handled at the table or through other controls.`} Confirm the uses already spent in the current ${esc(spec.period)}. No unused allowance is assumed. Current source allowance: ${esc(spec.limitLabel ?? String(spec.limit))}.`}</p><details><summary>${loc`Saved record for review`}</summary><pre>${esc(JSON.stringify(actor.system.resourceUses?.[id]) ?? "missing")}</pre></details><label>${loc`Uses already spent`} <input name="used" type="number" min="0" step="1" required /></label><label>${loc`Reason / source of corrected history`} <input name="reason" required /></label><label><input data-sc2-agreed name="confirmed" type="checkbox" /> ${loc`This is the GC-confirmed count for the current period`}</label></div>`
    }),
  "abilities.useManualLimitedAbility": (actor, { spec, esc }) =>
    systemDialog.input({
      window: { title: loc`Record a resolved use: ${spec.name}` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Record one use already resolved at the table. This applies no effect and makes no roll. Base cost: ${spec.cost ?? 0} ${countNoun(spec.cost ?? 0, loc`action die`, loc`action dice`)}.`}</p>${spec.manualScope && !spec.scopeKey ? `<label>${esc(spec.manualScope)} <input name="scope" maxlength="200" required /></label>` : ""}<label><input data-sc2-agreed name="confirmed" type="checkbox" required /> ${loc`The GC confirms this use and its circumstances were resolved`}</label>${actor.type === "npc" ? "" : actor.actionDiceFundingControl() + actor.actionDiceSurchargeControl({ unrolled: true })}</div>`
    }),
  "abilities.useManualLimitedAbility2": (actor, { spec, esc }) =>
    systemDialog.input({
      window: { title: spec.name },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Record a use resolved at the table. Use the same stable ID whenever this target or task returns. Base cost: ${spec.cost ?? 0} ${countNoun(spec.cost ?? 0, loc`action die`, loc`action dice`)}.`}</p><label>${esc(spec.manualScope)} <input name="scope" maxlength="200" required /></label>${spec.cost > 0 && actor.type !== "npc" ? actor.actionDiceFundingControl() + actor.actionDiceSurchargeControl({ unrolled: true }) : ""}</div>`
    }),
  "abilities.useManualLimitedAbility3": (actor, { spec }) =>
    systemDialog.input({
      window: { title: spec.name },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Use ${foundry.utils.escapeHTML(spec.name)}. Base cost ${spec.cost} ${countNoun(spec.cost, loc`action die`, loc`action dice`)}. Apply its stated actions, circumstances and effect at the table.`}</p>${actor.actionDiceFundingControl()}${actor.actionDiceSurchargeControl({ unrolled: true })}</div>`
    }),
  "abilities.useFeatFreeAction": (actor, { source, round, esc }) =>
    systemDialog.input({
      window: { title: FREE_ACTION_FEATS[source] },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`${round.perRound} per round: take the action below as a ${round.cost} action. Resolve the action itself normally at the table.`}</p><label>${loc`Action`} <select name="action">${round.actions
        .map(a => `<option value="${esc(a)}">${esc(a)}</option>`)
        .join("")}</select></label>${
        round.advantage
          ? `<label><input data-sc2-agreed type="checkbox" name="advantageConfirmed" /> ${loc`The GC confirms your side has a 2-to-1 or greater advantage`}</label>`
          : ""
      }<label>${loc`Target and circumstances`} <textarea name="description" maxlength="1000" required></textarea></label><label><input data-sc2-agreed type="checkbox" name="confirmed" /> ${loc`GC confirms this action is otherwise legal now`}</label></div>`
    }),
  "abilities.useFeatFreeAction2": (actor, { source, esc }) =>
    systemDialog.input({
      window: { title: FREE_ACTION_FEATS[source] },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${source === "quickDraw" ? loc`Twice per round, take Draw Weapon, Holster Weapon, Pick Up Weapon or Reload as a free action. Each action retains its ordinary limits (one two-handed weapon or two one-handed weapons for Draw/Holster/Pick Up; normal Reload amount).` + (actor.system.knifeBasics?.active ? loc` Knife Basics already makes drawing a knife a free action: do not spend a Quick Draw use to draw a knife.` : "") : loc`Once per round, take one additional non-attack half action as a free action; session uses equal starting action dice.`}</p>${
        source === "quickDraw"
          ? `<label>${loc`Action`} <select name="action">${Object.entries(QUICK_DRAW_ACTIONS)
              .map(([id, name]) => `<option value="${id}">${esc(name)}</option>`)
              .join("")}</select></label>`
          : `<input type="hidden" name="action" value="nonAttackHalfAction" /><label><input type="checkbox" name="nonAttackHalfActionConfirmed" /> ${loc`This is one non-attack half action`}</label><label><input data-sc2-agreed type="checkbox" name="purelyMentalConfirmed" /> ${loc`GC confirms this is purely mental`}</label>`
      }<label>${loc`Action, weapons and circumstances`} <textarea name="description" maxlength="1000" required></textarea></label><label><input data-sc2-agreed type="checkbox" name="confirmed" /> ${loc`GC confirms this action is otherwise legal now; resolve its checks, movement, gear and ammunition changes at the table`}</label></div>`
    }),
  "abilities.configureFortuneTeammates": (actor, { candidates, esc }) =>
    systemDialog.input({
      window: { title: loc`Improved Fortune teammates` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Choose Pointman teammates. Their Improved Fortune combines with your own, up to +3 starting action dice. Current dice are not refilled by changing this list.`}</p>${candidates.map(actor => `<label><input type="checkbox" name="ally_${actor.id}" ${actor.system.fortuneTeammateIds?.includes(actor.id) ? "checked" : ""} /> ${loc`${esc(characterName(actor))} (Pointman ${pointmanLevel(actor)})`}</label>`).join("")}<label><input type="checkbox" name="teammatesConfirmed" /> ${loc`These characters are teammates who provide Improved Fortune`}</label></div>`
    }),
  "abilities.useEagleEye": actor =>
    systemDialog.input({
      window: { title: loc`Eagle Eye` },
      rejectClose: false,
      content:
        '<div class="spycraft2-roll-options">' +
        actor.actionDiceFundingControl() +
        actor.actionDiceSurchargeControl() +
        `<p>${loc`Roll one selected action die. Its result ×10 adds to the range increment of your two-handed firearms and hurled weapons for this scene.`}</p></div>`
    }),
  "abilities.useIntelTemporaryFeats": (actor, { source, esc, choices, proficiencies }) =>
    systemDialog.input({
      window: { title: source.name },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Choose ${source.count} temporary ${esc(CONFIG.SPYCRAFT.featTrees[source.tree] ?? source.tree)} ${countNoun(source.count, loc`feat`, loc`feats`)} in acquisition order, until this mission ends. All prerequisites apply. A prior temporary selection can qualify a later temporary selection; it cannot qualify permanent feats or expert classes.`}</p>${Array.from({ length: source.count }, (_, i) => `<label>${loc`Feat ${i + 1}`} <select name="feat${i}"><option value="">${loc`Choose a feat`}</option>${choices.map(f => `<option value="${esc(f._id)}">${esc(f.name)}</option>`).join("")}</select></label>${source.tree === "basicCombat" ? `<label>${loc`Choice for selection ${i + 1}: Weapon Focus proficiency or Armor Basics/Mastery type`} <select name="choice${i}"><option value="">${loc`Choose only if required by this feat`}</option><optgroup label="Armor type"><option value="P">${loc`Partial`}</option><option value="M">${loc`Moderate`}</option><option value="F">${loc`Full`}</option></optgroup><optgroup label="Weapon Focus proficiency">${proficiencies}</optgroup></select></label>` : ""}`).join("")}<label><input data-sc2-required name="intelPhaseConfirmed" type="checkbox" /> ${loc`I choose these during the current mission’s Intel Phase`}</label></div>`
    }),
  "abilities.chooseTemporaryFocuses": (actor, { existing, selected, groups, esc }) =>
    systemDialog.input({
      window: { title: loc`Temporary Depth of Study choices` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Choose two focuses or fortes in order. A forte must name a subdivision of a focus already possessed, including an earlier choice. Profession names and forte subdivisions require the GC’s ordinary approval. These choices expire with this feat.`}</p>${[
        0, 1
      ]
        .map(i => {
          const row = existing[i] ?? {};
          return `<fieldset><legend>${loc`Choice ${i + 1}`}</legend><label>${loc`Type`} <select name="kind${i}"><option value="focus"${selected(row.kind, "focus")}>${loc`Focus`}</option><option value="forte"${selected(row.kind, "forte")}>${loc`Forte`}</option></select></label><label>${loc`Skill`} <select name="skill${i}">${groups.map(key => `<option value="${key}"${selected(row.skill, key)}>${esc(CONFIG.SPYCRAFT.skills[key].name)}</option>`).join("")}</select></label><label>${loc`Focus`} <input name="focus${i}" type="text" list="temporary-focus-names" value="${esc(row.focus ?? "")}" /></label><label>${loc`Forte subdivision (forte only)`} <input name="forte${i}" type="text" value="${esc(row.forte ?? "")}" /></label></fieldset>`;
        })
        .join("")}<datalist id="temporary-focus-names">${Object.values(CONFIG.SPYCRAFT.focuses)
        .flat()
        .map(name => `<option value="${esc(name)}"></option>`)
        .join("")}</datalist></div>`
    }),
  "abilities.useKnowItAll": (actor, { feats, esc }) =>
    systemDialog.input({
      window: { title: loc`Know It All` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Gain two temporary Advanced Skill feats in acquisition order until this mission ends. All prerequisites apply; level-one-only feats remain unavailable at Scientist 10+. Repeatable self-grants follow each feat’s own restrictions.`}</p>${[0, 1].map(i => `<label>${loc`Feat ${i + 1}`} <select name="feat${i}"><option value="">${loc`Choose a feat`}</option>${feats.map(f => `<option value="${esc(f._id)}">${esc(f.name)}</option>`).join("")}</select></label>`).join("")}<label><input data-sc2-required name="freeActionConfirmed" type="checkbox" /> ${loc`I spend the required free action (during my initiative if in combat)`}</label></div>`
    }),
  "abilities.useKnowItAll2": (actor, { fields }) =>
    systemDialog.input({
      window: { title: loc`Know It All choices` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options">${fields}</div>`
    }),
  "abilities.useAnyTimeAnyPlace": (actor, { feats, esc }) =>
    systemDialog.input({
      window: { title: loc`Any Time, Any Place` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Gain one temporary Terrain feat until this mission ends. All prerequisites apply. One use is earned at Guide 4 and another at Guide 8.`}</p><label>${loc`Feat`} <select name="featId">${feats.map(f => `<option value="${esc(f._id)}">${esc(f.name)}</option>`).join("")}</select></label><label><input data-sc2-required name="freeActionConfirmed" type="checkbox" /> ${loc`I spend the required free action (during my initiative if in combat)`}</label></div>`
    }),
  "abilities.activateMentalLeap": actor =>
    systemDialog.input({
      window: { title: loc`Mental Leap` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Add your starting action-die count (${actor.system.actionDice.max}) to one attribute for up to ten rounds, then be exhausted for twice as long (ending in the same Count counts as one round). Exhausted again means unconscious.`}</p><label>${loc`Attribute`} <select name="ability"><option value="dex">${loc`Dexterity`}</option><option value="int">${loc`Intelligence`}</option><option value="wis">${loc`Wisdom`}</option></select></label><label><input name="confirmed" type="checkbox" /> ${loc`I activate Mental Leap now (during my initiative if in combat)`}</label></div>`
    }),
  "abilities.endMentalLeap": (actor, { active, esc, options }) =>
    systemDialog.input({
      window: { title: loc`End Mental Leap` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><label>${loc`Active benefit`} <select name="id">${active.map(r => `<option value="${esc(r.id)}" ${r.id === options.id ? "selected" : ""}>${loc`${r.ability.toUpperCase()} +${r.bonus}; ${Math.ceil(r.remainingSeconds / 6)} ${countNoun(Math.ceil(r.remainingSeconds / 6), loc`round`, loc`rounds`)} ${Math.ceil(r.remainingSeconds / 6) === 1 ? loc`remains` : loc`remain`}`}</option>`).join("")}</select></label><label><input data-sc2-required name="freeActionConfirmed" type="checkbox" /> ${loc`I end this effect as a free action during my initiative (if in combat)`}</label><p>${loc`At least one active round counts, even if you end it during its activation initiative. Exhaustion follows immediately for twice the active rounds.`}</p></div>`
    }),
  "abilities.recordAdrenalineWoundLoss": actor =>
    systemDialog.input({
      window: { title: loc`Adrenaline Junkie — record wound loss` },
      rejectClose: false,
      content: `<p>${loc`Record one event after the GC resolves defenses and determines final wound loss. This subtracts that wound loss and grants at most one bonus die for an eligible event, within the session limit. It does not resolve damage defenses, critical injuries or death.`}</p><label>${loc`Unique attack/fall/damage-event reference`} <input name="eventRef" required /></label><label>${loc`Final wound loss`} <input type="number" min="1" step="1" name="loss" value="1" /></label><label>${loc`Cause`} <select name="cause"><option value="attack">${loc`Attack`}</option><option value="fall">${loc`Falling damage`}</option><option value="explosion">${loc`Explosive damage`}</option><option value="other">${loc`Other wound loss`}</option></select></label><label><input type="checkbox" name="opponentAttack" /> ${loc`Attack: made by an opponent`}</label><label><input data-sc2-agreed type="checkbox" name="confirmed" /> ${loc`The GC confirms this single event and final wound loss have not already been applied`}</label>`
    }),
  "abilities.useStrut": actor =>
    systemDialog.input({
      window: { title: loc`Strut — next half action` },
      rejectClose: false,
      content: `<p>${loc`Gain one default-type bonus action die, improved by Fortune Favors the Bold if applicable. Unspent dice expire at combat end, without award XP.`}</p><label><input data-sc2-agreed type="checkbox" name="nextHalfActionConfirmed" /> ${loc`The GC confirms that my next half action after this attack was spent posturing`}</label>`
    }),
  "abilities.activateMasterPlan": (actor, { initial }) =>
    systemDialog.input({
      window: { title: loc`Master Plan` },
      rejectClose: false,
      content: `<p>${loc`Gain ${initial.units} bonus d${initial.die} ${countNoun(initial.units, loc`action die`, loc`action dice`)} as a free action, once per mission. Unused dice expire at the end of this scene. Current Intelligence modifier ${initial.intelligenceModifier} is frozen when granted.`}</p><label><input data-sc2-agreed name="freeActionConfirmed" type="checkbox" /> ${loc`The GC confirms this free action may be taken now`}</label>`
    }),
  "abilities.summonClassAssistants": (actor, { source, esc }) =>
    systemDialog.input({
      window: { title: source.name },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Summon ${actor.system.actionDice.max} Tier II ${esc(source.template)} assistants until the end of the following scene. This records the group; the GC supplies its NPCs and adjudicates their help. No action die is spent.`}</p><label>${loc`Current city`} <input name="city" type="text" /></label><label>${loc`City population`} <input name="population" type="number" min="10000" step="1" /></label><label><input name="quickContactConfirmed" type="checkbox" /> ${loc`A method of quick contact is available`}</label><label><input name="nonCombatConfirmed" type="checkbox" /> ${loc`The requested help is non-combat work within their skills/equipment`}</label><label><input data-sc2-agreed name="gcHelpApproved" type="checkbox" /> ${loc`The GC approved this assistance`}</label>${source.kitGrade ? `<p>${loc`For required-kit skill checks while helping, these standard NPCs are assumed to possess one appropriate grade I kit.`}</p>` : ""}</div>`
    }),
  "abilities.withdrawClassAssistants": (actor, { police }) =>
    systemDialog.input({
      window: { title: loc`Assistant group withdrawal` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`The entire group leaves when any one member meets a stated withdrawal condition.`}</p><label>${loc`Condition`} <select name="event"><option value="failedMorale">${loc`Failed Morale check`}</option><option value="criticalInjury">${loc`Critical injury`}</option>${police ? `<option value="vitalityLoss">${loc`Lost more than half maximum vitality (rounded down)`}</option><option value="woundLoss">${loc`Lost at least one wound point`}</option>` : `<option value="failedDamageSave">${loc`Failed Damage save`}</option>`}</select></label>${police ? `<label>${loc`Officer maximum vitality`} <input name="maxVitality" type="number" min="1" step="1" value="1" /></label><label>${loc`Total vitality lost by that officer`} <input name="vitalityLost" type="number" min="0" step="1" value="0" /></label><label>${loc`Wounds lost by that officer`} <input name="woundsLost" type="number" min="0" step="1" value="0" /></label>` : ""}<label><input data-sc2-agreed name="confirmed" type="checkbox" /> ${loc`The GC confirmed at least one member met this condition`}</label></div>`
    }),
  "abilities.spendDeferredSkillPoints": (actor, { key, esc, level, pools }) =>
    systemDialog.input({
      window: { title: loc`I Can Swim — ${CONFIG.SPYCRAFT.skills[key].name}` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Before this skill check, spend current-level points only in ${esc(CONFIG.SPYCRAFT.skills[key].name)}. Class/cross-class costs, discounts, linked ranks and rank limits apply normally. Training costs one point per rank. Allocated ranks remain purchased even if the following check is cancelled.`}</p><label>${loc`Career-level ${level} points (${pools.careerPoints} available)`} <input name="points" type="number" min="0" max="${pools.careerPoints}" step="1" value="0" /></label>${pools.training.map(p => `<label>${loc`Training ${esc(p.id)} (${p.remaining} available)`} <input name="training_${esc(p.id)}" type="number" min="0" max="${p.remaining}" step="1" value="0" /></label>`).join("")}<label><input data-sc2-required type="checkbox" name="freeActionConfirmed" /> ${loc`I spend the free action before this skill check (during my initiative if in combat)`}</label></div>`
    }),
  "abilities.useEverydayGenius": (actor, { feats, esc }) =>
    systemDialog.input({
      window: { title: loc`Everyday Genius` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`As a full action, gain one unpossessed non-virtual Basic Skill feat until this session ends. Uses per mission equal your number of eligible Advanced Skill feats; granted Basic Skill feats do not increase this limit.`}</p><label>${loc`Basic Skill feat`} <select name="featId">${feats.map(f => `<option value="${esc(f._id)}">${esc(f.name)}</option>`).join("")}</select></label><label><input data-sc2-required type="checkbox" name="fullActionConfirmed" /> ${loc`I spend the required full action (during my initiative if in combat)`}</label></div>`
    }),
  "abilities.useRenaissanceMan": (actor, { choices, esc }) =>
    systemDialog.input({
      window: { title: loc`Renaissance Man` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Gain one temporary Basic Skill feat until this mission ends. Choose a feat you do not already possess. It supplies no permanent feat slot or permanent prerequisite qualification.`}</p><label>${loc`Feat`} <select name="featId">${choices.map(i => `<option value="${esc(i._id)}">${esc(i.name)}</option>`).join("")}</select></label><label><input data-sc2-required type="checkbox" name="freeActionConfirmed" /> ${loc`I spend the required free action`}</label></div>`
    }),
  "abilities.shareTemporaryFeats": (actor, { definition, eligible, recipients, esc }) =>
    systemDialog.input({
      window: { title: loc`${definition.name}: share temporary feats` },
      rejectClose: false,
      content: `
        <p>${loc`Choose up to ${actor.system.actionDice.max} owned ${definition.tree} feats at session start. Recipients must meet the prerequisites to benefit. A GC can apply this to teammates owned by other players.`}</p>
        ${eligible.map(item => `<label><input type="checkbox" name="feat_${item.id}" /> ${esc(item.name)}</label>`).join("")}
        <h4>${loc`Teammates`}</h4>${recipients.map(actor => `<label><input type="checkbox" name="recipient_${actor.id}" /> ${esc(actor.name)}</label>`).join("")}
        <label><input data-sc2-required type="checkbox" name="atSessionStart" /> ${loc`This selection is being made at the start of the session`}</label>`
    }),
  "abilities.reviewTemporaryShare": (actor, { input }) => systemDialog.input(input),
  "abilities.withdrawTemporaryShare": (actor, { input }) => systemDialog.input(input)
});
