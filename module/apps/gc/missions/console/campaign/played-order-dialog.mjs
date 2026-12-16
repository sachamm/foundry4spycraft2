/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Played order and dates… dialog (docs/design/gc-console.md 6.1): the old filed missions in one list, each with
 * its season, year, month and team; Up and Down (or Alt+Up and Alt+Down) move a row, "Order by the dates given" sorts
 * by the dates typed, Save writes it all in one `setPlayedOrder`. The rules are in played-order.mjs.
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { formValues, systemDialog } from "../../../../dialog-theme.mjs";
import { monthLabel } from "../../dates.mjs";
import { missionOp } from "../../ops.mjs";
import { sortedSeasons } from "../../seasons.mjs";
import { legacyRows, orderByDates } from "./played-order.mjs";

export const PLAYED_ORDER_TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/campaign/played-order.hbs";

/** What the template draws. */
export function playedOrderContext(world) {
  const rows = legacyRows(world.missions),
    seasons = sortedSeasons(world.seasons ?? {}),
    agents = world.agents ?? [];
  const call = agent => String(agent.codename ?? "").trim() || agent.name;
  return {
    empty: !rows.length,
    rows: rows.map((row, index) => ({
      ...row,
      place: index + 1,
      year: row.year ?? "",
      seasons: [
        { value: "", label: loc`No season`, selected: !row.seasonId },
        // A season no longer in the list stays as stored unless the GC picks another.
        ...(row.seasonId && !seasons.some(season => season.id === row.seasonId)
          ? [{ value: row.seasonId, label: loc`Unknown season`, selected: true }]
          : []),
        ...seasons.map(season => ({ value: season.id, label: season.name, selected: season.id === row.seasonId }))
      ],
      months: [
        { value: "", label: "", selected: !row.month },
        ...Array.from({ length: 12 }, (_, at) => ({
          value: String(at + 1),
          label: monthLabel(at + 1),
          selected: row.month === at + 1
        }))
      ],
      agents: agents.map(agent => ({ id: agent.id, label: call(agent), ticked: row.team.includes(agent.id) }))
    })),
    t: {
      intro: loc`Missions filed before this console, in played order. Move and date them, tick who went; Save numbers them 1 to ${rows.length}.`,
      empty: loc`No old missions to order: every filed mission was played with this console.`,
      byDates: loc`Order by the dates given`,
      byDatesHint: loc`Sorts the dated missions by year and month; undated ones keep their places`,
      up: loc`Up`,
      down: loc`Down`,
      season: loc`Season`,
      year: loc`Year`,
      month: loc`Month`,
      team: loc`Team`
    }
  };
}

/** A whole year from 1 to 9999, or null: the same test saving applies, so sorting and saving agree. */
const yearValue = value => {
  const year = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
  return Number.isSafeInteger(year) && year >= 1 && year <= 9999 ? year : null;
};

/** The rows as the form holds them now, in the order they are drawn. */
export function playedOrderForm(form) {
  const values = formValues(form);
  return [...form.querySelectorAll("[data-played-row]")].map(item => {
    const id = item.dataset.playedRow,
      read = key => values[`${id}.${key}`];
    return {
      journalId: id,
      seasonId: read("seasonId") || null,
      date: { year: yearValue(read("year")), month: Number(read("month")) || null },
      team: Object.keys(values)
        .filter(key => key.startsWith(`${id}.team.`) && values[key] === true)
        .map(key => key.slice(`${id}.team.`.length)),
      // The agents the row had a box for; a stored member without one (a deleted agent, a companion) is kept.
      shown: Object.keys(values)
        .filter(key => key.startsWith(`${id}.team.`))
        .map(key => key.slice(`${id}.team.`.length))
    };
  });
}

/** Up, Down, Alt+arrows and "Order by the dates given", on the drawn list. */
export function wirePlayedOrder(root) {
  const form = root?.querySelector?.("form") ?? root,
    list = form?.querySelector?.(".gc-played-list");
  if (!list || list.dataset.wired) return;
  list.dataset.wired = "true";
  const renumber = () =>
    [...list.children].forEach((item, index) => {
      const place = item.querySelector(".gc-played-place");
      if (place) place.textContent = String(index + 1);
    });
  const move = (item, step) => {
    const other = step < 0 ? item.previousElementSibling : item.nextElementSibling;
    if (!other) return;
    if (step < 0) list.insertBefore(item, other);
    else list.insertBefore(other, item);
    renumber();
  };
  list.addEventListener("click", event => {
    const button = event.target.closest?.("[data-played-move]");
    if (!button) return;
    const item = button.closest("[data-played-row]");
    move(item, Number(button.dataset.playedMove));
    button.focus();
  });
  list.addEventListener("keydown", event => {
    if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    const item = event.target.closest?.("[data-played-row]");
    if (!item) return;
    event.preventDefault();
    move(item, event.key === "ArrowUp" ? -1 : 1);
    event.target.focus();
  });
  form.querySelector("[data-played-by-dates]")?.addEventListener("click", () => {
    const rows = playedOrderForm(form).map(row => ({ id: row.journalId, year: row.date.year, month: row.date.month }));
    const items = new Map([...list.children].map(item => [item.dataset.playedRow, item]));
    for (const row of orderByDates(rows)) list.append(items.get(row.id));
    renumber();
  });
}

/** Open the dialog; true when saved. */
export async function openPlayedOrder(world, { dialog = systemDialog.input } = {}) {
  const context = playedOrderContext(world);
  if (context.empty) throw new Refusal(context.t.empty);
  let rows = null;
  const answer = await dialog({
    window: { title: loc`Played order and dates` },
    rejectClose: false,
    position: { width: 640 },
    content: await foundry.applications.handlebars.renderTemplate(PLAYED_ORDER_TEMPLATE, context),
    ok: {
      label: loc`Save`,
      callback: (event, button) => {
        rows = playedOrderForm(button.form);
        return rows;
      }
    },
    render: (event, app) => wirePlayedOrder(app?.element ?? event?.target)
  });
  if (!answer || !rows) return false;
  // What each row showed when the dialog opened, so only the fields the GC changed are written.
  const opened = new Map(legacyRows(world.missions).map(row => [row.id, row])),
    records = new Map((world.missions ?? []).map(mission => [mission.id, mission.record]));
  for (const row of rows) {
    const was = opened.get(row.journalId);
    // The whole stored date (day and hour too), so another GC's change to either is noticed.
    if (was) row.was = { seasonId: was.seasonId, date: records.get(row.journalId)?.date ?? null, team: was.team };
  }
  const result = await missionOp("setPlayedOrder", { rows, opened: [...opened.keys()] });
  if (result?.cancelled) return false;
  if (!result?.ok) throw new Refusal(result?.message || loc`The change could not be made (${result?.status ?? "?"}).`);
  return true;
}
