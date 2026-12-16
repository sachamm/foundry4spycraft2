/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Play's story-scene rules without Foundry (docs/design/gc-console.md 4.3, 6.6 and 6.7; workstream M, #487): what
 * is at stake in the story scene being played, the state choice of each row, and the Next story scene dialog with
 * the changes its confirm makes. Pure functions over plain records shaped as plan 11.1.
 *
 *   atStake(record, sceneId)                    the At stake rows of one story scene and of the whole mission
 *   rowStateChanges(record, args)               the `setRowState` operation: one row's state in one story scene
 *   nextStoryScenePlan(record, world)           every line the Next story scene dialog shows
 *   nextStorySceneLines(record, sceneState)     the lines its digest is made from
 *   nextStorySceneChanges(current, args)        the `nextStoryScene` operation
 *   undoNextStorySceneChanges(current, args)    the `undoNextStoryScene` operation, from the Undo note's data
 *
 * Shapes this file settles (the plan leaves them to the owner):
 * - A row is named by its kind ("objective" | "complication" | "antagonist") and its key (`rowKey`).
 * - `played` of a story scene: `{ session, at, order, counted, ranDramatic, rows }`. `session` is the id of the
 *   session usage period and `at` the game clock in world seconds, both as the caller read them (null when unknown).
 * - A state choice also keeps the engine's gates in step: Done sets the objective's `complete` and `doneIn`,
 *   Overcome the complication's `overcomeIn`, Faced the NPC's `encountered`. Leaving such a state clears the mark
 *   unless another played story scene still gives it.
 * - `nextStoryScene` args: `{ fromId, next: { id } | { extra: { id, title } }, counted, rows: { [kind:key]: boolean },
 *   dramatic, activateMap, clockTo, session, at, scenePeriod }`. `rows` holds only the ticks the GC changed.
 */
import { loc } from "../../../../i18n.mjs";
import { Refusal } from "../../../../error-notices.mjs";
import { rowKey } from "../counts.mjs";
import { numberedStoryScenes } from "../console/shell-view.mjs";
import { defaultStoryScene, missionState } from "../record.mjs";
import {
  CLOSING,
  atStake,
  closeStoryScene,
  closingRows,
  endedLine,
  findRow,
  markOf,
  missionRows,
  missionRun,
  storySceneInPlay,
  storySceneLabel,
  withEntry
} from "./closing.mjs";

/**
 * Every line of the Next story scene dialog (6.7).
 *
 * `world` (all optional): `sceneState` (`{ storySceneId, dramatic }`), `fight` (a fight is on), `carrying` (names of
 * standard NPCs whose damage clears), `mapNames` (`{ sceneId: name }`), `fought` (`{ rowId: "fought in rounds 1-3" }`),
 * `caliberRose` (the new Caliber as a Roman numeral, when it rose in this story scene), `caliber` (Roman numeral),
 * `dramaticCost` (GC dice a paid dramatic scene costs), `gcDice` (dice in the GC's pool), `baseXP(record)` (the mission's base XP, for the dramatic
 * line), `number(n)` (a number as the console prints it).
 *
 * Returns `{ refuse }` when the dialog may not open, else `{ ending, choices, extra, noneLeft, changes, reminders,
 * lines }`. `ending` is null when no story scene is being played (a mission with no plan). Each choice carries the
 * lines that depend on it: `dramatic` (`{ planned, label, unticked }`), `map` (`{ id, name }` or null), `skips`
 * (the line for the planned story scenes it passes over) and `clock` (false for a flashback style).
 */
export function nextStoryScenePlan(record, world = {}) {
  const state = record ? missionState(record) : "planned";
  if (state === "ended") return { refuse: loc`${endedLine(record.name)} Go to Wrap-up, or Resume the mission.` };
  if (state !== "active") return { refuse: loc`No mission is in play.` };
  if (world.fight) return { refuse: loc`A fight is running. End combat first, then go to the next story scene.` };

  const number = world.number ?? (value => String(value));
  const endingId = storySceneInPlay(record, world.sceneState);
  const numbered = numberedStoryScenes(record);
  const ending = endingId ? closingRows(record, endingId, { fought: world.fought }) : null;

  const unplayed = numbered.filter(scene => !scene.played);
  const mapOf = scene => {
    const id = (scene.maps ?? []).find(map => world.mapNames?.[map]) ?? null;
    return id ? { id, name: world.mapNames[id] } : null;
  };
  const xp = variant => (typeof world.baseXP === "function" ? world.baseXP(variant) : null);
  const dramaticOf = scene => {
    if (scene?.kind !== "dramatic") {
      const cost = world.dramaticCost ?? 4,
        dice = world.gcDice;
      return {
        planned: false,
        label: loc`Make it dramatic (${cost} GC dice, no XP, p.398)`,
        unticked: null,
        // A paid dramatic scene the pool cannot buy is offered switched off, with the reason beside it.
        unavailable:
          Number.isFinite(dice) && dice < cost ? loc`The GC has ${dice} of the ${cost} action dice this costs.` : null
      };
    }
    const as = change => ({
      ...record,
      storyScenes: { ...record.storyScenes, [scene.id]: { ...record.storyScenes[scene.id], ...change } }
    });
    const begun = { session: null, at: null, order: 0, counted: true, ranDramatic: false, rows: {} };
    const bypassed = xp(as({ played: begun, dramaticBypassed: true })),
      notUp = xp(as({ played: begun, dramaticBypassed: false })),
      planned = xp(as({ played: { ...begun, ranDramatic: true } }));
    return {
      planned: true,
      label: loc`Run it dramatic, as planned (p.435)`,
      unticked:
        bypassed == null || notUp == null
          ? loc`At End: mark it bypassed (half) or did not come up (p.435).`
          : bypassed === planned
            ? loc`At End: bypassed ${number(bypassed)}, as planned; did not come up ${number(notUp)} (p.435)`
            : loc`At End: bypassed ${number(bypassed)}; did not come up ${number(notUp)} (p.435)`
    };
  };
  const choices = unplayed.map((scene, index) => {
    const label = storySceneLabel(record, scene.id);
    const skipped = unplayed.slice(0, index).map(entry => storySceneLabel(record, entry.id));
    return {
      id: scene.id,
      label: [
        label,
        ...(index === 0 ? [loc`planned next`] : []),
        ...(scene.kind === "dramatic" ? [loc`dramatic`] : [])
      ].join(", "),
      short: label,
      dramatic: dramaticOf(scene),
      map: mapOf(scene),
      skips: skipped.length
        ? skipped.length === 1
          ? loc`${skipped[0]} has not been played. It stays in the plan and earns nothing unless played.`
          : loc`${skipped.join(", ")} have not been played. They stay in the plan and earn nothing unless played.`
        : null,
      clock: !/flashback/i.test(String(scene.style ?? ""))
    };
  });

  const changes = [
    loc`Abilities usable once per story scene come back.`,
    ...(world.carrying?.length
      ? [loc`Standard NPCs' damage clears: ${[...new Set(world.carrying)].join(", ")}.`]
      : [loc`Standard NPCs' damage clears.`]),
    loc`The dramatic state ends, if one was running.`
  ];
  const reminders = [
    ...(ending?.intel
      ? [
          world.caliber
            ? loc`Mission gear: agents spend their picks on their sheets (Caliber ${world.caliber}, p.423)`
            : loc`Mission gear: agents spend their picks on their sheets (p.423)`
        ]
      : []),
    ...(world.caliberRose ? [loc`Caliber rose to ${world.caliberRose}: the team may swap mission gear (p.398)`] : [])
  ];
  return {
    ending,
    choices,
    extra: {
      label: loc`An extra story scene`,
      // What it is called when the GC types no title.
      untitled: nextExtraTitle(record),
      dramatic: dramaticOf(null),
      map: null,
      skips: null,
      clock: true
    },
    noneLeft: unplayed.length ? null : loc`All planned story scenes are played. When the operation is over:`,
    changes,
    reminders,
    lines: nextStorySceneLines(record, world.sceneState)
  };
}

/**
 * The lines the dialog's digest is made from: what another GC can change under an open dialog (the story scene being
 * played, each row's state, the story scenes still to play). Ticks are choices and are left out (11.2).
 */
export function nextStorySceneLines(record, sceneState) {
  const endingId = storySceneInPlay(record, sceneState);
  const ending = endingId ? record.storyScenes?.[endingId]?.played : null;
  return [
    missionState(record ?? {}),
    // The run of the mission: a copy or a later run keeps the same story-scene ids.
    `${record?.recordId ?? ""}:${record?.startedAt ?? ""}`,
    endingId ?? "",
    // An End and Resume under the open dialog may have set another count for the story scene being played.
    ending ? `counted=${ending.counted !== false}:closed=${ending.closed === true}` : "",
    // Its What happened line: the dialog sends the field back, so a note saved meanwhile must ask again.
    ending ? `note=${ending.note ?? ""}` : "",
    // What the dialog shows of the story scene ending: its name and what its dramatic reward line reads from.
    endingId
      ? `${storySceneLabel(record, endingId)}:${record.storyScenes[endingId].kind}:${sceneState?.dramatic === true}:${sceneState?.source ?? ""}`
      : "",
    // What a planned dramatic story scene's reward line reads from, with or without a story scene ending.
    `${record?.caliber ?? ""}:${record?.baseXpOverride ?? ""}:${JSON.stringify(record?.qualities ?? [])}`,
    ...(endingId
      ? // Everything the closing list shows of a row, so a change to its reward (a promotion, a mark) asks again.
        atStake(record, endingId)
          .here.map(
            row =>
              `${row.id}=${row.state}:${row.name ?? ""}:${row.full}:${row.counts}:${!!row.choices}:${row.muted ?? ""}`
          )
          .sort()
      : []),
    ...numberedStoryScenes(record)
      .filter(scene => !scene.played)
      .map(
        scene => `${scene.id}:${scene.kind}:${scene.style ?? ""}:${scene.title ?? ""}:${(scene.maps ?? []).join("+")}`
      ),
    // The played story scenes' counts and dramatic runs: the dialog's "N of M" and reward lines read them.
    ...numberedStoryScenes(record)
      .filter(scene => scene.played)
      .map(
        scene =>
          `played=${scene.id}:${scene.played.counted !== false}:${scene.played.ranDramatic === true}:${scene.dramaticBypassed === true}`
      )
  ];
}

/** The refusal that names what changed while the dialog was open. */
export function nextStorySceneChanged(current, args = {}) {
  const record = current.record;
  const playing = storySceneInPlay(record, current.sceneState);
  if ((args.fromId ?? null) !== playing)
    return playing
      ? loc`The story scene being played is now ${storySceneLabel(record, playing)}. Look again, then confirm.`
      : loc`The story scene being played changed while this was open. Look again, then confirm.`;
  return loc`A row's state or the story-scene plan changed while this was open. Look again, then confirm.`;
}

const nextOrder = scenes => 1 + Math.max(0, ...Object.values(scenes).map(scene => Number(scene?.played?.order) || 0));

/**
 * The `nextStoryScene` operation (6.7): the ending story scene's ticks and count, the next one begun, and what is
 * left to do after the record is written (`pending.then`: the scene usage period with the scene state, the map, the
 * clock and the Undo note, each a registered effect).
 */
export function nextStorySceneChanges(current, args = {}) {
  const record = current.record;
  // `current.fight` is read where the operation is applied: a fight begun under the open dialog refuses here.
  const plan = nextStoryScenePlan(record, { sceneState: current.sceneState, fight: !!current.fight });
  if (plan.refuse) throw new Refusal(plan.refuse);
  const fromId = plan.ending?.id ?? null;
  if ((args.fromId ?? null) !== fromId) throw new Refusal(nextStorySceneChanged(current, args));

  let patch = {};
  let undo = { fromId: null, fromPlayed: null, fromAfter: null, marks: [], scenesPlayed: 0 };
  if (fromId)
    ({ patch, undo } = closeStoryScene(record, fromId, { counted: args.counted, rows: args.rows, note: args.note }));
  else if (args.counted !== false) {
    // No story scene is being played (a mission with no plan): counted as today's Next scene counts.
    undo.scenesPlayed = 1;
    patch.scenesPlayed = (Number(record.scenesPlayed) || 0) + 1;
  }
  const scenes = { ...(patch.storyScenes ?? record.storyScenes ?? {}) };
  // The run of the mission: a copy or a later run keeps the same ids, and its Undo refuses this note.
  undo = { ...undo, toId: null, created: false, run: missionRun(record) };

  let toId = args.next?.id ?? null;
  if (toId) {
    const to = scenes[toId];
    if (!to) throw new Refusal(loc`That story scene is no longer in the plan. Look again, then confirm.`);
    if (to.played) throw new Refusal(loc`${storySceneLabel(record, toId)} has already been played.`);
  } else {
    toId = String(args.next?.extra?.id ?? "");
    if (!toId || toId.includes(".") || scenes[toId]) throw new RangeError("An extra story scene needs a new id.");
    const sort = 1 + Math.max(0, ...Object.values(scenes).map(scene => Number(scene?.sort) || 0));
    const title = String(args.next.extra.title ?? "").trim() || nextExtraTitle(record);
    scenes[toId] = { ...defaultStoryScene("standard"), sort, title, extra: true };
    undo.created = true;
    // As made, so its Undo can tell a story scene the GC has planned further since.
    undo.createdAs = planText(scenes[toId]);
  }
  const ranDramatic = scenes[toId].kind === "dramatic" && args.dramatic !== false;
  // A dramatic scene bought with GC dice (p.398) is paid by a step of this operation, so its Undo can refund it.
  const paidCost = args.paidDramatic && scenes[toId].kind !== "dramatic" ? Number(current.dramaticCost) || 4 : 0;
  if (paidCost && Number.isFinite(current.gcDice) && current.gcDice < paidCost)
    throw new Refusal(loc`The GC no longer has the action dice a dramatic scene costs.`);
  scenes[toId] = {
    ...scenes[toId],
    played: {
      session: args.session ?? null,
      at: Number.isFinite(args.at) ? args.at : null,
      order: nextOrder(scenes),
      counted: true,
      ranDramatic,
      rows: {}
    }
  };
  undo.toId = toId;
  const mapId = args.activateMap ? ((scenes[toId].maps ?? []).find(id => id === args.activateMap) ?? null) : null;
  // A flashback moves no clock, whatever the dialog sent.
  const clockTo =
    Number.isFinite(args.clockTo) && !/flashback/i.test(String(scenes[toId].style ?? "")) ? args.clockTo : null;
  const label = storySceneLabel({ ...record, storyScenes: scenes }, toId);
  // Names this step: one Undo note and one dramatic payment however often its effects run; the confirm's own token
  // keeps a step taken again after an Undo apart from the first (its receipts are new ones).
  const stamp = `${toId}:${scenes[toId].played.order}:${args.at ?? ""}:${args.session ?? ""}:${args.confirm ?? ""}`;
  // This play of the story scene, so a placing's Undo never touches a later play of it (after an Undo and replay).
  scenes[toId].played.play = stamp;
  undo.play = stamp;
  return {
    record: { ...patch, storyScenes: scenes },
    mirror: "now",
    pending: {
      then: [
        {
          effect: "storyScenePeriod",
          args: {
            before: args.scenePeriod ?? null,
            sceneState: { storySceneId: toId, dramatic: ranDramatic, source: ranDramatic ? "scripted" : null }
          }
        },
        ...(paidCost
          ? [{ effect: "storySceneDramatic", args: { cost: paidCost, stamp, session: args.session ?? null } }]
          : []),
        ...(mapId ? [{ effect: "storySceneMap", args: { sceneId: mapId } }] : []),
        ...(clockTo !== null ? [{ effect: "storySceneClock", args: { to: clockTo } }] : []),
        {
          effect: "storySceneUndoNote",
          args: {
            label,
            undo,
            stamp,
            period: args.scenePeriod ?? null,
            sceneState: current.sceneState ?? null,
            // What the map step moved from, so the note can put it back, and what map and clock moved to: Undo puts
            // back only what still stands as this step left it. The clock step itself notes what it moved from.
            mapAfter: mapId,
            clockAfter: clockTo
          }
        }
      ]
    },
    result: { toId, label, ranDramatic }
  };
}

/**
 * A row's entry with the marks a Next story scene changed put back. A mark that no longer reads what that step
 * left was corrected since, and is kept. A note from before marks kept `after` puts every kept mark back.
 */
function restoreMarks(entry, mark) {
  const out = { ...entry };
  const kept = key => !!mark.after && (entry[key] ?? null) !== (mark.after[key] ?? null);
  for (const [key, value] of Object.entries(mark.before ?? {})) if (!kept(key)) out[key] = value;
  for (const key of mark.absent ?? []) if (!kept(key)) delete out[key];
  return out;
}

/** A story scene's plan (everything but `played`), as text that reads the same whatever the key order. */
const planText = scene =>
  JSON.stringify(
    Object.entries(scene ?? {})
      .filter(([key]) => key !== "played")
      .sort(([a], [b]) => a.localeCompare(b))
  );

/**
 * The map each unplayed story scene would offer (its first linked map that exists) as digest lines: renaming or
 * deleting that map under the open dialog changes what the GC confirmed. `nameOf(id)` is the map's name, or null.
 */
export function offeredMapLines(record, nameOf) {
  return Object.entries(record?.storyScenes ?? {})
    .filter(([, scene]) => scene && !scene.played)
    .map(([id, scene]) => {
      const map = (scene.maps ?? []).find(mapId => nameOf(mapId) != null);
      return `map=${id}:${map ?? ""}:${map ? nameOf(map) : ""}`;
    })
    .sort();
}

/**
 * A scripted dramatic story scene begun while another GC started a newer scene period: that period keeps its own
 * scene state, so when it is not dramatic, the story scene did not run dramatic and its reward flag is cleared.
 * The record patch, or null when nothing changes.
 */
export function droppedDramaticChanges(record, storySceneId, nowDramatic) {
  const scene = record?.storyScenes?.[storySceneId];
  if (nowDramatic || !scene?.played?.ranDramatic) return null;
  return {
    storyScenes: {
      ...record.storyScenes,
      [storySceneId]: { ...scene, played: { ...scene.played, ranDramatic: false } }
    }
  };
}

/** Two `played` records with the same count, marks, row states, dramatic run and marks set by other means. */
function samePlayed(a, b) {
  if (!a || !b) return a === b;
  const sorted = value => JSON.stringify(Object.entries(value ?? {}).sort(([x], [y]) => x.localeCompare(y)));
  return (
    (a.counted !== false) === (b.counted !== false) &&
    (a.closed === true) === (b.closed === true) &&
    (a.note ?? "") === (b.note ?? "") &&
    (a.ranDramatic === true) === (b.ranDramatic === true) &&
    sorted(a.rows) === sorted(b.rows) &&
    sorted(a.had) === sorted(b.had)
  );
}

/**
 * The title an untitled extra story scene takes: "Extra story scene 1", "Extra story scene 2", in the order they
 * were played (an extra story scene is made as it begins, so this counts the ones made before it).
 */
export function nextExtraTitle(record) {
  const scenes = Object.values(record?.storyScenes ?? {});
  // Counted from the extras made; a name already in use (an extra kept in the plan by an Undo) is passed over.
  const taken = new Set(scenes.map(scene => scene?.title));
  let number = scenes.filter(scene => scene?.extra === true).length + 1;
  while (taken.has(loc`Extra story scene ${number}`)) number++;
  return loc`Extra story scene ${number}`;
}

/**
 * The `undoNextStoryScene` operation: the record as it was before a Next story scene, field by field. `args.undo` is
 * the data its Undo note kept. Refuses once a later story scene has begun.
 */
export function undoNextStorySceneChanges(current, args = {}) {
  const record = current.record,
    undo = args.undo ?? {};
  const scenes = { ...(record?.storyScenes ?? {}) };
  const to = scenes[undo.toId];
  if (record && undo.run && undo.run !== missionRun(record))
    throw new Refusal(loc`That note is from another run of the mission, so it can no longer be taken back.`);
  if (to?.played && undo.play !== undefined && (to.played.play ?? "") !== undo.play)
    throw new Refusal(loc`That story scene was played again since, so that note can no longer be taken back.`);
  if (!record || storySceneInPlay(record, current.sceneState) !== undo.toId || !to?.played)
    throw new Refusal(loc`A later story scene has begun since, so that Next story scene can no longer be taken back.`);
  // Ended (and maybe resumed) since: End closed the new story scene and may have counted it, which this note does
  // not hold. Said first, so the GC is never sent to Resume for nothing.
  if (to.played.closed === true)
    throw new Refusal(loc`The mission was ended since, so that Next story scene can no longer be taken back.`);
  if (missionState(record) !== "active")
    throw new Refusal(loc`${endedLine(record.name)} Resume it before taking back a Next story scene.`);
  if (current.fight) throw new Refusal(loc`A fight is on. End it before taking back a Next story scene.`);
  // The GC wrote down what happened in the new story scene: taking it back would lose those words.
  if (typeof to.played.note === "string" && to.played.note)
    throw new Refusal(
      loc`${storySceneLabel(record, undo.toId)} has a What happened note, so that Next story scene can no longer be taken back. Clear the note first.`
    );
  // The story scene it ended was corrected since: putting its old states back would lose that correction.
  const from = undo.fromId ? scenes[undo.fromId] : null;
  if (from && undo.fromAfter && !samePlayed(from.played, undo.fromAfter))
    throw new Refusal(
      loc`${storySceneLabel(record, undo.fromId)} was changed since, so that Next story scene can no longer be taken back.`
    );
  // Marks the new story scene gave (a fight that faced an NPC, a Done) go with it.
  // A mark that was already set by other means when the row was closed there (`had`) stays.
  const given = missionRows(record).filter(
    row => to.played.rows?.[row.key] === CLOSING[row.kind] && !to.played.had?.[row.key]
  );
  // An extra story scene made by that step goes with it, unless it was planned further since: then it stays in
  // the plan, unplayed.
  if (undo.created && (!undo.createdAs || planText(to) === undo.createdAs)) delete scenes[undo.toId];
  // Kept as a planned story scene the GC can choose again (an extra one is never offered).
  else scenes[undo.toId] = { ...to, played: null, ...(undo.created ? { extra: false } : {}) };
  if (undo.fromId && scenes[undo.fromId]) scenes[undo.fromId] = { ...scenes[undo.fromId], played: undo.fromPlayed };
  let patch = { storyScenes: scenes };
  for (const row of given) {
    // A mark that no longer reads what the story scenes give it was corrected by hand since: it is kept.
    const expected = markOf(record.storyScenes, row);
    const reads = (mark, value) =>
      typeof value === "boolean" ? !!row.entry[mark] === value : (row.entry[mark] ?? null) === (value ?? null);
    if (!Object.entries(expected).every(([mark, value]) => reads(mark, value))) continue;
    const now = findRow({ ...record, ...patch }, row.kind, row.key);
    patch = { ...patch, ...withEntry({ ...record, ...patch }, now, markOf(scenes, row)) };
  }
  for (const mark of undo.marks ?? []) {
    const list = patch[mark.list] ?? record[mark.list] ?? [];
    patch[mark.list] = list.map(entry => (rowKey(entry) === mark.key ? restoreMarks(entry, mark) : entry));
  }
  if (undo.scenesPlayed) patch.scenesPlayed = Math.max(0, (Number(record.scenesPlayed) || 0) - undo.scenesPlayed);
  return {
    record: patch,
    mirror: "now",
    pending: {
      then: [
        {
          effect: "storySceneRevert",
          args: { period: args.period ?? null, sceneState: args.sceneState ?? null, undone: undo.toId ?? null }
        },
        ...(Number(args.dramaticPaid) > 0
          ? [
              {
                effect: "storySceneRefund",
                args: {
                  amount: Number(args.dramaticPaid),
                  label: storySceneLabel(record, undo.toId),
                  stamp: args.stamp ?? undo.toId,
                  session: args.dramaticSession ?? null
                }
              }
            ]
          : []),
        ...(args.mapId
          ? [{ effect: "storySceneMap", args: { sceneId: args.mapId, onlyFrom: args.mapAfter ?? null } }]
          : []),
        ...(Number.isFinite(args.clockTo)
          ? [{ effect: "storySceneClock", args: { to: args.clockTo, back: true, onlyFrom: args.clockAfter ?? null } }]
          : [])
      ]
    },
    result: { fromId: undo.fromId ?? null }
  };
}

/**
 * The Undo note a step already left: not done, the same operation and stamp. An effect that runs again (a repair
 * after its note was posted but before that was recorded) reuses it instead of posting a second.
 * Only a GC's note counts: chat flags are anyone's to write, and a player's must not stand in for the real one.
 * @param {Iterable<{ id: string, note: object, authorIsGM: boolean }>} notes  chat messages' `missionUndo` flags
 */
export function findUndoNote(notes, op, stamp) {
  if (!stamp) return null;
  for (const { id, note, authorIsGM } of notes ?? [])
    // A note already taken back is still this step's note: a repair never posts a second one.
    if (authorIsGM === true && note && note.op === op && note.args?.stamp === stamp) return id ?? true;
  return null;
}

/**
 * How far the clock step moves the game clock from `now`: forward only toward `to`; a step back only down to `to`,
 * and only while the clock still reads `onlyFrom` (what the step it takes back set). 0: nothing moves.
 */
export function clockMove(now, { to, back = false, onlyFrom = null }) {
  if (Number.isFinite(onlyFrom) && now !== onlyFrom) return 0;
  return Number.isFinite(to) && (back ? now > to : now < to) ? to - now : 0;
}

/**
 * The forward clock step of Next story scene, run or run again (a repair), as `{ before, by, after }`: the pending
 * notes to write before moving (null: none), the seconds to move, and the notes to write after. `notes.clockFrom`
 * is where this step's own move began (null: it moved nothing), `notes.clockMoved` that the step is done. A repair
 * that finds the origin said but the move not confirmed, with the clock already at the target, cannot tell whose
 * move that was: the Undo note then takes nothing back.
 */
export function clockStepPlan(notes = {}, now, args) {
  if (notes.clockMoved) return { before: null, by: 0, after: null };
  const by = clockMove(now, args);
  if (notes.clockFrom !== undefined && !by)
    return { before: null, by: 0, after: { ...notes, clockFrom: null, clockMoved: true } };
  // From where the clock stands now: only this step's own move is taken back.
  const from = by ? now : null;
  const before = notes.clockFrom === from ? null : { ...notes, clockFrom: from };
  return { before, by, after: { ...notes, clockFrom: from, clockMoved: true } };
}

/**
 * Undo's refund as a pool receipt (`reviewUndoGCDice`): the pool keeps one receipt per `sourceUuid`, written with
 * the credit itself, so a repair after any other dice change still finds it and never credits twice.
 */
export const refundReceipt = ({ stamp, amount, session, reason }) => ({
  sourceUuid: `missionUndo:${stamp}`,
  count: amount,
  session: String(session),
  credit: true,
  note: reason
});

/**
 * Whether an Undo note may be run: a GC wrote it, it is not done, and it names an allowed operation with plain-object
 * arguments. Chat flags are anyone's to write, so a note a player wrote is never run.
 * @param {{ note: object, authorIsGM: boolean }} message
 * @param {Set<string>} allowed  the operations Undo notes may run
 */
export function missionUndoTrusted({ note, authorIsGM } = {}, allowed = new Set()) {
  return (
    !!note &&
    authorIsGM === true &&
    typeof note.op === "string" &&
    allowed.has(note.op) &&
    !!note.args &&
    typeof note.args === "object" &&
    !Array.isArray(note.args)
  );
}

/**
 * Map activation during play (4.6): the story scene a newly active map belongs to, when it is not the one being
 * played. A map several story scenes list offers the next unplayed one. Null when there is nothing to offer.
 * @returns {{ storySceneId: string, mapId: string, label: string }|null}
 */
export function mapOffer(record, sceneState, mapId) {
  if (!record || !mapId || missionState(record) !== "active") return null;
  const playing = storySceneInPlay(record, sceneState);
  const listing = numberedStoryScenes(record).filter(scene => (scene.maps ?? []).includes(mapId));
  if (!listing.length || listing.some(scene => scene.id === playing)) return null;
  const next = listing.find(scene => !scene.played);
  return next ? { storySceneId: next.id, mapId, label: storySceneLabel(record, next.id) } : null;
}
