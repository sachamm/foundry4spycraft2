/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Pure mission export and import helpers. Exports a mission's full record (including its current state,
 * story scenes, objectives, antagonists, complications, infractions, and played progress) along with its
 * non-summary journal pages, and validates/prepares an imported payload into a new JournalEntry object.
 */
import { loc } from "../../../i18n.mjs";
import { Refusal } from "../../../error-notices.mjs";
import { missionRecordOf } from "./access.mjs";
import {
  MISSION_STATES,
  completeMissionRecord,
  defaultStoryScene,
  missionRecordProblems,
  missionState,
  stateFields
} from "./record.mjs";
import { suggestCode } from "./console/campaign/new-mission.mjs";

export const MISSION_EXPORT_FORMAT = "spycraft2.mission";
export const MISSION_EXPORT_VERSION = 1;
const SUMMARY_PAGE_TYPE = "spycraft2.missionSummary";
const ALLOWED_PAGE_TYPES = new Set(["text", "image", "pdf", "video"]);

const clone = value =>
  typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));

/** Safe filename slug for an exported mission JSON file. */
export function missionExportFilename(name) {
  const slug =
    String(name ?? "mission")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "mission";
  return `${slug}-mission.json`;
}

/**
 * Build a portable JSON payload for a mission journal.
 * When `activeRecord` is provided (for the mission currently in play), its live state is exported.
 */
export function buildMissionExport(journal, { activeRecord = null } = {}) {
  const rawRecord = activeRecord ?? missionRecordOf(journal);
  if (!rawRecord) throw new Refusal(loc`That journal does not hold a mission.`);
  const record = clone(rawRecord);
  record.state = missionState(record);
  const pages = [...(journal?.pages ?? [])]
    .filter(page => page && page.type !== SUMMARY_PAGE_TYPE)
    .map(page => {
      const obj = typeof page.toObject === "function" ? page.toObject() : clone(page);
      return {
        _id: obj._id ?? obj.id,
        name: obj.name ?? loc`Page`,
        type: obj.type ?? "text",
        text: obj.text ? clone(obj.text) : undefined,
        src: obj.src ?? undefined,
        flags: obj.flags ? clone(obj.flags) : undefined
      };
    });
  return {
    format: MISSION_EXPORT_FORMAT,
    version: MISSION_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    name: String(journal?.name ?? record.name ?? loc`Untitled mission`),
    record,
    pages
  };
}

/**
 * Parse and validate an imported mission JSON string or object, returning data ready for `JournalEntry.create`.
 */
export function prepareMissionImport(input, { missions = [], newId = () => "id", noneOwnership = 0 } = {}) {
  let payload = input;
  if (typeof input === "string") {
    try {
      payload = JSON.parse(input);
    } catch {
      throw new Refusal(loc`That file is not valid JSON.`);
    }
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || payload.format !== MISSION_EXPORT_FORMAT) {
    throw new Refusal(loc`That file is not an exported Spycraft 2.0 mission.`);
  }
  if (payload.version !== MISSION_EXPORT_VERSION) {
    throw new Refusal(loc`That exported mission uses an unsupported file version.`);
  }
  if (!payload.record || typeof payload.record !== "object" || Array.isArray(payload.record)) {
    throw new Refusal(loc`The exported mission file is missing its mission data.`);
  }
  const raw = clone(payload.record);
  const name = String(payload.name ?? raw.name ?? "").trim() || loc`Imported mission`;
  const importedState = MISSION_STATES.includes(raw.state) ? raw.state : missionState(raw);
  const normalized = completeMissionRecord({ ...raw, name, ...stateFields(importedState) });
  // Preserve exact mission state flags (planned / active / ended / filed) without disagreeing flags.
  Object.assign(normalized, stateFields(importedState));
  // Assign a non-colliding code and order in the target world.
  const usedCodes = new Set(missions.map(m => String(m?.code ?? "").toUpperCase()).filter(Boolean));
  let code = String(normalized.code ?? "")
    .trim()
    .toUpperCase();
  if (!code || usedCodes.has(code)) {
    const base = suggestCode(name) || "MS";
    code = base;
    let n = 2;
    while (usedCodes.has(code)) code = `${base.slice(0, 2)}${n++}`;
  }
  normalized.code = code;
  const maxOrder = missions.reduce((max, m) => Math.max(max, Number(m?.order) || 0), 0);
  normalized.order = maxOrder + 1;
  // Clear world-specific links that cannot refer to the source world's folder/setting id.
  normalized.missionId = null;
  normalized.mapsFolderId = null;

  // Remap page ids so they never collide, updating story scene notesPageId references accordingly.
  const idMap = new Map();
  const pages = (Array.isArray(payload.pages) ? payload.pages : [])
    .filter(page => page && typeof page === "object" && !Array.isArray(page) && page.type !== SUMMARY_PAGE_TYPE)
    .map(page => {
      const type = String(page.type ?? "text");
      if (!ALLOWED_PAGE_TYPES.has(type)) {
        throw new Refusal(loc`The exported mission contains an unsupported page type: ${type}.`);
      }
      const oldId = page._id ?? page.id;
      const freshId = newId();
      if (oldId) idMap.set(oldId, freshId);
      return {
        _id: freshId,
        name: String(page.name ?? loc`Page`),
        type,
        ...(page.text && typeof page.text === "object" ? { text: clone(page.text) } : {}),
        ...(typeof page.src === "string" ? { src: page.src } : {}),
        ...(page.flags && typeof page.flags === "object" ? { flags: clone(page.flags) } : {}),
        ownership: { default: noneOwnership }
      };
    });
  if (normalized.storyScenes && typeof normalized.storyScenes === "object" && !Array.isArray(normalized.storyScenes)) {
    for (const [sceneId, scene] of Object.entries(normalized.storyScenes)) {
      if (!scene || typeof scene !== "object" || Array.isArray(scene)) continue;
      const completed = { ...defaultStoryScene(scene.kind), ...scene };
      if (completed.notesPageId) {
        completed.notesPageId = idMap.has(completed.notesPageId) ? idMap.get(completed.notesPageId) : null;
      }
      normalized.storyScenes[sceneId] = completed;
    }
  }
  const problems = missionRecordProblems(normalized);
  if (problems.length) {
    throw new Refusal(loc`The exported mission data is not valid: ${problems[0]}.`);
  }
  return {
    name,
    record: normalized,
    pages
  };
}
