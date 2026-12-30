/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * What the Play view shows between fights, as a pure function of plain data (docs/design/gc-console.md 6.6;
 * workstream M, #487). No Foundry: `play.mjs` reads the world and hands it over, and the Node and layout tests use
 * the same function.
 */
import { countNoun, loc } from "../../../../../i18n.mjs";
import { missionState } from "../../record.mjs";
import {
  atStake,
  missionRun,
  stateWord,
  storySceneInPlay,
  storySceneLabel,
  storySceneLong
} from "../../plans/closing.mjs";
import { numberedStoryScenes } from "../shell-view.mjs";
import { nextExtraTitle } from "../../plans/next-story-scene.mjs";
import { HAPPENED_KINDS } from "../../plans/add-happened.mjs";

/**
 * Whether Open rolls is drawn open, and whether the stored choice goes back to closed: once no roll is open the
 * summary is gone, so the next batch starts closed again (plan 6.6: never a standing open list in Play).
 */
export function openRollsFold(total, storedOpen) {
  return { open: total > 0 && storedOpen === true, reset: !(total > 0) && storedOpen === true };
}

export const PLAY_SECTIONS = ["conflicts", "clock", "openRolls"];

/**
 * Which of Play's own sections (conflicts, clock, openRolls) start open. Active Dramatic Conflicts outside a fight
 * auto-open keyed to `"running"` state so an explicit GC toggle to close them is respected while running, matching
 * console-view.mjs state semantics. Starting a fight while a conflict is still running does not wipe that preference.
 */
export function playOpenSections({ inFight = false, conflictsRunning = false } = {}, stored = {}) {
  const conflictsActive = !inFight && !!conflictsRunning;
  const conflictState = inFight ? "fight" : conflictsActive ? "running" : "idle";
  const storedConflict = stored["play:conflicts"];
  const stateMatches =
    storedConflict && (storedConflict.state ? storedConflict.state === conflictState : !conflictsActive);
  return {
    ...Object.fromEntries(PLAY_SECTIONS.map(key => [key, stored[`play:${key}`]?.open === true])),
    conflicts: stateMatches ? storedConflict.open === true : conflictsActive,
    states: { conflicts: conflictState },
    resetConflicts: !conflictsRunning && storedConflict?.state === "running"
  };
}

/** The quick-add's kinds as the select shows them, and the example line each one puts in the empty field. */
export const HAPPENED_LABELS = {
  objective: () => loc`Objective`,
  antagonist: () => loc`NPC`,
  complication: () => loc`Complication`
};
export const HAPPENED_HINTS = {
  objective: () => loc`For example: 3 Saved the defector`,
  antagonist: () => loc`For example: Kray 300`,
  complication: () => loc`For example: Collapsed stairs 40`
};

const ROMAN = ["I", "II", "III", "IV", "V"];
export const roman = value => ROMAN[Number(value) - 1] ?? String(value ?? "");
/** The flexible rows of the panel (6.6): Not placed, Events, the last-story-scene line and At stake share them. */
export const FLEXIBLE_ROWS = 5;

const list = words =>
  words.length < 2 ? (words[0] ?? "") : loc`${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`;

const kindWord = row =>
  row.kind === "objective"
    ? loc`objective`
    : row.kind === "complication"
      ? row.security
        ? loc`security`
        : loc`complication`
      : row.full
        ? loc`full NPC`
        : loc`NPC type`;

/** One At stake row as the template draws it: its state choice, or its muted line with Count here. */
export function stakeRow(row) {
  if (!row.choices)
    return {
      ...row,
      text: `${row.name} · ${row.muted}`,
      countLabel: row.countHere ? loc`Count ${row.name} here` : null
    };
  const others = row.choices.filter(choice => !choice.selected).map(choice => choice.label);
  return {
    ...row,
    // "Alarm grid, security: Counted. Choose Overcome, Bypassed or Not here"
    label: loc`${row.name}, ${kindWord(row)}: ${stateWord(row.state, row)}. Choose ${list(others)}`,
    choices: row.choices.map(choice => ({
      ...choice,
      tooltip:
        choice.value === "open" ? loc`Open: not done yet; this story scene adds to its XP if it is done by End` : null
    }))
  };
}

/** "3 agents; Dock guard ×4 (2 hidden)" */
function onMapLine(onMap) {
  if (!onMap) return null;
  const parts = [];
  if (onMap.agents) parts.push(`${onMap.agents} ${countNoun(onMap.agents, loc`agent`, loc`agents`)}`);
  for (const group of onMap.groups ?? []) {
    const count = group.count > 1 ? ` ×${group.count}` : "";
    parts.push(`${group.name}${count}${group.hidden ? loc` (${group.hidden} hidden)` : ""}`);
  }
  return parts.length ? parts.join("; ") : loc`nobody yet`;
}

const VALID_DISPOSITIONS = new Set(["hostile", "neutral", "friendly", "keep"]);

/** Base NPC UUID to place for a mission antagonist row (unlinked token rows resolve to their base typeKey). */
export const preparedAntagonistUuid = entry =>
  (entry?.uuid?.includes(".Token.") && entry.typeKey ? entry.typeKey : entry?.uuid) || "";

/**
 * Whether a token on a Foundry scene matches a prepared antagonist row.
 * Stamped tokens match exclusively by their `preparedAntagonistKey` so two prepared rows sharing one actor never
 * double-count each other; unstamped tokens fall back to UUID / compendiumSource / world actor ID.
 */
export function tokenMatchesPrepared(token, { presenceUuid, preparedKey, isWorldActorRow }) {
  const stampedKey = token.flags?.spycraft2?.preparedAntagonistKey;
  if (stampedKey) return !!preparedKey && stampedKey === preparedKey;
  if (
    token.actor?.uuid === presenceUuid ||
    token.actor?._stats?.compendiumSource === presenceUuid ||
    token.baseActor?._stats?.compendiumSource === presenceUuid
  )
    return true;
  if (isWorldActorRow) {
    const bareId = String(presenceUuid).split(".").pop();
    if (token.actorId === bareId || (token.actorId && `Actor.${token.actorId}` === presenceUuid)) return true;
  }
  return false;
}

/**
 * Prepared antagonist rows for a story scene that still have remaining copies to place on their destination map,
 * preserving source UUID, planned count, remaining batch count, prepared map, disposition, and hidden state (W5.3).
 */
export function preparedAntagonistRows(
  record,
  scene,
  { placed = new Set(), placedForMap = null, placedCountForMap = null, scenes = null } = {}
) {
  const existingDefaultMap = (scene?.maps ?? []).find(id => !scenes || scenes.get?.(id)) ?? null;
  const defaultMapId = existingDefaultMap ?? scene?.maps?.[0] ?? null;
  const defaultMapMissing = !!(defaultMapId && scenes && !scenes.get?.(defaultMapId));
  const rows = [];
  for (const listing of scene?.antagonists ?? []) {
    const entry = (record?.antagonists ?? []).find(item => (item.key ?? item.id) === listing?.key);
    if (!entry) continue;
    const uuid = preparedAntagonistUuid(entry);
    if (!uuid) continue;
    const key = listing?.key ?? entry.key ?? entry.id ?? "";
    const explicitMap = listing?.map || null;
    const mapId = explicitMap ?? defaultMapId;
    const mapMissing = explicitMap ? !!(scenes && !scenes.get?.(explicitMap)) : defaultMapMissing;
    const presenceUuid = entry.uuid || uuid;
    const isWorldActorRow = String(presenceUuid).startsWith("Actor.");
    const planned = Number.isSafeInteger(listing?.place) ? listing.place : null;
    if (planned !== null && planned <= 0) continue;

    let placedCount = 0;
    if (!mapMissing) {
      if (typeof placedCountForMap === "function") {
        placedCount = placedCountForMap(mapId, { presenceUuid, preparedKey: key, isWorldActorRow });
      } else {
        const targetPlaced = typeof placedForMap === "function" ? placedForMap(mapId) : placed;
        if (
          targetPlaced &&
          ((key && targetPlaced.has(`prepared:${key}`)) ||
            targetPlaced.has(presenceUuid) ||
            (isWorldActorRow && targetPlaced.has(String(presenceUuid).split(".").pop())))
        )
          placedCount = planned ?? 1;
      }
    }
    const remaining = planned === null ? (placedCount > 0 ? 0 : null) : Math.max(0, planned - placedCount);
    if (remaining === 0) continue;
    const count = remaining === null ? null : Math.min(20, remaining);
    const rawDisposition = listing?.disposition ?? entry?.disposition ?? "hostile";
    const disposition = VALID_DISPOSITIONS.has(rawDisposition) ? rawDisposition : "hostile";
    const hidden =
      typeof listing?.hidden === "boolean" ? listing.hidden : typeof entry?.hidden === "boolean" ? entry.hidden : false;
    rows.push({
      key,
      name: entry.name || loc`Antagonist`,
      uuid,
      count,
      planned,
      remaining,
      mapId: mapId ?? "",
      mapMissing,
      disposition,
      hidden
    });
  }
  return rows;
}

const dispositionLabel = value =>
  ({
    hostile: loc`Hostile`,
    neutral: loc`Neutral`,
    friendly: loc`Friendly`,
    keep: loc`Token default`
  })[value] ?? loc`Hostile`;

/** Build the Play-panel view model for one prepared antagonist row. */
function preparedNpcRowModel(row, { canvasReady = true, canvasDisabledReason = null } = {}) {
  const canPlace = !!row.uuid && !row.mapMissing && (canvasReady || !!row.mapId) && !canvasDisabledReason;
  const disabledReason = canvasDisabledReason
    ? canvasDisabledReason
    : row.mapMissing
      ? loc`That prepared map is no longer in the world.`
      : !row.uuid
        ? loc`Link an NPC first: Edit in Prep's Antagonists`
        : !canPlace
          ? loc`View a scene first, then add the NPC to it.`
          : null;
  const dispText = dispositionLabel(row.disposition);
  const label = row.hidden
    ? row.remaining && row.remaining > 20
      ? loc`${row.name} (${row.remaining} left, hidden)`
      : loc`${row.name} (hidden)`
    : row.remaining && row.remaining > 20
      ? loc`${row.name} (${row.remaining} left)`
      : row.name;
  const tooltip = row.hidden
    ? row.remaining && row.remaining > 20
      ? loc`${row.name} ×${row.count} (${row.remaining} left) · ${dispText} · hidden`
      : row.count
        ? loc`${row.name} ×${row.count} · ${dispText} · hidden`
        : loc`${row.name} · ${dispText} · hidden`
    : row.remaining && row.remaining > 20
      ? loc`${row.name} ×${row.count} (${row.remaining} left) · ${dispText}`
      : row.count
        ? loc`${row.name} ×${row.count} · ${dispText}`
        : loc`${row.name} · ${dispText}`;
  return {
    key: row.key ?? "",
    name: row.name,
    uuid: row.uuid ?? "",
    count: row.count ?? "",
    mapId: row.mapId ?? "",
    disposition: row.disposition ?? "hostile",
    hidden: !!row.hidden,
    label,
    tooltip,
    canPlace,
    placeLabel: row.count ? loc`Place ×${row.count}` : loc`Place`,
    placeTooltip:
      disabledReason ??
      (row.count
        ? loc`Click a square on the map to place ${row.name} (×${row.count}). Esc cancels.`
        : loc`Click a square on the map to place ${row.name}. Esc cancels.`),
    centerLabel: loc`At center`,
    centerAria: loc`Place ${row.name} at center`,
    centerTooltip: disabledReason ?? loc`Place ${row.name} at the center of the current view without picking squares`,
    optionsLabel: loc`Options…`,
    optionsAria: loc`Placement options for ${row.name}`,
    optionsTooltip: disabledReason ?? loc`Adjust count, disposition, or hidden for ${row.name} before placing`
  };
}

/** What the one-click transition would do, and the links and audience it was drawn for. */
export function sceneHandoff(scene, scenes, viewed) {
  const active = scenes.find(map => map.active);
  const links = (scene?.maps ?? []).map(id => ({ id, name: scenes.find(map => map.id === id)?.name ?? null }));
  const label = map =>
    map?.name && scenes.some(other => other.id !== map.id && other.name === map.name)
      ? loc`${map.name} (${map.id})`
      : map?.name;
  for (const link of links) link.label = label(link);
  const clear = links.length === 1 && !!links[0].name;
  const visibility = clear
    ? loc`All players switch to ${links[0].label}.`
    : loc`Choose a map or leave players where they are.`;
  return {
    viewing: loc`GC viewing: ${label(viewed) ?? loc`none`}. Players viewing: ${label(active) ?? loc`none`}.`,
    signature: JSON.stringify([links, active?.id, active?.name, scene?.title, scene?.kind]),
    clear,
    links,
    preview: loc`${visibility} Scene abilities reset and standard NPC damage clears. The clock stays put.`
  };
}

/**
 * The Play view between fights.
 * @param {object|null} record  the `mission` setting's record
 * @param {object} [world]
 * @param {{ storySceneId?: string }} [world.sceneState]
 * @param {{ action: string }|null} [world.primary]  the shell's one filled button
 * @param {{ id, name, viewing, active }|null} [world.map]  the story scene's map
 * @param {{ agents: number, groups: Array<{ name, count, hidden }> }|null} [world.onMap]  tokens on the viewed map
 * @param {string[]} [world.notPlaced]  listed NPCs with no token on the viewed map
 * @param {Array<{ id, name, empty, shown }>} [world.handouts]  the briefing and handouts of the Intel Phase
 * @param {boolean} [world.hasNotes]  the story scene has a notes page
 */
export function playPanel(record, world = {}) {
  const state = record ? missionState(record) : "planned";
  const primary = world.primary?.action ?? null;
  const base = { mode: "none", primary, beginSessionMain: primary === "beginSession" };
  if (state !== "active" && state !== "ended")
    return { ...base, none: loc`No mission in play. Sessions, checks and fights still work.` };

  const name = record.name || loc`The mission`;
  const sceneId = storySceneInPlay(record, world.sceneState);
  const scene = sceneId ? record.storyScenes[sceneId] : null;
  const ended = state === "ended";
  const intel = scene?.kind === "intel";
  const unplayed = numberedStoryScenes(record).filter(entry => !entry.played);
  const panel = {
    ...base,
    mode: ended ? "ended" : "active",
    readOnly: ended,
    sceneId: sceneId ?? null,
    title: scene ? storySceneLong(record, sceneId) : loc`No story scene chosen`,
    hasNotes: !!world.hasNotes,
    storyMap: world.map
      ? {
          ...world.map,
          text: world.map.viewing ? loc`Map: ${world.map.name} (viewing)` : loc`Map: ${world.map.name}`,
          note: world.map.active ? loc`active for players` : null
        }
      : { text: loc`Map: none linked`, none: true },
    onMap: onMapLine(world.onMap),
    intel: null,
    notPlaced: null,
    notPlacedRows: null,
    events: null,
    last: null,
    stake: null,
    ended: ended
      ? {
          line: loc`${name} has ended.`,
          note: loc`Ended: set another count with a row's override in Wrap-up, or Resume to change story-scene states.`
        }
      : null,
    next: {
      // Acts at once: no ellipsis (Choose… beside it opens the dialog).
      label: unplayed.length
        ? loc`Next story scene: ${storySceneLabel(record, unplayed[0].id)}`
        : loc`Next story scene: ${nextExtraTitle(record)}`,
      tooltip: loc`Review missing or changed maps before moving on. Undo is in chat.`,
      // What the button was drawn for: a click that waits behind other writes goes on only from this story scene.
      run: missionRun(record),
      from: sceneId ?? "",
      fromPlay: scene?.played?.play ?? "",
      to: unplayed[0]?.id ?? ""
    },
    endTooltip: loc`When the operation is over, not at the end of a session.`
  };

  if (intel) {
    const handouts = world.handouts ?? [];
    const shown = handouts.slice(0, 3);
    panel.intel = {
      handouts: shown.map(page => ({ ...page, text: page.empty ? loc`${page.name} (empty)` : page.name })),
      more: handouts.length > shown.length ? loc`+${handouts.length - shown.length} more` : null,
      gear: loc`Mission gear now: picks on agents' sheets, Caliber ${roman(record.caliber)}.`,
      gearTooltip: loc`Each agent's picks left are on their sheet (p.423)`,
      qualities: loc`Campaign qualities may be added now: Spend dice (p.398).`
    };
    return panel;
  }

  let flexible = FLEXIBLE_ROWS;
  // The GC's own words for the story scene being played (the quick, narrated way to keep a record): one line, taken
  // from At stake's rows. The Intel Phase has its briefing rows instead.
  if (scene?.played) {
    panel.happened = {
      sceneId,
      value: typeof scene.played.note === "string" ? scene.played.note : "",
      // The play the line belongs to: a note typed for it is never saved into a later run or play of the scene.
      run: missionRun(record),
      play: scene.played.play ?? ""
    };
    flexible -= 1;
  }
  // "+ Add what happened here": a row that turned up in play, typed as one line, added already counted (19.3).
  if (scene?.played && !ended && !intel) {
    const kind = HAPPENED_KINDS.includes(world.happenedKind) ? world.happenedKind : "objective";
    panel.addHappened = {
      sceneId,
      run: missionRun(record),
      play: scene.played.play ?? "",
      kinds: HAPPENED_KINDS.map(value => ({ value, label: HAPPENED_LABELS[value](), chosen: value === kind })),
      placeholder: HAPPENED_HINTS[kind]()
    };
    flexible -= 1;
  }
  if (world.notPlaced?.length) {
    const rich = typeof world.notPlaced[0] === "object" && world.notPlaced[0] !== null;
    if (rich) {
      const canvasReady = world.canvasReady !== false;
      const canvasDisabledReason = world.canvasDisabledReason ?? null;
      const prepared = world.notPlaced.map(row => preparedNpcRowModel(row, { canvasReady, canvasDisabledReason }));
      panel.notPlaced = loc`Not placed: ${prepared.map(row => row.name).join(", ")}`;
      panel.notPlacedRows = prepared;
      flexible -= prepared.length;
    } else {
      panel.notPlaced = loc`Not placed: ${world.notPlaced.join(", ")}`;
      flexible -= 1;
    }
  }
  const events = (scene?.events ?? [])
    .map(key => (record.scriptedEvents ?? []).find(entry => (entry.key ?? entry.id) === key)?.name)
    .filter(Boolean);
  if (events.length) {
    panel.events = loc`Events held here: ${events.join(", ")}`;
    flexible -= 1;
  }
  if (scene && !ended && !unplayed.length && numberedStoryScenes(record).length) {
    panel.last = loc`Last planned story scene. When the operation is over:`;
    flexible -= 1;
  }
  const stake = sceneId ? atStake(record, sceneId) : { here: [], all: [] };
  const rows = stake.here.map(stakeRow);
  const fits = rows.length <= flexible ? rows.length : Math.max(1, flexible - 1);
  panel.stake = {
    heading: loc`At stake here`,
    help: loc`What this story scene counts toward the mission's XP. A row pays once for each played story scene in which it is counted.`,
    all: loc`All at stake (${stake.all.length})`,
    total: stake.all.length,
    rows: rows.slice(0, fits),
    more: rows.length > fits ? loc`+${rows.length - fits} more` : null,
    empty: rows.length ? null : loc`Nothing listed here yet.`
  };
  return panel;
}

/** Every row of the mission for the All at stake dialog, each with its choice or Count here. */
export const allAtStake = (record, sceneId) => atStake(record, sceneId).all.map(stakeRow);
