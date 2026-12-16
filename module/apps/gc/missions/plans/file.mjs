/**
 * File mission and Undo file (GC Console plan 6.10, 4.2, 4.9), as pure functions over plain objects, and the two
 * named operations built from them.
 *
 *   namedUuids(record, journalId)     -> the UUIDs of every document a Mission summary names
 *   filePlan(record, world, choices)  -> the File dialog's parts, the record patch, `then` and the digest lines
 *   undoFilePlan(record)              -> the record patch
 *   FILE_OPS = { file, undoFile }     definitions for `registerMissionOp` (ops.mjs)
 *
 * `world` (the caller gathers it):
 *   journalId  the mission's journal
 *   team       `[{ id, name, settled, waived }]`: the team's agents that still exist, and whether each has settled
 *   names      `[{ uuid, text }]`: the stored name of each document from `namedUuids` still in the world
 *   shown      pages players can read, as ownership.mjs `shownPages` gives them (`[{ id, name }]`)
 *   maps       maps-core.mjs `filingMoves` result, or null when the mission has no maps folder to move
 *   next       `{ name }` of a mission whose Start waits on this File, or null
 *
 * `choices`: `{ moveMaps, hidePages }`, the dialog's two ticks.
 *
 * Filing writes no text: the Mission summary draws the record. `file` stores `names` so the summary can still name
 * a document deleted later, and its `then` makes the empty After-action notes page (effect `afterActionPage`), moves
 * the maps folder (effect `fileMaps`, workstream O) and hides shown pages (effect `hideShownPages`) when ticked.
 * Open steps never block: Wrap-up keeps them until the next Start.
 */
import { loc } from "../../../../i18n.mjs";
import { Refusal } from "../../../../error-notices.mjs";
import { digestOf } from "../ops-core.mjs";
import { missionState, stateFields, uuidKey } from "../record.mjs";
import { storyScenesOf } from "../counts.mjs";
import { withFigures } from "./end.mjs";

const list = names => (names.length < 2 ? (names[0] ?? "") : loc`${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Every document a Mission summary names: the team, the antagonists' actors, maps, handouts and notes pages. */
export function namedUuids(record, journalId = null) {
  const uuids = new Set();
  for (const id of record?.team ?? []) if (id) uuids.add(`Actor.${id}`);
  for (const entry of record?.antagonists ?? []) if (entry?.uuid) uuids.add(entry.uuid);
  for (const scene of storyScenesOf(record)) {
    for (const id of scene.maps ?? []) if (id) uuids.add(`Scene.${id}`);
    for (const uuid of scene.handouts ?? []) if (uuid) uuids.add(uuid);
    if (scene.notesPageId && journalId) uuids.add(`JournalEntry.${journalId}.JournalEntryPage.${scene.notesPageId}`);
  }
  return [...uuids];
}

/** `names` with each given document's text stored under its `uuidKey`; names of documents now gone are kept. */
export function storedNames(record, names = []) {
  const out = { ...(record?.names ?? {}) };
  for (const entry of names) if (entry?.uuid && entry.text) out[uuidKey(entry.uuid)] = String(entry.text);
  return out;
}

/** The steps still open at File, each a line with the action that closes it (6.10). */
export function openSteps(record, world = {}) {
  const team = world.team ?? [],
    steps = [];
  if (!record.reportPosted) steps.push({ id: "report", text: loc`XP report not posted.`, action: "postXPReport" });
  const paid = team.filter(agent => record.standingPaid?.[agent.id]).length;
  if (team.length && paid < team.length)
    steps.push({
      id: "standing",
      text: loc`Standing paid to ${paid} of ${team.length}.`,
      action: "awardStanding"
    });
  // Waivers are read from the record, never the caller's snapshot: one undone while File is open shows again.
  const owing = team.filter(agent => !agent.settled && !record.settleWaived?.[agent.id]);
  if (owing.length)
    steps.push({
      id: "settle",
      text:
        owing.length === 1
          ? loc`${owing[0].name} has not settled; they can settle here, or late with its figures after the next Start.`
          : loc`${list(owing.map(agent => agent.name))} have not settled; they can settle here, or late with its figures after the next Start.`,
      agents: owing.map(agent => agent.id)
    });
  return steps;
}

/**
 * Everything the File mission dialog shows and everything pressing File writes.
 * @returns {object} `{ refuse }`, or `{ name, intro, open, maps, hide, ok, record, then, lines, digest }`
 */
export function filePlan(record, world = {}, choices = {}) {
  const state = record ? missionState(record) : null;
  // The mission in the setting is filed once ended; a journal that only says it is in play is filed as it stands.
  if (state !== "ended" && !(world.stray && state === "active"))
    return { refuse: state === "filed" ? loc`That mission is already filed.` : loc`End the mission before filing it.` };
  const journalId = world.journalId ?? null,
    open = openSteps(record, world),
    maps = world.maps?.offered ? world.maps : null,
    moveMaps = !!maps && maps.ticked !== false && choices.moveMaps !== false,
    shown = world.shown ?? [],
    hidePages = shown.length > 0 && choices.hidePages === true;
  const then = [{ effect: "afterActionPage", args: { journalId } }];
  // The folder the dialog showed goes with it: the effect moves nothing if the mission's maps folder changed since.
  if (moveMaps)
    then.push({ effect: "fileMaps", args: maps.folderId ? { journalId, folderId: maps.folderId } : { journalId } });
  if (hidePages) then.push({ effect: "hideShownPages", args: { journalId, pageIds: shown.map(page => page.id) } });
  const name = record.name ?? "",
    lines = [
      name,
      [...(record.team ?? [])],
      open.map(step => step.text),
      maps?.lines ?? [],
      maps?.reason ?? "",
      shown.map(page => page.name)
    ];
  return {
    name,
    intro: loc`Filing keeps the record, shown on its Mission summary, and adds an empty After-action notes page for your own account.`,
    open,
    maps: maps
      ? { ticked: moveMaps, locked: maps.ticked === false, reason: maps.reason ?? "", lines: maps.lines ?? [] }
      : null,
    hide: shown.length
      ? { ticked: hidePages, label: loc`Hide its shown pages from players (${list(shown.map(page => page.name))})` }
      : null,
    ok: world.next?.name ? loc`File and start ${world.next.name}` : loc`File mission`,
    // Filing refreshes the settlement figures too: a Threat Level edited since End is what a late settlement reads.
    record: withFigures(record, { ...stateFields("filed"), names: storedNames(record, world.names) }),
    then,
    lines,
    digest: digestOf(lines)
  };
}

/** Undo file: Ended again, while the setting still holds the mission. Nothing File made or moved is taken back. */
export function undoFilePlan(record) {
  if (!record || missionState(record) !== "filed") return { refuse: loc`That mission is not filed.` };
  return { record: withFigures(record, { ...stateFields("ended") }) };
}

const fileWorld = (current, args) => ({
  journalId: current.journalId,
  stray: !current.inPlay,
  team: args.team ?? [],
  names: args.names ?? [],
  shown: args.shown ?? [],
  maps: args.maps ?? null,
  next: args.next ?? null
});
function planOrRefuse(plan) {
  if (plan.refuse) throw new Refusal(plan.refuse);
  return plan;
}

/**
 * The operations. `file` takes `{ journalId?, team, names, shown, maps, next, choices, digest? }`. The digest goes
 * in the args, not `missionOp`'s options, because it is optional here (an op with a `digest` hook must have one):
 * with it the lead refuses when the dialog's lines changed, and without it (the "says it is in play but is not"
 * notice's [File it]) it files as the record stands. `undoFile` takes nothing.
 */
export const FILE_OPS = Object.freeze({
  file: {
    writes: ["mission", "journal"],
    apply(current, args = {}) {
      if (!current.record) throw new Refusal(loc`That mission no longer exists.`);
      const plan = planOrRefuse(filePlan(current.record, fileWorld(current, args), args.choices));
      if (args.digest != null && args.digest !== plan.digest)
        throw new Refusal(loc`The mission changed while File mission was open. Look at the list again, then confirm.`);
      return { record: plan.record, pending: { then: plan.then } };
    }
  },
  undoFile: {
    writes: ["mission"],
    apply(current) {
      // Only while the setting still holds it: after the next Start the filed mission stays filed (4.2).
      if (!current.inPlay) throw new Refusal(loc`Only the mission last filed, before the next Start, can be put back.`);
      return { record: planOrRefuse(undoFilePlan(current.record)).record };
    }
  }
});
