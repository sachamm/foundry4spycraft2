/**
 * Readiness notes for a mission plan (GC Console plan 11.4) and the base XP of each planned story scene (4.3).
 * Pure functions over plain objects; the caller gathers what the world holds.
 *
 * `missionReadiness(record, season, world)`
 * - `record`: the mission record (plan 11.1).
 * - `season`: the record's season from the `seasons` setting, or null when this world has none by that id.
 * - `world`: what the checks need from outside the record, all optional (a check without its input is skipped):
 *   `clock` `{ year, month, day }` or null; `mapIds` and `actorUuids`, the ids that exist; `team`
 *   `[{ id, name, burned, targeted }]` for the ticked agents; `briefingEmpty` (boolean); `lookup` and `qualities`,
 *   the XP catalog and the season's qualities, as `missionBaseXP` takes them.
 *
 * It returns `{ notes, shown, more }`: every note, the first three, and how many are left for "+N more".
 * A note is `{ id, text, page?, fix?, fixes?, info? }`. `fix` names the place that mends it, as
 * `{ at, id?, label? }` (`at`: "details", "storyScenes", "storyScene", "briefing", "objectives", "antagonists",
 * "season"; `id` the field, story scene or row); `fixes` lists one-press answers `{ op, label, ...args }` for the
 * view to run through `missionOp`. `info` marks a note that asks for nothing.
 */
import { loc } from "../../../i18n.mjs";
import { GC_CORE_DATA as GC_DATA } from "../../../rules/gc-core-tables.mjs";
import { antagonistReward, missionBaseXP } from "../../../rules/gc/mission.mjs";
import { hasDramaticOverride, missionCounts, rowKey as keyOf, storyScenesOf, withMissionCounts } from "./counts.mjs";

const M = GC_DATA.core.mission;
const SHOWN = 3;
const SECONDARY_SHARE = 0.2;
const NO_OBJECTIVE_STYLES = new Set(["cutscene", "dream", "montage"]);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const isYear = value => Number.isSafeInteger(value);
const isGrade = value => Number.isSafeInteger(value) && value >= 1 && value <= 5;
const isSpecial = npc => npc.type === "special" || !!(npc.full || npc.promoted);
const typeOf = npc => npc.typeKey || npc.uuid || npc.name || keyOf(npc);
const styleId = scene =>
  String(scene.style ?? "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
const titleOf = (scene, index) => scene.title || loc`Story scene ${index + 1}`;
const has = (collection, id) =>
  collection instanceof Set || collection instanceof Map ? collection.has(id) : (collection ?? []).includes(id);

/** "Mar 1964", or the year alone when the date has no month. */
const dateText = date =>
  date.month >= 1 && date.month <= 12 ? `${MONTHS[date.month - 1]} ${date.year}` : `${date.year}`;

/** Months from a date to the clock; a date without a month is read as its year's last month, so it is not flagged early. */
const monthsBehind = (date, clock) => clock.year * 12 + (clock.month ?? 1) - (date.year * 12 + (date.month ?? 12));

/** The record with its season's qualities, as today's XP figure is worked out, with the plan's counts applied. */
function plannedRecord(record, world) {
  const qualities = [...(world?.qualities ?? []), ...(record.qualities ?? [])];
  return withMissionCounts({ ...record, qualities, state: "planned" });
}

/**
 * Base XP of each planned story scene, a guide for Prep (4.3; p.440): objectives pay their grade, full or promoted
 * NPCs their per-scene sum (p.452), placed complications their XP, an ordinary NPC type in the first story scene
 * listing it (p.441); everything else in the planned base XP is spread evenly, so the figures add up to it.
 * "May turn up" listings are left out.
 * @returns {{ total: number, scenes: { id: string, title: string, xp: number }[] }}
 */
export function storySceneXP(record, world = {}) {
  const lookup = world.lookup ?? {},
    planned = storyScenesOf(record).filter(scene => scene.kind !== "intel" && !scene.extra),
    total = missionBaseXP(plannedRecord(record, world), lookup, { planned: true }).rawTotal;
  if (!planned.length) return { total, scenes: [] };

  const objectives = new Map((record.objectives ?? []).map(entry => [keyOf(entry), entry])),
    antagonists = new Map((record.antagonists ?? []).map(entry => [keyOf(entry), entry])),
    placed = new Map();
  for (const entry of record.security ?? [])
    placed.set(keyOf(entry), Number.isFinite(entry.xp) ? entry.xp : lookup.security?.(entry.id)?.xp);
  for (const entry of record.otherComplications ?? []) placed.set(keyOf(entry), Math.trunc(entry.xp));

  // What one listing pays: a row's planned count (an override included) shared over the story scenes listing it,
  // so the story scenes add up to the planned base XP.
  const counts = missionCounts({ ...record, state: "planned" });
  const listings = (kind, key) =>
    planned.filter(scene =>
      kind === "objective"
        ? (scene.objectives ?? []).includes(key)
        : (scene.antagonists ?? []).some(listed => listed?.key === key && !listed.mayTurnUp)
    ).length;
  const share = (kind, key, unit) => {
    const row = (kind === "objective" ? counts.objectives : counts.antagonists)[key],
      listed = listings(kind, key);
    return listed ? (unit * Math.max(1, Math.floor(row?.count ?? listed))) / listed : 0;
  };
  const typesPaid = new Set();
  const own = planned.map(scene => {
    let xp = 0;
    for (const key of new Set(scene.objectives ?? [])) {
      const grade = objectives.get(key)?.grade;
      if (isGrade(grade)) xp += share("objective", key, grade * M.objectiveGradeXP);
    }
    for (const key of new Set(scene.complications ?? [])) if (Number.isFinite(placed.get(key))) xp += placed.get(key);
    const seen = new Set();
    for (const listed of scene.antagonists ?? []) {
      const npc = antagonists.get(listed?.key);
      if (!npc || listed.mayTurnUp || seen.has(listed.key)) continue;
      seen.add(listed.key);
      if (npc.full || npc.promoted) xp += share("antagonist", listed.key, M.fullSpecialXPPerScene);
      else if (Number.isFinite(npc.xp) && npc.xp >= 0) {
        const type = typeOf(npc);
        if (typesPaid.has(type)) continue;
        typesPaid.add(type);
        xp += antagonistReward(npc).total;
      }
    }
    return xp;
  });
  const spread = (total - own.reduce((sum, xp) => sum + xp, 0)) / planned.length;
  return {
    total,
    scenes: planned.map((scene, index) => ({ id: scene.id, title: titleOf(scene, index), xp: own[index] + spread }))
  };
}

/** Readiness notes for a mission plan: see the file header for the arguments and the result. */
export function missionReadiness(record, season = null, world = {}) {
  const notes = [];
  const note = (id, text, extra = {}) => notes.push({ id, text, ...extra });
  const scenes = storyScenesOf(record),
    intel = scenes.filter(scene => scene.kind === "intel"),
    planned = scenes.filter(scene => scene.kind !== "intel" && !scene.extra),
    objectives = record.objectives ?? [],
    antagonists = record.antagonists ?? [],
    clock = isYear(world.clock?.year) ? world.clock : null,
    date = isYear(record.date?.year) ? record.date : null,
    fixedYear = isYear(season?.historicalYear) ? season.historicalYear : null;

  // Name, team, Caliber: Start works without them.
  if (!String(record.name ?? "").trim())
    note("name", loc`The mission has no name yet.`, { fix: { at: "details", id: "name" } });
  if (!(record.team ?? []).length)
    note("team", loc`No team ticked: Threat Level 1 and GC dice for 0 agents until you tick one.`, {
      fix: { at: "details", id: "team" }
    });
  if (!(Number.isSafeInteger(record.caliber) && record.caliber >= 1 && record.caliber <= 5))
    note("caliber", loc`No Caliber chosen: the mission counts as Caliber I until you choose one.`, {
      fix: { at: "details", id: "caliber" }
    });

  // One Intel Phase and at least 2 story scenes (p.423).
  if (!intel.length)
    note("intel", loc`No Intel Phase (p.423).`, { page: 423, fix: { at: "storyScenes", id: "intel" } });
  else if (intel.length > 1)
    note("intel", loc`${intel.length} Intel Phases: a mission has one (p.423).`, {
      page: 423,
      fix: { at: "storyScenes" }
    });
  if (planned.length < 2)
    note("storyScenes", loc`Fewer than 2 story scenes after the Intel Phase (p.423).`, {
      page: 423,
      fix: { at: "storyScenes" }
    });
  if (intel.length && world.briefingEmpty === true)
    note("briefing", loc`The briefing is empty.`, { fix: { at: "briefing", id: intel[0].id, label: loc`Write it` } });

  // Each story scene has 1 to 3 objectives (p.423); cut-scene, dream and montage styles are exempt.
  planned.forEach((scene, index) => {
    if (NO_OBJECTIVE_STYLES.has(styleId(scene))) return;
    const count = (scene.objectives ?? []).length;
    if (count >= 1 && count <= 3) return;
    note(
      `objectives:${scene.id}`,
      count
        ? loc`${titleOf(scene, index)} lists ${count} objectives: aim for 1 to 3 (p.423).`
        : loc`${titleOf(scene, index)} lists no objective: aim for 1 to 3 (p.423).`,
      { page: 423, fix: { at: "storyScene", id: scene.id } }
    );
  });

  // At least one objective, and a critical one (p.430; the engine's rule).
  if (!objectives.length)
    note("objective", loc`The mission has no objective (p.430).`, { page: 430, fix: { at: "objectives" } });
  else if (!objectives.some(objective => objective.critical))
    note("critical", loc`No objective is critical (${M.criticalObjectives.noneXP} XP).`, {
      page: 430,
      fix: { at: "objectives" }
    });

  // A dramatic story scene (p.435), unless the GC set the count by hand.
  if (!hasDramaticOverride(record) && !planned.some(scene => scene.kind === "dramatic"))
    note("dramatic", loc`No story scene is dramatic (${M.dramaticScenes.noneXP} XP).`, {
      page: 435,
      fix: { at: "storyScenes", id: "dramatic" }
    });

  // Secondary objectives at most a fifth of objective XP (p.430).
  const counted = plannedRecord(record, world).objectives ?? [];
  const objectiveXP = entry =>
    isGrade(entry.grade) ? entry.grade * M.objectiveGradeXP * Math.max(1, entry.scenes ?? 1) : 0;
  const allXP = counted.reduce((sum, entry) => sum + objectiveXP(entry), 0),
    secondaryXP = counted.filter(entry => entry.secondary).reduce((sum, entry) => sum + objectiveXP(entry), 0);
  if (allXP > 0 && secondaryXP / allXP > SECONDARY_SHARE)
    note(
      "secondary",
      loc`Secondary objectives are ${secondaryXP} of ${allXP} objective XP: keep them to a fifth (p.430).`,
      { page: 430, fix: { at: "objectives" } }
    );

  // No story scene over the per-scene maximum (p.440); hidden for a published mission.
  if (!record.published)
    for (const scene of storySceneXP(record, world).scenes)
      if (Math.round(scene.xp) > M.sceneXPMaximum)
        note(
          `sceneXP:${scene.id}`,
          loc`${scene.title} is about ${Math.round(scene.xp)} base XP: over ${M.sceneXPMaximum} (p.440 aims at about ${M.sceneXPTarget}).`,
          { page: 440, fix: { at: "storyScene", id: scene.id } }
        );

  // About 1 special and 1 standard NPC type per story scene (p.440): a note only.
  if (planned.length && antagonists.length) {
    const types = kind => new Set(antagonists.filter(npc => isSpecial(npc) === kind).map(typeOf)).size;
    const special = types(true),
      standard = types(false);
    if (Math.round(special / planned.length) !== 1 || Math.round(standard / planned.length) !== 1)
      note(
        "npcTypes",
        loc`${special} special and ${standard} standard NPC types for ${planned.length} story scenes: about 1 of each per story scene is usual (p.440).`,
        { page: 440, info: true }
      );
  }

  // Antagonists, linked maps and the season exist in this world.
  if (!antagonists.length) note("antagonists", loc`The mission has no antagonist.`, { fix: { at: "antagonists" } });
  if (world.actorUuids)
    for (const npc of antagonists)
      if (npc.uuid && !has(world.actorUuids, npc.uuid))
        note(`antagonist:${keyOf(npc)}`, loc`${npc.name || loc`Antagonist`} is no longer in this world.`, {
          fix: { at: "antagonists", id: keyOf(npc) }
        });
  if (world.mapIds)
    scenes.forEach((scene, index) => {
      const missing = (scene.maps ?? []).filter(id => !has(world.mapIds, id)).length;
      if (missing)
        note(
          `maps:${scene.id}`,
          scene.kind === "intel"
            ? loc`The Intel Phase links a map that is no longer in this world.`
            : loc`${titleOf(scene, planned.indexOf(scene) >= 0 ? planned.indexOf(scene) : index)} links a map that is no longer in this world.`,
          { fix: { at: "storyScene", id: scene.id } }
        );
    });
  if (!season)
    note("season", loc`This mission's season is not in this world.`, {
      fix: { at: "season", label: loc`Pick season` }
    });

  // Historical with "each mission's date" needs a year on the mission (p.407).
  if (season?.historicalYear === "dates" && !date && !isYear(record.ownYear))
    note(
      "year",
      loc`${season.name || loc`This season`} takes prices and gear from each mission's date: give this one a year (p.407).`,
      {
        page: 407,
        fix: { at: "details", id: "date" }
      }
    );

  // A date well behind the clock, or before its season's year, with no own year: a flashback? (p.407)
  if (!isYear(record.ownYear) && date) {
    // In a season played as a flashback the clock is meant to be ahead.
    const behindClock = clock && !season?.playedAsFlashback && monthsBehind(date, clock) >= 12,
      beforeSeason = fixedYear !== null && date.year < fixedYear;
    if (behindClock || beforeSeason)
      note(
        "flashback",
        behindClock
          ? loc`Dated ${dateText(date)}, clock ${dateText(clock)}. A flashback?`
          : loc`Dated ${dateText(date)}, before ${season.name || loc`its season`}'s year (${fixedYear}). A flashback?`,
        {
          page: 407,
          fixes: [
            { op: "setOwnYear", year: date.year, label: loc`Give it its own year: ${date.year}` },
            { op: "clearDate", label: loc`Clear the date` }
          ]
        }
      );
  }

  // The season's fixed year against the clock.
  if (fixedYear !== null && clock && !season.playedAsFlashback) {
    if (fixedYear < clock.year)
      note("seasonBehind", loc`${season.name || loc`The season`}'s year is behind the clock (${clock.year}).`, {
        page: 407,
        fixes: [{ op: "setSeasonFlashback", label: loc`Play the season as a flashback` }]
      });
    else if (fixedYear > clock.year && !date && !isYear(record.ownYear))
      note(
        "clockForward",
        loc`Start will set the clock forward to ${fixedYear}, ${season.name || loc`the season`}'s year.`,
        { info: true }
      );
  }

  // Burned or targeted team members (p.440): informs; the liquidation roll is made at Start.
  const chosen = new Set(record.team ?? []);
  const atRisk = (world.team ?? []).filter(agent => chosen.has(agent.id) && (agent.burned || agent.targeted));
  if (atRisk.length)
    note(
      "burned",
      loc`Burned or targeted: ${atRisk.map(agent => agent.name).join(", ")}. Start rolls for them (p.440).`,
      { page: 440, info: true }
    );

  return { notes, shown: notes.slice(0, SHOWN), more: Math.max(0, notes.length - SHOWN) };
}
