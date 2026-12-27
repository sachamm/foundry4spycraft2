/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Prep's lower sections (docs/design/gc-console.md, 6.3): Objectives, Antagonists, Complications, and Notes and
 * More mission tools, as a pure function of the mission record. Objectives say "secondary" and where they are
 * listed ("In: 1, 4").
 */
import { countNoun, loc } from "../../../../../i18n.mjs";
import { GC_CORE_DATA as GC_DATA } from "../../../../../rules/gc-core-tables.mjs";
import { rowKey, storyScenesOf } from "../../counts.mjs";
import { GRADE_MAX } from "./rows.mjs";

const M = GC_DATA.core.mission;
const ROMAN = [null, "I", "II", "III", "IV", "V"];
const signed = xp => (xp > 0 ? `+${xp}` : xp < 0 ? `−${Math.abs(xp)}` : "0");
const xpText = xp => loc`${Math.round(xp).toLocaleString("en-US")} XP`;

/** "In: 1, 4" for a row listed in story scenes 1 and 4; "In no story scene" when none lists it. */
export function listedIn(record, list, key) {
  const numbered = storyScenesOf(record).filter(scene => scene.kind !== "intel" && !scene.extra),
    places = [];
  for (const scene of storyScenesOf(record)) {
    const listed = (scene[list] ?? []).some(entry => (list === "antagonists" ? entry?.key : entry) === key);
    if (!listed) continue;
    const number = numbered.findIndex(entry => entry.id === scene.id) + 1;
    places.push(scene.kind === "intel" ? loc`Intel` : number ? String(number) : loc`extra`);
  }
  return places.length ? loc`In: ${places.join(", ")}` : loc`In no story scene`;
}

/** The XP of one group of `missionBaseXP` rows, or of several. */
const groupXP = (rows, ...groups) =>
  rows.filter(row => groups.includes(row.group)).reduce((sum, row) => sum + row.xp, 0);

const kindOf = npc =>
  npc.full ? loc`full special` : npc.promoted ? loc`promoted` : npc.type === "special" ? loc`special` : loc`standard`;

/** A complication row of each list the record keeps, with the name its catalog gives it. */
function complicationRows(record, lookup = {}) {
  const rows = [];
  const add = (list, entry, name, xp, extra = {}) =>
    rows.push({
      list,
      key: rowKey(entry),
      name,
      detail: Number.isFinite(xp) ? loc`${signed(Math.trunc(xp))} XP` : "",
      ...extra
    });
  const times = entry => Math.max(1, Math.trunc(Number(entry.count)) || 1);
  const named = (name, entry) => (times(entry) > 1 ? loc`${name} × ${times(entry)}` : name);
  for (const entry of (record.qualities ?? []).filter(quality => quality.scripted !== false)) {
    const found = lookup.quality?.(entry.id);
    add("qualities", entry, found?.name ?? entry.id, found?.xp, { kind: loc`campaign quality` });
  }
  for (const entry of record.security ?? [])
    add("security", entry, named(entry.name || entry.id, entry), Number(entry.xp) * times(entry), {
      kind: loc`security`,
      where: listedIn(record, "complications", rowKey(entry))
    });
  for (const entry of record.gearRestrictions ?? []) {
    const found = lookup.gearRestriction?.(entry.id);
    // The names the GC allowed tell two restrictions of one kind apart.
    const allowed = (Array.isArray(entry.names) ? entry.names : []).filter(name => typeof name === "string" && name);
    const name = found?.name ?? entry.id;
    add("gearRestrictions", entry, allowed.length ? loc`${name}: ${allowed.join(", ")}` : name, found?.xp, {
      kind: loc`gear restriction`
    });
  }
  for (const entry of record.exposure ?? []) {
    const found = lookup.exposure?.(entry.id);
    add("exposure", entry, found?.name ?? entry.id, found?.xp, { kind: loc`exposure objective` });
  }
  for (const entry of record.bundle ?? [])
    add(
      "bundle",
      entry,
      named(loc`${entry.name || loc`Gear pick`} (Caliber ${ROMAN[entry.caliber] ?? entry.caliber})`, entry),
      entry.caliber * M.bundle.xpPerCaliber * times(entry),
      { kind: loc`mission bundle` }
    );
  if (Number.isSafeInteger(record.bundleCommonItems) && record.bundleCommonItems > 0)
    rows.push({
      list: "bundleCommonItems",
      key: "bundleCommonItems",
      name: loc`${record.bundleCommonItems} ${countNoun(record.bundleCommonItems, loc`Common Item`, loc`Common Items`)}`,
      detail: loc`${signed(record.bundleCommonItems * M.bundle.commonItemXP)} XP`,
      kind: loc`mission bundle`
    });
  if (record.timeLimit) {
    const xp = record.timeLimit?.ignored ? Math.ceil(M.timeLimitXP / 2) : M.timeLimitXP;
    rows.push({
      list: "timeLimit",
      key: "timeLimit",
      name: loc`Time limit`,
      detail: loc`${signed(xp)} XP`,
      kind: loc`time limit`
    });
  }
  for (const entry of record.otherComplications ?? [])
    add("otherComplications", entry, entry.name || loc`Complication`, Number(entry.xp), {
      kind: "",
      canEdit: true,
      where: listedIn(record, "complications", rowKey(entry))
    });
  for (const entry of record.scriptedEvents ?? []) {
    const dice = Number(entry.dice ?? entry.cost);
    add("scriptedEvents", entry, entry.name || loc`Event`, null, {
      kind:
        Number.isFinite(dice) && dice > 0
          ? loc`scripted event, ${dice} GC ${dice === 1 ? loc`die` : loc`dice`}`
          : loc`scripted event`,
      where: listedIn(record, "events", rowKey(entry))
    });
  }
  return rows;
}

/** The rare tools Prep offers when their owner has registered them: `[action, label, hint]`. */
const TOOLS = () => [["raiseCaliber", loc`Raise the Caliber…`, "", "planned"]];

/**
 * @param {object} input
 * @param {object} input.record  the mission record
 * @param {string} input.missionId
 * @param {object[]} [input.xpRows]  `missionBaseXP(...).rows`
 * @param {object} [input.lookup]  the catalog `missionBaseXP` reads names and XP from
 * @param {object} [input.open]  the GC's own open and closed sections
 * @param {object|null} [input.guide]  the first mission guide's fact (`canShow`)
 * @param {(name: string) => boolean} [input.has]  whether a console action is registered
 * @param {{ inSetting?: boolean, planned?: boolean }} [input.world]
 */
export function prepSections({
  record,
  missionId,
  xpRows = [],
  lookup = {},
  open = {},
  guide = null,
  has = () => false,
  world = {}
} = {}) {
  const objectives = (record.objectives ?? []).map(entry => {
    const key = rowKey(entry),
      grade = Number.isSafeInteger(entry.grade) ? entry.grade : 1;
    return {
      key,
      name: entry.name || loc`Objective`,
      // The GC's grade above the rules' is kept, with a warning on its row (19.1).
      detail: grade > GRADE_MAX ? loc`grade ${grade}, above the rules' ${GRADE_MAX}` : loc`grade ${grade}`,
      tags: [entry.critical ? loc`critical` : "", entry.secondary ? loc`secondary` : ""].filter(Boolean),
      where: listedIn(record, "objectives", key),
      unlisted: !storyScenesOf(record).some(scene => (scene.objectives ?? []).includes(key))
    };
  });
  const antagonists = (record.antagonists ?? []).map(entry => {
    const key = rowKey(entry),
      perScene = !!(entry.full || entry.promoted);
    return {
      key,
      name: entry.name || loc`Antagonist`,
      detail: perScene || !Number.isFinite(entry.xp) ? kindOf(entry) : loc`${kindOf(entry)}, ${entry.xp} XP`,
      tags: [],
      where: listedIn(record, "antagonists", key),
      unlisted: !storyScenesOf(record).some(scene => (scene.antagonists ?? []).some(listing => listing?.key === key))
    };
  });
  const complications = complicationRows(record, lookup);
  const section = (id, title, rows, xp, empty) => ({
    id,
    summary: loc`${title} (${rows.length})`,
    xp: rows.length ? xpText(xp) : "",
    // An empty section opens on its quick-add line, so the first row takes one Enter (v18 19.3); the GC's own choice wins.
    open: open[id] ?? !rows.length,
    rows,
    none: !rows.length,
    empty
  });
  const tools = TOOLS()
    .filter(([action, , , when]) => has(action) && world[when])
    .map(([action, label, hint]) => ({ action, label, hint, key: missionId }));
  if (guide?.canShow && has("showGuide"))
    tools.push({ action: "showGuide", label: loc`Show the first mission guide`, hint: "", key: missionId });
  return {
    objectives: section(
      "objectives",
      loc`Objectives`,
      objectives,
      groupXP(xpRows, "Objectives"),
      loc`No objectives yet. An objective is something the team must do; each pays its grade × 25 XP (p.431).`
    ),
    antagonists: section(
      "antagonists",
      loc`Antagonists`,
      antagonists,
      groupXP(xpRows, "Antagonists"),
      loc`No antagonists yet. Add the NPCs the team may face; each type pays its XP once a mission (p.441).`
    ),
    complications: section(
      "complications",
      loc`Complications`,
      complications,
      groupXP(xpRows, "Complications", "Mission bundle"),
      loc`No complications yet. They change the base XP when they stand in the team's way (pp.435–439).`
    ),
    more: { open: !!open.more, tools }
  };
}

/** Every string the sections draw that is not the mission's own. */
export const sectionLabels = () => ({
  addObjective: loc`Add objective…`,
  addAntagonist: loc`Add antagonist…`,
  addComplication: loc`Add complication…`,
  edit: loc`Edit`,
  remove: loc`Remove`,
  undo: loc`Undo`,
  more: loc`Notes and More mission tools`,
  gcNotes: loc`Open GC notes`,
  gcNotesHint: loc`A page of the mission's journal that only GCs see`,
  xpBreakdown: loc`Base XP, row by row…`
});
