/**
 * Serialized into the adventure's GM macro, "Open Glass Wake in Prep" (docs/design/gc-console.md 4.7); keep it
 * independent of imports and closures. The adventure brings the mission as a Planned mission journal, so the macro
 * only opens the console's Prep view on it.
 */
export async function openGlassWakeMission({ missionJournalId }) {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can open this mission.");
  if (game.system.id !== "spycraft2")
    return ui.notifications.error("Operation Glass Wake requires The Field Agent's Handbook system.");
  // An import keeps the journal's id unless one with that id was already in the world; then it has a new one.
  const ours = [...game.journal].filter(
    journal => journal.flags?.spycraft2?.glassWake === "mission" && journal.flags?.spycraft2?.mission
  );
  // A played or filed copy keeps its id, so a Planned mission is preferred, then the adventure's own id.
  const planned = ours.filter(j => j.flags?.spycraft2?.mission?.state === "planned");
  const journal =
    planned.find(j => j.id === missionJournalId) ?? planned[0] ?? game.journal.get(missionJournalId) ?? ours[0];
  if (!journal)
    return ui.notifications.warn("Import the Operation Glass Wake adventure first: its mission comes with it.");
  const app = await game.spycraft2.gc.open();
  await app?.showView?.("prep", { missionId: journal.id });
}
