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
import { confirmRuleExceptions } from "../exception-dialog.mjs";

registerActorPrompts({
  "progression.reviewAdvancement": (actor, { level }) =>
    systemDialog.input({
      window: { title: loc`Review level advancement` },
      rejectClose: false,
      ok: { label: loc`Record level review` },
      content: optionsMarkup({
        fields: [
          {
            note: loc`Review this character's level at the last mission's start, or approve a starting level or special grant. Records permission only; levels and XP stay.`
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
          { text: "note", label: loc`Source or ruling note`, required: true }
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
            note: loc`Each extra feat costs 2 attribute points; each creation feat pick you give up adds 2. Named granted feats and picks from later levels can't be given up.`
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
            note: loc`Pick the qualities and character type from creation. Creation allowances follow this record across seasons; current campaign rules govern advancement and play.`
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
          { text: "note", label: loc`Source or review note`, required: true }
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
            note: loc`Review attributes, base bonuses, ranks and feats from before the first expert level; its own benefits can't qualify it. Current requirements still apply.`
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
          raw(`<label>${loc`Original source or ruling`} <textarea name="note"></textarea></label>`)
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
            note: loc`Record the original scores with Origin benefits, before later raises, damage or temporary effects. Current attributes and health don't change.`
          },
          raw(
            CREATION_ABILITIES.map(
              k =>
                `<label>${loc`${k.toUpperCase()} starting score`} <input type="number" name="${k}" min="1" max="${cap}" step="1" value="${Number(values[k])}" required /></label>`
            ).join("")
          ),
          raw(historical),
          { text: "note", label: loc`Source or review note`, required: true }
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
            note: loc`One more permanent feat pick, once this mission; choose it on the Feats tab after buying. Normal prerequisites and timing apply.`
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
  // A level outside the standard timing or an expert class's entry rules: the shared rule-override review (9.1).
  "progression.levelOverride": (actor, { items }) =>
    confirmRuleExceptions({ actor, items, mode: "discrete", title: loc`Review level override` }),
  // Level up on an agent with a career: carry on in the latest class, or look for another.
  "progression.levelUpChoice": (actor, { cls, careerLevel }) =>
    systemDialog.wait({
      window: { title: loc`Level up: ${characterName(actor)}` },
      position: { width: 420 },
      rejectClose: false,
      content: `<p>${esc(loc`Career Level ${careerLevel} can go in the class this agent last advanced in, or in another class.`)}</p>`,
      buttons: [
        {
          action: "continue",
          label: loc`Continue as ${cls.name} (Career Level ${careerLevel})`,
          default: true
        },
        { action: "browse", label: loc`Browse classes (multiclass)` }
      ]
    }),
  "progression._addClassLevel": (actor, { sys }) =>
    systemDialog.confirm({
      window: { title: loc`Add Career Level ${sys.progression.length + 1}?` },
      content: `<p>${loc`Career Level ${sys.progression.length + 1} needs ${sys.xpNext} XP; ${esc(characterName(actor))} has ${Number(sys.xp) || 0}. Add the level anyway only if the GC grants it.`}</p>`,
      yes: { label: loc`Add the level` },
      no: { label: loc`Cancel`, default: true }
    })
});
