/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** A mission in play for the story-scene tests (Node and layout): four story scenes after the Intel Phase. */
import { completeMissionRecord } from "../../module/apps/gc/missions/record.mjs";

export const begun = (order, extra = {}) => ({
  session: "s1",
  at: null,
  order,
  counted: true,
  ranDramatic: false,
  rows: {},
  ...extra
});
export const scene = (sort, title, extra = {}) => ({
  sort,
  title,
  kind: "standard",
  style: "",
  maps: [],
  objectives: [],
  antagonists: [],
  complications: [],
  events: [],
  leadsTo: [],
  handouts: [],
  played: null,
  dramaticBypassed: false,
  extra: false,
  ...extra
});

/** Intel Phase played; story scene 2 (Docks) being played; Cellar (3, dramatic) and Rooftop (4) to come. */
export function mission(change = {}) {
  return completeMissionRecord({
    name: "Cold Lantern",
    state: "active",
    active: true,
    scenesPlayed: 1,
    objectives: [
      { id: "o1", name: "Board the ship", grade: 2, complete: false },
      { id: "o2", name: "Find the manifest", grade: 1, complete: false }
    ],
    antagonists: [
      { id: "kray", name: "Dr. Kray", full: true, encountered: false },
      { id: "guard", name: "Dock guard", xp: 20, encountered: false },
      { id: "notary", name: "The Notary", full: true, encountered: false }
    ],
    security: [{ id: "alarm", key: "sec1", name: "Alarm grid", xp: 50 }],
    storyScenes: {
      a0: scene(0, "", { kind: "intel", played: begun(1, { counted: false, closed: true }) }),
      a1: scene(1, "Arrival", { objectives: ["o1"], played: begun(2, { closed: true }) }),
      a2: scene(2, "Docks at night", {
        objectives: ["o1", "o2"],
        complications: ["sec1"],
        antagonists: [{ key: "kray" }, { key: "guard" }, { key: "notary" }],
        maps: ["m2"],
        played: begun(3)
      }),
      a3: scene(3, "Cellar", { kind: "dramatic", maps: ["m3"], objectives: ["o2"], antagonists: [{ key: "guard" }] }),
      a4: scene(4, "Rooftop escape", { complications: ["sec1"] })
    },
    ...change
  });
}
