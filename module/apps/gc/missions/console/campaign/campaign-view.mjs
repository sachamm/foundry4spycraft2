/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * What the Campaign view lists, as pure functions of plain data (docs/design/gc-console.md 6.1): mission rows in
 * their groups, the filters, the two sorts, the fold, each row's menu and the season rows. No Foundry, so the Node
 * tests and the layout tests use them as the view does.
 *
 * A mission comes in as `{ id, name, record, deleted?, notes?, toSettle? }`: `record` shaped as plan 11.1 (from
 * `missionRecordOf`), `deleted` true when its journal is in Deleted missions, `notes` the count of its ordinary
 * journal pages that hold text, `toSettle` how many of its team still have this mission to settle.
 */
import { countNoun, loc } from "../../../../../i18n.mjs";
import { SUMMARY_PAGE_ID } from "../../copies.mjs";
import { missionState } from "../../record.mjs";
import { calendarDate, missionDatesLabel, missionYear } from "../../dates.mjs";
import {
  normalSeason,
  seasonFixedYear,
  seasonHasHistorical,
  seasonIsFlashback,
  sortedSeasons
} from "../../seasons.mjs";
import { numberedStoryScenes, stateChip } from "../shell-view.mjs";

/** Planned rows shown before "+N more": 7, or 6 beside an in-play row or a Deleted group, or 4 under the guide. */
export const PLANNED_FOLD = Object.freeze({ plain: 7, beside: 6, guide: 4 });
/** In-world date order shows this many rows a page. */
export const TIMELINE_PAGE = 25;
export const CAMPAIGN_SORTS = Object.freeze(["planned", "date"]);

const text = value => String(value ?? "").trim();
const byOrder = key => (a, b) =>
  (Number(a.record?.[key]) || 0) - (Number(b.record?.[key]) || 0) || a.name.localeCompare(b.name);

/** A stored decade as a number, null for none. Years 1 to 9 are decade 0, which is not "no decade". */
const decadeOf = value => {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const decade = Number(value);
  return Number.isSafeInteger(decade) && decade >= 0 ? decade : null;
};

/** The view's own choices, completed: filters, sort, what is unfolded and the page of the date order. */
export function campaignChoices(stored = {}) {
  return {
    season: text(stored?.season),
    decade: decadeOf(stored?.decade),
    sort: CAMPAIGN_SORTS.includes(stored?.sort) ? stored.sort : "planned",
    allPlanned: stored?.allPlanned === true,
    filed: stored?.filed === true,
    deleted: stored?.deleted === true,
    // The view's own sections: Missions starts open, the others closed.
    missions: stored?.missions !== false,
    seasons: stored?.seasons === true,
    agents: stored?.agents === true,
    organizations: stored?.organizations === true,
    page: Math.max(0, Number.parseInt(stored?.page, 10) || 0)
  };
}

/**
 * The year a mission is set in, for the decade filter and the date order. This is where it sits in the world's
 * time, not the year its prices follow: its own year, or the fixed year of a season played as a flashback; else
 * the year of its date; and only an undated mission falls back on its season's fixed year.
 */
export function missionSetYear(record, season = null) {
  const own = Number(record?.ownYear);
  if (Number.isSafeInteger(own) && own >= 1 && own <= 9999) return own;
  if (seasonIsFlashback(season)) return seasonFixedYear(season) ?? calendarDate(record?.date).year ?? null;
  return calendarDate(record?.date).year ?? missionYear(record, season) ?? null;
}

/**
 * The time between two timeline dates when it is more than a year, else null: `{ whole }`, the whole years passed.
 * It is measured with the parts both dates have, so January 1962 to December 1963 is over a year and two bare
 * years one apart are not.
 */
export function yearsBetween(from, to) {
  if (!(from.month && to.month)) {
    const whole = to.year - from.year;
    return whole > 1 ? { whole } : null;
  }
  const days = from.day && to.day ? to.day - from.day : 0,
    months = (to.year - from.year) * 12 + (to.month - from.month) - (days < 0 ? 1 : 0),
    whole = Math.floor(months / 12),
    more = months % 12 > 0 || days !== 0;
  return whole > 1 || (whole === 1 && more) ? { whole } : null;
}

/** Where a mission sits on the one timeline: `{ year, month, day }`, parts it lacks null; null when undated. */
export function timelineDate(record, season = null) {
  const year = missionSetYear(record, season);
  if (year === null || year === undefined) return null;
  const date = calendarDate(record?.date),
    own = date.year === year;
  return { year, month: own ? (date.month ?? null) : null, day: own ? (date.day ?? null) : null };
}

const rewardKey = period => encodeURIComponent(String(period)).replaceAll(".", "%2E");
/**
 * How many of a Filed mission's team still have it to settle (plan 6.5): an agent with no reward under the record's
 * `periodKey`, or one that Resume mission reopened, and not waived. A deleted actor never owes.
 * @param {object} record
 * @param {(actorId: string) => object|null} rewardsOf  the actor's `missionXPRewards`, or null when the actor is gone
 */
export function teamToSettle(record, rewardsOf) {
  return teamOwing(record, rewardsOf).length;
}

/** The ids `teamToSettle` counts. */
export function teamOwing(record, rewardsOf) {
  if (!record || missionState(record) !== "filed" || !record.periodKey) return [];
  const key = rewardKey(record.periodKey);
  return [...new Set(Array.isArray(record.team) ? record.team : [])].filter(id => {
    const rewards = rewardsOf(id);
    if (rewards === null || rewards === undefined || record.settleWaived?.[id]) return false;
    const reward = rewards[key];
    return !reward || reward.reopened === true;
  });
}

/** A story-scene count as a row says it: "4 story scenes", "2 of 4 played". */
function planDetail(record, state, notes) {
  const numbered = numberedStoryScenes(record),
    played = numbered.filter(scene => scene.played).length;
  if (state !== "planned" && numbered.length) return loc`${played} of ${numbered.length} played`;
  if (numbered.length)
    return loc`${numbered.length} ${countNoun(numbered.length, loc`story scene`, loc`story scenes`)}`;
  if (notes > 0) return loc`${notes} ${countNoun(notes, loc`note`, loc`notes`)}`;
  return state === "planned" ? loc`no plan yet` : "";
}

/**
 * A row's menu (6.1), in order. Entries: `{ id, label, hint?, danger? }`; the view maps `id` to what it does.
 * @param {object} row  `{ state, deleted, isSetting, hasMapsFolder }`
 * @param {object} [options]
 * @param {boolean} [options.reorder]  the list is in planned order, so a Planned row can move to the top
 * @param {boolean} [options.first]  the row is already the first Planned one
 * @param {boolean} [options.canUndoFile]  Undo file exists in this build
 */
export function missionMenu(row, { reorder = false, first = false, canUndoFile = false } = {}) {
  if (row.deleted) return [{ id: "restore", label: loc`Restore` }];
  const items = [
    { id: "open", label: loc`Open in Prep` },
    { id: "details", label: loc`Edit details…` }
  ];
  if (row.state === "planned") items.push({ id: "start", label: loc`Start mission…` });
  items.push(
    { id: "duplicate", label: loc`Duplicate` },
    { id: "export", label: loc`Export JSON…` },
    { id: "journal", label: loc`Open journal` }
  );
  if (row.hasMapsFolder) items.push({ id: "maps", label: loc`Open maps folder` });
  if (row.state === "planned" && reorder && !first) items.push({ id: "top", label: loc`Move to top` });
  if (row.state === "filed" && row.isSetting && canUndoFile) items.push({ id: "undoFile", label: loc`Undo file` });
  items.push({ id: "delete", label: loc`Delete…`, danger: true });
  return items;
}

/** Why a mission cannot be deleted now, or "" (4.2): the one in play, and the last filed until the next Start. */
export function deleteRefusal(row) {
  if (row.deleted) return loc`${row.name} is already in Deleted missions.`;
  if (!row.isSetting) return "";
  if (row.state === "filed") return loc`${row.name} still holds its Undo file. It can be deleted after the next Start.`;
  return loc`${row.name} is in play. End and file it first; a filed mission can be deleted after the next Start.`;
}

/**
 * Everything the Missions section draws.
 * @param {object} input
 * @param {{id: string, name: string, record: object, deleted?: boolean, notes?: number, toSettle?: number}[]} input.missions
 * @param {object} [input.seasons]  the `seasons` setting
 * @param {string|null} [input.settingId]  the journal id the `mission` setting holds
 * @param {object} [input.choices]  the view's choices (see `campaignChoices`)
 * @param {boolean} [input.guide]  the first mission guide is shown above the list
 * @param {boolean} [input.canUndoFile]
 */
export function campaignMissions({
  missions = [],
  seasons = {},
  settingId = null,
  choices = {},
  guide = false,
  canUndoFile = false
} = {}) {
  const chosen = campaignChoices(choices);
  // A season deleted while it was the filter is no filter: the list would say nothing matches with no way to see why.
  if (chosen.season && !seasons?.[chosen.season]) chosen.season = "";
  const seasonOf = id => (seasons?.[id] ? { id, ...normalSeason(seasons[id]) } : null);
  const names = new Map();
  for (const mission of missions) if (!mission.deleted) names.set(mission.name, (names.get(mission.name) ?? 0) + 1);

  const base = missions.map(mission => {
    const record = mission.record ?? {},
      state = missionState(record),
      season = seasonOf(record.seasonId),
      code = text(record.code),
      // Two rows with one name both show their codes, so the GC can tell them apart.
      label = names.get(mission.name) > 1 && code ? loc`${mission.name} (${code})` : mission.name,
      date = missionDatesLabel(record, season),
      year = missionSetYear(record, season),
      toSettle = state === "filed" ? Math.max(0, Number(mission.toSettle) || 0) : 0;
    return {
      id: mission.id,
      name: mission.name,
      label,
      code,
      record,
      state,
      chip: stateChip(state),
      deleted: mission.deleted === true,
      isSetting: !!settingId && mission.id === settingId,
      hasMapsFolder: !!record.mapsFolderId,
      seasonId: record.seasonId ?? null,
      year,
      decade: Number.isSafeInteger(year) ? Math.floor(year / 10) * 10 : null,
      when: timelineDate(record, season),
      date,
      // An old filed record that was never dated says so, and is dated in "Played order and dates…".
      undated: record.legacy === true && !date,
      detail: toSettle ? loc`${toSettle} to settle` : planDetail(record, state, Number(mission.notes) || 0),
      toSettle
    };
  });

  const live = base.filter(row => !row.deleted),
    // The chosen decade stays in the list when its last mission is gone, so the filter can be seen and cleared.
    decades = [...new Set([...live.map(row => row.decade), chosen.decade].filter(decade => decade !== null))].sort(
      (a, b) => a - b
    ),
    usedSeasons = new Set(live.map(row => row.seasonId).filter(Boolean));
  const passes = row =>
    (!chosen.season || row.seasonId === chosen.season) && (chosen.decade === null || row.decade === chosen.decade);
  const shown = live.filter(passes),
    filtered = !!chosen.season || chosen.decade !== null;

  const planned = shown.filter(row => row.state === "planned").sort(byOrder("order")),
    inPlay = shown.filter(row => row.state === "active" || row.state === "ended"),
    filed = shown.filter(row => row.state === "filed").sort(byOrder("playedOrder")),
    deleted = base.filter(row => row.deleted).sort((a, b) => a.name.localeCompare(b.name));
  const menus = rows =>
    rows.map(row => ({
      ...row,
      menu: missionMenu(row, {
        reorder: chosen.sort === "planned" && !filtered,
        first: planned[0]?.id === row.id,
        canUndoFile
      })
    }));
  const finish = rows => menus(rows).map(({ record: _record, ...row }) => row);
  // Every row by id, drawn or not, for the row menu and the actions.
  const index = Object.fromEntries(menus(base).map(({ record: _record, ...row }) => [row.id, row]));

  const fold = guide ? PLANNED_FOLD.guide : inPlay.length || deleted.length ? PLANNED_FOLD.beside : PLANNED_FOLD.plain,
    plannedShown = chosen.allPlanned || planned.length <= fold ? planned : planned.slice(0, fold),
    more = planned.length - plannedShown.length;
  const owing = filed.filter(row => row.toSettle),
    filedNote =
      owing.length === 1
        ? loc`${owing[0].label}: ${owing[0].toSettle} to settle`
        : owing.length
          ? loc`${owing.length} missions to settle`
          : "";

  const result = {
    index,
    total: live.length,
    empty: !live.length,
    noMatch: filtered && !shown.length && !!live.length,
    filtered,
    sortBy: chosen.sort,
    // Planned order can be changed by hand only when the list is whole and in that order.
    reorder: chosen.sort === "planned" && !filtered,
    seasonOptions: [
      { value: "", label: loc`All seasons`, selected: !chosen.season },
      ...sortedSeasons(seasons)
        .filter(season => usedSeasons.has(season.id) || season.id === chosen.season)
        .map(season => ({ value: season.id, label: season.name, selected: season.id === chosen.season }))
    ],
    decadeOptions: [
      { value: "", label: loc`All decades`, selected: chosen.decade === null },
      ...decades.map(decade => ({ value: String(decade), label: loc`${decade}s`, selected: decade === chosen.decade }))
    ],
    sortOptions: [
      { value: "planned", label: loc`Sort: Planned order`, selected: chosen.sort === "planned" },
      { value: "date", label: loc`Sort: In-world date`, selected: chosen.sort === "date" }
    ],
    deleted: { count: deleted.length, open: chosen.deleted, rows: chosen.deleted ? finish(deleted) : [] }
  };
  const deletedGroup = {
    id: "deleted",
    fold: true,
    title: loc`Deleted (${deleted.length})`,
    label: loc`Deleted missions`,
    open: chosen.deleted,
    rows: result.deleted.rows
  };
  const drawn = groups => groups.filter(group => (group.fold ? group.count !== 0 && group.title : group.rows.length));
  if (chosen.sort === "date") {
    const timeline = missionTimeline(menus(shown), chosen.page);
    return {
      ...result,
      timeline,
      groups: drawn([
        {
          id: "timeline",
          label: loc`Missions by in-world date`,
          rows: timeline.lines,
          pager: timeline.paged ? timeline : null
        },
        { ...deletedGroup, count: deleted.length }
      ])
    };
  }
  const plannedRows = finish(plannedShown),
    filedRows = chosen.filed ? finish(filed) : [];
  return {
    ...result,
    groups: drawn([
      { id: "inplay", label: loc`Mission in play`, rows: finish(inPlay) },
      {
        id: "planned",
        label: loc`Planned missions, in planned order`,
        rows: plannedRows,
        reorder: result.reorder,
        more: more > 0 ? loc`+${more} more` : ""
      },
      {
        id: "filed",
        fold: true,
        count: filed.length,
        title: loc`Filed (${filed.length})`,
        label: loc`Filed missions, in played order`,
        note: filedNote,
        open: chosen.filed,
        rows: filedRows,
        // Always offered: the old missions the migration filed are dated and ordered here (6.1, 11.3).
        playedOrder: true
      },
      { ...deletedGroup, count: deleted.length }
    ]),
    inPlay: finish(inPlay),
    planned: plannedRows,
    more,
    moreLabel: more > 0 ? loc`+${more} more` : "",
    filed: {
      count: filed.length,
      open: chosen.filed,
      note: filedNote,
      // Filed rows are drawn only once the group is opened (plan 13).
      rows: filedRows
    }
  };
}

/**
 * The row Start names, from what the list shows: the first Planned mission by planned order, but only while the
 * filters show it, so the button never starts a mission the GC cannot see. Its label carries the code when two
 * missions share the name, as the row does.
 */
export function shownStartRow(list, missionId) {
  if (!missionId) return null;
  for (const group of list?.groups ?? []) {
    if (group.id === "deleted") continue;
    const row = (group.rows ?? []).find(line => line?.id === missionId && !line.deleted);
    if (row) return row;
  }
  return null;
}

/**
 * One timeline of every shown mission by in-world date, a page at a time; undated ones come last. A gap of more
 * than a year between neighbours is marked by a `{ gap: text }` line.
 */
export function missionTimeline(rows, page = 0) {
  const dated = rows
      .filter(row => row.when)
      // A year before any month of it, a month before any day of it: one total order (compareDates alone answers 0
      // between "Oct 1962" and "5 Oct 1962", which would make the sort depend on the names around them).
      .sort(
        (a, b) =>
          a.when.year - b.when.year ||
          (a.when.month ?? 0) - (b.when.month ?? 0) ||
          (a.when.day ?? 0) - (b.when.day ?? 0) ||
          a.name.localeCompare(b.name)
      ),
    undated = rows.filter(row => !row.when).sort((a, b) => a.name.localeCompare(b.name)),
    all = [...dated, ...undated],
    pages = Math.max(1, Math.ceil(all.length / TIMELINE_PAGE)),
    at = Math.min(Math.max(0, page), pages - 1),
    slice = all.slice(at * TIMELINE_PAGE, (at + 1) * TIMELINE_PAGE),
    lines = [];
  slice.forEach((row, index) => {
    const before = index ? slice[index - 1] : at ? all[at * TIMELINE_PAGE - 1] : null;
    const years = before?.when && row.when ? yearsBetween(before.when, row.when) : null;
    if (years) {
      lines.push({ gap: years.whole > 1 ? loc`${years.whole} years pass` : loc`Over a year passes` });
    } else if (!row.when && (!before || before.when)) lines.push({ gap: loc`No in-world date` });
    const { record: _record, ...rest } = row;
    lines.push(rest);
  });
  return {
    lines,
    page: at,
    pages,
    paged: pages > 1,
    pageLabel: loc`Page ${at + 1} of ${pages}`,
    hasPrevious: at > 0,
    hasNext: at < pages - 1,
    // The buttons name the page they go to, counted from the page shown (the stored one may be past the end).
    previousPage: Math.max(0, at - 1),
    nextPage: Math.min(pages - 1, at + 1)
  };
}

/**
 * The planned order after one mission moves: `{ changes: { [id]: order }, place, of }`, renumbering 1..N only the
 * missions whose number changes. `to` is the new index among the Planned missions; out of range is clamped.
 * @param {{id: string, order: number, name?: string}[]} planned  the Planned missions, in any order
 */
export function plannedOrderAfterMove(planned, id, to) {
  const list = [...planned].sort(
      (a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || text(a.name).localeCompare(text(b.name))
    ),
    from = list.findIndex(entry => entry.id === id);
  if (from < 0) return { changes: {}, place: 0, of: list.length };
  const target = Math.min(list.length - 1, Math.max(0, Number.parseInt(to, 10) || 0)),
    [moved] = list.splice(from, 1);
  list.splice(target, 0, moved);
  const changes = {};
  list.forEach((entry, index) => {
    if (entry.order !== index + 1) changes[entry.id] = index + 1;
  });
  return { changes: from === target ? {} : changes, place: target + 1, of: list.length };
}

/** The Seasons section's rows: name, Historical year, qualities, how many missions, "in force". */
export function seasonRows({ seasons = {}, campaign = {}, missions = [], qualityName = id => id } = {}) {
  const counts = new Map();
  for (const mission of missions) {
    if (mission.deleted) continue;
    const id = mission.record?.seasonId ?? null;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return sortedSeasons(seasons).map(season => {
    const fixed = seasonFixedYear(season),
      count = counts.get(season.id) ?? 0,
      qualities = season.qualities.map(id => qualityName(id)).filter(Boolean);
    return {
      id: season.id,
      name: season.name,
      inForce: campaign?.seasonId === season.id,
      inForceLabel: campaign?.seasonId === season.id ? loc`in force` : "",
      year: fixed !== null ? String(fixed) : seasonHasHistorical(season) ? loc`each mission's date` : "",
      qualities: qualities.length ? qualities.join(", ") : loc`no qualities`,
      missions: loc`${count} ${countNoun(count, loc`mission`, loc`missions`)}`
    };
  });
}

/** The page a mission's journal opens at: a Filed one at its summary; else the GC notes, the Briefing, the summary. */
export function journalOpenPage(record, pages = []) {
  const has = id => !!id && pages.some(page => page.id === id);
  if (missionState(record ?? {}) === "filed" && has(SUMMARY_PAGE_ID)) return SUMMARY_PAGE_ID;
  const notes = pages.find(page => page.flags?.spycraft2?.gcNotes === true)?.id,
    briefing = Object.values(record?.storyScenes ?? {}).find(scene => scene?.kind === "intel")?.notesPageId;
  return [notes, briefing, SUMMARY_PAGE_ID].find(has) ?? null;
}

/** The Actor a drag carries (Foundry's `{ type: "Actor", uuid }` drag data), or null for anything else. */
export function droppedActorUuid(text) {
  let data;
  try {
    data = JSON.parse(text || "null");
  } catch {
    return null;
  }
  return data?.type === "Actor" && typeof data.uuid === "string" && data.uuid ? data.uuid : null;
}
