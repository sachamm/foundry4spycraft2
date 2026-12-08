/**
 * Dialogs the progression actor methods open when called without input. They live in the app layer and register
 * with module/documents/actor/prompts.mjs, so the document mixin keeps only the rules and the persistence.
 */
import { optionsMarkup, raw } from "../dialog-kit.mjs";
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
      content: optionsMarkup({
        fields: [
          {
            note: loc`Review the level this character had when the last mission began, or explicitly approve a starting level or special level grant. This records permission for this mission period and changes no levels or XP.`
          },
          raw(
            `<label>${loc`Review type`} <select name="mode"><option value="history">${loc`Original level at the last mission's start`}</option><option value="grant">${loc`Starting level or GC level grant`}</option></select></label>`
          ),
          raw(
            `<label>${loc`Original career level`} <input name="baseline" type="number" min="0" max="${level}" value="${level}" step="1" /></label>`
          ),
          raw(
            `<label>${loc`Approved career level ceiling`} <input name="ceiling" type="number" min="${level}" max="20" value="${Math.min(20, level + 1)}" step="1" /></label>`
          ),
          { text: "note", label: loc`Source or ruling note`, required: true },
          { check: "confirmed", label: loc`The GC confirms the history or this explicit level grant`, agreed: true }
        ]
      })
    }),
  "progression.configureModularCreation": (actor, { budget, expected, available }) =>
    systemDialog.input({
      window: { title: loc`Modular creation trade` },
      rejectClose: false,
      ok: { label: loc`Record creation trade` },
      content: optionsMarkup({
        fields: [
          {
            note: loc`Each additional feat costs 2 attribute points. Alternatively, each surrendered creation feat choice adds 2 attribute points. Named granted feats and later-level choices cannot be surrendered.`
          },
          raw(
            `<label>${loc`Additional feats`} <input name="bought" type="number" min="0" max="${Math.floor(budget / 2)}" step="1" value="${Number(expected.trade?.bought ?? 0)}" /></label>`
          ),
          raw(
            Object.entries(available)
              .filter(([, count]) => count > 0)
              .map(
                ([tree, count]) =>
                  `<label>${esc(tree === "any" ? loc`Any feat choices surrendered` : loc`${CONFIG.SPYCRAFT.featTrees[tree]} choices surrendered`)} <input name="surrender-${tree}" type="number" min="0" max="${count}" step="1" value="${Number(expected.trade?.surrendered?.[tree] ?? 0)}" /></label>`
              )
              .join("")
          ),
          { text: "note", label: loc`Source or review note`, required: true },
          {
            check: "confirmed",
            label: loc`Confirm this original creation trade and review the resulting attribute and feat budgets`
          }
        ]
      })
    }),
  "progression.reviewCreationPolicy": (actor, { previous }) =>
    systemDialog.input({
      window: { title: loc`Review original creation rules` },
      rejectClose: false,
      ok: { label: loc`Record creation rules` },
      content: optionsMarkup({
        fields: [
          {
            note: loc`Select the qualities and character type that applied at creation. Creation allowances follow this record across seasons. Current campaign rules govern advancement and play.`
          },
          raw(
            CREATION_QUALITIES.map(
              q =>
                `<label><input type="checkbox" name="quality-${q.id}"${previous?.qualityIds?.includes(q.id) ? " checked" : ""} /> ${esc(q.name)}</label>`
            ).join("")
          ),
          {
            select: "role",
            label: loc`Character type at creation`,
            optionsHtml: raw(
              [
                ["pc", loc`Player character`],
                ["special", loc`Special NPC`],
                ["standard", loc`Standard NPC`]
              ]
                .map(
                  ([value, label]) =>
                    `<option value="${value}"${(previous?.role ?? creationRole(actor.type, actor.system)) === value ? " selected" : ""}>${label}</option>`
                )
                .join("")
            )
          },
          { text: "note", label: loc`Source or review note`, required: true },
          { check: "confirmed", label: loc`The GC confirms the character's original creation rules`, agreed: true }
        ]
      })
    }),
  "progression.reviewExpertEntry": (actor, { rows }) =>
    systemDialog.input({
      window: { title: loc`Review expert-class entry` },
      position: { width: 560 },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Review the original attributes, base bonuses, ranks and feats before the first expert level. Do not use that class's later benefits to qualify its entry. Current requirements are checked separately; this review cannot waive them.`
          },
          {
            select: "classId",
            label: loc`Expert class`,
            optionsHtml: raw(
              rows
                .map(
                  row =>
                    `<option value="${esc(row.key)}">${esc(row.item.name)} — ${loc`first taken at Career Level ${row.index + 1}`}</option>`
                )
                .join("")
            )
          },
          raw(
            `<label>${loc`Decision`} <select name="decision"><option value="review">${loc`Record the original entry review`}</option><option value="restore">${loc`Restore the previous entry record`}</option></select></label>`
          ),
          { check: "metAtEntry", label: loc`The original entry requirements were met` },
          raw(`<label>${loc`Original source or ruling`} <textarea name="note"></textarea></label>`),
          { check: "confirmed", label: loc`The GC confirms this entry-history decision`, agreed: true }
        ]
      }),
      ok: { label: loc`Record entry history` }
    }),
  "progression.reviewStartingAttributes": (actor, { historical, cap, values }) =>
    systemDialog.input({
      window: { title: loc`Review starting attribute scores` },
      rejectClose: false,
      ok: { label: loc`Record starting scores` },
      content: optionsMarkup({
        fields: [
          {
            note: loc`Record the original scores including Origin benefits, before later increases, damage or temporary effects. This review changes no current attribute or health value.`
          },
          raw(
            CREATION_ABILITIES.map(
              k =>
                `<label>${loc`${k.toUpperCase()} starting score`} <input type="number" name="${k}" min="1" max="${cap}" step="1" value="${Number(values[k])}" required /></label>`
            ).join("")
          ),
          raw(historical),
          { text: "note", label: loc`Source or review note`, required: true },
          { check: "confirmed", label: loc`The GC confirms these original starting scores`, agreed: true }
        ]
      })
    }),
  "progression.purchaseFeatChoice": (actor, { quote }) =>
    systemDialog.input({
      window: { title: loc`Purchase a feat choice` },
      rejectClose: false,
      ok: { label: loc`Spend XP and gain choice` },
      content: optionsMarkup({
        fields: [
          {
            note: loc`Cost: ${quote.record.cost} XP. XP: ${quote.record.beforeXP} → ${quote.record.afterXP}. Required minimum: ${quote.record.minimumXP}.`
          },
          {
            note: loc`One additional permanent feat choice, once for this mission. Choose a qualifying feat on the Feats tab after purchasing. Normal prerequisites and acquisition timing still apply.`
          },
          {
            check: "missionCompleteConfirmed",
            label: loc`The GC confirms this mission has ended and its XP settlement is complete`,
            agreed: true
          }
        ]
      })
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
