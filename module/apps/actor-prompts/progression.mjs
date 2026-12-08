/**
 * Dialogs the progression actor methods open when called without input. They live in the app layer and register
 * with module/documents/actor/prompts.mjs, so the document mixin keeps only the rules and the persistence.
 */
import { systemDialog } from "../dialog-theme.mjs";
import { registerActorPrompts } from "../../documents/actor/prompts.mjs";
import { loc } from "../../i18n.mjs";
import { esc } from "../../html.mjs";
import { CREATION_QUALITIES, creationRole } from "../../rules/creation-policy.mjs";
import { CREATION_ABILITIES } from "../../rules/starting-attributes.mjs";
import { characterName } from "../../rules/token-numbers.mjs";

registerActorPrompts({
  "progression.reviewAdvancement": (actor, { level }) =>
    systemDialog.input({
      window: { title: loc`Review level advancement` },
      rejectClose: false,
      ok: { label: loc`Record level review` },
      content: `<div class="spycraft2-roll-options"><p>${loc`Review the level this character had when the last mission began, or explicitly approve a starting level or special level grant. This records permission for this mission period and changes no levels or XP.`}</p><label>${loc`Review type`} <select name="mode"><option value="history">${loc`Original level at the last mission's start`}</option><option value="grant">${loc`Starting level or GC level grant`}</option></select></label><label>${loc`Original career level`} <input name="baseline" type="number" min="0" max="${level}" value="${level}" step="1" /></label><label>${loc`Approved career level ceiling`} <input name="ceiling" type="number" min="${level}" max="20" value="${Math.min(20, level + 1)}" step="1" /></label><label>${loc`Source or ruling note`} <input name="note" required /></label><label><input data-sc2-agreed name="confirmed" type="checkbox" /> ${loc`The GC confirms the history or this explicit level grant`}</label></div>`
    }),
  "progression.configureModularCreation": (actor, { budget, expected, available }) =>
    systemDialog.input({
      window: { title: loc`Modular creation trade` },
      rejectClose: false,
      ok: { label: loc`Record creation trade` },
      content: `<div class="spycraft2-roll-options"><p>${loc`Each additional feat costs 2 attribute points. Alternatively, each surrendered creation feat choice adds 2 attribute points. Named granted feats and later-level choices cannot be surrendered.`}</p><label>${loc`Additional feats`} <input name="bought" type="number" min="0" max="${Math.floor(budget / 2)}" step="1" value="${Number(expected.trade?.bought ?? 0)}" /></label>${Object.entries(
        available
      )
        .filter(([, count]) => count > 0)
        .map(
          ([tree, count]) =>
            `<label>${esc(tree === "any" ? loc`Any feat choices surrendered` : loc`${CONFIG.SPYCRAFT.featTrees[tree]} choices surrendered`)} <input name="surrender-${tree}" type="number" min="0" max="${count}" step="1" value="${Number(expected.trade?.surrendered?.[tree] ?? 0)}" /></label>`
        )
        .join(
          ""
        )}<label>${loc`Source or review note`} <input name="note" required /></label><label><input type="checkbox" name="confirmed" /> ${loc`Confirm this original creation trade and review the resulting attribute and feat budgets`}</label></div>`
    }),
  "progression.reviewCreationPolicy": (actor, { previous }) =>
    systemDialog.input({
      window: { title: loc`Review original creation rules` },
      rejectClose: false,
      ok: { label: loc`Record creation rules` },
      content: `<div class="spycraft2-roll-options"><p>${loc`Select the qualities and character type that applied at creation. Creation allowances follow this record across seasons. Current campaign rules govern advancement and play.`}</p>${CREATION_QUALITIES.map(q => `<label><input type="checkbox" name="quality-${q.id}"${previous?.qualityIds?.includes(q.id) ? " checked" : ""} /> ${esc(q.name)}</label>`).join("")}<label>${loc`Character type at creation`} <select name="role">${[
        ["pc", loc`Player character`],
        ["special", loc`Special NPC`],
        ["standard", loc`Standard NPC`]
      ]
        .map(
          ([value, label]) =>
            `<option value="${value}"${(previous?.role ?? creationRole(actor.type, actor.system)) === value ? " selected" : ""}>${label}</option>`
        )
        .join(
          ""
        )}</select></label><label>${loc`Source or review note`} <input name="note" required /></label><label><input data-sc2-agreed type="checkbox" name="confirmed" /> ${loc`The GC confirms the character's original creation rules`}</label></div>`
    }),
  "progression.reviewExpertEntry": (actor, { rows }) =>
    systemDialog.input({
      window: { title: loc`Review expert-class entry` },
      position: { width: 560 },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Review the original attributes, base bonuses, ranks and feats before the first expert level. Do not use that class's later benefits to qualify its entry. Current requirements are checked separately; this review cannot waive them.`}</p><label>${loc`Expert class`} <select name="classId">${rows.map(row => `<option value="${esc(row.key)}">${esc(row.item.name)} — ${loc`first taken at Career Level ${row.index + 1}`}</option>`).join("")}</select></label><label>${loc`Decision`} <select name="decision"><option value="review">${loc`Record the original entry review`}</option><option value="restore">${loc`Restore the previous entry record`}</option></select></label><label><input name="metAtEntry" type="checkbox" /> ${loc`The original entry requirements were met`}</label><label>${loc`Original source or ruling`} <textarea name="note"></textarea></label><label><input data-sc2-agreed name="confirmed" type="checkbox" /> ${loc`The GC confirms this entry-history decision`}</label></div>`,
      ok: { label: loc`Record entry history` }
    }),
  "progression.reviewStartingAttributes": (actor, { historical, cap, values }) =>
    systemDialog.input({
      window: { title: loc`Review starting attribute scores` },
      rejectClose: false,
      ok: { label: loc`Record starting scores` },
      content: `<div class="spycraft2-roll-options"><p>${loc`Record the original scores including Origin benefits, before later increases, damage or temporary effects. This review changes no current attribute or health value.`}</p>${CREATION_ABILITIES.map(k => `<label>${loc`${k.toUpperCase()} starting score`} <input type="number" name="${k}" min="1" max="${cap}" step="1" value="${Number(values[k])}" required /></label>`).join("")}${historical}<label>${loc`Source or review note`} <input name="note" required /></label><label><input data-sc2-agreed type="checkbox" name="confirmed" /> ${loc`The GC confirms these original starting scores`}</label></div>`
    }),
  "progression.purchaseFeatChoice": (actor, { quote }) =>
    systemDialog.input({
      window: { title: loc`Purchase a feat choice` },
      rejectClose: false,
      ok: { label: loc`Spend XP and gain choice` },
      content: `<div class="spycraft2-roll-options"><p>${loc`Cost: ${quote.record.cost} XP. XP: ${quote.record.beforeXP} → ${quote.record.afterXP}. Required minimum: ${quote.record.minimumXP}.`}</p><p>${loc`One additional permanent feat choice, once for this mission. Choose a qualifying feat on the Feats tab after purchasing. Normal prerequisites and acquisition timing still apply.`}</p><label><input data-sc2-agreed type="checkbox" name="missionCompleteConfirmed" /> ${loc`The GC confirms this mission has ended and its XP settlement is complete`}</label></div>`
    }),
  "progression.addClassLevel": (actor, { record }) =>
    systemDialog.confirm({
      window: { title: loc`Add Career Level ${actor.system.progression.length + 1} while Drained` },
      content: `<p>${loc`Keep ${record.levels} lost levels. Add the class to the permanent career, then review retained benefits before checks and abilities.`}</p>`,
      yes: { label: loc`Add career level` },
      no: { label: loc`Cancel`, default: true },
      rejectClose: false
    }),
  "progression.addClassLevel2": (actor, { level, cls }) =>
    systemDialog.confirm({
      window: { title: game.i18n.localize("SPYCRAFT.VitalityRoll") },
      content: `<p>${game.i18n.format("SPYCRAFT.VitalityPrompt", { level, name: esc(cls.name), die: esc(cls.system.vitalityDie) })}</p>`,
      // Rolling is the usual answer, so Enter rolls.
      yes: { default: true },
      no: { default: false }
    }),
  "progression._addClassLevel": (actor, { sys }) =>
    systemDialog.confirm({
      window: { title: loc`Add Career Level ${sys.progression.length + 1}?` },
      content: `<p>${loc`Career Level ${sys.progression.length + 1} needs ${sys.xpNext} XP; ${esc(characterName(actor))} has ${Number(sys.xp) || 0}. Add the level anyway only if the GC grants it.`}</p>`,
      yes: { label: loc`Add the level` },
      no: { label: loc`Cancel`, default: true }
    })
});
