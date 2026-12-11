/**
 * The "knowledge" roll dialog. Its own fields are in templates/rolls/knowledge-options.hbs (#248); a rule adds its own
 * piece by registering a `dialog` contributor for "knowledge" with an `at` position, placed by the template's sc2slot:
 * below 40 before the topic fields, 40 to 90 after the Card Shark choice, 90 and up after the form.
 */
import { rollPipeline } from "../../rules/roll-pipeline.mjs";
import { renderRollDialog } from "../dialog-templates.mjs";

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];

/** What the template shows, from the acting character. */
export function knowledgeDialogContext({ actor }) {
  return {
    skills: Object.entries(globalThis.CONFIG?.SPYCRAFT?.skills ?? {}).map(([key, skill]) => ({
      key,
      name: skill.name
    })),
    cardShark: actor?.system?.activeFeatNames?.includes("Card Shark") === true,
    abilities: ABILITIES.map(key => ({ key, label: key.toUpperCase() })),
    brightIdeaSources: (actor?.limitedUseStatus ?? [])
      .filter(s => s.workflow === "brightIdea")
      .map(s => ({ id: s.id, name: s.name, remaining: s.remaining }))
  };
}

export const KNOWLEDGE_DIALOG = Object.freeze({ id: "knowledge", anchors: Object.freeze({}) });

rollPipeline.register({
  id: "knowledgeDialog",
  dialogs: ["knowledge"],
  layout: (context, pieces) => renderRollDialog("knowledge", knowledgeDialogContext(context), pieces)
});
