/**
 * The mission write path without Foundry (plan 11.2, 4.2, 4.1 "Mirror"): the operation registry, the lead GC's queue,
 * `pending` with its lease, crash repair by rolling forward, and the mirror. `ops.mjs` binds it to the world; the
 * Node tests bind it to a stand-in.
 *
 * AN OPERATION is registered once, by the workstream that owns it:
 *
 *   registerMissionOp("addObjective", {
 *     writes: ["mission"],                  // documents it may write: mission | journal | sceneState | campaign | seasons
 *     apply: (current, args) => changes,    // pure; throw a Refusal (or return { refuse: text }) to refuse
 *     digest: (current, args) => string,    // dialog operations only: digestOf(the lines the dialog showed)
 *     changed: (current, args) => text,     // optional: names the line that changed, for the refusal
 *     steps: [{ id, done?, run, skip?, idempotent? }],   // transitions with more to do than `then` (Start)
 *     adopts: true                          // Start only: may put a journal's record into the setting
 *   });
 *
 * `current` is a plain snapshot the lead took just before: { journalId, inPlay, record, name, inPlayRecord,
 * setting: { missionId, rev, pending }, sceneState, campaign, seasons, journals: [{ id, name, folderId, record, deleted }],
 * serverTime, userId }. `record` is the target's: the setting's when `args.journalId` is absent or names the mission
 * in play, else that journal's.
 *
 * `changes` (every key optional):
 *   record     top-level patch of the target record (a key set to undefined is removed)
 *   name       the journal's new name, also copied to record.name
 *   journals   { [id]: { record?: patch, name?, folderId? } } for other missions (in play: routed to the setting);
 *              { record: wholeRecord, give: true } makes a mission of a world journal that holds no record yet
 *   sceneState, campaign, seasons   top-level patches of those settings (undefined removes a key)
 *   pending    makes it a transition: extra keys for `pending` ({ then: [...], choices, beforePeriod, … })
 *   mirror     "now" to mirror at once instead of 2 s later (Next story scene)
 *   result     returned to the caller
 *
 * A TRANSITION writes the setting first with `pending: { op, journalId, by, run, at, step, then, failed }`, runs its
 * steps, mirrors and clears `pending`. Without `steps` the one step is "do `then`". `then` is a list of writes that
 * are absolute or converge, so doing them twice is harmless:
 *   { setting: "sceneState", patch, remove?: [key] }    a top-level patch of sceneState, campaign or seasons; a
 *                                                       stored patch cannot hold undefined, so removals are named
 *   { field: { uuid, path, value, expect? } }           a document field; with `expect`, only while it still reads that
 *   { effect: "name", args }                            a converging effect registered with registerMissionEffect
 * An operation that changes more than one thing (the setting and a journal, two settings) is made a transition by
 * the engine: its other writes go first into `then` (as { journal: { id, record?, name?, folderId? } } and
 * { setting, patch } entries), so a crash between them is repaired. A steps operation must call `tools.doThen()`.
 *
 * A step is `{ id, run(state, tools), done?(state), skip?(state, tools), idempotent? }`. `done` lets a repair pass
 * over a step whose effect is already there (a usage period that moved). `skip` sets aside the part that keeps
 * failing (an agent whose actor cannot be written), after which the step runs again; `idempotent` marks the steps
 * "Skip the rest" still runs. `tools`: read(), writeRecord(patch),
 * adopt(journalId, record, pendingPatch), patchPending(patch), doThen(), mirror(), abandon(message), world.
 * After each step the lead writes `pending.step` and renews the lease in one setting write.
 *
 * RESULTS are plain: { ok: true, status: "done", result, rev } or { ok: false, status, message }, where status is
 * refused | changed (a shown line changed; `digest` holds the fresh one) | busy | moved | noAnswer | leadLeft |
 * pending (Apply here while a transition is unfinished) | failed (a step failed twice) | lost (the lead no longer
 * knows the operation: check before sending it again) | takenOver (begun here, finished by another lead after a
 * stale lease; never sent again).
 * A `{ journal }` write whose journal was deleted meanwhile is passed over with a `missingJournal` notice, and when
 * it carried a record, an `{ emptySetting }` after it is not run: the setting keeps what may be the only copy.
 * A done result may carry `repaired: true` with `result: null`: a write failed outside a step and the operation was
 * finished by the repair, so what `apply` returned as `result` is not passed on. A `noAnswer` carries `uncertain`:
 * false when a lead that has not reloaded since said it never received the request (and will drop it should it
 * arrive), true otherwise. A `failed` with `step: null` is an operation begun by a build whose steps for it differ from this one's.
 *
 * `rev` rises with every write that changes the record; a write of `pending` alone leaves it, so a mirror made at
 * the end of a transition is not behind the moment `pending` clears.
 */
import { loc } from "../../../i18n.mjs";
import { Refusal } from "../../../error-notices.mjs";

export const OP_QUERY = "spycraft2.missionOp";
export const OP_RESULT_QUERY = "spycraft2.missionOpResult";
/** A lease is stale 10 s after its last renewal, or when it was written before this launch of the world. */
export const LEASE_MS = 10000;
export const LEASE_AHEAD_MS = 1000;
/** The lead renews its lease this often while a step runs, and after every step. */
export const LEASE_RENEW_MS = 3000;
export const ACK_TIMEOUT_MS = 5000;
export const MIRROR_DELAY_MS = 2000;
/** A sender that has its acknowledgement but no result asks the lead for it this often. */
export const RESULT_POLL_MS = 5000;
/** After this many polls in a row without any answer the sender stops waiting (status `lost`). */
export const RESULT_POLL_TRIES = 6;
const KEPT_RESULTS = 50;
/** How long an operation waits for another lead's unfinished transition before it answers "busy". */
export const PENDING_WAIT_MS = 60000;
/** A journal deleted again this soon after it was made again is left to the next reconciliation. */
const REMAKE_PAUSE_MS = 10_000;
export const ENVELOPE_KEYS = Object.freeze(["missionId", "rev", "pending"]);
export const OP_WRITES = Object.freeze(["mission", "journal", "sceneState", "campaign", "seasons"]);
const PATCHED_SETTINGS = ["sceneState", "campaign", "seasons"];
/** Keys a record may carry without anybody having prepared a mission in it. */
const HOUSEKEEPING_KEYS = ["recordId", "version", "schema", "mirrorOf", "damaged"];

const registry = new Map();
const effectRegistry = new Map();

/** Register a named operation (see the header). The name is taken once. */
export function registerMissionOp(name, def, { into = registry } = {}) {
  if (typeof name !== "string" || !name) throw new TypeError("A mission operation needs a name.");
  if (into.has(name)) throw new TypeError(`Mission operation "${name}" is already registered.`);
  if (typeof def?.apply !== "function") throw new TypeError(`Mission operation "${name}" needs an apply function.`);
  const writes = def.writes ?? [];
  if (!Array.isArray(writes) || !writes.length || writes.some(key => !OP_WRITES.includes(key)))
    throw new TypeError(`Mission operation "${name}" must list what it writes: ${OP_WRITES.join(", ")}.`);
  into.set(name, Object.freeze({ ...def, writes: Object.freeze([...writes]) }));
  return name;
}
/** Register a converging effect a transition's `then` may name: `fn(args, tools)`, safe to run twice. */
export function registerMissionEffect(name, fn, { into = effectRegistry } = {}) {
  if (typeof name !== "string" || !name || typeof fn !== "function")
    throw new TypeError("A mission effect needs a name and a function.");
  if (into.has(name)) throw new TypeError(`Mission effect "${name}" is already registered.`);
  into.set(name, fn);
  return name;
}
export const missionOpNames = () => [...registry.keys()];

/** Whether a lease has run out (plan 4.2): written before this launch, or not renewed for 10 s. No wall clock. */
export function leaseStale(pending, serverTime) {
  const at = pending?.at;
  if (typeof at !== "number" || !Number.isFinite(at)) return true;
  return at > serverTime + LEASE_AHEAD_MS || serverTime - at > LEASE_MS;
}

/** The `mission` setting's value as its record and its envelope. */
export function splitMissionSetting(stored) {
  const { missionId = null, rev = 0, pending = null, ...record } = stored ?? {};
  return { record, missionId: missionId ?? null, rev: Number.isSafeInteger(rev) ? rev : 0, pending: pending ?? null };
}

const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .filter(key => value[key] !== undefined)
      .sort()
      .map(key => `${JSON.stringify(key)}:${stable(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
};
/** A short digest of the lines a dialog showed: the same lines give the same digest on every client. */
export function digestOf(lines) {
  const text = stable(lines);
  let a = 0x811c9dc5,
    b = 0x1000193;
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b + text.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return `${text.length.toString(36)}-${a.toString(36)}-${b.toString(36)}`;
}
/** Structural equality, whatever the order of keys. */
export const same = (a, b) => stable(a) === stable(b);

/**
 * Paths of object keys that contain a dot. A document update expands such keys into nested objects, so a journal's
 * copy would stop matching the setting's (round 17, FX17-01): the write path refuses them.
 */
export function dottedKeys(value, at = "") {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap((entry, index) => dottedKeys(entry, `${at}[${index}]`));
  return Object.entries(value).flatMap(([key, entry]) => [
    ...(key.includes(".") ? [`${at}${at ? " > " : ""}${key}`] : []),
    ...dottedKeys(entry, `${at}${at ? " > " : ""}${key}`)
  ]);
}

/**
 * The scene state in force: the stored one when it belongs to the scene usage period running, else a fresh one for
 * it (as `getSceneState` in state.mjs reads it). A dialog's digest and the lead's operation must read the same.
 */
export function currentSceneState(stored, usagePeriods) {
  const scene = String(usagePeriods?.scene ?? "initial");
  return stored && typeof stored === "object" && stored.scene === scene ? { ...stored } : { scene };
}

/** A top-level patch: keys replace, a key set to undefined is removed. */
export function patched(base, patch) {
  const next = { ...(base ?? {}) };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next;
}

/**
 * A settings patch as `pending.then` keeps it. A stored setting is JSON, which drops a key set to undefined, so
 * the keys to remove are listed by name.
 */
const storedPatch = (setting, patch) => {
  const entries = Object.entries(patch ?? {});
  const remove = entries.filter(([, value]) => value === undefined).map(([key]) => key);
  const kept = Object.fromEntries(entries.filter(([, value]) => value !== undefined));
  return { setting, patch: kept, ...(remove.length ? { remove } : {}) };
};
const refusal = (status, message, extra = {}) => ({ ok: false, status, message, ...extra });
const messageOf = error => String(error?.message ?? error ?? "");
const isRefusal = error => error instanceof Refusal || error?.name === "Refusal";

/**
 * The write path over one client's view of the world. `world` supplies (ops.mjs has the real one):
 *   userId, isGM(), leadId(), userActive(id), userIsGM(id), serverTime(), migrating()
 *   getSetting(key), setSetting(key, value)                 plain values; "mission" includes the envelope
 *   journal(id), journals()                                 { id, name, folderId, record, deleted } or null
 *   updateJournals([{ id, record?, name?, folderId? }], { guard? })
 *                                                            `record` replaces the flag whole, without a redraw;
 *                                                            `guard()` is called before each journal's write
 *   createJournal({ id, name, record }, { guard? })                 a mission journal under that id, keeping its record
 *   defaultRecord(), check(record)                          model defaults; the record to write (marked damaged if bad)
 *   writeField({ uuid, path, value, expect, guard? })        a document field, compare-and-set when `expect` is given;
 *                                                            `guard()` is called last thing before the write and
 *                                                            throws when the operation is no longer this console's
 *   query(userId, name, payload, { timeout })               User#query
 *   setTimer(fn, ms), clearTimer(handle), sleep(ms), randomID()
 *   notify(kind, data)                                      "failed" | "abandoned" | "appliedHere" | "reconciled" | "journalTaken"
 */
export function createMissionOps(world, { ops = registry, effects = effectRegistry } = {}) {
  let tail = Promise.resolve();
  let running = null;
  let leaseTimer = null;
  let mirrorTimer = null;
  let settingTail = Promise.resolve();
  let myRun = null;
  const waiting = new Map();
  /** The run of the transition the operation now in `run` began itself, if it has begun one. */
  let begunRun = null;
  /** This console's engine, told apart from the one before a reload. */
  const boot = world.randomID();
  const boots = new Map();
  const accepted = new Set();
  const unwanted = new Set();
  let forgot = false;
  const finished = new Map();
  const reconcileListeners = new Set();

  const enqueue = work => {
    const done = tail.then(work);
    tail = done.catch(() => {});
    return done;
  };
  const isLead = () => world.isGM() && world.leadId() === world.userId;
  const readSetting = () => splitMissionSetting(world.getSetting("mission"));
  const writeSetting = ({ record, missionId, rev, pending }) =>
    world.setSetting("mission", { ...record, missionId, rev, pending });

  /** A record about to be written: no dotted keys, and as the model's check returns it (damaged when it fails). */
  function checked(record) {
    const dotted = dottedKeys(record);
    if (dotted.length) throw new TypeError(`A mission record key may not contain a dot: ${dotted[0]}.`);
    return world.check(record);
  }

  /** True, and said once per revision, when the setting's record has a key no journal can hold. */
  function dotted(setting) {
    const keys = dottedKeys(setting.record);
    if (keys.length && dottedSaid !== setting.rev)
      world.notify("error", {
        error: new TypeError(`A mission record key may not contain a dot: ${keys[0]}. It is not mirrored.`)
      });
    if (keys.length) dottedSaid = setting.rev;
    return keys.length > 0;
  }

  function snapshot(args = {}) {
    const setting = readSetting();
    const journalId = args?.journalId ?? setting.missionId ?? null;
    // With no journal named and no mission in the setting there is no target: `record` is null.
    const inPlay = Boolean(journalId) && journalId === setting.missionId;
    const journal = journalId ? world.journal(journalId) : null;
    const record = inPlay ? setting.record : (journal?.record ?? null);
    return {
      journalId,
      inPlay,
      record,
      // A world journal named by `args.journalId` that holds no mission record (yet): what `give` would write to.
      target: journalId && !journal ? (world.plainJournal?.(journalId) ?? null) : null,
      name: journal?.name ?? record?.name ?? "",
      inPlayRecord: setting.record,
      setting: { missionId: setting.missionId, rev: setting.rev, pending: setting.pending },
      sceneState: currentSceneState(world.getSetting("sceneState"), world.getSetting("usagePeriods")),
      campaign: world.getSetting("campaign") ?? {},
      seasons: world.getSetting("seasons") ?? {},
      journals: world.journals(),
      serverTime: world.serverTime(),
      userId: world.userId
    };
  }

  // ---------------------------------------------------------------------------------------------------- mirror

  let mirrorFailures = 0;
  let dottedSaid = null;
  function cancelMirror() {
    if (mirrorTimer !== null) world.clearTimer(mirrorTimer);
    mirrorTimer = null;
  }
  /** Copy the setting's record to its journal with `mirrorOf: rev`; never the name. False when there is nothing to do. */
  async function mirrorNow() {
    cancelMirror();
    const setting = readSetting();
    if (!setting.missionId) return false;
    const journal = world.journal(setting.missionId);
    if (!journal) return false;
    // A key with a dot (a macro or an older build wrote it) would be taken apart by the journal update and leave
    // the journal unlike the setting: such a record is not mirrored, and the GC's console says why.
    if (dotted(setting)) return false;
    const record = { ...setting.record, mirrorOf: setting.rev };
    const behind = !same(journal.record, record);
    if (behind) await world.updateJournals([{ id: journal.id, record }]);
    mirrorFailures = 0;
    return behind;
  }
  /** Mirror 2 s from now (the lead only); writes in between share the one mirror. */
  /**
   * Mirror at once. The setting already holds the record, so a journal that will not take it (a module stopped the
   * update) fails nothing and keeps no operation open: it is said once and tried again shortly.
   */
  async function mirrorOrLater() {
    try {
      return await mirrorNow();
    } catch (error) {
      if (error?.lost) throw error;
      world.notify("error", { error });
      mirrorSoon();
      return false;
    }
  }
  function mirrorSoon() {
    if (mirrorTimer !== null || !isLead()) return;
    // After a failed mirror the wait doubles each time, up to about a minute, until one goes through.
    const wait = MIRROR_DELAY_MS * 2 ** Math.min(mirrorFailures, 5);
    mirrorTimer = world.setTimer(() => {
      mirrorTimer = null;
      enqueue(async () => {
        if (isLead() && !readSetting().pending) await mirrorNow();
        mirrorFailures = 0;
      }).catch(error => {
        world.notify("error", { error });
        mirrorFailures += 1;
        mirrorSoon();
      });
    }, wait);
  }

  // ------------------------------------------------------------------------------------------- pending and steps

  function clearLeaseTimer() {
    if (leaseTimer !== null) world.clearTimer(leaseTimer);
    leaseTimer = null;
  }
  /** One read-and-write of the mission setting at a time on this client (a step and the lease renewal overlap). */
  const locked = work => {
    const done = settingTail.then(work);
    settingTail = done.catch(() => {});
    return done;
  };
  /** A setting write from outside a step: it takes its turn behind any lease renewal still on its way. */
  const lockedWrite = value => locked(() => writeSetting(value));
  /**
   * The pending operation, if this execution still owns it. Another lead that found the lease stale takes the
   * operation over under a new `run`; the execution it replaced must then stop writing.
   */
  function owned(setting) {
    if (setting.pending?.run !== myRun || !myRun)
      throw Object.assign(new RangeError("Another GC's console took this mission step over."), { lost: true });
    return setting.pending;
  }
  /** The keys the fencing rests on: a step's patch cannot replace them. */
  const engineKeys = ({ op, journalId, by, run }) => ({ op, journalId, by, run, at: world.serverTime() });
  const patchPending = patch =>
    locked(async () => {
      const setting = readSetting();
      const pending = owned(setting);
      await writeSetting({ ...setting, pending: { ...pending, ...patch, ...engineKeys(pending) } });
    });
  /** Take an unfinished operation over (repair): a new `run`, so its earlier execution is fenced off. */
  const takePending = patch =>
    locked(async () => {
      const setting = readSetting();
      if (!setting.pending) return;
      myRun = world.randomID();
      const pending = { ...setting.pending, ...patch, by: world.userId, run: myRun, at: world.serverTime() };
      await writeSetting({ ...setting, pending });
    });
  const clearPending = () =>
    locked(async () => {
      clearLeaseTimer();
      const setting = readSetting();
      // Also when `pending` is already gone: another lead finished it, and this execution must hear so.
      owned(setting);
      await writeSetting({ ...setting, pending: null });
    });
  const writeInPlayRecord = patch =>
    locked(async () => {
      const setting = readSetting();
      // Only a step writes here, so there is always a pending operation, and it must still be this execution's.
      const pending = { ...owned(setting), at: world.serverTime() };
      const record = checked(patched(setting.record, patch));
      if (same(record, setting.record)) return setting.rev;
      await writeSetting({ ...setting, record, rev: setting.rev + 1, pending });
      return setting.rev + 1;
    });
  /** Renew the lease while a step runs, so a long step is not taken for an abandoned one. */
  function keepLease() {
    let timer = null;
    let stopped = false;
    // This execution's run, not whichever one this console holds when a late beat gets its turn.
    const run = myRun;
    const beat = () => {
      timer = world.setTimer(() => {
        locked(async () => {
          const setting = readSetting();
          if (!stopped && setting.pending?.run === run)
            await writeSetting({ ...setting, pending: { ...setting.pending, at: world.serverTime() } });
        }).catch(() => {});
        beat();
      }, LEASE_RENEW_MS);
    };
    beat();
    return () => {
      stopped = true;
      world.clearTimer(timer);
    };
  }
  async function patchSetting(key, patch, remove = []) {
    if (!PATCHED_SETTINGS.includes(key)) throw new TypeError(`A mission operation may not write the "${key}" setting.`);
    const before = world.getSetting(key) ?? {};
    // A scene state left from an earlier scene is not patched into this one: the patch starts the scene in force.
    const base = key === "sceneState" ? currentSceneState(before, world.getSetting("usagePeriods")) : before;
    const next = patched(patched(base, patch), Object.fromEntries(remove.map(gone => [gone, undefined])));
    if (!same(before, next)) await world.setSetting(key, next);
  }

  function toolsFor(def) {
    // A step's own writes are fenced like the engine's: checked last thing before each one.
    // Accepted limit (build contract decision 10): Foundry has no server-side compare-and-set, so a write already
    // sent when another lead takes the operation over still lands. The gap is this one call wide; the setting stays
    // the authority, and the next reconciliation mirrors it over whatever a late journal write left.
    const mine = () => owned(readSetting());
    const guarded = Object.assign(Object.create(world), {
      writeField: entry => world.writeField({ ...entry, guard: mine }),
      updateJournals: updates => world.updateJournals(updates, { guard: mine }),
      createJournal: entry => world.createJournal(entry, { guard: mine }),
      setSetting: (key, value) => mine() && world.setSetting(key, value)
    });
    const tools = {
      world: guarded,
      read: () => snapshot({ journalId: readSetting().pending?.journalId }),
      writeRecord: writeInPlayRecord,
      patchPending,
      mirror() {
        owned(readSetting());
        return mirrorNow();
      },
      /** Start only: the journal's record becomes the setting's, in the write that also sets `pending.then`. */
      async adopt(journalId, record, pendingPatch = {}) {
        if (!def?.adopts) throw new TypeError("Only Start writes a journal's record into the setting.");
        const { mirrorOf: _mirrorOf, ...own } = record ?? {};
        const next = checked(own);
        // The setting holds the only up-to-date copy of the mission it is about to give up: mirror it first.
        const before = readSetting();
        // True while the journal of the mission the setting gives up holds that mission's record.
        let held = () => true;
        const unless = () => {
          if (!held())
            throw new RangeError(
              loc`The mission in play could not be saved to its journal, so it was not replaced. Nothing is lost.`
            );
        };
        if (owned(before) && before.missionId && before.missionId !== journalId) {
          // Its journal is gone: the setting is then the last copy, so it gets a journal again before it leaves.
          if (!world.journal(before.missionId) && !dottedKeys(before.record).length)
            await world.createJournal(
              {
                id: before.missionId,
                name: before.record.name || loc`Mission`,
                record: { ...before.record, mirrorOf: before.rev }
              },
              { guard: mine }
            );
          else if (world.journal(before.missionId)) await mirrorNow();
          // Whatever the mirror did or declined to do: the setting is given up only once its journal holds it.
          held = () =>
            same(world.journal(before.missionId)?.record, { ...readSetting().record, mirrorOf: readSetting().rev });
        } else if (!before.missionId && hasContent(before.record)) {
          // A macro or an older build wrote a mission into the setting since the last reconciliation: it has no
          // journal yet. Its journal's id is stored first, so a repeat of this step makes no second one.
          let id = before.pending.keptAs;
          if (!id) {
            id = world.randomID();
            await patchPending({ keptAs: id });
          }
          // A journal found there from an earlier try is trusted only for the record it holds.
          const record = checked(before.record);
          if (!world.journal(id))
            await world.createJournal({ id, name: record.name || loc`Mission`, record }, { guard: mine });
          else await world.updateJournals([{ id, record }], { guard: mine });
          held = () => same(world.journal(id)?.record, record);
        }
        unless();
        await locked(async () => {
          const setting = readSetting();
          const pending = owned(setting);
          // Looked at again after the wait for this turn, last thing before the write that replaces the record.
          unless();
          const then = [...(pending.then ?? []), ...(pendingPatch.then ?? [])];
          await writeSetting({
            record: next,
            missionId: journalId,
            rev: setting.rev + 1,
            pending: { ...pending, ...pendingPatch, then, ...engineKeys(pending) }
          });
        });
      },
      async doThen() {
        // Journals that must hold a record before the setting gives it up.
        const holders = [];
        const said = new Set();
        const missing = journalId => {
          if (!said.has(journalId)) world.notify("missingJournal", { op: readSetting().pending?.op, journalId });
          said.add(journalId);
        };
        for (const entry of readSetting().pending?.then ?? []) {
          // Checked before every write: a console that woke after another lead finished must not write old values.
          owned(readSetting());
          if (entry?.setting) await patchSetting(entry.setting, entry.patch, entry.remove ?? []);
          else if (entry?.field) {
            const wrote = await world.writeField({ ...entry.field, guard: () => owned(readSetting()) });
            // The document is gone (a deleted agent): it cannot be written and never will be, so it is said aloud
            // and the rest goes on, as for a journal that is gone.
            if (wrote === null)
              world.notify("missingDocument", { op: readSetting().pending?.op, uuid: entry.field.uuid });
          } else if (entry?.journal) {
            // A journal deleted meanwhile cannot be written and never will be: said aloud, and the rest goes on.
            if (entry.journal.record) holders.push(entry.journal);
            // `give`: the journal holds no record before this write, and holds this one after an earlier try.
            const { give, ...write } = entry.journal;
            const there = world.journal(write.id);
            // A record that is there and is not the one being given was put there by something else since (a
            // module, a macro): it is not written over. Said aloud, and the rest goes on.
            if (give && there && !same(there.record, write.record))
              world.notify("journalTaken", { op: readSetting().pending?.op, journalId: write.id });
            else if (there || (give && world.plainJournal?.(write.id)))
              await world.updateJournals([write], { guard: mine });
            else missing(write.id);
          } else if (entry?.create) {
            holders.push(entry.create);
            // One left by an earlier try is brought to the record it was made for.
            if (!world.journal(entry.create.id)) await world.createJournal(entry.create, { guard: mine });
            else await world.updateJournals([{ id: entry.create.id, record: entry.create.record }], { guard: mine });
          } else if (entry?.emptySetting) {
            // Looked at again here, not only when written: a journal deleted since would leave the setting as the
            // last copy of the record, so it stays there.
            const held = () => {
              const gone = holders.filter(({ id }) => !world.journal(id));
              gone.forEach(({ id }) => missing(id));
              if (gone.length) return false;
              // Changed since it was written (a module's hook, a macro): the step fails, and its retry writes the
              // record again before the setting lets go of it.
              if (holders.some(({ id, record }) => !same(world.journal(id).record, record)))
                throw new RangeError(loc`A mission journal no longer holds the record written to it. Try again.`);
              return true;
            };
            if (!held()) continue;
            await locked(async () => {
              const setting = readSetting();
              const record = world.defaultRecord() ?? {};
              // `held` again after the wait for this turn, last thing before the write that empties the setting.
              if (owned(setting) && held() && (setting.missionId || !same(setting.record, record)))
                await writeSetting({ ...setting, record, missionId: null, rev: setting.rev + 1 });
            });
          } else if (entry?.effect) {
            const effect = effects.get(entry.effect);
            if (!effect) throw new TypeError(`Mission effect "${entry.effect}" is not registered.`);
            await effect(entry.args ?? {}, tools);
          } else throw new TypeError("Unknown entry in a mission operation's remaining writes.");
        }
      },
      /** Give the transition up before it changed anything that needs finishing: clears `pending` and says why. */
      async abandon(message) {
        const pending = owned(readSetting());
        await clearPending();
        world.notify("abandoned", { op: pending?.op, journalId: pending?.journalId, message });
        throw Object.assign(new RangeError(message), { abandoned: true });
      }
    };
    return tools;
  }
  const DEFAULT_STEPS = Object.freeze([{ id: "then", idempotent: true, run: (state, tools) => tools.doThen() }]);
  const stepsOf = def => (def?.steps?.length ? def.steps : DEFAULT_STEPS);

  /**
   * Run the pending operation's steps from `pending.step`, then mirror and clear `pending`. `skip`: "step" sets the
   * failed part aside (the step's own `skip`, then the step again; a step without one is only run again, since
   * later steps may build on it); "rest" runs
   * only the idempotent steps left, and one of those that fails still stops here with `pending` kept.
   */
  /**
   * Begun by a build whose steps for this operation are not this one's: finishing here could drop or repeat some,
   * so it is kept, untouched, for a console that knows the operation as it was begun.
   */
  function unknownSteps(pending) {
    const mine = stepsOf(ops.get(pending.op)).map(step => step.id);
    if (!Array.isArray(pending.steps) || same(pending.steps, mine)) return null;
    const message = loc`This console does not know the mission step another console began. Reload it, then try again.`;
    world.notify("failed", { op: pending.op, journalId: pending.journalId, step: null, message });
    return refusal("failed", message, { step: null, run: pending.run ?? null });
  }
  async function finishPending({ skip = null } = {}) {
    const first = readSetting().pending;
    if (!first) return { ok: true, status: "done" };
    const def = ops.get(first.op);
    const steps = stepsOf(def);
    const tools = toolsFor(def);
    const unknown = unknownSteps(first);
    if (unknown) return unknown;
    if (running) running.journalId = first.journalId;
    // Kept with the operation (see `settlePending`), so a console that crashes before the part is set aside does
    // not run the step whole on its repair.
    let skipFailed = first.skipStep ?? null;
    const stopLease = keepLease();
    try {
      return await runSteps();
    } catch (error) {
      // Taken over by another lead after a stale lease: that console finishes it, this one stops here.
      if (error?.lost)
        // Not "moved": the operation was begun here and the other console finishes it, so it must not be sent again.
        return refusal("takenOver", loc`Another GC's console took this step over and finished it. Check the result.`, {
          leadId: world.leadId()
        });
      throw error;
    } finally {
      stopLease();
    }
    async function runSteps() {
      for (let index = Math.max(0, Number(first.step) || 0); index < steps.length; index += 1) {
        const step = steps[index];
        if (running) running.step = step.id;
        const failedBefore = readSetting().pending?.failed;
        try {
          if ((skip === "rest" || readSetting().pending?.skipRest) && !step.idempotent) {
            // Left undone by the GC's choice.
          } else {
            // A step with its own `skip` sets the failing part aside; with or without one the step then runs again.
            // No step is passed over whole: the steps after it may build on what it does.
            if (skipFailed === step.id) {
              // Cleared only once it worked: a retry after a failed write sets the part aside again.
              await step.skip?.(tools.read(), tools);
              await patchPending({ skipStep: null });
              skipFailed = null;
            }
            const done = await step.done?.(tools.read());
            // The check may have taken a while: the step is run only if the operation is still this console's.
            owned(readSetting());
            if (!done) await step.run(tools.read(), tools);
          }
        } catch (error) {
          if (error?.abandoned) return refusal("refused", messageOf(error));
          if (error?.lost) throw error;
          const tries = (failedBefore?.step === step.id ? failedBefore.tries : 0) + 1;
          await patchPending({ failed: { step: step.id, message: messageOf(error), tries } });
          if (tries < 2) {
            index -= 1;
            continue;
          }
          world.notify("failed", {
            op: first.op,
            journalId: first.journalId,
            step: step.id,
            message: messageOf(error)
          });
          return refusal("failed", messageOf(error), { step: step.id, run: readSetting().pending?.run ?? null });
        }
        await patchPending({ step: index + 1, failed: null });
      }
      owned(readSetting());
      await mirrorOrLater();
      await clearPending();
      return { ok: true, status: "done" };
    }
  }

  // ---------------------------------------------------------------------------------------------- reconciliation

  /** With `pending` set: finish it, or say who still holds it. Runs inside the queue. */
  async function settlePending({ skip = null, wait = false, failure = null } = {}) {
    const started = world.serverTime();
    for (;;) {
      const pending = readSetting().pending;
      if (!pending) return { ok: true, status: "done" };
      // A choice answers one failure: after another try, another lead or another operation it no longer applies.
      if (
        skip &&
        ((pending.run ?? null) !== (failure?.run ?? null) || (pending.failed?.step ?? null) !== (failure?.step ?? null))
      )
        return refusal("changed", loc`That step is no longer waiting for this choice. Look again, then choose.`, {
          run: pending.run ?? null,
          step: pending.failed?.step ?? null
        });
      const mine = pending.by === world.userId;
      // A step that failed its retry has stopped: nothing runs there, so the GC's choice need not wait on its lease.
      const stopped = pending.failed?.tries >= 2;
      const held = !mine && !stopped && world.userActive(pending.by) && !leaseStale(pending, world.serverTime());
      // A console that lost the lead while it waited leaves the repair to the new lead.
      if (!mine && !isLead()) return refusal("moved", loc`The lead GC changed. Try again.`, { leadId: world.leadId() });
      if (!held) {
        clearLeaseTimer();
        // Checked before the lease is taken: a console that cannot finish it leaves it as it found it.
        const unknown = unknownSteps(pending);
        if (unknown) return unknown;
        // Take the lease before the first repair write, so a second lead waking at the same moment waits.
        // Each repair, and each choice the GC makes, gives the step its one retry again.
        const failed = pending.failed ? { ...pending.failed, tries: 0 } : null;
        // "Skip the rest" is kept with the operation: a later repair, on any console, leaves the same steps out.
        const choice =
          skip === "rest" ? { skipRest: true } : skip === "step" ? { skipStep: pending.failed?.step ?? null } : {};
        await takePending({ failed: failed ?? null, ...choice });
        return finishPending({ skip });
      }
      const left = Math.max(0, pending.at + LEASE_MS + 100 - world.serverTime());
      if (!wait) {
        clearLeaseTimer();
        leaseTimer = world.setTimer(() => {
          leaseTimer = null;
          reconcileMissions().catch(error => world.notify("error", { error }));
        }, left);
        return refusal("busy", "", { op: pending.op, step: pending.step, by: pending.by });
      }
      if (world.serverTime() - started > PENDING_WAIT_MS)
        return refusal("busy", loc`Another GC's console is still finishing a mission step. Try again in a moment.`, {
          op: pending.op,
          by: pending.by
        });
      await world.sleep(Math.min(left || 100, 500));
    }
  }

  /** A record that holds more than the model's defaults (a mission somebody prepared or is playing). */
  const hasContent = record => {
    const defaults = world.defaultRecord() ?? {};
    return Object.entries(record ?? {}).some(
      ([key, value]) => !HOUSEKEEPING_KEYS.includes(key) && !same(value, defaults[key])
    );
  };
  const stateOf = record =>
    record?.state ??
    (record?.active ? "active" : record?.ended ? "ended" : record?.threatLevel != null ? "ended" : "planned");

  /**
   * The setting's journal is gone (plan 10): Foundry's own Delete, a script or a module removed it. The setting holds
   * the mission, so nothing is lost but the journal's own pages, and the journal is made again under the same id as
   * a new mirror: everything that finds a mission by its journal (the reports to settle, the Mission summary, maps)
   * goes on working. False when there is nothing to make, or a journal of that id exists that is not a mission's.
   */
  async function remakeJournal() {
    const setting = readSetting();
    const id = setting.missionId;
    if (!id || setting.pending || world.journal(id) || world.plainJournal?.(id) || dotted(setting)) return false;
    const name = setting.record.name || loc`Mission`;
    try {
      await world.createJournal({ id, name, record: { ...setting.record, mirrorOf: setting.rev } });
    } catch (error) {
      // The setting still holds the mission: the next reconciliation tries again.
      world.notify("error", { error });
      return false;
    }
    world.notify("remadeJournal", { journalId: id, name, state: stateOf(setting.record) });
    return true;
  }

  /** When each journal was last made again after a delete, so something that deletes it every time is not chased. */
  const remadeAt = new Map();
  /** A mission journal was deleted: when it is the setting's own, the lead makes it again. */
  function journalDeleted(id) {
    if (!isLead() || world.migrating() || readSetting().missionId !== id) return Promise.resolve(false);
    return enqueue(async () => {
      if (!isLead() || readSetting().missionId !== id) return false;
      const now = world.serverTime();
      if (now - (remadeAt.get(id) ?? -Infinity) < REMAKE_PAUSE_MS) return false;
      const remade = await remakeJournal();
      if (remade) remadeAt.set(id, now);
      return remade;
    });
  }

  async function reconcileBody(options = {}) {
    const report = {
      status: "done",
      repaired: null,
      mirrored: false,
      missingJournal: null,
      remade: null,
      adopted: null,
      stray: []
    };
    const before = readSetting().pending;
    if (before) {
      const settled = await settlePending(options);
      if (!settled.ok) return { ...report, ...settled };
      report.repaired = before.op;
    }
    // The repair can outlast this console's lead: what follows is then the new lead's to do.
    if (!isLead()) return { ...report, status: "notLead" };
    let setting = readSetting();
    if (setting.missionId && !world.journal(setting.missionId)) {
      report.missingJournal = setting.missionId;
      if (await remakeJournal()) report.remade = setting.missionId;
    } else if (!setting.missionId && hasContent(setting.record) && !dotted(setting)) {
      // An older build or a macro wrote the setting: give it a journal (plan 4.2).
      const state = stateOf(setting.record);
      const inPlay = state === "active" || state === "ended";
      const record = checked(inPlay ? setting.record : { ...setting.record, state: "planned" });
      // The journal's id is chosen and stored first, so a repair finds the journal it made instead of making another.
      const id = world.randomID();
      const create = {
        id,
        name: record.name || loc`Mission`,
        record: inPlay ? { ...record, mirrorOf: setting.rev } : record
      };
      await lockedWrite({
        ...setting,
        record: inPlay ? record : setting.record,
        missionId: inPlay ? id : null,
        pending: {
          op: "giveJournal",
          journalId: id,
          by: world.userId,
          run: (myRun = world.randomID()),
          at: world.serverTime(),
          step: 0,
          then: inPlay ? [{ create }] : [{ create }, { emptySetting: true }],
          failed: null
        }
      });
      const finished = await finishPending();
      if (!finished.ok) return { ...report, ...finished };
      report.adopted = id;
      setting = readSetting();
      if (!isLead()) return { ...report, status: "notLead" };
    }
    // Foundry's own Rename while a step was unfinished never became an operation: the journal's name is the newer.
    const named = setting.missionId ? world.journal(setting.missionId)?.name : null;
    if (named && named !== setting.record.name && !dotted(setting)) {
      await lockedWrite({ ...setting, record: checked({ ...setting.record, name: named }), rev: setting.rev + 1 });
      setting = readSetting();
    }
    for (const { id, deleted } of world.journals()) {
      // One journal at a time, read afresh and only while this console still leads.
      if (!isLead()) return { ...report, status: "notLead" };
      const journal = world.journal(id);
      if (!journal?.name || deleted || id === setting.missionId || journal.record?.name === journal.name) continue;
      if (dottedKeys(journal.record).length)
        world.notify("error", {
          error: new TypeError(`A mission record key may not contain a dot (${journal.name}). Its name is not updated.`)
        });
      else await world.updateJournals([{ id, record: { ...journal.record, name: journal.name } }]);
    }
    if (!isLead()) return { ...report, status: "notLead" };
    if (setting.missionId && (!report.missingJournal || report.remade)) report.mirrored = await mirrorOrLater();
    report.stray = world
      .journals()
      .filter(
        journal =>
          !journal.deleted && journal.id !== setting.missionId && ["active", "ended"].includes(stateOf(journal.record))
      )
      .map(journal => journal.id);
    return report;
  }

  /**
   * Put the world right after a crash or a change of lead (plan 4.2). Only the lead GC acts. `skip` answers a step
   * that keeps failing: "step" or "rest", with `failure: { run, step }` copied from the `failed` refusal it answers.
   * A choice made for another failure is refused with `changed`, which carries the current `{ run, step }`.
   */
  function reconcileMissions(options = {}) {
    if (!isLead() || world.migrating()) return Promise.resolve({ status: "notLead" });
    if (options.skip && !options.failure)
      throw new TypeError("A skip choice must name the failure it answers: { failure: { run, step } }.");
    return enqueue(async () => {
      if (!isLead()) return { status: "notLead" };
      running = { name: "reconcile", step: null, journalId: null };
      try {
        return await reconcileBody(options);
      } finally {
        running = null;
      }
    }).then(async report => {
      // Listeners run after the queue has moved on, so one that runs an operation of its own is not waiting on
      // the reconciliation that is waiting on it.
      if (report.status !== "done" || !("stray" in report)) return report;
      for (const listener of reconcileListeners) {
        // One listener's failure is said aloud and does not keep the others, or the notice below, from running.
        try {
          await listener(report);
        } catch (error) {
          world.notify("error", { error });
        }
      }
      world.notify("reconciled", report);
      return report;
    });
  }

  // -------------------------------------------------------------------------------------------------- operations

  async function commit(def, name, current, changes) {
    const setting = readSetting();
    const declared = Boolean(changes.pending || def.steps?.length);
    let inPlay = null;
    const updates = new Map();
    const touch = (id, change) => {
      // A `give` with nothing to give is a mistake in the operation: the whole of it is refused, not this part left out.
      if (change?.give && !change.record) throw new Refusal(loc`That journal is gone, or it already holds a mission.`);
      if (!change || (!change.record && change.name === undefined && change.folderId === undefined)) return;
      if (!id) throw new Refusal(loc`No mission is in play. Choose a mission first.`);
      if (change.give) {
        // A whole record for a world journal that holds none; a journal that has one meanwhile is not written over.
        if (!change.record || world.journal(id) || !world.plainJournal?.(id))
          throw new Refusal(loc`That journal is gone, or it already holds a mission.`);
        // A name given with it is the journal's new name and the record's copy of it; a folder moves the journal.
        const { mirrorOf: _mirrorOf, ...own } = {
          ...change.record,
          ...(change.name !== undefined ? { name: change.name } : {})
        };
        updates.set(id, {
          id,
          record: checked(own),
          give: true,
          ...(change.name !== undefined ? { name: change.name } : {}),
          ...(change.folderId !== undefined ? { folderId: change.folderId } : {})
        });
        return;
      }
      const toSetting = id === setting.missionId;
      if (change.record || change.name !== undefined) {
        const patch = { ...(change.record ?? {}), ...(change.name !== undefined ? { name: change.name } : {}) };
        if (toSetting) inPlay = patched(inPlay ?? setting.record, patch);
        else {
          const base = updates.get(id)?.record ?? world.journal(id)?.record;
          if (!base) throw new Refusal(loc`That mission's journal is gone.`);
          const { mirrorOf: _mirrorOf, ...own } = patched(base, patch);
          updates.set(id, { ...updates.get(id), id, record: checked(own) });
        }
      }
      if (change.name !== undefined) updates.set(id, { ...updates.get(id), id, name: change.name });
      if (change.folderId !== undefined && !world.journal(id)) throw new Refusal(loc`That mission's journal is gone.`);
      if (change.folderId !== undefined) updates.set(id, { ...updates.get(id), id, folderId: change.folderId });
    };
    touch(current.journalId, { record: changes.record, name: changes.name });
    for (const [id, change] of Object.entries(changes.journals ?? {})) touch(id, change);

    // Writes beyond the setting are stored in `pending.then` before any is made, whenever there is more than one
    // write to make, so a crash between them is repaired instead of leaving half an operation.
    const others = [
      ...[...updates.values()].map(journal => ({ journal })),
      ...PATCHED_SETTINGS.filter(key => changes[key]).map(key => storedPatch(key, changes[key]))
    ];
    const record = inPlay ? checked(inPlay) : setting.record;
    const recordChanged = !same(record, setting.record);
    const transition = declared || others.length + (recordChanged ? 1 : 0) > 1;
    let rev = setting.rev;
    if (recordChanged) rev += 1;
    if (transition) {
      const pending = {
        // The engine's own keys come last: an operation cannot replace the ones the fencing rests on.
        ...changes.pending,
        op: name,
        journalId: current.journalId,
        by: world.userId,
        run: (myRun = world.randomID()),
        at: world.serverTime(),
        step: 0,
        steps: stepsOf(def).map(step => step.id),
        failed: null,
        then: [...others, ...(changes.pending?.then ?? [])]
      };
      begunRun = pending.run;
      await lockedWrite({ ...setting, record, rev, pending });
    } else {
      if (recordChanged) await lockedWrite({ ...setting, record, rev, pending: null });
      for (const entry of others) {
        if (entry.journal) await world.updateJournals([(({ give: _give, ...write }) => write)(entry.journal)]);
        else await patchSetting(entry.setting, entry.patch, entry.remove);
      }
    }

    if (transition) {
      const finished = await finishPending();
      if (!finished.ok) return finished;
    } else if (changes.mirror === "now") {
      await mirrorOrLater();
    } else if (rev !== setting.rev) mirrorSoon();
    return { ok: true, status: "done", result: changes.result ?? null, rev: readSetting().rev };
  }

  async function run(name, args, opts) {
    const def = ops.get(name);
    if (!isLead() && !opts.applyHere)
      return refusal("moved", loc`The lead GC changed. Try again.`, { leadId: world.leadId() });
    if (readSetting().pending) {
      if (opts.applyHere && !isLead()) {
        // Any write here could need `pending` for itself and would replace the unfinished one: refuse them all.
        return refusal("pending", loc`A mission step is still being finished. Repair it first.`);
      } else {
        const settled = await settlePending({ wait: true });
        // The earlier operation went to another console; this one has not begun, so it is sent again, not left.
        if (settled.status === "takenOver")
          return refusal("moved", loc`The lead GC changed. Try again.`, { leadId: world.leadId() });
        if (!settled.ok) return settled;
        // The wait can outlast this console's lead: fresh work belongs in the new lead's queue.
        if (!isLead()) return refusal("moved", loc`The lead GC changed. Try again.`, { leadId: world.leadId() });
      }
    }
    const current = snapshot(args);
    if (def.digest) {
      if (opts.digest === undefined)
        throw new TypeError(`Mission operation "${name}" needs the digest its dialog showed.`);
      const fresh = def.digest(current, args);
      if (fresh !== opts.digest)
        return refusal(
          "changed",
          def.changed?.(current, args) ??
            loc`Something this dialog shows changed while it was open. Look again, then confirm.`,
          { digest: fresh }
        );
    }
    let result;
    try {
      const changes = def.apply(current, args) ?? {};
      if (changes.refuse) return refusal("refused", String(changes.refuse));
      result = await commit(def, name, current, changes);
    } catch (error) {
      // A refusal is thrown before the first write (by `apply`, or for a journal that is gone).
      if (isRefusal(error)) return refusal("refused", messageOf(error));
      throw error;
    }
    // Only a change that was made is told to the lead, not one refused or stopped.
    if (opts.applyHere && !isLead() && result.ok)
      world.notify("appliedHere", { name, journalId: current.journalId, leadId: world.leadId() });
    return result;
  }

  function runQueued(name, args, opts) {
    return enqueue(async () => {
      running = { name, step: null, journalId: args?.journalId ?? null };
      begunRun = null;
      try {
        return await run(name, args, opts);
      } catch (error) {
        // A write that threw mid-transition leaves `pending` with this operation's run on it: finish it now, and
        // answer with how that went, so the caller is not told "failed" about a change that was then made. An
        // older operation's `pending` is not this one's to answer for: this one never ran, and says so.
        const pending = readSetting().pending;
        if (!pending || !begunRun || pending.run !== begunRun || pending.run !== myRun) throw error;
        let settled;
        try {
          settled = await settlePending();
        } catch {
          throw error;
        }
        if (!settled.ok) return settled;
        if (opts?.applyHere && !isLead())
          world.notify("appliedHere", { name, journalId: pending.journalId ?? null, leadId: world.leadId() });
        return { ok: true, status: "done", result: null, repaired: true, rev: readSetting().rev };
      } finally {
        running = null;
      }
    });
  }

  async function send(leadId, name, args, opts, resent = false) {
    const id = world.randomID();
    const result = new Promise(resolve => waiting.set(id, { resolve, leadId }));
    const bootBefore = boots.get(leadId);
    let ack = null;
    try {
      ack = await world.query(leadId, OP_QUERY, { id, name, args, digest: opts.digest }, { timeout: ACK_TIMEOUT_MS });
    } catch {}
    if (ack?.boot) boots.set(leadId, ack.boot);
    const settleLocal = value => {
      waiting.delete(id);
      return value;
    };
    // Settled already (the result came first, or the lead left): that answer stands, whatever became of the ack.
    if (!waiting.has(id)) return again(await result);
    if (!ack?.status) {
      // No acknowledgement is not "not received": ask once. A lead that never saw the request drops it should it
      // still arrive; one that has it is waited for as usual.
      let asked = null;
      try {
        asked = await world.query(leadId, OP_QUERY, { id, poll: true }, { timeout: ACK_TIMEOUT_MS });
      } catch {}
      if (!waiting.has(id)) return again(await result);
      if (asked?.boot) boots.set(leadId, asked.boot);
      if (asked?.status === "result") return again(settleLocal(asked.result));
      // "Never seen" is certain only from a console known not to have reloaded since: a reload forgets what it ran.
      const certain =
        asked?.status === "unknown" && asked.sure === true && Boolean(bootBefore) && asked.boot === bootBefore;
      if (asked?.status !== "queued")
        return settleLocal(refusal("noAnswer", loc`The lead GC did not answer.`, { leadId, uncertain: !certain }));
      ack = asked;
    }
    if (ack.status === "moved") {
      waiting.delete(id);
      const lead = world.leadId();
      if (resent || !lead) return refusal("moved", loc`The lead GC changed. Try again.`, { leadId: lead });
      return lead === world.userId ? runQueued(name, args, opts) : send(lead, name, args, opts, true);
    }
    if (ack.status === "result") return again(settleLocal(ack.result));
    if (ack.status !== "queued" && ack.status !== "busy")
      return settleLocal(refusal(ack.status, ack.message ?? "", { leadId }));
    const { boot: _boot, ...shown } = ack;
    try {
      opts.onStatus?.(shown);
    } catch (error) {
      world.notify("error", { error });
    }
    // The lead sends the result; should that message be lost, asking for it every few seconds finds it.
    let answer;
    let silent = 0;
    for (;;) {
      let timer;
      const late = new Promise(resolve => (timer = world.setTimer(() => resolve(null), RESULT_POLL_MS)));
      answer = await Promise.race([result, late]);
      world.clearTimer(timer);
      if (answer) break;
      let asked = null;
      try {
        asked = await world.query(leadId, OP_QUERY, { id, poll: true }, { timeout: ACK_TIMEOUT_MS });
      } catch {}
      if (!waiting.has(id)) {
        answer = await result;
        break;
      }
      silent = asked?.status ? 0 : silent + 1;
      if (asked?.status === "result") answer = asked.result;
      else if (!world.userActive(leadId))
        answer = refusal("leadLeft", loc`The lead GC left before answering. Check whether the change was made.`, {
          leadId: world.leadId(),
          uncertain: true
        });
      else if (asked?.status === "unknown" || silent >= RESULT_POLL_TRIES)
        answer = refusal("lost", loc`The lead GC's console lost track of this change. Check whether it was made.`, {
          leadId
        });
      else if (asked?.status && asked.status !== "queued")
        answer = refusal(asked.status, asked.message ?? "", { leadId });
      if (answer) {
        waiting.delete(id);
        break;
      }
    }
    return again(answer);
    /** A lead that changed before the operation began gets it once more, by itself. */
    function again(given) {
      if (given?.status !== "moved" || resent) return given;
      const lead = world.leadId();
      if (lead === world.userId) return runQueued(name, args, opts);
      return lead ? send(lead, name, args, opts, true) : given;
    }
  }

  /**
   * Run a named operation on the lead GC and return its result. `opts.digest`: required by dialog operations.
   * `opts.applyHere`: run on this client although it is not the lead (after "noAnswer"). `opts.onStatus(ack)`:
   * called when the lead queued the operation ({ status: "queued" } or { status: "busy", op, step }).
   */
  async function missionOp(name, args = {}, opts = {}) {
    if (!ops.has(name)) throw new TypeError(`Unknown mission operation "${name}".`);
    if (!world.isGM()) return refusal("refused", loc`Only the GC can do this.`);
    // The same error on every console, before anything is sent.
    if (ops.get(name).digest && opts.digest === undefined)
      throw new TypeError(`Mission operation "${name}" needs the digest its dialog showed.`);
    const lead = world.leadId();
    if (lead === world.userId || opts.applyHere) return runQueued(name, args, opts);
    if (!lead) return refusal("noAnswer", loc`No lead GC is connected.`, { leadId: null });
    return send(lead, name, args, opts);
  }

  /** CONFIG.queries["spycraft2.missionOp"] on every GC client: acknowledge at once, send the result later. */
  function handleQuery(request, context) {
    return { ...answerQuery(request ?? {}, context ?? {}), boot };
  }
  function answerQuery(request = {}, { user } = {}) {
    if (!world.isGM() || !user?.id || !world.userIsGM(user.id))
      return { status: "refused", message: loc`Only the GC can do this.` };
    const { id, name, args, digest } = request;
    if (request.poll === true) {
      if (finished.has(id)) return { status: "result", result: finished.get(id) };
      if (accepted.has(id)) return { status: "queued" };
      // Never seen here: should the request still be on its way, it is no longer wanted.
      if (typeof id === "string") {
        unwanted.add(id);
        if (unwanted.size > KEPT_RESULTS) unwanted.delete(unwanted.values().next().value);
      }
      // `sure`: no result has been dropped from the list yet, so "unknown" does mean "never run here".
      return { status: "unknown", sure: !forgot };
    }
    if (unwanted.has(id)) return { status: "unknown", sure: !forgot };
    // The same request a second time is not run a second time.
    if (accepted.has(id)) return { status: "queued" };
    if (finished.has(id)) return { status: "result", result: finished.get(id) };
    if (!isLead()) return { status: "moved", leadId: world.leadId() };
    if (typeof id !== "string" || !ops.has(name))
      return { status: "refused", message: loc`Unknown mission operation.` };
    const pending = readSetting().pending;
    const ack = running
      ? {
          status: "busy",
          op: pending?.op ?? running.name,
          step: running.step,
          journalId: pending?.journalId ?? running.journalId
        }
      : { status: "queued" };
    accepted.add(id);
    runQueued(name, args ?? {}, digest === undefined ? {} : { digest })
      .catch(error => refusal("failed", messageOf(error)))
      .then(result => {
        // Kept for a while, so a sender whose result message was lost can ask for it.
        accepted.delete(id);
        finished.set(id, result);
        if (finished.size > KEPT_RESULTS) {
          finished.delete(finished.keys().next().value);
          forgot = true;
        }
        return world.query(user.id, OP_RESULT_QUERY, { id, result }, { timeout: ACK_TIMEOUT_MS });
      })
      .catch(() => {});
    return ack;
  }
  /** CONFIG.queries["spycraft2.missionOpResult"]: the lead's answer to an operation this client sent. */
  function handleResult(request, context) {
    const { id, result } = request ?? {};
    const user = context?.user;
    const entry = waiting.get(id);
    if (!entry || !user?.id || user.id !== entry.leadId || !world.userIsGM(user.id)) return false;
    waiting.delete(id);
    entry.resolve(result ?? refusal("failed", ""));
    return true;
  }
  /** A user connected or left: operations sent to a lead who is gone get "leadLeft"; a new lead reconciles. */
  function usersChanged({ gc = true } = {}) {
    for (const [id, entry] of waiting) {
      if (world.userActive(entry.leadId)) continue;
      waiting.delete(id);
      entry.resolve(
        refusal("leadLeft", loc`The lead GC left before answering. Check whether the change was made.`, {
          leadId: world.leadId(),
          uncertain: true
        })
      );
    }
    return gc ? reconcileMissions() : Promise.resolve({ status: "notLead" });
  }
  /** The `mission` setting changed on this client: the lead keeps the journal at most 2 s behind. */
  function settingChanged() {
    if (!isLead()) return;
    const setting = readSetting();
    // Finished elsewhere, or stopped there on a failed step to wait for the GC's choice: nothing is left for the
    // timer to look at, and a retry nobody asked for would change the failure the GC is choosing about.
    const waits = setting.pending && !(setting.pending.failed?.tries >= 2);
    // The transition this console was waiting out has finished elsewhere: the rest of the repair (missing journal,
    // strays, listeners) is done now, since no later event would start it.
    const waited = leaseTimer !== null && !setting.pending;
    if (!waits) clearLeaseTimer();
    if (waited) reconcileMissions().catch(error => world.notify("error", { error }));
    // Another console's unfinished step (a GC who chose Apply here, then froze): looked at again when its lease
    // would have run out, without waiting for the next operation or connection.
    if (waits && setting.pending.by !== world.userId && leaseTimer === null)
      leaseTimer = world.setTimer(() => {
        leaseTimer = null;
        reconcileMissions().catch(error => world.notify("error", { error }));
      }, LEASE_MS + 100);
    if (setting.pending || !setting.missionId) return;
    if (world.journal(setting.missionId)?.record?.mirrorOf !== setting.rev) mirrorSoon();
  }

  return {
    missionOp,
    reconcileMissions,
    handleQuery,
    handleResult,
    usersChanged,
    settingChanged,
    journalDeleted,
    /** Mirror now, on the lead (the `mirror` operation and tests). */
    mirror: () => enqueue(() => (isLead() && !readSetting().pending ? mirrorNow() : false)),
    /** What this client's queue is doing: { name, step, journalId } or null. */
    status: () => (running ? { ...running } : null),
    /**
     * The stopped step a GC has to choose about, or null: `{ op, label, journalId, run, step, number, of, message,
     * canSkipPart, known }`. `number` counts from 1; `known` is false (and `step` null) for an operation begun by a
     * build whose steps differ from this console's; `canSkipPart` says the step has a part it can set aside;
     * `label` is the operation's own `label` (a string or a function giving one: "Start"), else null.
     */
    failure() {
      const pending = readSetting().pending;
      if (!pending?.op) return null;
      const steps = stepsOf(ops.get(pending.op));
      const ids = steps.map(step => step.id);
      const matches = !Array.isArray(pending.steps) || same(pending.steps, ids);
      if (matches && !(pending.failed?.tries >= 2)) return null;
      const index = matches && ops.has(pending.op) ? ids.indexOf(pending.failed.step) : -1;
      // An operation this console has not registered, or a step it does not have, is as unknown as other steps.
      const known = index >= 0;
      const label = ops.get(pending.op)?.label;
      return {
        op: pending.op,
        label: (typeof label === "function" ? label() : label) ?? null,
        journalId: pending.journalId ?? null,
        run: pending.run ?? null,
        step: known ? pending.failed.step : null,
        number: index + 1,
        of: steps.length,
        message: known ? String(pending.failed.message ?? "") : "",
        canSkipPart: known && typeof steps[index].skip === "function",
        known
      };
    },
    /** `fn(report)` runs on the lead at the end of every reconciliation (the summary page's repairs hang here). */
    onReconcile(fn) {
      reconcileListeners.add(fn);
      return () => reconcileListeners.delete(fn);
    },
    /** Wait until everything queued so far has run (tests). */
    idle: () => tail
  };
}
