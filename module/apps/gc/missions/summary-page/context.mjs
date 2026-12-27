/**
 * The world facts the Mission summary needs (view.mjs lists them), read from Foundry for one page. Nothing here
 * writes. Every read is guarded, since the page must still draw in a world whose other missions code is not there
 * yet: a missing setting or helper leaves its line out.
 */
import { missionBaseXP, threatLevel } from "../../../../rules/gc/mission.mjs";
import { missionCatalog } from "../../../../rules/gc/mission-catalog.mjs";
import { standingStatus } from "../../../../rules/standing.mjs";
import { characterName } from "../../../../rules/token-numbers.mjs";
import { DELETED_MISSIONS_FLAG, isWorldMissionJournal, missionJournals, missionRecordOf } from "../access.mjs";
import { clockDate } from "../dates.mjs";
import { missionReadiness } from "../readiness.mjs";
import { missionState } from "../record.mjs";
import { normalSeason, seasonById, seasonQualityIds } from "../seasons.mjs";
import { missionTitle, storyScenesOf } from "./view.mjs";

const SYSTEM = "spycraft2";
/** The flag on the After-action notes page (contract decision 3). */
const AFTER_ACTION_FLAG = "afterActionNotes";

const setting = (key, fallback = null) => {
  try {
    return globalThis.game?.settings?.get(SYSTEM, key) ?? fallback;
  } catch {
    return fallback;
  }
};
const find = uuid => {
  try {
    return globalThis.fromUuidSync?.(uuid) ?? null;
  } catch {
    return null;
  }
};
const inDeleted = journal => {
  for (let folder = journal?.folder, depth = 0; folder && depth < 10; folder = folder.folder, depth += 1)
    if (folder.flags?.[SYSTEM]?.[DELETED_MISSIONS_FLAG]) return true;
  return false;
};
const rewardKey = period => encodeURIComponent(String(period)).replaceAll(".", "%2E");
/** A plan position for sorting: a record without one sorts last. */
const orderOf = record => (Number.isFinite(record?.order) ? record.order : Number.MAX_SAFE_INTEGER);
const sum = rows => rows.reduce((total, row) => total + row.xp, 0);

const guarded = (read, fallback) => {
  try {
    return read() ?? fallback;
  } catch {
    return fallback;
  }
};

/**
 * How many notes Readiness has for a Planned mission of this world, read as Prep reads them so the two agree; left
 * out (undefined) when the check cannot run.
 */
function readinessNotes(record, season, journal) {
  try {
    const game = globalThis.game,
      intel = Object.values(record.storyScenes ?? {}).find(scene => scene?.kind === "intel"),
      briefing = intel?.notesPageId ? journal.pages?.get?.(intel.notesPageId) : null,
      words = String(briefing?.text?.content ?? "").replace(/<[^>]*>|&nbsp;/g, " ");
    return missionReadiness(record, season, {
      clock: guarded(() => clockDate(), null),
      mapIds: new Set([...(game?.scenes ?? [])].map(scene => scene.id)),
      // An antagonist's actor may live in a compendium: it exists while its UUID still resolves.
      actorUuids: new Set((record.antagonists ?? []).map(npc => npc.uuid).filter(uuid => uuid && find(uuid))),
      team: [...(game?.actors ?? [])]
        .filter(actor => actor.type === "agent")
        .map(actor => {
          const standing = guarded(() => standingStatus(actor.system), {});
          return { id: actor.id, name: actor.name, burned: !!standing.burned, targeted: !!standing.liquidation };
        }),
      // As Prep counts it: an Intel Phase whose Briefing page is missing has an empty briefing too.
      briefingEmpty: !!intel && !words.trim(),
      lookup: missionCatalog,
      qualities: seasonQualityIds(season).map(id => ({ id, scripted: true }))
    }).notes.length;
  } catch {
    return undefined;
  }
}

/** Base XP figures for the facts tiles and the sums line, from today's engine. */
function figuresOf(record, season) {
  const seasonal = seasonQualityIds(season).map(id => ({ id, scripted: true }));
  const withSeason = qualities => ({ ...record, qualities: [...qualities, ...(record.qualities ?? [])] });
  try {
    const planned = missionBaseXP(withSeason(seasonal), missionCatalog, { planned: true }),
      group = name => planned.rows.filter(row => row.group === name),
      complications = [...group("Complications"), ...group("Mission bundle")],
      scenes = storyScenesOf(record).filter(scene => scene.number).length,
      atEnd = Array.isArray(record.qualitiesAtEnd)
        ? record.qualitiesAtEnd
            .filter(Boolean)
            .map(entry => ({ id: typeof entry === "string" ? entry : entry.id, scripted: true }))
        : seasonal;
    return {
      baseXP: planned.total,
      perStoryScene: scenes ? Math.round(planned.total / scenes) : null,
      record: missionBaseXP(withSeason(atEnd), missionCatalog).total,
      objectives: { xp: sum(group("Objectives")) },
      antagonists: { xp: sum(group("Antagonists")) },
      complications: { count: complications.length, xp: sum(complications) }
    };
  } catch (error) {
    console.warn("spycraft2 | Mission summary: base XP could not be worked out", error);
    return {};
  }
}

/**
 * @param {JournalEntryPage} page  a Mission summary page
 * @returns {{ record: object|null, world: object }} the two arguments of `missionSummaryView`
 */
export function summaryFacts(page) {
  const journal = page?.parent ?? null,
    game = globalThis.game,
    record = journal ? missionRecordOf(journal) : null,
    world = { isGM: game?.user?.isGM === true };
  if (!record || !world.isGM) return { record, world };

  const inWorld = isWorldMissionJournal(journal),
    stored = inWorld ? setting("mission", {}) : {},
    state = missionState(record);
  world.journal = {
    id: journal.id,
    name: journal.name,
    ownership: { ...journal.ownership },
    inCompendium: !inWorld,
    deleted: inWorld && inDeleted(journal),
    pages: [...journal.pages]
      .sort((a, b) => a.sort - b.sort)
      .map(other => ({
        id: other.id,
        uuid: other.uuid,
        name: other.name,
        type: other.type,
        ownership: { ...other.ownership },
        afterAction: other.flags?.[SYSTEM]?.[AFTER_ACTION_FLAG] === true,
        // An emptied editor leaves markup behind ("<p></p>").
        empty: !String(other.text?.content ?? "")
          .replace(/<[^>]*>|&nbsp;/g, "")
          .trim()
      }))
  };
  world.users = [...(game?.users ?? [])].map(user => ({ id: user.id, name: user.name, isGM: user.isGM }));
  world.resolve = uuid => {
    const document = find(uuid);
    if (!document) return null;
    return { name: document.documentName === "Actor" ? characterName(document) || document.name : document.name };
  };
  world.label = (kind, id) => missionCatalog[kind]?.(id)?.name ?? null;
  const inPlay = inWorld && Boolean(stored?.missionId) && stored.missionId === journal.id;
  world.storySceneId = inPlay ? (setting("sceneState", {})?.storySceneId ?? null) : null;
  // A compendium copy reads nothing of this world: its season id may belong to another.
  const season = inWorld ? seasonById(setting("seasons", {}), record.seasonId) : null;
  world.season = season ? { id: record.seasonId, ...normalSeason(season) } : null;
  world.figures = figuresOf(record, world.season);
  if (inWorld && state === "planned") world.readinessNotes = readinessNotes(record, world.season, journal);

  // A compendium copy's team ids are another world's: no actor of this one stands for them.
  const team = (inWorld && Array.isArray(record.team) ? record.team : [])
      .map(id => game?.actors?.get(id))
      .filter(Boolean),
    levels = team.map(actor => actor.system?.level).filter(level => Number.isSafeInteger(level) && level > 0);
  try {
    world.threatLevel = levels.length ? threatLevel(record, levels).value : null;
  } catch {
    world.threatLevel = null;
  }
  // Left out for a compendium copy: its rewards cannot be read here, so the view names nobody as owed.
  if (inWorld)
    world.settled = team
      .filter(actor => {
        if (!record.periodKey) return false;
        // A reward reopened by Resume mission is owed again (action-dice.mjs).
        const reward = actor.system?.missionXPRewards?.[rewardKey(record.periodKey)];
        return !!reward && !reward.reopened;
      })
      .map(actor => actor.id);

  if (inWorld) {
    const others = missionJournals()
      .filter(other => other !== journal)
      .map(other => ({ journal: other, record: missionRecordOf(other) }))
      .filter(other => other.record);
    if (state === "planned") {
      const planned = [{ journal, record }, ...others.filter(other => missionState(other.record) === "planned")].sort(
        (a, b) => orderOf(a.record) - orderOf(b.record) || String(a.journal.name).localeCompare(String(b.journal.name))
      );
      world.planned = { position: planned.findIndex(entry => entry.journal === journal) + 1, of: planned.length };
    }
    const named = entry => ({ uuid: entry.journal.uuid, name: missionTitle(entry.record, entry.journal) });
    const copy = others.find(
      other => other.record.copiedFrom === journal.id && missionState(other.record) === "planned"
    );
    if (copy && state === "filed") world.copy = named(copy);
    const source = record.copiedFrom ? others.find(other => other.journal.id === record.copiedFrom) : null;
    if (source) world.source = named(source);
  }
  if (record.legacy) {
    const written = world.journal.pages.find(other => other.type === "text");
    world.legacyPage = written ? { uuid: written.uuid, name: written.name } : null;
  }
  return { record, world };
}

/**
 * Give each link part of a line the anchor Foundry draws for its document (icon, tooltip, drag), so the template
 * prints core content links. Without Foundry the template draws a plain link from the same part.
 */
export function withAnchors(value) {
  if (Array.isArray(value)) return value.map(withAnchors);
  if (!value || typeof value !== "object") return value;
  if (typeof value.uuid === "string" && typeof value.text === "string") {
    const anchor = find(value.uuid)?.toAnchor?.({ name: value.text });
    return anchor ? { ...value, linkHtml: anchor.outerHTML } : value;
  }
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withAnchors(entry)]));
}
