/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Campaign view's Agents section (docs/design/gc-console.md 6.1), as pure functions of plain data: a row per
 * agent with its call name, level, the standing its affiliation pays in, a burned or targeted chip (p.440) and how
 * many missions it has played; the next mission's team first. A row opens the agent's sheet.
 *
 * Agents come from `campaignWorld().agents`: `{ id, name, codename, level, hasPlayer, standing, openInjuries }`, where `standing` is
 * `standingStatus(system)` (`{ currency, value, burned, liquidation }`) or null.
 */
import { loc } from "../../../../../i18n.mjs";
import { missionState } from "../../record.mjs";

const text = value => String(value ?? "").trim();

/** The team of the mission played next: the setting's, else the first Planned one; [] when none. */
export function nextTeam({ missions = [], settingId = null } = {}) {
  const live = missions.filter(mission => !mission.deleted),
    setting = live.find(mission => mission.id === settingId && missionState(mission.record) !== "filed");
  if (setting) return [...(setting.record?.team ?? [])];
  const first = live
    .filter(mission => missionState(mission.record) === "planned")
    .sort((a, b) => (Number(a.record?.order) || 0) - (Number(b.record?.order) || 0))[0];
  return [...(first?.record?.team ?? [])];
}

const money = value => `${value < 0 ? "-" : ""}$${Math.abs(Math.round(value)).toLocaleString("en-US")}`;

/** The standing an agent pays in, as a short label: "Rep 12" or "$250,000". */
export function standingLabel(standing) {
  if (!standing || !Number.isFinite(standing.value)) return "";
  return standing.currency === "netWorth" ? money(standing.value) : loc`Rep ${standing.value}`;
}

/** Open critical injuries as a short label: "1 injury", "2 injuries", or "" for none (or unknown). */
export function injuriesLabel(count) {
  if (!Number.isSafeInteger(count) || count <= 0) return "";
  return count === 1 ? loc`1 injury` : loc`${count} injuries`;
}

/**
 * The Agents section's rows.
 * @param {{ agents?: object[], missions?: object[], settingId?: string|null }} world
 * @returns {{ rows: object[], total: number, nextCount: number }}
 */
export function agentRows({ agents = [], missions = [], settingId = null } = {}) {
  const next = new Set(nextTeam({ missions, settingId })),
    played = new Map();
  for (const mission of missions) {
    if (mission.deleted || missionState(mission.record) === "planned") continue;
    for (const id of new Set(mission.record?.team ?? [])) played.set(id, (played.get(id) ?? 0) + 1);
  }
  const rows = agents.map(agent => {
    const call = text(agent.codename),
      name = text(agent.name),
      count = played.get(agent.id) ?? 0,
      standing = agent.standing ?? null;
    return {
      id: agent.id,
      label: call && call !== name ? call : name,
      fullName: call && call !== name ? name : "",
      level: Number.isSafeInteger(agent.level) && agent.level > 0 ? loc`L${agent.level}` : "",
      standing: standingLabel(standing),
      chip: standing?.liquidation ? loc`targeted` : standing?.burned ? loc`burned` : "",
      chipTip: standing?.liquidation
        ? loc`Targeted for liquidation: a roll at each mission's start (p.440)`
        : standing?.burned
          ? loc`Burned: no mission gear or resources, only personal possessions (p.440)`
          : "",
      played: count === 1 ? loc`1 mission` : loc`${count} missions`,
      injuries: injuriesLabel(agent.openInjuries),
      next: next.has(agent.id),
      noPlayer: agent.hasPlayer !== true
    };
  });
  rows.sort(
    (a, b) =>
      Number(b.next) - Number(a.next) || Number(a.noPlayer) - Number(b.noPlayer) || a.label.localeCompare(b.label)
  );
  return { rows, total: rows.length, nextCount: rows.filter(row => row.next).length };
}
