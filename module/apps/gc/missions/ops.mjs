/**
 * The one write path for missions, bound to Foundry (docs/design/gc-console.md 11.2, 4.2, 4.1 "Mirror").
 *
 * Every mission write (a mission journal's record, and the `mission`, `sceneState`, `campaign` and `seasons`
 * settings) is a named operation run on the lead GC (`game.users.activeGM`):
 *
 *   import { registerMissionOp, missionOp } from ".../missions/ops.mjs";
 *   registerMissionOp("addObjective", { writes: ["mission", "journal"], apply: (current, args) => changes });
 *   const result = await missionOp("addObjective", { journalId, title });      // { ok, status, message?, result? }
 *
 * The shapes of an operation, of `current`, of `changes`, of a transition's `pending.then` and steps, and of a
 * result are in `ops-core.mjs`'s header; that file is the engine, tested in Node. This file supplies the world:
 * settings, journals, queries between GCs, timers and notices.
 *
 * Also here: the operations `rename`, `mirror` and `makePlanned`; the dialogs that ask a GC (a step that keeps
 * failing, a lead that does not answer, a stray mission) are in `ops-dialogs.mjs` and are plugged in with
 * `setMissionOpPresenter`; Foundry's own Rename of a mission journal runs `rename` on the
 * lead; `reconcileMissions()` on "spycraft2.ready" and whenever a user connects or leaves.
 */
import { loc } from "../../../i18n.mjs";
import { esc } from "../../../html.mjs";
import { Refusal } from "../../../error-notices.mjs";
import { replacementEntry } from "../../../rules/record-patch.mjs";
import { worldMigrating } from "../../../migrations/state.mjs";
import {
  checkedMissionRecord,
  completeMissionRecord,
  defaultMissionRecord,
  missionState,
  stateFields
} from "./record.mjs";
import {
  MISSION_FLAG,
  MISSIONS_ROOT_FLAG,
  isWorldMissionJournal,
  missionJournals,
  missionsRootFolder
} from "./access.mjs";
import {
  OP_QUERY,
  OP_RESULT_QUERY,
  createMissionOps,
  digestOf,
  registerMissionEffect,
  registerMissionOp,
  same
} from "./ops-core.mjs";

export { digestOf, registerMissionEffect, registerMissionOp, OP_QUERY, OP_RESULT_QUERY };

const SYSTEM = "spycraft2";
const FLAG_PATH = `flags.${SYSTEM}.${MISSION_FLAG}`;
const clone = value => (value === undefined ? undefined : foundry.utils.deepClone(value));
/**
 * Foundry answers a write that a module's hook prevented with nothing instead of an error. Here that is a failed
 * write: the step it belongs to stops and can be tried again, and no later step trusts it.
 */
function made(written) {
  if (!written) throw new RangeError(loc`A module on this world stopped a mission change from being saved.`);
  return written;
}
const journalView = (journal, deleted = false) => ({
  id: journal.id,
  deleted,
  name: journal.name,
  folderId: journal.folder?.id ?? null,
  createdTime: journal._stats?.createdTime ?? null,
  record: clone(journal.flags?.[SYSTEM]?.[MISSION_FLAG]) ?? null
});

/** The Missions journal folder, made on first use (4.1). */
async function missionsFolderId(guard) {
  const found = missionsRootFolder();
  if (found) return found.id;
  guard?.();
  const folder = await foundry.documents.Folder.implementation.create({
    name: loc`Missions`,
    type: "JournalEntry",
    flags: { [SYSTEM]: { [MISSIONS_ROOT_FLAG]: true } }
  });
  return made(folder).id;
}

/**
 * Who asks the GC: `{ failed(data), stray(ids), silentLead(name, args, opts, result) }`, set by `ops-dialogs.mjs`.
 * Without one (a Node test, a build without the dialogs) the notices below stand in.
 */
let presenter = {};
export function setMissionOpPresenter(next) {
  presenter = next ?? {};
}

function notify(kind, data) {
  const name = id => game.journal?.get(id)?.name ?? loc`The mission`;
  if (kind === "failed" && presenter.failed) presenter.failed(data);
  else if (kind === "failed")
    ui.notifications?.error(
      loc`${name(data.journalId)}: a step could not be finished (${data.message}). Open the GC Console to try again or skip it.`,
      { permanent: true }
    );
  else if (kind === "abandoned") ui.notifications?.warn(data.message);
  else if (kind === "missingJournal")
    ui.notifications?.warn(
      loc`A mission journal was deleted while a change to it was being made. That change was left out.`
    );
  else if (kind === "remadeJournal")
    // Every GC is told, in chat so it stays: the one who deleted it may not be the lead whose console made it again.
    Promise.resolve(
      foundry.documents?.ChatMessage?.implementation?.create({
        speaker: { alias: loc`Game Control` },
        content: `<div class="spycraft2 chat-note"><p>${esc(
          data.state === "filed"
            ? loc`${data.name}'s journal was made again: the mission still holds its Undo file. Its notes pages are gone. Delete the mission after the next Start.`
            : loc`${data.name}'s journal was made again: the mission is in play. Its notes pages are gone. To delete the mission, end and file it first.`
        )}</p></div>`,
        whisper: (game.users?.filter?.(user => user.isGM) ?? []).map(user => user.id)
      })
    ).catch(error => console.error(loc`Field Agent's Handbook | Mission write path`, error));
  else if (kind === "journalTaken")
    ui.notifications?.warn(
      loc`${name(data.journalId)} was made a mission by something else meanwhile. It was left as it is.`
    );
  else if (kind === "missingDocument")
    ui.notifications?.warn(
      loc`A character or item was deleted while a mission change to it was being made. That change was left out.`
    );
  else if (kind === "appliedHere") {
    if (data.leadId)
      Promise.resolve(
        foundry.documents?.ChatMessage?.implementation?.create({
          content: loc`${esc(game.user.name)} applied a mission change on their own console because the lead GC's did not answer.`,
          whisper: [data.leadId]
        })
      ).catch(error => console.error(loc`Field Agent's Handbook | Mission write path`, error));
  } else if (kind === "reconciled" && presenter.stray) {
    if (data.stray?.length) presenter.stray(data.stray);
  } else if (kind === "reconciled") {
    for (const id of data.stray ?? [])
      ui.notifications?.warn(
        loc`${name(id)} says it is in play but is not. Open it in the GC Console to put it right.`
      );
  } else if (kind === "error") console.error(loc`Field Agent's Handbook | Mission write path`, data.error);
  Hooks.callAll(`spycraft2.missionOps.${kind}`, data);
}

/** This client's view of the world, as `createMissionOps` reads and writes it. */
const world = {
  get userId() {
    return game.user?.id ?? null;
  },
  isGM: () => game.user?.isGM === true,
  leadId: () => game.users?.activeGM?.id ?? null,
  userActive: id => game.users?.get(id)?.active === true,
  userIsGM: id => game.users?.get(id)?.isGM === true,
  serverTime: () => game.time.serverTime,
  // Also while the missions migration is unfinished: the world's data is older than migration 10, or a run failed
  // or stopped part way. Reconciliation would otherwise adopt the old `mission` setting into a second journal before
  // the migration hands it over. (10 is fixed: a later, unrelated schema step must not hold the missions back.)
  migrating() {
    const schema = this.getSetting("schemaVersion");
    return (
      worldMigrating() ||
      (typeof schema === "number" && schema < 10) ||
      ["running", "failed"].includes(this.getSetting("missionsMigration"))
    );
  },
  getSetting(key) {
    try {
      return clone(game.settings.get(SYSTEM, key));
    } catch {
      return undefined;
    }
  },
  async setSetting(key, value) {
    const before = this.getSetting(key);
    await game.settings.set(SYSTEM, key, value);
    // A change a module prevented leaves the old value and no error: that is a failed write (see `made`).
    if (!same(before, value) && same(this.getSetting(key), before)) made(null);
  },
  journal(id) {
    const journal = game.journal?.get(id);
    if (!journal || !isWorldMissionJournal(journal)) return null;
    return journalView(journal, !missionJournals().includes(journal));
  },
  /** A world journal that holds no mission record: what an operation's `give` may make a mission of. */
  plainJournal(id) {
    const journal = game.journal?.get(id);
    if (!journal || journal.pack || isWorldMissionJournal(journal)) return null;
    const { record: _record, deleted: _deleted, ...facts } = journalView(journal);
    return facts;
  },
  journals() {
    const kept = new Set(missionJournals());
    return missionJournals({ deleted: true }).map(journal => journalView(journal, !kept.has(journal)));
  },
  /** `record` replaces the flag whole (a merge would keep rows the setting no longer has), without a redraw. */
  async updateJournals(updates, { guard } = {}) {
    for (const { id, record, name, folderId } of updates) {
      const journal = game.journal?.get(id);
      if (!journal) continue;
      const change = {};
      // A record the journal already holds (a repair doing a write again) is left out: Foundry answers an update
      // that changes nothing with nothing, which `made` would read as a write a module stopped.
      if (record !== undefined && !same(record, journal.flags?.[SYSTEM]?.[MISSION_FLAG] ?? null))
        Object.assign(change, Object.fromEntries([replacementEntry(FLAG_PATH, record)]));
      if (name !== undefined && name !== journal.name) change.name = name;
      if (folderId !== undefined && folderId !== (journal.folder?.id ?? null)) change.folder = folderId;
      if (!Object.keys(change).length) continue;
      const quiet = !("name" in change) && !("folder" in change);
      guard?.();
      made(await journal.update(change, { ...(quiet ? { render: false } : {}), [SYSTEM]: { missionOp: true } }));
    }
  },
  async createJournal({ id, name, record }, { guard } = {}) {
    const folder = await missionsFolderId(guard);
    guard?.();
    const journal = await foundry.documents.JournalEntry.implementation.create(
      { _id: id, name, folder, flags: { [SYSTEM]: { [MISSION_FLAG]: record } } },
      { keepId: true, [SYSTEM]: { keepRecord: true, missionOp: true } }
    );
    // The Missions folder was being deleted with its contents as this journal was made (Delete All on the folder):
    // Foundry then keeps the journal and drops the folder. It is put into the folder made anew; where it sits
    // changes nothing else, so a move that fails is left.
    if (made(journal).folder == null && folder)
      try {
        await journal.update({ folder: await missionsFolderId(guard) }, { [SYSTEM]: { missionOp: true } });
      } catch (error) {
        console.warn(loc`Field Agent's Handbook | Mission write path`, error);
      }
    return journal.id;
  },
  defaultRecord: defaultMissionRecord,
  /** Completed to the current shape first, so a record an older build wrote is not judged for what it lacks. */
  check(record) {
    const checked = checkedMissionRecord(completeMissionRecord(record));
    if (checked.problems.length)
      console.warn(loc`Field Agent's Handbook | A mission record was repaired as it was written`, checked.problems);
    return checked.record;
  },
  async writeField({ uuid, path, value, expect, guard }) {
    const document = await fromUuid(uuid);
    // Gone, not merely different from what was expected: `null`, so the caller can say so.
    if (!document) return null;
    const now = foundry.utils.getProperty(document, path);
    if (expect !== undefined && !same(now ?? null, expect ?? null)) return false;
    if (same(now, value)) return true;
    guard?.();
    // An object replaces the old one whole: a merge would keep keys the new value no longer has.
    const whole = value !== null && typeof value === "object" && !Array.isArray(value);
    made(await document.update(whole ? Object.fromEntries([replacementEntry(path, value)]) : { [path]: value }));
    return true;
  },
  query: (userId, name, payload, options) => game.users.get(userId).query(name, payload, options),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: handle => clearTimeout(handle),
  sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  randomID: () => foundry.utils.randomID(),
  notify
};

const engine = createMissionOps(world);

/**
 * Run a named operation on the lead GC. `opts.digest`: the digest the dialog showed (dialog operations).
 * `opts.applyHere`: run on this GC's client after the lead did not answer. `opts.onStatus(ack)`: the lead queued it.
 * @returns {Promise<{ ok: boolean, status: string, message?: string, result?: any, rev?: number }>}
 */
export async function missionOp(name, args = {}, opts = {}) {
  const result = await engine.missionOp(name, args, opts);
  // The lead did not acknowledge within 5 s: this GC is asked whether to apply it here (`opts.ask: false` to
  // get the bare `noAnswer` instead).
  if (result?.status === "noAnswer" && !opts.applyHere && opts.ask !== false && presenter.silentLead)
    return presenter.silentLead(name, args, opts, result);
  return result;
}
/** Repair after a crash or a change of lead (4.2); acts on the lead GC only. `{ skip: "step" | "rest", failure: { run, step } }` answers the step that refusal named. */
export const reconcileMissions = (options = {}) => engine.reconcileMissions(options);
/** Mirror the mission in play to its journal now (the lead GC only). */
export const mirrorMission = () => engine.mirror();
/** `fn(report)` runs on the lead at the end of every reconciliation. Returns a function that removes it. */
export const onMissionsReconciled = fn => engine.onReconcile(fn);
/** What this client's queue is doing: `{ name, step, journalId }` or null. */
export const missionOpStatus = () => engine.status();
/** The stopped step a GC has to choose about, or null (shape in `ops-core.mjs`, `failure`). */
export const missionOpFailure = () => engine.failure();

registerMissionOp("rename", {
  writes: ["mission", "journal"],
  apply(current, { name }) {
    const next = String(name ?? "").trim();
    if (!current.record) throw new Refusal(loc`That mission's journal is gone.`);
    if (!next) throw new Refusal(loc`A mission needs a name.`);
    return { name: next };
  }
});
// A journal that says Active or Ended while another mission, or none, is in play (4.2): back to Planned.
registerMissionOp("makePlanned", {
  writes: ["journal"],
  apply(current) {
    if (!current.record) throw new Refusal(loc`That mission's journal is gone.`);
    if (current.inPlay) throw new Refusal(loc`${current.name} is the mission in play. End or file it instead.`);
    if (!["active", "ended"].includes(missionState(current.record)))
      throw new Refusal(loc`${current.name} is not marked as in play any more.`);
    return { record: stateFields("planned") };
  }
});
registerMissionOp("mirror", { writes: ["journal"], apply: () => ({ mirror: "now" }) });

/** Queries, hooks and the start-up repair. Called once in `init`. */
export function registerMissionOps() {
  // Foundry hands a query handler the sender as `{ user }`: core's own "dialog" entry in CONFIG.queries, and this
  // system's shipped handlers in gc-relay.mjs, gm-locks.mjs and transactions.mjs, read it the same way.
  CONFIG.queries[OP_QUERY] = (request, context) => engine.handleQuery(request, context);
  CONFIG.queries[OP_RESULT_QUERY] = (request, context) => engine.handleResult(request, context);
  const quietly = promise => Promise.resolve(promise).catch(error => notify("error", { error }));
  if (globalThis.game?.spycraft2ReadyFired) {
    quietly(engine.reconcileMissions());
  } else {
    Hooks.once("spycraft2.ready", () => {
      quietly(engine.reconcileMissions());
    });
  }
  // Only a GC coming or going can change the lead; a player's reload must not run a repair (and its notices) again.
  Hooks.on("userConnected", user => {
    quietly(engine.usersChanged({ gc: user?.isGM === true }));
  });
  const settingChanged = setting => {
    if (setting?.key === `${SYSTEM}.mission`) engine.settingChanged();
  };
  Hooks.on("createSetting", settingChanged);
  Hooks.on("updateSetting", settingChanged);
  // Foundry's own Delete of the journal the setting names (style guide 7.11: the directory deletes as it always
  // does): the lead makes it again. A delete nobody's console saw is put right by the next reconciliation.
  Hooks.on("deleteJournalEntry", journal => {
    if (journal?.pack || !journal?.id) return;
    quietly(engine.journalDeleted(journal.id));
  });
  // Foundry's own Rename: the record's copy of the name follows, by the `rename` operation on the lead.
  Hooks.on("updateJournalEntry", (journal, change, options) => {
    if (!("name" in (change ?? {})) || options?.[SYSTEM]?.missionOp) return;
    if (game.users?.activeGM?.id !== game.user?.id || !isWorldMissionJournal(journal)) return;
    quietly(engine.missionOp("rename", { journalId: journal.id, name: journal.name }));
  });
}
