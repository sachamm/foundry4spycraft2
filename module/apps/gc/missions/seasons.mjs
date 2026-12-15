/**
 * Seasons (GC Console plan v17, 4.8 and 11.1): runs of linked missions that share season qualities (pp.405, 425).
 *
 * The `seasons` world setting holds them by id:
 *
 *   { [id]: { name, qualities: [id], historicalYear: number | "dates" | null, playedAsFlashback, introMapId,
 *             notes, sort } }
 *
 * `historicalYear` is kept only while the season has the Historical quality (p.407): a fixed year, or "dates" when
 * prices and gear follow each mission's own date. `playedAsFlashback` is kept only with a fixed year. The season in
 * force is `campaign.seasonId`, with its qualities copied to `campaign.qualities`, which the rules already read.
 *
 * Everything above "Foundry layer" is pure and tested by tools/test-missions-seasons.mjs. The operations in
 * `SEASON_OPS` are `(current, args) => changes` for the mission write path (plan 11.2):
 *
 *   current: { seasons, campaign, missions: [{ id, seasonId }] }   (missions: every mission record, any state)
 *   changes: { seasons?, campaign?, missions?: { [id]: { seasonId } }, undo? }   (whole new values of each setting)
 *
 * A refusal is thrown as a `Refusal` in our words. Ids are made by the caller, so the functions stay pure.
 */
import { countNoun, loc } from "../../../i18n.mjs";
import { Refusal } from "../../../error-notices.mjs";
import { campaignQuality, qualityClash } from "../../../rules/gc/campaign.mjs";
import { readSetting } from "../../../settings.mjs";
import { missionsNextEnabled } from "./gate.mjs";

/** The Historical season quality (p.407). */
export const HISTORICAL = "historical";
/** `historicalYear` of a season whose prices and gear follow each mission's date. */
export const EACH_MISSION_DATE = "dates";

const text = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");
/** The season stored under an id, or null: own keys only, so an id never matches a built-in property. */
export const seasonById = (seasons, id) =>
  typeof id === "string" && id && seasons && typeof seasons === "object" && Object.hasOwn(seasons, id)
    ? (seasons[id] ?? null)
    : null;
const wholeYear = value => {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return Number.isSafeInteger(number) && number >= 1 && number <= 9999 ? number : null;
};

/* -------------------------------------------- */
/*  Reading                                      */
/* -------------------------------------------- */

/** A season's quality ids: known qualities only, each once, in the order stored. */
export function seasonQualityIds(season) {
  const ids = [];
  for (const entry of Array.isArray(season?.qualities) ? season.qualities : []) {
    const id = typeof entry === "string" ? entry : entry?.id;
    if (campaignQuality(id) && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** A stored season tidied to the shape above. A Historical season with no year follows each mission's date. */
export function normalSeason(raw = {}) {
  const qualities = seasonQualityIds(raw),
    historical = qualities.includes(HISTORICAL),
    fixed = historical ? wholeYear(raw?.historicalYear) : null;
  return {
    name: text(raw?.name, 80),
    qualities,
    historicalYear: historical ? (fixed ?? EACH_MISSION_DATE) : null,
    playedAsFlashback: fixed !== null && raw?.playedAsFlashback === true,
    introMapId: typeof raw?.introMapId === "string" && raw.introMapId ? raw.introMapId : null,
    notes: typeof raw?.notes === "string" ? raw.notes : "",
    sort: Number.isFinite(raw?.sort) ? raw.sort : 0
  };
}

export const seasonHasHistorical = season => seasonQualityIds(season).includes(HISTORICAL);

/** The season's fixed Historical year, or null (no season, no Historical, or each mission's date). */
export function seasonFixedYear(season) {
  if (!season) return null;
  const stored = normalSeason(season).historicalYear;
  return typeof stored === "number" ? stored : null;
}

/** Do this season's prices and gear follow each mission's date under Historical? */
export const seasonUsesMissionDates = season =>
  Boolean(season) && normalSeason(season).historicalYear === EACH_MISSION_DATE;

/** Is this a fixed-year season played as a flashback (a prequel season, p.407)? */
export const seasonIsFlashback = season => Boolean(season) && normalSeason(season).playedAsFlashback;

/** Every season as `{ id, ...season }`, in the GC's order (then by name). */
export function sortedSeasons(seasons = {}) {
  return Object.entries(seasons ?? {})
    .filter(([, season]) => season && typeof season === "object")
    .map(([id, season]) => ({ id, ...normalSeason(season) }))
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** The season in force as `{ id, ...season }`, or null when `campaign.seasonId` names none. */
export function seasonInForce(seasons = {}, campaign = {}) {
  const id = campaign?.seasonId,
    season = seasonById(seasons, id);
  return season ? { id, ...normalSeason(season) } : null;
}

/** The season a new mission starts in: that of the mission open in Prep, else the one in force, else the first. */
export function newMissionSeasonId({ prepRecord = null, seasons = {}, campaign = {} } = {}) {
  if (seasonById(seasons, prepRecord?.seasonId)) return prepRecord.seasonId;
  return seasonInForce(seasons, campaign)?.id ?? sortedSeasons(seasons)[0]?.id ?? null;
}

/** How many missions each season has: `{ [seasonId]: count }`. */
export function seasonMissionCounts(missions = []) {
  const counts = Object.create(null);
  for (const mission of missions ?? [])
    if (mission?.seasonId) counts[mission.seasonId] = (counts[mission.seasonId] ?? 0) + 1;
  return counts;
}

/**
 * What a switch of the season in force changes, for its confirm dialog: the title, the qualities added and removed
 * (`[{ id, name }]`) and the lines that say what follows. The clock does not move.
 */
export function seasonSwitchPreview(from, to) {
  const before = seasonQualityIds(from),
    after = seasonQualityIds(to),
    named = ids => ids.map(id => ({ id, name: campaignQuality(id).name })),
    added = named(after.filter(id => !before.includes(id))),
    removed = named(before.filter(id => !after.includes(id))),
    names = rows => rows.map(row => row.name).join(", "),
    toName = to?.name ?? "";
  const lines = [];
  if (added.length) lines.push(loc`Adds ${names(added)}.`);
  if (removed.length) lines.push(loc`Removes ${names(removed)}.`);
  if (!added.length && !removed.length) lines.push(loc`The qualities in force stay the same.`);
  lines.push(loc`XP from now uses ${toName}'s qualities.`);
  lines.push(loc`Starting action dice follow at the next Apply starting-dice adjustments.`);
  lines.push(loc`The game clock does not move.`);
  return {
    title: from ? loc`Switch the season in force: ${from.name ?? ""} → ${toName}` : loc`Put ${toName} in force`,
    added,
    removed,
    lines
  };
}

/* -------------------------------------------- */
/*  Operations                                   */
/* -------------------------------------------- */

const checked = raw => {
  const season = normalSeason(raw);
  if (!season.name) throw new Refusal(loc`Give the season a name.`);
  const unknown = (Array.isArray(raw?.qualities) ? raw.qualities : []).some(
    entry => !campaignQuality(typeof entry === "string" ? entry : entry?.id)
  );
  if (unknown) throw new Refusal(loc`Unknown campaign quality.`);
  const clash = qualityClash(season.qualities);
  if (clash) throw new Refusal(clash);
  const typed = typeof raw?.historicalYear === "string" ? raw.historicalYear.trim() : raw?.historicalYear;
  if (
    season.qualities.includes(HISTORICAL) &&
    typed !== null &&
    typed !== undefined &&
    typed !== "" &&
    typed !== EACH_MISSION_DATE &&
    wholeYear(typed) === null
  )
    throw new Refusal(loc`The Historical year is a whole year, such as 1962, or each mission's date (p.407).`);
  return season;
};
const existing = (seasons, id) => {
  const season = seasonById(seasons, id);
  if (!season) throw new Refusal(loc`That season is no longer in this world.`);
  return season;
};
const snapshot = season => ({
  ...season,
  ...(Array.isArray(season?.qualities) ? { qualities: [...season.qualities] } : {})
});
const nextSort = seasons => Math.max(0, ...Object.values(seasons ?? {}).map(season => Number(season?.sort) || 0)) + 1;
const inForce = (campaign, season, id) => ({ ...campaign, seasonId: id, qualities: [...season.qualities] });

/**
 * The first season of a world that has none: "Season 1" from the qualities in force, following each mission's date
 * when they include Historical, and put in force. With seasons but none in force, the first becomes the season in
 * force and the qualities in force are left as they are. Returns {} when nothing is missing.
 * @param {{ seasons: object, campaign: object }} current
 * @param {{ id: string, name?: string }} args
 */
export function ensureFirstSeason({ seasons = {}, campaign = {} } = {}, { id, name = loc`Season 1` } = {}) {
  const rows = sortedSeasons(seasons);
  if (!rows.length) {
    if (typeof id !== "string" || !id) throw new Refusal(loc`A new season needs an id.`);
    const season = normalSeason({ name, qualities: campaign?.qualities ?? [], sort: 1 });
    return { seasons: { [id]: season }, campaign: { ...campaign, seasonId: id } };
  }
  if (seasonInForce(seasons, campaign)) return {};
  return { campaign: { ...campaign, seasonId: rows[0].id } };
}

/** Add a season: `{ id, season }`. It goes last in the GC's order unless it brings a `sort`. */
export function createSeason({ seasons = {} } = {}, { id, season } = {}) {
  if (typeof id !== "string" || !id || seasonById(seasons, id))
    throw new Refusal(loc`A new season needs an id of its own.`);
  const made = checked(season);
  return {
    seasons: { ...seasons, [id]: { ...made, sort: Number.isFinite(season?.sort) ? season.sort : nextSort(seasons) } }
  };
}

/**
 * Edit a season: `{ id, changes }` (any of its keys). Editing the qualities of the season in force also changes the
 * qualities in force, and leaves the previous ones and the season as it was for an Undo note.
 */
export function updateSeason({ seasons = {}, campaign = {} } = {}, { id, changes = {} } = {}) {
  const before = existing(seasons, id),
    season = checked({ ...before, ...changes }),
    result = { seasons: { ...seasons, [id]: season } };
  if (campaign?.seasonId !== id) return result;
  const now = seasonQualityIds({ qualities: campaign?.qualities });
  if (now.length === season.qualities.length && now.every(quality => season.qualities.includes(quality))) return result;
  return {
    ...result,
    campaign: inForce(campaign, season, id),
    undo: { seasonId: id, qualities: [...(campaign?.qualities ?? [])], season: snapshot(before) }
  };
}

/** Delete a season no mission uses and that is not in force: `{ id }`. A world keeps at least one season. */
export function deleteSeason({ seasons = {}, campaign = {}, missions = [] } = {}, { id } = {}) {
  const season = existing(seasons, id),
    name = normalSeason(season).name;
  if (campaign?.seasonId === id)
    throw new Refusal(loc`${name} is the season in force. Switch to another season in Prep first.`);
  const used = seasonMissionCounts(missions)[id] ?? 0;
  if (used)
    throw new Refusal(
      loc`${name} has ${used} ${countNoun(used, loc`mission`, loc`missions`)}. Move ${countNoun(used, loc`it`, loc`them`)} to another season first.`
    );
  if (sortedSeasons(seasons).length <= 1) throw new Refusal(loc`A world keeps at least one season.`);
  const rest = { ...seasons };
  delete rest[id];
  return { seasons: rest, undo: { id, season: snapshot(season) } };
}

/** Move every mission of one season to another: `{ from, to }`. */
export function moveSeasonMissions({ seasons = {}, missions = [] } = {}, { from, to } = {}) {
  existing(seasons, to);
  if (typeof from !== "string" || !from || from === to) return {};
  const moved = {},
    previous = {};
  for (const mission of missions ?? [])
    if (mission?.id && mission.seasonId === from) {
      moved[mission.id] = { seasonId: to };
      previous[mission.id] = { seasonId: from };
    }
  return Object.keys(moved).length ? { missions: moved, undo: { missions: previous } } : {};
}

/**
 * Switch the season in force: `{ id }`. Sets `campaign.seasonId` and copies the season's qualities to
 * `campaign.qualities`; the undo holds the previous id and qualities. Nothing changes when it is already in force
 * with the same qualities.
 */
export function setSeason({ seasons = {}, campaign = {} } = {}, { id } = {}) {
  const season = normalSeason(existing(seasons, id)),
    now = seasonQualityIds({ qualities: campaign?.qualities });
  if (
    campaign?.seasonId === id &&
    now.length === season.qualities.length &&
    now.every(quality => season.qualities.includes(quality))
  )
    return {};
  return {
    campaign: inForce(campaign, season, id),
    undo: { seasonId: campaign?.seasonId ?? null, qualities: [...(campaign?.qualities ?? [])] }
  };
}

/**
 * Put back what an Undo note kept: `{ seasonId, qualities, season? }`.
 *
 *  - With `season` (the undo of an edit to the season in force): that season's record and the kept qualities return
 *    together.
 *  - Without it (the undo of a switch): the earlier season is in force again with the qualities it has now, so an
 *    edit made to it since is not lost and the two agree.
 *  - `seasonId` null (nothing was in force before): the kept qualities return and no season is in force.
 *
 * Refuses when the season has been deleted since.
 */
export function restoreSeasonInForce(
  { seasons = {}, campaign = {} } = {},
  { seasonId = null, qualities = [], season = null } = {}
) {
  if (seasonId === null) {
    const restored = { ...campaign, qualities: [...qualities] };
    delete restored.seasonId;
    return { campaign: restored };
  }
  const stored = existing(seasons, seasonId);
  if (!season) return { campaign: inForce(campaign, normalSeason(stored), seasonId) };
  return {
    seasons: { ...seasons, [seasonId]: snapshot(season) },
    campaign: { ...campaign, seasonId, qualities: [...qualities] }
  };
}

/** The season operations by name, with the settings and documents each writes. */
export const SEASON_OPS = {
  ensureFirstSeason: { apply: ensureFirstSeason, writes: ["seasons", "campaign"] },
  createSeason: { apply: createSeason, writes: ["seasons"] },
  updateSeason: { apply: updateSeason, writes: ["seasons", "campaign"] },
  deleteSeason: { apply: deleteSeason, writes: ["seasons"] },
  moveSeasonMissions: { apply: moveSeasonMissions, writes: ["missions"] },
  setSeason: { apply: setSeason, writes: ["campaign"] },
  restoreSeasonInForce: { apply: restoreSeasonInForce, writes: ["seasons", "campaign"] }
};

/* -------------------------------------------- */
/*  Foundry layer                                */
/* -------------------------------------------- */

const SYSTEM = "spycraft2";

/** Register the hidden `seasons` world setting. `onChange` runs only while the new missions code is switched on. */
export function registerSeasonsSetting(onChange = null) {
  game.settings.register(SYSTEM, "seasons", {
    scope: "world",
    config: false,
    type: Object,
    default: {},
    onChange: () => {
      if (missionsNextEnabled()) onChange?.();
    }
  });
}

/** The stored seasons by id ({} before the first is made). */
export const getSeasons = () => ({ ...(readSetting("seasons", {}) ?? {}) });

/** The season in force in this world as `{ id, ...season }`, or null. */
export const currentSeasonInForce = () => seasonInForce(getSeasons(), readSetting("campaign", {}) ?? {});

/**
 * Give a world its first season when it has none, on the lead GC's client only and only while the new missions
 * code is switched on. Until the mission write path (ops.mjs) is on `main` this writes the two settings directly
 * (build contract, decision 5); it then becomes the `ensureFirstSeason` operation.
 * @returns {Promise<object|null>} the changes written, or null when nothing was missing or this client does not act
 */
export async function ensureSeasons() {
  if (!missionsNextEnabled() || !game.user?.isGM || game.users?.activeGM !== game.user) return null;
  const campaign = { qualities: [], ...(readSetting("campaign", {}) ?? {}) };
  const changes = ensureFirstSeason({ seasons: getSeasons(), campaign }, { id: foundry.utils.randomID() });
  if (changes.seasons) await game.settings.set(SYSTEM, "seasons", changes.seasons);
  if (changes.campaign) await game.settings.set(SYSTEM, "campaign", changes.campaign);
  return changes.seasons || changes.campaign ? changes : null;
}
