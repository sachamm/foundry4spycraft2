/**
 * The "knowledge" roll dialog. Its own fields are in templates/rolls/knowledge-options.hbs (#248); a rule adds its own
 * piece by registering a `dialog` contributor for "knowledge" with an `at` position, placed by the template's sc2slot:
 * below 40 before the topic fields, 40 to 90 after the Card Shark choice, 90 and up after the form.
 */
import { rollPipeline } from "../../rules/roll-pipeline.mjs";
import { renderRollDialog } from "../dialog-templates.mjs";

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];

/**
 * What the template shows, from the acting character. A class ability or feat the character does not have is left
 * out (player-experience.md 6.1), so a new agent sees the question, the skill and the modifier; what is left of the
 * abilities sits in one closed group.
 */
export function knowledgeDialogContext({ actor }) {
  const uses = actor?.limitedUseStatus ?? [],
    has = workflow => uses.some(use => use.workflow === workflow),
    own = {
      photographicMemory: actor?.system?.activeFeatNames?.includes("Photographic Memory") === true,
      breakthrough: has("breakthrough"),
      brightIdea: has("brightIdea"),
      tenSecondSolution: has("tenSecondSolution"),
      cunningPlan: has("cunningPlan")
    };
  return {
    own,
    classAbilities: own.breakthrough || own.brightIdea || own.tenSecondSolution || own.cunningPlan,
    skills: Object.entries(globalThis.CONFIG?.SPYCRAFT?.skills ?? {}).map(([key, skill]) => ({
      key,
      name: skill.name
    })),
    cardShark: actor?.system?.activeFeatNames?.includes("Card Shark") === true,
    abilities: ABILITIES.map(key => ({ key, label: key.toUpperCase() })),
    brightIdeaSources: uses
      .filter(s => s.workflow === "brightIdea")
      .map(s => ({ id: s.id, name: s.name, remaining: s.remaining }))
  };
}

rollPipeline.register({
  id: "knowledgeDialog",
  dialogs: ["knowledge"],
  layout: (context, pieces) => renderRollDialog("knowledge", knowledgeDialogContext(context), pieces)
});
