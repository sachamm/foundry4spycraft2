/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Pure mission export and import helpers. Exports a mission's full record (including its current state,
 * story scenes, objectives, antagonists, complications, infractions, played progress, and live sceneState)
 * along with its non-summary journal pages, and validates/prepares an imported payload into a new JournalEntry object.
 * Either can leave the mission state out (`includeState: false`): what is left is the plan, by the rules Duplicate
 * follows (`copyReset` and `copyPages` in copies.mjs).
 */
import { loc } from "../../../i18n.mjs";
import { Refusal } from "../../../error-notices.mjs";
import { missionRecordOf } from "./access.mjs";
import { AFTER_ACTION_FLAG, copyPages, copyReset } from "./copies.mjs";
import {
  ENVELOPE_KEYS,
  MISSION_STATES,
  completeMissionRecord,
  defaultStoryScene,
  missionRecordProblems,
  missionState,
  stateFields
} from "./record.mjs";
import { MISSION_PAGE_ID, MISSION_PAGE_TYPE } from "./summary-page/constants.mjs";
import { suggestCode } from "./console/campaign/new-mission.mjs";

export const MISSION_EXPORT_FORMAT = "spycraft2.mission";
export const MISSION_EXPORT_VERSION = 1;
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
 * When `activeRecord` is provided (for the mission currently in play), its live state and sceneState are exported.
 * With `includeState: false` the file holds the plan alone, as a Planned mission.
 */
export function buildMissionExport(journal, { activeRecord = null, sceneState = null, includeState = true } = {}) {
  const rawRecord = activeRecord ?? missionRecordOf(journal);
  if (!rawRecord) throw new Refusal(loc`That journal does not hold a mission.`);
  if (rawRecord.pending) {
    throw new Refusal(loc`A mission operation is still finishing. Try exporting again in a moment.`);
  }
  const record = includeState ? clone(rawRecord) : copyReset(rawRecord, { exact: true });
  record.state = missionState(record);
  for (const key of ENVELOPE_KEYS) delete record[key];
  const written = [...(journal?.pages ?? [])]
    .filter(page => page && page.type !== MISSION_PAGE_TYPE)
    .map(page => (typeof page.toObject === "function" ? page.toObject() : clone(page)));
  const pages = [];
  for (const obj of includeState ? written : copyPages(written, { legacy: rawRecord.legacy === true })) {
    const type = String(obj.type ?? "text");
    if (!ALLOWED_PAGE_TYPES.has(type)) {
      throw new Refusal(loc`This mission contains a page type that cannot be exported: ${type}.`);
    }
    pages.push({
      _id: obj._id ?? obj.id,
      name: obj.name ?? loc`Page`,
      type,
      ...(Number.isFinite(obj.sort) ? { sort: obj.sort } : {}),
      ...(obj.title && typeof obj.title === "object" ? { title: clone(obj.title) } : {}),
      ...(obj.text && typeof obj.text === "object" ? { text: clone(obj.text) } : {}),
      ...(obj.image && typeof obj.image === "object" ? { image: clone(obj.image) } : {}),
      ...(obj.video && typeof obj.video === "object" ? { video: clone(obj.video) } : {}),
      ...(typeof obj.src === "string" ? { src: obj.src } : {}),
      ...(obj.flags && typeof obj.flags === "object" ? { flags: clone(obj.flags) } : {})
    });
  }
  return {
    format: MISSION_EXPORT_FORMAT,
    version: MISSION_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    sourceJournalId: journal?.id ?? null,
    name: String(record.name ?? journal?.name ?? loc`Untitled mission`),
    record,
    ...(includeState && sceneState && typeof sceneState === "object"
      ? {
          sceneState: {
            storySceneId: sceneState.storySceneId ?? null,
            dramatic: !!sceneState.dramatic,
            dcBoosts: Math.max(0, Math.trunc(Number(sceneState.dcBoosts) || 0)),
            source: typeof sceneState.source === "string" && sceneState.source ? sceneState.source : null
          }
        }
      : {}),
    pages
  };
}

/**
 * Rewrite internal journal & page UUIDs (absolute page UUIDs, relative `.JournalEntryPage.<id>` links,
 * and self-links `JournalEntry.<sourceJournalId>`) to the imported journal and remapped page IDs.
 */
function rewriteInternalUuids(text, sourceJournalId, targetJournalId, idMap) {
  if (typeof text !== "string" || !targetJournalId) return text;
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let out = text;
  if (sourceJournalId) {
    // Remap links to the generated Mission summary page (not in idMap because summary pages are regenerated).
    const summaryRe = new RegExp(
      `(?<![A-Za-z0-9_.-])JournalEntry\\.${esc(sourceJournalId)}\\.JournalEntryPage\\.${esc(MISSION_PAGE_ID)}(?![A-Za-z0-9_-])`,
      "g"
    );
    out = out.replace(summaryRe, `JournalEntry.${targetJournalId}.JournalEntryPage.${MISSION_PAGE_ID}`);
  }
  if (idMap.size) {
    const idAlternation = [...idMap.keys()]
      .sort((a, b) => b.length - a.length)
      .map(esc)
      .join("|");
    if (sourceJournalId) {
      const absRe = new RegExp(
        `(?<![A-Za-z0-9_.-])JournalEntry\\.${esc(sourceJournalId)}\\.JournalEntryPage\\.(${idAlternation})(?![A-Za-z0-9_-])`,
        "g"
      );
      out = out.replace(absRe, (_, oldId) => `JournalEntry.${targetJournalId}.JournalEntryPage.${idMap.get(oldId)}`);
    }
    const relRe = new RegExp(`(?<![A-Za-z0-9_.-])\\.JournalEntryPage\\.(${idAlternation})(?![A-Za-z0-9_-])`, "g");
    out = out.replace(relRe, (_, oldId) => `.JournalEntryPage.${idMap.get(oldId)}`);
    // Foundry shorthand sibling-page links inside @UUID[.pageId] or @UUID[.pageId#heading].
    const shortRe = new RegExp(`(@UUID\\[)\\.(${idAlternation})(?=[#\\]|}])`, "g");
    out = out.replace(shortRe, (_, prefix, oldId) => `${prefix}.${idMap.get(oldId)}`);
  }
  if (sourceJournalId) {
    const selfRe = new RegExp(
      `(?<![A-Za-z0-9_.-])JournalEntry\\.${esc(sourceJournalId)}(?![A-Za-z0-9_-]|\\.JournalEntryPage\\.)`,
      "g"
    );
    out = out.replace(selfRe, `JournalEntry.${targetJournalId}`);
  }
  return out;
}

/** Parse an exported mission file (JSON text or an object) and refuse one that is not such a file. */
function readMissionFile(input) {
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
  if (payload.pages !== undefined && !Array.isArray(payload.pages)) {
    throw new Refusal(loc`The exported mission's pages list is not valid.`);
  }
  const { state } = payload.record;
  if (state !== undefined && !MISSION_STATES.includes(state)) {
    throw new Refusal(loc`The exported mission has an unknown state: ${String(state)}.`);
  }
  return payload;
}

const fileMissionName = payload =>
  String(payload.record.name ?? "").trim() || String(payload.name ?? "").trim() || loc`Imported mission`;

/** What Import… asks about before it makes anything: `{ name, state, legacy }` of the mission in a file. */
export function missionFileSummary(input) {
  const payload = readMissionFile(input);
  return {
    name: fileMissionName(payload),
    state: missionState(payload.record),
    legacy: payload.record.legacy === true
  };
}

/**
 * Parse and validate an imported mission JSON string or object, returning data ready for `JournalEntry.create`.
 * With `includeState: false` the mission arrives Planned with its plan alone, whatever state the file has.
 */
export function prepareMissionImport(
  input,
  { missions = [], newId = () => "id", noneOwnership = 0, includeState = true } = {}
) {
  const payload = readMissionFile(input);
  const raw = clone(payload.record);
  for (const key of ENVELOPE_KEYS) delete raw[key];
  if (
    payload.sceneState !== undefined &&
    payload.sceneState !== null &&
    (typeof payload.sceneState !== "object" || Array.isArray(payload.sceneState))
  ) {
    throw new Refusal(loc`The exported mission's scene state is not valid.`);
  }
  if (
    payload.sceneState &&
    ((payload.sceneState.dramatic !== undefined && typeof payload.sceneState.dramatic !== "boolean") ||
      (payload.sceneState.dcBoosts !== undefined &&
        (!Number.isSafeInteger(payload.sceneState.dcBoosts) || payload.sceneState.dcBoosts < 0)) ||
      (payload.sceneState.source !== undefined &&
        payload.sceneState.source !== null &&
        typeof payload.sceneState.source !== "string"))
  ) {
    throw new Refusal(loc`The exported mission's scene state is not valid.`);
  }
  const name = fileMissionName(payload);
  const importedState = raw.state ?? missionState(raw);
  const normalized = completeMissionRecord({ ...raw, name, ...stateFields(importedState) });
  // Preserve exact mission state flags (planned / active / ended / filed) without disagreeing flags.
  Object.assign(normalized, stateFields(importedState));
  // Strip any source-world operation envelope fields (`pending`, `rev`, `missionId`).
  for (const key of ENVELOPE_KEYS) delete normalized[key];
  // Assign a non-colliding code and order in the target world (reading from `m.record` when given campaignWorld entries).
  const usedCodes = new Set(missions.map(m => String((m?.record ?? m)?.code ?? "").toUpperCase()).filter(Boolean));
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
  const maxOrder = missions.reduce((max, m) => Math.max(max, Number((m?.record ?? m)?.order) || 0), 0);
  normalized.order = maxOrder + 1;
  if (importedState === "filed" || importedState === "active" || importedState === "ended") {
    const usedPlayed = new Set(
      missions.map(m => Number((m?.record ?? m)?.playedOrder)).filter(n => Number.isSafeInteger(n) && n > 0)
    );
    const maxPlayed = usedPlayed.size ? Math.max(...usedPlayed) : 0;
    if (
      !Number.isSafeInteger(normalized.playedOrder) ||
      normalized.playedOrder <= 0 ||
      usedPlayed.has(normalized.playedOrder)
    ) {
      normalized.playedOrder = maxPlayed + 1;
    }
  }
  // Clear world-specific links that cannot refer to the source world's folder.
  normalized.mapsFolderId = null;

  const journalId = newId();
  const sourceJournalId = typeof payload.sourceJournalId === "string" ? payload.sourceJournalId : null;

  // Validate and remap page ids so they never collide, updating notesPageId, handouts, and page text UUIDs.
  const idMap = new Map();
  const rawPages = [];
  // Without its state a mission leaves behind the pages a copy does: the account of the run, and a legacy record.
  const leftOut = page =>
    !includeState && (normalized.legacy === true || page.flags?.spycraft2?.[AFTER_ACTION_FLAG] === true);
  for (const page of payload.pages ?? []) {
    if (!page || typeof page !== "object" || Array.isArray(page)) {
      throw new Refusal(loc`The exported mission contains an invalid page entry.`);
    }
    if (page.type === MISSION_PAGE_TYPE || leftOut(page)) continue;
    const type = String(page.type ?? "text");
    if (!ALLOWED_PAGE_TYPES.has(type)) {
      throw new Refusal(loc`The exported mission contains an unsupported page type: ${type}.`);
    }
    const oldId = page._id ?? page.id;
    const key = oldId !== undefined && oldId !== null ? String(oldId).trim() : "";
    if (key) {
      if (idMap.has(key)) {
        throw new Refusal(loc`The exported mission contains duplicate page IDs.`);
      }
      idMap.set(key, newId());
    }
    rawPages.push(page);
  }
  const isPlainObj = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const pages = rawPages.map(page => {
    const type = String(page.type ?? "text");
    for (const field of ["title", "text", "image", "video", "flags"]) {
      if (page[field] !== undefined && page[field] !== null && !isPlainObj(page[field])) {
        throw new Refusal(loc`The exported mission contains malformed page data (${field}).`);
      }
    }
    if (page.src !== undefined && page.src !== null && typeof page.src !== "string") {
      throw new Refusal(loc`The exported mission contains malformed page data (src).`);
    }
    const oldId = page._id ?? page.id;
    const key = oldId !== undefined && oldId !== null ? String(oldId).trim() : "";
    const freshId = key ? idMap.get(key) : newId();
    const text = isPlainObj(page.text) ? clone(page.text) : null;
    if (text && typeof text.content === "string") {
      text.content = rewriteInternalUuids(text.content, sourceJournalId, journalId, idMap);
    }
    if (text && typeof text.markdown === "string") {
      text.markdown = rewriteInternalUuids(text.markdown, sourceJournalId, journalId, idMap);
    }
    return {
      _id: freshId,
      name: String(page.name ?? "").trim() || loc`Page`,
      type,
      ...(Number.isFinite(page.sort) ? { sort: page.sort } : {}),
      ...(page.title && typeof page.title === "object" && !Array.isArray(page.title)
        ? { title: clone(page.title) }
        : {}),
      ...(text ? { text } : {}),
      ...(page.image && typeof page.image === "object" && !Array.isArray(page.image)
        ? { image: clone(page.image) }
        : {}),
      ...(page.video && typeof page.video === "object" && !Array.isArray(page.video)
        ? { video: clone(page.video) }
        : {}),
      ...(typeof page.src === "string" ? { src: page.src } : {}),
      ...(page.flags && typeof page.flags === "object" && !Array.isArray(page.flags)
        ? { flags: clone(page.flags) }
        : {}),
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
      if (Array.isArray(completed.handouts)) {
        completed.handouts = completed.handouts.map(uuid =>
          rewriteInternalUuids(uuid, sourceJournalId, journalId, idMap)
        );
      }
      normalized.storyScenes[sceneId] = completed;
    }
  }
  const problems = missionRecordProblems(normalized);
  if (problems.length) {
    throw new Refusal(loc`The exported mission data is not valid: ${problems[0]}.`);
  }
  if (!includeState) {
    const record = copyReset(normalized, { exact: true, order: normalized.order, recordId: newId() });
    return { journalId, name, record, sceneState: null, pages };
  }
  // A file exported without its state holds no record id: the mission gets its own, as a new one does.
  if (importedState === "planned" && !normalized.recordId) normalized.recordId = newId();
  const sceneIds = Object.keys(normalized.storyScenes ?? {});
  const hasExplicitScene =
    payload.sceneState &&
    typeof payload.sceneState === "object" &&
    !Array.isArray(payload.sceneState) &&
    Object.hasOwn(payload.sceneState, "storySceneId");
  let restoredSceneId;
  if (hasExplicitScene) {
    const rawSceneId = payload.sceneState.storySceneId;
    restoredSceneId = typeof rawSceneId === "string" && sceneIds.includes(rawSceneId) ? rawSceneId : null;
  } else {
    restoredSceneId = sceneIds[0] ?? null;
  }
  const sceneState = {
    storySceneId: restoredSceneId,
    dramatic: Boolean(payload.sceneState?.dramatic),
    dcBoosts: Number.isSafeInteger(payload.sceneState?.dcBoosts) ? payload.sceneState.dcBoosts : 0,
    source:
      typeof payload.sceneState?.source === "string" && payload.sceneState.source ? payload.sceneState.source : null
  };
  return {
    journalId,
    name,
    record: normalized,
    sceneState,
    pages
  };
}
