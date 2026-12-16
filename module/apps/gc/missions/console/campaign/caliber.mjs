/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Raise the Caliber… (docs/design/gc-console.md 6.2), its pure rules; caliber-dialog.mjs is the console action `raiseCaliber` (`data-key` = the mission's
 * journal id; Prep draws the button while the action is registered) and the console fact `caliberRose` that the Next
 * story scene dialog reads.
 *
 * The Active mission goes through today's raise, `recordCaliberIncrease` in gc/spend.mjs: 2 GC dice a step while
 * dice are in play, the team's reserves follow, one Undo note puts all three back (p.398). That function still
 * writes the `mission` setting itself; the switch-over (Q) moves it onto the write path with the other old writers.
 * Any other mission has no dice or reserves yet: its Caliber is set through `updateMissionDetails`.
 *
 * A rise is remembered on this client against how many story scenes the mission had played: while that count stands
 * the fact answers the new Caliber's numeral. A reload forgets it, which only drops the dialog's reminder line.
 */
import { loc } from "../../../../../i18n.mjs";
import { missionState } from "../../record.mjs";

const ROMAN = ["I", "II", "III", "IV", "V"];
let rose = null;
/** Remember a rise on this client (caliber-dialog.mjs calls it after the raise). */
export const rememberRise = memory => void (rose = memory);

/** How many story scenes a record has played. */
export const playedCount = record =>
  Object.values(record?.storyScenes ?? {}).filter(scene => scene && scene.played).length;

/**
 * What the raise does for this mission, as plain data.
 * @returns {{ refusal: string } | { to: number, label: string, title: string, lines: string[], inPlay: boolean }}
 */
export function raisePlan(mission, { settingId = null } = {}) {
  if (!mission || mission.deleted) return { refusal: loc`That mission's journal is gone.` };
  const record = mission.record ?? {},
    from = Math.min(5, Math.max(1, Number(record.caliber) || 1));
  if (from >= 5) return { refusal: loc`${mission.name} is already at Caliber V, the highest.` };
  const to = from + 1,
    inPlay = mission.id === settingId && missionState(record) === "active",
    numbered = Object.values(record.storyScenes ?? {}).filter(scene => scene && scene.kind !== "intel"),
    last = numbered.length > 0 && numbered.every(scene => scene.played);
  const lines = inPlay
    ? [
        loc`While GC dice are in play the GC gains 2; the team may swap mission gear for picks at Caliber ${ROMAN[to - 1]} at the end of this story scene (p.398).`,
        ...(last ? [loc`p.398: a Caliber rise is for any story scene but the last.`] : [])
      ]
    : [loc`${mission.name} is not being played: only its Caliber changes.`];
  return {
    to,
    inPlay,
    lines,
    title: loc`Raise ${mission.name} to Caliber ${ROMAN[to - 1]}`,
    label: loc`Raise to ${ROMAN[to - 1]}`
  };
}

/** What a raise was asked about: whether this mission is the one in play, and its state, Caliber and story scenes played. */
export const raiseFingerprint = (mission, { settingId = null } = {}) =>
  JSON.stringify([
    // Whether this mission is the one in play; another mission starting or ending does not matter here.
    !!mission?.id && mission.id === settingId,
    mission?.id ?? null,
    !!mission?.deleted,
    missionState(mission?.record ?? {}),
    Number(mission?.record?.caliber) || 1,
    playedCount(mission?.record)
  ]);

/** The `caliberRose` fact: the new Caliber's numeral while the story scene it rose in is still the one played. */
export function caliberRoseNow(world, memory = rose) {
  if (!memory) return null;
  const mission = world.missions?.find(entry => entry.id === memory.missionId);
  if (!mission || mission.deleted || mission.id !== world.settingId || missionState(mission.record) !== "active")
    return null;
  if (playedCount(mission.record) !== memory.played) return null;
  // An Undo (or a GC's own edit) that put the Caliber back drops the reminder.
  if (Number(mission.record?.caliber) !== memory.caliber) return null;
  return ROMAN[memory.caliber - 1] ?? null;
}
