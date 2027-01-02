/**
 * Dialogs the skill-rolls actor methods open when called without input. They live in the app layer and register
 * with module/documents/actor/prompts.mjs, so the document mixin keeps only the rules and the persistence.
 */
import { optionsMarkup, raw } from "../dialog-kit.mjs";
import { rollDialogKey, systemDialog } from "../dialog-theme.mjs";
import { registerActorPrompts } from "../../documents/actor/prompts.mjs";
import { loc } from "../../i18n.mjs";
import { rollPipeline } from "../../rolls/index.mjs";
import { loadRollDialogTemplate } from "../../rolls/dialog-templates.mjs";
import { addQuickRollCue, rememberedChoices, restoreChoices } from "../remembered-choices.mjs";
import { buildDialogPills } from "../modifier-pills.mjs";
import { mountDialogModifierPills } from "./pill-strip-bridge.mjs";
import { enhanceSkillDialog, focusGearQuestion } from "../skill-dialog-ux.mjs";
import { wireOpposedPickers } from "../opposed-picker.mjs";
import { restoreDraft, getSceneGearMemory } from "../../documents/actor/skill-rolls.mjs";
import { skillGearDefault } from "../../rules/skill-gear.mjs";

registerActorPrompts({
  "skill-rolls.rollSkill": async (
    actor,
    { skill, validate, abilities, choices, esc, key, options, restraintRollSource, memoryKey, checks, sceneId = "" }
  ) => {
    await loadRollDialogTemplate("skill");
    const saved = rememberedChoices(memoryKey) ?? {};
    const sceneMemory = getSceneGearMemory(actor.uuid, sceneId);
    const rememberedSceneMatch = !!saved.gearStatus && (saved.gearScene ?? "") === String(sceneId ?? "");
    const gearDefaultFor = checkId => {
      const targetCheck = (checks ?? []).find(c => c.id === checkId);
      if (!targetCheck) return null;
      const rememberedCheckMatch = rememberedSceneMatch && (saved.gearCheck ?? saved.check ?? "") === checkId;
      return skillGearDefault(targetCheck, actor.items, {
        rememberedStatus: rememberedCheckMatch ? (saved.gearStatus ?? "") : "",
        rememberedSceneMatch: rememberedCheckMatch,
        sceneMemory,
        system: actor.system
      });
    };
    return systemDialog.input({
      single: rollDialogKey("skill", actor, key, options),
      window: { title: skill.name },
      position: { width: 560 },
      rejectClose: false,
      validate,
      ok: { label: loc`Roll check` },
      render: (event, dialog) => {
        // Skill dialogs start on clean standard defaults so Shift-click and an untouched dialog always agree.
        addQuickRollCue(dialog?.element ?? event?.target, { skillStandard: true });
        enhanceSkillDialog(event, dialog, checks, { keepCheck: true, gearDefaultFor, skillKey: key });
        mountDialogModifierPills(dialog?.element ?? event?.target, {
          dialog,
          actor,
          buildPills: () => buildDialogPills({ kind: "skill", actor })
        });
        // A dialog reopened after a refusal comes back as it was sent, with every section that holds an entry open.
        const root = dialog?.element ?? event?.target;
        if (options.draft) {
          restoreDraft(root, options.draft, { preserveMethod: options.preserveMethod === true });
          // Still unanswered, the gear question is what the refusal was about: it takes the keyboard (XP9-04).
          if (focusGearQuestion(root))
            globalThis.requestAnimationFrame?.(() => {
              const gear = root.querySelector?.('[name="gearStatus"]');
              if (gear && root.ownerDocument?.activeElement !== gear) focusGearQuestion(root);
            });
        }
        wireOpposedPickers(root, { actor, dialog, preserveRestored: Boolean(options.draft) });
      },
      content: rollPipeline.dialog({
        dialog: "skill",
        actor: actor,
        abilities,
        choices,
        esc,
        key,
        checks,
        options,
        gearDefaultFor,
        combatPersuasion: options.combatPersuasion,
        restraintRollSource,
        skill
      })
    });
  },
  "skill-rolls.useFinalDeduction": (actor, { study, esc }) =>
    systemDialog.input({
      window: { title: loc`Final Deduction study` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: raw(
              loc`${study ? loc`Continue ${esc(study.target)} after ${study.rounds} completed full rounds. Interruptions within this session preserve progress.` : loc`Begin one special-character study this session. First observe the target for at least one round in person or by audio/visual recording.`} Each confirmation records one additional completed full round. The GC supplies all revelations; ties and final ordering belong to the GC.`
            )
          },
          raw(
            `<label>${loc`Target special character`} <input name="target" value="${esc(study?.target ?? "")}" ${study ? "readonly" : ""} required /></label>`
          ),
          raw(
            study
              ? ""
              : `<label><input name="specialCharacterConfirmed" type="checkbox" data-sc2-required /> ${loc`The target is a special character`}</label><label><input name="observedRoundConfirmed" type="checkbox" data-sc2-required /> ${loc`Target observed for at least one round`}</label>`
          ),
          {
            check: "fullRoundConfirmed",
            label: loc`Completed another full round studying this target`,
            required: true
          },
          ...((study?.rounds ?? 0) >= 4
            ? [
                {
                  select: "stage",
                  label: loc`Next information`,
                  options: [
                    ["classes", loc`Next class and level`],
                    ["skills", loc`Next skill and ranks`],
                    ["remaining", loc`Remaining Subplots and proficiencies`]
                  ]
                },
                {
                  check: "allClassesKnownConfirmed",
                  label: loc`All target class names and levels are already known`
                },
                {
                  check: "allSkillsKnownConfirmed",
                  label: loc`All target skill names and ranks are already known`
                }
              ]
            : [])
        ]
      })
    }),
  "skill-rolls.useGlobalSearch": (actor, { source }) =>
    systemDialog.input({
      window: { title: loc`Record completed Global Search` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Complete ${source.hoursPerLevel} hours × target level while taking only free actions, then record this use. The GC supplies the city or 20-mile × 20-mile area.`
          },
          { text: "target", label: loc`Target special character`, required: true },
          { number: "targetLevel", label: loc`GC-supplied target level`, min: 1, step: 1, required: true },
          { number: "hoursCompleted", label: loc`Hours completed`, min: 0, step: "any", required: true },
          { check: "specialCharacterConfirmed", label: loc`The target is a special character`, required: true },
          {
            check: "onlyFreeActionsConfirmed",
            label: loc`Only free actions taken during the search`,
            required: true
          }
        ]
      })
    }),
  "skill-rolls.useLittleDetails": actor =>
    systemDialog.input({
      window: { title: loc`Little Details` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          raw(
            `<label>${loc`Free action`} <select name="action"><option value="smash">${loc`Athletics/Smash`}</option><option value="disarm">${loc`Disarm`}</option><option value="feint">${loc`Feint`}</option><option value="tire">${loc`Tire`}</option></select></label>`
          ),
          { text: "target", label: loc`Target / note` },
          { number: "modifier", label: loc`Smash situational modifier`, value: 0 },
          {
            check: "actionLegalConfirmed",
            label: loc`Normal target/action requirements are satisfied; spend the free action`,
            required: true
          },
          {
            note: loc`Uses one session use and this round's allowance. Disarm, Feint and Tire are settled at the table; Smash rolls as usual, with its cap, error and any conditions.`
          }
        ]
      })
    }),
  "skill-rolls.rollKnowledge": async (actor, { esc, memoryKey }) => {
    await loadRollDialogTemplate("knowledge");
    return systemDialog.input({
      single: rollDialogKey("knowledge", actor),
      window: { title: loc`Knowledge` },
      rejectClose: false,
      // The related skill and focus named last time come back, as a skill's check and focus do.
      render: (event, dialog) => {
        if (memoryKey) restoreChoices(memoryKey, dialog?.element ?? event?.target);
        addQuickRollCue(dialog?.element ?? event?.target);
      },
      content: rollPipeline.dialog({ dialog: "knowledge", actor: actor, esc })
    });
  }
});
