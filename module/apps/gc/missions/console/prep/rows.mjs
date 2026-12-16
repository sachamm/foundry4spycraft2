/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Adding the mission's rows from the story scene editor (docs/design/gc-console.md, 6.4): an objective or an
 * antagonist is added to the mission and listed in the story scene it was added from, in one operation. Pure, as
 * plan.mjs is; `prep.mjs` registers `ROW_OPS` with the write path.
 *
 *   addObjective   { id, name, grade?, critical?, secondary?, sceneId? }
 *   addAntagonist  { id, name, uuid?, typeKey?, actorName?, xp?, type?, full?, sceneId?, place? }
 *                  An NPC already among the antagonists (the same `uuid`) is not added twice: its row is listed.
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { PLAN_OPS } from "./plan.mjs";
import { rowKey } from "../../counts.mjs";

const WRITES = ["mission", "journal"];
export const NAME_MAX = 120;

const recordOf = current => {
  if (!current?.record) throw new Refusal(loc`That mission's journal is gone.`);
  return current.record;
};
const idOf = value => {
  const id = String(value ?? "");
  if (!id || id.includes(".")) throw new TypeError("A mission row needs an id without a dot.");
  return id;
};
const nameOf = value =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_MAX);
const gradeOf = value => {
  const grade = Math.trunc(Number(value));
  return grade >= 1 && grade <= 5 ? grade : 1;
};

/**
 * An objective typed as one line (6.4): an optional grade 1 to 5 first, then the name, and a closing "!" for a
 * critical one, as in "3 Steal the plans !". A line with no grade is grade 1; an empty line is null.
 */
export function parseObjectiveLine(text) {
  const line = String(text ?? "")
    .trim()
    .replace(/^[-*•]\s*/, "");
  const critical = /\s*!$/.test(line);
  let rest = line.replace(/\s*!$/, "").trim();
  const graded = /^([1-5])(?:\s*[:.)-])?\s+(.+)$/.exec(rest);
  // A grade with no name is not an objective.
  if (/^[1-5]\s*[:.)-]?$/.test(rest)) return null;
  if (graded) rest = graded[2].trim();
  return rest ? { name: nameOf(rest), grade: graded ? Number(graded[1]) : 1, critical } : null;
}

/** List a row just added in the story scene it was added from, with the same rules as any listing (plan.mjs). */
function listed(current, record, sceneId, list, key, extra = {}) {
  if (!sceneId) return record;
  const changes = PLAN_OPS.listInStoryScene.apply({ ...current, record }, { id: sceneId, list, key, ...extra });
  return { ...record, ...changes.record };
}

function addObjective(current, { id, name, grade = 1, critical = false, secondary = false, sceneId = null } = {}) {
  const record = recordOf(current),
    key = idOf(id),
    label = nameOf(name);
  if (!label) throw new Refusal(loc`Name the objective.`);
  if ((record.objectives ?? []).some(entry => entry.id === key))
    throw new Refusal(loc`That objective is already in the mission.`);
  const objective = {
    id: key,
    name: label,
    grade: gradeOf(grade),
    critical: !!critical,
    secondary: !!secondary,
    complete: false,
    scenes: 1
  };
  const next = listed(
    current,
    { ...record, objectives: [...(record.objectives ?? []), objective] },
    sceneId,
    "objectives",
    key
  );
  return {
    record: { objectives: next.objectives, ...(sceneId ? { storyScenes: next.storyScenes } : {}) },
    result: { id: key, name: label }
  };
}

function addAntagonist(
  current,
  {
    id,
    name,
    uuid = null,
    typeKey = null,
    actorName = null,
    xp = 0,
    type = "standard",
    full = false,
    sceneId = null,
    place
  } = {}
) {
  const record = recordOf(current),
    before = record.antagonists ?? [],
    // The same actor, or a world copy of the compendium NPC a row was added from (its typeKey is that row's uuid).
    // Either may come first; a token's own actor stays its own row.
    sameType = entry =>
      !!typeKey && (entry.uuid === typeKey || (entry.typeKey === typeKey && !String(entry.uuid).includes(".Token."))),
    known = uuid
      ? (before.find(entry => entry.uuid === uuid) ??
        (String(uuid).includes(".Token.") ? null : before.find(sameType)) ??
        null)
      : null,
    key = known ? rowKey(known) : idOf(id);
  let antagonists = before;
  // Found through its type, a world copy's row takes the actor picked now (the copy it had may be gone); the row's id
  // and what it recorded stay. A compendium row keeps its compendium uuid.
  // A row keyed by its uuid (an old row with no id) is not rebound: its key, listings and results would be lost.
  if (
    known &&
    uuid &&
    known.uuid !== uuid &&
    known.uuid &&
    !String(known.uuid).startsWith("Compendium.") &&
    key &&
    rowKey({ ...known, uuid }) === key
  )
    antagonists = before.map(entry => (entry === known ? { ...entry, uuid } : entry));
  if (!known) {
    const label = nameOf(name);
    if (!label) throw new Refusal(loc`Choose an NPC, or name the antagonist.`);
    if (before.some(entry => entry.id === key)) throw new Refusal(loc`That antagonist is already in the mission.`);
    const reward = Number(xp);
    antagonists = [
      ...before,
      {
        id: key,
        uuid: uuid || null,
        typeKey: typeKey || uuid || null,
        name: label,
        actorName: actorName || null,
        xp: Number.isFinite(reward) && reward >= 0 ? Math.trunc(reward) : 0,
        type: type === "special" ? "special" : "standard",
        full: !!full,
        scenes: 1,
        encountered: false
      }
    ];
  }
  const next = listed(current, { ...record, antagonists }, sceneId, "antagonists", key, { place });
  return {
    record: {
      ...(antagonists === before ? {} : { antagonists }),
      ...(sceneId ? { storyScenes: next.storyScenes } : {})
    },
    result: { id: key, name: known?.name ?? nameOf(name), reused: !!known }
  };
}

export const ROW_OPS = Object.freeze(
  Object.fromEntries(
    Object.entries({ addObjective, addAntagonist }).map(([name, apply]) => [
      name,
      Object.freeze({ writes: WRITES, apply })
    ])
  )
);
