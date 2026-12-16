/**
 * The Journal directory's "Treat as a filed mission…" (docs/design/gc-console.md 4.5, migration step 6): a plain
 * journal entry, such as an old mission write-up kept outside the "Mission records" folder, becomes a filed mission.
 * Its record is the one migration gives an old filed record (`legacyRecord`), placed among the played missions by
 * `legacyInsertPlan` without reordering the others. Nothing here runs unless `spycraft2.missionsNext` is on.
 *
 * The rules are in `treat-as-filed-core.mjs`.
 *
 * Operation (run with `missionOp`): treatAsFiled { journalId, recordId, date? }
 *   `recordId` is made by the sender, so the operation stays the same when the lead repairs it.
 */
import { loc } from "../../../i18n.mjs";
import { systemDialog } from "../../dialog-theme.mjs";
import { esc } from "../../../html.mjs";
import { missionsNextEnabled } from "./gate.mjs";
import { isWorldMissionJournal, missionJournals, missionRecordOf } from "./access.mjs";
import { treatAsFiledChanges, treatAsFiledLine } from "./treat-as-filed-core.mjs";
import { missionOp, registerMissionOp } from "./ops.mjs";
import { ensureOwnership, inheritingPageChanges, settleInheritingPages } from "./ownership.mjs";
import { ensureMissionPage } from "./summary-page/index.mjs";

registerMissionOp("treatAsFiled", {
  writes: ["mission", "journal"],
  apply: treatAsFiledChanges
});

/** True for a world journal entry that is not a mission yet: the only kind the entry is offered for. */
export function canTreatAsFiled(journal) {
  if (!journal || journal.pack || journal.inCompendium || isWorldMissionJournal(journal)) return false;
  return game.journal?.get?.(journal.id) === journal;
}

/** Results after which the record was surely never written (ops-core.mjs RESULTS). */
const NEVER_RAN = new Set(["refused", "changed", "busy", "off", "pending", "moved"]);
const neverRan = result => NEVER_RAN.has(result.status) || (result.status === "noAnswer" && result.uncertain === false);

/** True while the write path holds an unfinished operation for this journal (`mission` setting `pending`). */
function pendingFor(journalId) {
  try {
    const pending = game.settings.get("spycraft2", "mission")?.pending;
    return Boolean(pending) && (pending.journalId ?? null) === journalId;
  } catch {
    return true;
  }
}

/**
 * After a refusal the entry is still plain: the pages settled above inherit again, each only while it still has
 * the levels written here and the entry is still not a mission (a change made meanwhile is kept). The whole
 * `ownership` object is written back (`recursive: false`) so a key that was absent is absent again.
 */
async function restoreInheritance(journal, before, settled) {
  // A filing of this entry still pending (another GC's, perhaps) may yet finish: its pages keep their levels.
  if (missionRecordOf(journal) || !settled.length || pendingFor(journal.id)) return;
  const back = settled
    .filter(({ _id, ownership }) => {
      const page = journal.pages.get?.(_id) ?? [...journal.pages].find(entry => entry.id === _id);
      if (!page || !before.has(_id)) return false;
      // Its whole ownership must still be what was written here: a level another GC added meanwhile is kept.
      const expected = { ...before.get(_id), ...ownership };
      const now = page.ownership ?? {};
      const keys = new Set([...Object.keys(expected), ...Object.keys(now)]);
      return [...keys].every(key => now[key] === expected[key]);
    })
    .map(({ _id }) => ({ _id, ownership: before.get(_id) ?? {} }));
  if (back.length) await journal.updateEmbeddedDocuments("JournalEntryPage", back, { recursive: false });
}

/** `restoreInheritance` whose own failure is logged, so the warning about the first failure is still shown. */
async function rollBack(journal, before, settled) {
  try {
    await restoreInheritance(journal, before, settled);
  } catch (error) {
    console.error(loc`Field Agent's Handbook | Treat as a filed mission`, error);
  }
}

/** The menu entry's action: one question, then the operation, then the entry's pages and ownership as a mission's. */
export async function treatAsFiled(journalId) {
  const journal = game.journal?.get(journalId);
  const allowed = () => missionsNextEnabled() && Boolean(game.user?.isGM) && canTreatAsFiled(journal);
  if (!allowed()) return false;
  const journals = missionJournals({ deleted: true }).map(entry => ({
    id: entry.id,
    name: entry.name,
    createdTime: entry._stats?.createdTime ?? null,
    record: missionRecordOf(entry)
  }));
  const yes = await systemDialog.confirm({
    window: { title: loc`Treat as a filed mission` },
    content: `<p>${esc(treatAsFiledLine(journal.name, journals, journal._stats?.createdTime))}</p>`,
    yes: { label: loc`Treat as filed`, default: true },
    no: { label: loc`Cancel` },
    rejectClose: false
  });
  // Asked again after the answer: the switch, the GC and the entry itself may have changed while it was open.
  if (!yes || !allowed()) return false;
  // Pages that inherit take the entry's levels before the record is written: once it is a mission the summary's own
  // repair (summary-page/hooks.mjs) may run first and would set an inheriting page to None (migration step 7). Only
  // the pages are written here; the entry's own ownership waits until the record is.
  const before = new Map([...journal.pages].map(page => [page.id, { ...page.ownership }]));
  // The planned changes are read before the call, so a call that throws part way can be undone page by page.
  const settled = inheritingPageChanges(journal);
  let complete;
  try {
    complete = await settleInheritingPages(journal, settled);
  } catch (error) {
    await rollBack(journal, before, settled);
    ui.notifications?.warn(error?.message || loc`${journal.name} could not be made a filed mission.`);
    return false;
  }
  // A page a module would not let change would lose its readers to the summary's repair: nothing is filed then.
  if (!complete) {
    await rollBack(journal, before, settled);
    ui.notifications?.warn(
      loc`${journal.name} could not be made a filed mission: a page's ownership could not be set.`
    );
    return false;
  }
  let result;
  try {
    result = await missionOp("treatAsFiled", { journalId, recordId: foundry.utils.randomID() });
  } catch (error) {
    // A write that threw outside a transition leaves nothing for the repair to finish: with no pending operation for
    // this entry and still no record, the settled pages inherit again. Otherwise they keep their settled levels.
    if (!pendingFor(journalId)) await rollBack(journal, before, settled);
    ui.notifications?.warn(error?.message || loc`${journal.name} could not be made a filed mission.`);
    return false;
  }
  if (!result.ok) {
    // Only when the operation surely never ran: a failed step stays pending and the repair may still finish it.
    if (neverRan(result)) await rollBack(journal, before, settled);
    if (result.message) ui.notifications?.warn(result.message);
    return false;
  }
  // It gets its Mission summary (migration step 9; the lead GC makes it), then its pages keep what players could read
  // before (step 7: an inheriting page takes the entry's level, the summary stays GC only).
  await ensureMissionPage(journal, { ownership: "never" });
  await ensureOwnership(journal, { inherit: "entry" });
  ui.notifications?.info(loc`${journal.name} is now a filed mission.`);
  return true;
}

const elementOf = target => (target instanceof HTMLElement ? target : (target?.[0] ?? null));
const entryId = target => {
  const element = elementOf(target)?.closest?.("[data-entry-id], [data-document-id]");
  return element?.dataset.entryId ?? element?.dataset.documentId ?? null;
};

/** The Journal directory's entry. */
export function journalMenuEntry() {
  return {
    name: loc`Treat as a filed mission…`,
    icon: '<i class="fa-solid fa-box-archive"></i>',
    condition: target =>
      missionsNextEnabled() && Boolean(game.user?.isGM) && canTreatAsFiled(game.journal?.get(entryId(target))),
    callback: target => {
      const id = entryId(target);
      if (id)
        treatAsFiled(id).catch(error => console.error(loc`Field Agent's Handbook | Treat as a filed mission`, error));
    }
  };
}

/** Called once in `init`; the entry is offered only while the switch is on. */
export function registerTreatAsFiled() {
  Hooks.on("getJournalEntryContextOptions", (app, entries) => {
    const Directory = foundry.applications?.sidebar?.tabs?.JournalDirectory;
    if (Directory && app instanceof Directory) entries.push(journalMenuEntry());
  });
}
