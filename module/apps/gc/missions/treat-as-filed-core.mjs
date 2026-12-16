/**
 * "Treat as a filed mission…" without Foundry (docs/design/gc-console.md 4.5, migration step 6): the operation's
 * changes and the question's line. `treat-as-filed.mjs` binds them to the world; the Node tests call them directly.
 */
import { loc } from "../../../i18n.mjs";
import { Refusal } from "../../../error-notices.mjs";
import { legacyInsertPlan, legacyRecord } from "./migrate.mjs";
import { newMissionSeasonId } from "./seasons.mjs";

const whole = value => Number.isInteger(value) && value > 0;

/**
 * The played missions as `legacyInsertPlan` reads them, deleted ones too (their numbers stay unique if restored).
 * `authority(journal)` gives each one's record: on the lead, the setting's for the journal it names (its flag can lag).
 */
const playedRecords = (journals, authority = journal => journal.record) =>
  (journals ?? [])
    .map(journal => ({ journal, record: authority(journal) }))
    .filter(({ record }) => whole(record?.playedOrder))
    .map(({ journal, record }) => ({
      id: journal.id,
      playedOrder: record.playedOrder,
      legacy: Boolean(record.legacy),
      date: record.date ?? null,
      createdTime: journal.createdTime ?? 0
    }));

/**
 * What the operation writes (pure): the whole record given to the entry, and the played number of every mission at
 * or after its place raised by one.
 * @param {object} current  the lead's snapshot: `target` (the plain journal), `journals`, `seasons`, `campaign`
 * @param {{ recordId: string, date?: object|null }} args
 */
export function treatAsFiledChanges(current, { recordId, date = null }) {
  const target = current.target;
  // Refusals that protect data only: the entry is gone, or something made it a mission meanwhile.
  if (!target) throw new Refusal(loc`That journal is gone, or it already holds a mission.`);
  // The mission in the setting is read from the setting, as the write path commits its change there.
  const authority = journal =>
    journal.id === current.setting?.missionId && current.inPlayRecord ? current.inPlayRecord : journal.record;
  const { playedOrder, shifts } = legacyInsertPlan(playedRecords(current.journals, authority), {
    date,
    createdTime: target.createdTime ?? 0
  });
  const seasonId = newMissionSeasonId({ seasons: current.seasons, campaign: current.campaign });
  const record = {
    ...legacyRecord({ name: target.name ?? "", seasonId, playedOrder, recordId }),
    ...(date ? { date } : {})
  };
  const journals = { [target.id]: { record, give: true } };
  for (const shift of shifts) journals[shift.id] = { record: { playedOrder: shift.playedOrder } };
  return { journals, result: { playedOrder } };
}

/** The line the question shows: where the entry lands among the played missions. */
export function treatAsFiledLine(name, journals, createdTime) {
  const played = playedRecords(journals);
  const { playedOrder } = legacyInsertPlan(played, { createdTime: createdTime ?? 0 });
  // The one played just before it (numbers can have gaps once a mission is deleted for good).
  const before = played
    .filter(record => record.playedOrder < playedOrder)
    .reduce((last, record) => (!last || record.playedOrder > last.playedOrder ? record : last), null);
  const named = before ? journals.find(journal => journal.id === before.id)?.name : null;
  return named
    ? loc`${name} becomes a filed mission, played after ${named}. You can date it and move it in the played order later.`
    : loc`${name} becomes a filed mission, the first one played. You can date it and move it in the played order later.`;
}
