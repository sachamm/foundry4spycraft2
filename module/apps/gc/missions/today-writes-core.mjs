/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Today's mission writers that stay in use after the switch-over, as named operations (docs/design/gc-console.md
 * 11.2, "Writer inventory"; issue #491). Pure: each `apply(current, args)` returns the changes `missionOp` writes on
 * the lead GC, against the record and scene state as they are there and then.
 *
 * Who calls them (through `todayWrite` in today-writes.mjs):
 *   recordAntagonist, markAntagonistsFaced, promoteAntagonist   mission.mjs (Add NPC, a fight, a promotion spend)
 *   addSpentQuality, setDramatic                                spend.mjs (GC dice spends, dramatic on and off)
 *   setCaliber                                                  spend.mjs (Raise the Caliber) and its Undo
 *   setTriumph                                                  console.mjs (the team's first Triumph)
 *   restoreAntagonistRow, restoreStandingPaid, removeInfractions, restoreMissionRow, undoSceneCount,
 *   restoreSceneState, undoDcBoost                              undo.mjs (Undo notes, older ones included)
 *
 * The Undo operations, and `setCaliber` when an Undo sends it, take the `period` the Undo note stored and refuse when
 * the record is no longer that run's (`sameRun`).
 *
 * They change only the keys today's writers changed (`antagonists`, `qualities`, `caliber`, `triumphMessageId`,
 * `standingPaid`, `infractions`, `scenesPlayed` and the scene state), which the old record and the new one share.
 * An NPC is named by `{ uuid, typeKey, source }` (mission.mjs `actorKeys`), so the lead needs no actor to match rows.
 */
import { loc } from "../../../i18n.mjs";
import { Refusal } from "../../../error-notices.mjs";
import { missionState } from "./record.mjs";

const needRecord = record => {
  if (!record) throw new Refusal(loc`There is no mission to change.`);
  return record;
};
const inPlay = record => !!record && missionState(record) === "active";

/**
 * An Undo belongs to the run of the mission that made the step: `period` is the `missionEpoch()` it stored
 * ("<usage period>:<recordId>", or the usage period alone for a record without an id). The caller checks the usage
 * period; here, where the write is made, the record must still be that run's, because another GC may have started
 * another mission between the two. An Undo note older than record ids (no ":") is not checked again.
 */
function sameRun(record, period) {
  const text = period == null ? "" : String(period),
    at = text.lastIndexOf(":");
  if (at < 0) return;
  if (text.slice(at + 1) !== String(record.recordId ?? ""))
    throw new Refusal(loc`A later mission has begun, so it was left as it is.`);
}

/** Whether an antagonist row is this NPC's: by its type, or by the actor or token recorded (mission.mjs `rowOf`). */
export const rowFor =
  ({ uuid = null, typeKey = null, source = null } = {}) =>
  entry =>
    !!entry &&
    ((!!uuid && (entry.typeKey === uuid || entry.uuid === uuid)) ||
      (!!typeKey && entry.typeKey === typeKey) ||
      (!!source && (entry.typeKey === source || entry.uuid === source)));

/** Every key a list of NPCs is known by, for marking rows faced (a token's own uuid and its base actor's). */
const facedKeys = actors =>
  new Set(
    (actors ?? [])
      .flatMap(keys => [keys?.uuid, keys?.typeKey, keys?.source])
      .filter(key => typeof key === "string" && key)
  );

/** A scene state with a stale scene period reads as a new standard scene; the story scene in play is kept. */
function sceneFor(stored, scene) {
  const now = stored && typeof stored === "object" ? stored : {};
  if (now.scene === scene) return { dramatic: false, source: null, dcBoosts: 0, ...now };
  return { scene, dramatic: false, source: null, dcBoosts: 0, storySceneId: now.storySceneId ?? undefined };
}

/** The patch that turns `now` into `next`: keys `next` lacks are removed. */
function replacing(now, next) {
  const patch = { ...next };
  for (const key of Object.keys(now ?? {})) if (!(key in patch)) patch[key] = undefined;
  return patch;
}

/** The record's row lists an Undo may put a removed row back into. */
const ROW_LISTS = [
  "objectives",
  "antagonists",
  "security",
  "otherComplications",
  "scriptedEvents",
  "infractions",
  "exposure",
  "gearRestrictions",
  "bundle",
  "qualities"
];

export const TODAY_OPS = Object.freeze({
  /** Add an NPC's antagonist row unless its type is listed already; `result` is the row added, or null. */
  recordAntagonist: {
    writes: ["mission"],
    apply(current, { row, actor } = {}) {
      const record = needRecord(current.record),
        list = record.antagonists ?? [];
      if (!row?.id) throw new TypeError("recordAntagonist: a row with an id is needed.");
      if (list.some(rowFor(actor))) return { result: null };
      return { record: { antagonists: [...list, row] }, result: row };
    }
  },
  /** Mark the rows of these NPCs faced, in an active mission only; `result` is how many rows changed. */
  markAntagonistsFaced: {
    writes: ["mission"],
    apply(current, { actors = [] } = {}) {
      const record = current.record,
        keys = facedKeys(actors),
        open = entry => !entry?.encountered && (keys.has(entry?.typeKey) || keys.has(entry?.uuid));
      if (!inPlay(record) || !keys.size || !(record.antagonists ?? []).some(open)) return { result: 0 };
      let count = 0;
      const antagonists = record.antagonists.map(entry =>
        open(entry) ? (count++, { ...entry, encountered: true }) : entry
      );
      return { record: { antagonists }, result: count };
    }
  },
  /** A promoted NPC: its row (added when missing) counts as a special NPC's, faced, for at least one scene. */
  promoteAntagonist: {
    writes: ["mission"],
    apply(current, { row, actor } = {}) {
      const record = needRecord(current.record),
        mine = rowFor(actor),
        listed = record.antagonists ?? [],
        list = listed.some(mine) || !row ? listed : [...listed, row];
      if (!list.some(mine)) return { result: null };
      const antagonists = list.map(entry =>
        mine(entry)
          ? { ...entry, promoted: true, encountered: true, scenes: Math.max(1, Number(entry.scenes) || 1) }
          : entry
      );
      return { record: { antagonists }, result: antagonists.find(mine)?.id ?? null };
    }
  },
  /** A campaign quality bought with GC dice joins the mission's qualities. */
  addSpentQuality: {
    writes: ["mission"],
    apply(current, { id } = {}) {
      const record = needRecord(current.record);
      if (!id) throw new TypeError("addSpentQuality: a quality id is needed.");
      return { record: { qualities: [...(record.qualities ?? []), { id, scripted: false }] } };
    }
  },
  /** Make the scene of period `scene` dramatic, or standard again. */
  setDramatic: {
    writes: ["sceneState"],
    apply(current, { scene, dramatic = false, source = null } = {}) {
      // `current.sceneEpoch` is the scene period where the write is made (today-writes-ops.mjs adds it on the lead):
      // a request from a scene that has ended since changes nothing.
      if (current.sceneEpoch !== undefined && String(scene ?? "initial") !== String(current.sceneEpoch))
        throw new Refusal(loc`A new scene has begun since, so nothing was changed.`);
      const base = sceneFor(current.sceneState, String(scene ?? "initial"));
      return {
        sceneState: replacing(current.sceneState, {
          ...base,
          dramatic: !!dramatic,
          source: dramatic ? source : null,
          scene: String(scene ?? "initial")
        })
      };
    }
  },
  /**
   * Set the mission's Caliber; with `expect`, only while it still reads that (Raise, and its Undo). With `rose`
   * (a Raise), the scene being played is also marked `caliberRoseInScene`, which the players' Gear tabs read
   * (player-experience.md 5.1): the mark belongs to that scene, so the next story scene drops it, and so does any
   * other Caliber write.
   */
  setCaliber: {
    writes: ["mission", "sceneState"],
    apply(current, { caliber, expect, period, rose = false } = {}) {
      const record = needRecord(current.record);
      sameRun(record, period);
      if (!Number.isSafeInteger(caliber) || caliber < 1) throw new TypeError("setCaliber: a whole Caliber is needed.");
      if (expect !== undefined && record.caliber !== expect)
        throw new Refusal(loc`The mission Caliber has changed since, so it was left as it is.`);
      if (!rose) {
        // Any other Caliber write (an Undo, a Raise put back after its dice failed, an edit) ends the mark, since
        // the Caliber no longer stands where that Raise left it. A second Raise put back to where the first one
        // left the Caliber gives the first one's mark back.
        const { caliberRoseInScene: mark, caliberRoseBefore: earlier, ...rest } = current.sceneState ?? {};
        if (mark === undefined && earlier === undefined) return { record: { caliber } };
        const kept = mark === caliber ? { caliberRoseInScene: mark, caliberRoseBefore: earlier } : {};
        const back = mark !== caliber && earlier === caliber ? { caliberRoseInScene: earlier } : kept;
        const next = Object.fromEntries(
          Object.entries({ ...rest, ...back }).filter(([, value]) => value !== undefined)
        );
        return { record: { caliber }, sceneState: replacing(current.sceneState, next) };
      }
      const scene = String(current.sceneEpoch ?? current.sceneState?.scene ?? "initial");
      const within = sceneFor(current.sceneState, scene);
      // The mark an earlier Raise of this scene left, kept so putting this Raise back can restore it.
      const before = current.sceneState?.scene === scene ? current.sceneState.caliberRoseInScene : undefined;
      const { caliberRoseBefore: _old, ...clean } = within;
      return {
        record: { caliber },
        sceneState: replacing(current.sceneState, {
          ...clean,
          scene,
          caliberRoseInScene: caliber,
          ...(Number.isSafeInteger(before) && before !== caliber ? { caliberRoseBefore: before } : {})
        })
      };
    }
  },
  /** The team's first Triumph of the mission in play. */
  setTriumph: {
    writes: ["mission"],
    apply(current, { messageId } = {}) {
      const record = current.record;
      if (!messageId || !inPlay(record) || record.triumphMessageId) return { result: false };
      return { record: { triumphMessageId: messageId }, result: true };
    }
  },
  /** Undo: an antagonist row goes back to what it was (`was`), or comes off when the step added it. */
  restoreAntagonistRow: {
    writes: ["mission"],
    apply(current, { id, was = null, period } = {}) {
      const record = needRecord(current.record);
      sameRun(record, period);
      const list = record.antagonists ?? [],
        mine = entry => entry?.id === id;
      if (!id || !list.some(mine)) return { result: false };
      return {
        record: {
          antagonists: was ? list.map(entry => (mine(entry) ? was : entry)) : list.filter(entry => !mine(entry))
        },
        result: true
      };
    }
  },
  /** Undo: standing paid marks go back to what they were (a false value removes the mark). */
  restoreStandingPaid: {
    writes: ["mission"],
    apply(current, { marks = {}, period } = {}) {
      const record = needRecord(current.record);
      sameRun(record, period);
      const paid = { ...(record.standingPaid ?? {}) };
      for (const [id, was] of Object.entries(marks)) {
        if (was) paid[id] = was;
        else delete paid[id];
      }
      return { record: { standingPaid: paid } };
    }
  },
  /** Undo: exposure rows a step added come off; rows added before or since stay. */
  removeInfractions: {
    writes: ["mission"],
    apply(current, { ids = [], period } = {}) {
      const record = needRecord(current.record);
      sameRun(record, period);
      const rows = record.infractions ?? [],
        kept = rows.filter(entry => !ids.includes(entry?.id));
      return kept.length === rows.length ? { result: false } : { record: { infractions: kept }, result: true };
    }
  },
  /** Undo: a row taken off one of the record's lists goes back at its place, unless it is there again. */
  restoreMissionRow: {
    writes: ["mission"],
    apply(current, { list, key, index = 0, entry, period } = {}) {
      const record = needRecord(current.record);
      sameRun(record, period);
      if (!ROW_LISTS.includes(list) || !entry)
        throw new TypeError("restoreMissionRow: a row list and a row are needed.");
      const rows = Array.isArray(record[list]) ? [...record[list]] : [];
      if (rows.some(row => (row?.key ?? row?.id) === key)) return { result: false };
      rows.splice(Math.max(0, Math.min(Number(index) || 0, rows.length)), 0, entry);
      return { record: { [list]: rows }, result: true };
    }
  },
  /** Undo of today's Next scene: one scene off the mission's count. */
  undoSceneCount: {
    writes: ["mission"],
    apply(current, { period } = {}) {
      const record = needRecord(current.record);
      sameRun(record, period);
      const played = record.scenesPlayed ?? 0;
      return played > 0 ? { record: { scenesPlayed: Math.max(0, played - 1) } } : {};
    }
  },
  /** Undo of today's Next scene: the scene state goes back as it was; the story scene in play stays. */
  restoreSceneState: {
    writes: ["sceneState"],
    apply(current, { sceneState } = {}) {
      if (!sceneState || typeof sceneState !== "object")
        throw new TypeError("restoreSceneState: a scene state is needed.");
      const storySceneId = sceneState.storySceneId ?? current.sceneState?.storySceneId;
      return {
        sceneState: replacing(current.sceneState, { ...sceneState, ...(storySceneId ? { storySceneId } : {}) })
      };
    }
  },
  /** Undo: a DC boost counted against one check in this scene comes off that check's count. */
  undoDcBoost: {
    writes: ["sceneState"],
    apply(current, { scene, key } = {}) {
      const now = current.sceneState ?? {},
        counted = now.dcBoostsByCheck?.[key];
      if (now.scene !== scene || !(counted?.count > 0)) return { result: false };
      return {
        sceneState: { dcBoostsByCheck: { ...now.dcBoostsByCheck, [key]: { ...counted, count: counted.count - 1 } } },
        result: true
      };
    }
  }
});

/**
 * The changes an operation makes, applied to plain values the way the write path does: a record patch over the
 * record and a scene-state patch over the scene state, a key patched to undefined removed. For tests.
 */
export function appliedToday(name, current, args) {
  const def = TODAY_OPS[name];
  if (!def) throw new TypeError(`Unknown operation: ${name}`);
  const changes = def.apply(current, args) ?? {},
    merge = (base, patch) => {
      const next = { ...(base ?? {}), ...patch };
      for (const [key, value] of Object.entries(patch)) if (value === undefined) delete next[key];
      return next;
    };
  return {
    changes,
    record: changes.record ? merge(current.record, changes.record) : null,
    sceneState: changes.sceneState ? merge(current.sceneState, changes.sceneState) : null,
    result: changes.result
  };
}
