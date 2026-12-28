/** World state for the Game Control tools: the mission record, campaign qualities, scene state, organizations and Dramatic Conflicts. */
import { Refusal } from "../../error-notices.mjs";
import { renderOpenSheet } from "../../services/refresh.mjs";
import { defaultMission, missionBaseXP } from "../../rules/gc/mission.mjs";
import { setMissionCountsSource } from "../../rules/gc/mission.mjs";
import { engineCounts } from "./missions/counts.mjs";
import { activeQualities, campaignEffects } from "../../rules/gc/campaign.mjs";
import { setCampaignRulesSource } from "../../rules/campaign-rules.mjs";
import { setGearRestrictionSource, missionGearRestrictions } from "../../rules/gear-restrictions.mjs";
import { GC_CORE_DATA as GC_DATA } from "../../rules/gc-core-tables.mjs";
import { setOrganizationToolsSource } from "../../rules/npc-organization.mjs";
import { toolsCalibers } from "../../rules/gc/organization.mjs";
import { missionCatalog } from "../../rules/gc/mission-catalog.mjs";
import { loc, locKey } from "../../i18n.mjs";
import { renderGCConsole } from "./console-refresh.mjs";
import { holdsSecret, joinConflict, publicConflict, splitConflict } from "../../rules/gc/conflict-secrets.mjs";

const SYSTEM = "spycraft2";
const refreshActors = (filter = null) => {
  for (const actor of globalThis.game?.actors ?? []) {
    if (filter && !filter(actor)) continue;
    actor.reset();
    renderOpenSheet(actor);
  }
  // Unlinked tokens on every scene, not just the one in view: a fight elsewhere must read the new numbers too.
  const seen = new Set();
  const resetToken = actor => {
    if (!actor?.isToken || seen.has(actor) || (filter && !filter(actor))) return;
    seen.add(actor);
    actor.reset();
    renderOpenSheet(actor);
  };
  for (const scene of globalThis.game?.scenes ?? []) for (const token of scene.tokens ?? []) resetToken(token.actor);
  for (const token of globalThis.canvas?.tokens?.placeables ?? []) resetToken(token.actor);
  renderGCConsole();
};
const refresh = () => refreshActors();

const missionDerivedSignature = value =>
  JSON.stringify({
    active: Boolean(value?.active),
    ended: Boolean(value?.ended),
    threatLevel: value?.threatLevel ?? null,
    caliber: value?.caliber ?? null,
    qualities: value?.qualities ?? [],
    gearRestrictions: value?.gearRestrictions ?? null
  });
let lastMissionSignature = null;
const refreshMission = value => {
  const next = missionDerivedSignature(value);
  if (next === lastMissionSignature) {
    refreshConsole();
    return;
  }
  lastMissionSignature = next;
  refresh();
};
const refreshOrganizations = () => refreshActors(actor => actor.type === "npc");

/** Scene state is shown only in the GC Console; no sheet and no derived number reads it. */
const refreshConsole = () => renderGCConsole();
/**
 * A conflict changed: the Console redraws, a GC who does not keep its hidden picks asks the GC who does, and each open
 * agent sheet redraws the conflict strip on its Play tab.
 */
const refreshConflicts = () => {
  refreshConsole();
  if (globalThis.game?.user?.isGM)
    syncConflictSecrets()
      .then(changed => changed && refreshConsole())
      .catch(() => null);
  globalThis.Hooks?.callAll?.("spycraft2.conflictsChanged");
};

export function registerGCSettings() {
  game.settings.register(SYSTEM, "ownerApprovals", {
    name: locKey`Owners may confirm their PC approvals`,
    hint: locKey`Let PC owners confirm GC approvals for their Possessions, feats and contacts. Each change logs its author; separate from Trust the table.`,
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => {
      refresh();
      const windows = new Set([
        ...Object.values(globalThis.ui?.windows ?? {}),
        ...(globalThis.foundry?.applications?.instances?.values?.() ?? [])
      ]);
      for (const window of windows) if (window.item) window.render(false);
    }
  });
  const hidden = (initial, onChange = refresh) => ({
    scope: "world",
    config: false,
    type: Object,
    default: initial,
    onChange
  });
  game.settings.register(SYSTEM, "mission", hidden(defaultMission(), refreshMission));
  try {
    lastMissionSignature = missionDerivedSignature(getMission());
  } catch {
    lastMissionSignature = null;
  }
  game.settings.register(SYSTEM, "campaign", hidden({ qualities: [] }));
  // Missions prepared ahead, by id: { name, savedAt, plan }. Loading one replaces the plan of a mission not yet begun.
  game.settings.register(SYSTEM, "missionDrafts", hidden({}, refreshConsole));
  game.settings.register(
    SYSTEM,
    "sceneState",
    hidden({ scene: null, dramatic: false, source: null, dcBoosts: 0 }, refreshConsole)
  );
  game.settings.register(SYSTEM, "conflicts", hidden({}, refreshConflicts));
  // Strategies chosen and not yet revealed, kept in this GC's browser only: a world setting or document would reach
  // every player's client (module/rules/gc/conflict-secrets.mjs).
  game.settings.register(SYSTEM, "conflictSecrets", { scope: "client", config: false, type: Object, default: {} });
  // Kept only for Glass Wake macros imported before the switch-over (#491): their serialized command reads this
  // former switch and runs the old setup when it is missing or off. The system never reads it; it stays true.
  game.settings.register(SYSTEM, "missionsNext", { scope: "world", config: false, type: Boolean, default: true });
  // The Agency and the other enduring organizations (pp.389–395), by id. Their Tools cap affiliated NPCs' gear, so a
  // change recomputes the NPCs too.
  game.settings.register(SYSTEM, "organizations", hidden({}, refreshOrganizations));
  // Which console sections this GC has opened or closed, kept in the browser rather than the world.
  game.settings.register(SYSTEM, "gcConsoleSections", { scope: "client", config: false, type: Object, default: {} });
  // Recent checks asked by this GC, kept in the browser for the Ask-for-a-Check picker.
  game.settings.register(SYSTEM, "gcRecentChecks", { scope: "client", config: false, type: Array, default: [] });
  // The console view (Prep, Play or Wrap-up) this GC chose, with the state it was chosen in.
  game.settings.register(SYSTEM, "gcConsoleView", { scope: "client", config: false, type: Object, default: {} });
  game.settings.register(SYSTEM, "gcConsoleWindow", {
    name: locKey`GC Console in its own window`,
    hint: locKey`Alt+G opens the GC Console as a window beside the chat log, instead of in the chat's place in the sidebar.`,
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });
  // Where this GC last left the console's window.
  game.settings.register(SYSTEM, "gcConsolePosition", { scope: "client", config: false, type: Object, default: {} });
  // Set once every first-session step has been done, so the list does not return with each new mission. Each GC
  // keeps their own: a second GC joining a world still sees the list until they have done the steps.
  game.settings.register(SYSTEM, "gcFirstSessionDone", {
    scope: "user",
    config: false,
    type: Boolean,
    default: false
  });
  // Set once a fight in this world has begun, so the first-session list can tick its last step for good.
  game.settings.register(SYSTEM, "gcFirstCombatSeen", {
    scope: "world",
    config: false,
    type: Boolean,
    default: false
  });
  game.settings.register(SYSTEM, "fluidInitiative", {
    name: locKey`Fluid initiative`,
    hint: locKey`Apply logged Table 5.2 modifiers to Initiative Counts when each combat round ends (p.324).`,
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  game.settings.register(SYSTEM, "roundReminders", {
    name: locKey`Round reminders`,
    hint: locKey`Post a card with its button when a burning character's turn begins and, at the end of each round, for every dying character in the fight.`,
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  game.settings.register(SYSTEM, "startFlatFooted", {
    name: locKey`Start combat flat-footed`,
    hint: locKey`Mark every combatant flat-footed when a combat begins (p.323). It clears by itself as each character’s turn begins or when the character is hit.`,
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
}

const read = (key, fallback) => {
  try {
    return globalThis.game?.settings?.get(SYSTEM, key) ?? fallback;
  } catch {
    return fallback;
  }
};
export const requireGC = () => {
  if (!game.user?.isGM) throw new Refusal(loc`Only the GC can do this.`);
};

/** A record ended before the "ended" flag existed is inactive with a fixed Threat Level: it reads as ended. */
const endedBefore = stored => !("ended" in stored) && !stored.active && stored.threatLevel != null;
export const getMission = () => {
  const stored = read("mission", {}) ?? {};
  return { ...defaultMission(), ...stored, ...(endedBefore(stored) ? { ended: true } : {}) };
};
export async function setMission(mission) {
  requireGC();
  await game.settings.set(SYSTEM, "mission", { ...defaultMission(), ...mission });
  return getMission();
}
export const updateMission = change =>
  setMission({ ...getMission(), ...(typeof change === "function" ? change(getMission()) : change) });

/** The team: the mission's listed agents, or every player-owned agent when none are listed. */
export function teamActors(mission = getMission()) {
  const actors = [...(game.actors ?? [])].filter(
    actor => actor.type === "agent" && !actor.system?.companionOf?.ownerUuid
  );
  const listed = (mission.team ?? []).map(id => actors.find(actor => actor.id === id)).filter(Boolean);
  return (mission.team ?? []).length ? listed : actors.filter(actor => actor.hasPlayerOwner);
}
/**
 * Who took part in a started mission, for its record: the agents its team names. None ticked is nobody, as Start
 * says ("GC dice for 0 agents"). Wrap-up, the XP report card, the standing award, File and the lists of who still
 * owes a settlement all read this, so they agree; `teamActors` answers who is at the table.
 */
export const missionTeam = (mission = getMission()) => ((mission?.team ?? []).length ? teamActors(mission) : []);
export const teamLevels = mission =>
  teamActors(mission)
    .map(actor => actor.system.level)
    .filter(level => Number.isSafeInteger(level) && level > 0);

/** The mission's Threat Level, or null when no mission is active (NPCs then keep their own setting). */
export function missionThreatLevel() {
  const mission = read("mission", null);
  if (!mission?.active) return null;
  if (Number.isSafeInteger(mission.threatLevel) && mission.threatLevel >= 1 && mission.threatLevel <= 20)
    return mission.threatLevel;
  return null;
}

export const getCampaign = () => ({ qualities: [], ...read("campaign", {}) });
export async function setCampaign(campaign) {
  requireGC();
  await game.settings.set(SYSTEM, "campaign", campaign);
}
export const qualitiesInForce = () =>
  activeQualities(getCampaign().qualities, getMission().active ? getMission().qualities : []);
export const currentCampaignEffects = () => campaignEffects(qualitiesInForce());
// The rules read the qualities in force through this source (module/rules/campaign-rules.mjs).
setCampaignRulesSource(() => currentCampaignEffects().effects);
setMissionCountsSource(engineCounts); // GC Console plan 4.3: story-scene counts
// Gear Restrictions scripted into the mission under way take picks from every agent (Table 7.8, p.437).
setGearRestrictionSource(() => missionGearRestrictions(getMission(), GC_DATA.tables.gearRestrictions));
setOrganizationToolsSource(() =>
  Object.fromEntries(
    Object.entries(getOrganizations()).map(([id, org]) => [
      id,
      { name: org?.name ?? "", calibers: toolsCalibers(org?.tools) }
    ])
  )
);

/** Mission XP including season-long campaign qualities (which modify every mission of the season, p.435). */
export function missionXP({ planned = false } = {}) {
  const mission = getMission(),
    season = getCampaign().qualities.map(id => ({ id: typeof id === "string" ? id : id.id, scripted: true }));
  return missionBaseXP({ ...mission, qualities: [...season, ...(mission.qualities ?? [])] }, missionCatalog, {
    planned
  });
}

/** Scene state follows the system's scene usage period: a new scene is standard until made dramatic. */
export const sceneEpoch = () => String(read("usagePeriods", {})?.scene ?? "initial");
/** The current mission usage period, which names the mission a payout or other per-mission record belongs to. */
// The usage period and the record's own id: planning the next mission is a new record before Start mission runs.
export const missionEpoch = () => {
  const period = String(read("usagePeriods", {})?.mission ?? "initial"),
    record = read("mission", {})?.recordId;
  return record ? `${period}:${record}` : period;
};
export function getSceneState() {
  const saved = read("sceneState", {}),
    scene = sceneEpoch();
  return saved?.scene === scene
    ? { dramatic: false, source: null, dcBoosts: 0, ...saved }
    : { scene, dramatic: false, source: null, dcBoosts: 0 };
}
export async function setSceneState(change) {
  requireGC();
  await game.settings.set(SYSTEM, "sceneState", { ...getSceneState(), ...change, scene: sceneEpoch() });
  return getSceneState();
}
export const isDramaticScene = () => getSceneState().dramatic === true;

export const getOrganizations = () => ({ ...read("organizations", {}) });
export async function saveOrganization(id, organization) {
  requireGC();
  const all = getOrganizations();
  if (organization === null) delete all[id];
  else all[id] = organization;
  await game.settings.set(SYSTEM, "organizations", all);
  return organization;
}
/** The organization the GC marked as the team's Agency, if any. */
export const agencyOrganization = () => Object.values(getOrganizations()).find(org => org?.agency) ?? null;
/** The conflicts as every client receives them: no pick a round still keeps hidden. */
const sharedConflicts = () => ({ ...read("conflicts", {}) });
// A browser's settings are shared by every world on the same server, so the picks are filed under their world.
const worldKey = () => String(globalThis.game?.world?.id ?? "");
/** This world's picks as the browser stores them, by conflict id. */
const storedSecrets = () => ({ ...(read("conflictSecrets", {})?.[worldKey()] ?? {}) });
/**
 * The hidden picks this GC's browser keeps, by conflict id. While a save is under way an entry also carries the picks
 * it replaces (`prior`); whichever of the two the shared record marks is the one read, so a shared save that failed
 * leaves the earlier picks readable.
 */
const heldSecrets = () => {
  if (!globalThis.game?.user?.isGM) return {};
  const shared = read("conflicts", {});
  return Object.fromEntries(
    Object.entries(storedSecrets()).map(([id, entry]) => {
      const { prior, ...now } = entry ?? {};
      const marked = shared[id]?.sealed;
      return [id, prior && marked && !holdsSecret(shared[id], now) && holdsSecret(shared[id], prior) ? prior : now];
    })
  );
};
/** Write this world's picks, when they differ from what the browser has; other worlds' picks are left as they are. */
const keepSecrets = async secrets => {
  if (JSON.stringify(secrets) === JSON.stringify(storedSecrets())) return;
  const every = { ...read("conflictSecrets", {}) };
  if (Object.keys(secrets).length) every[worldKey()] = secrets;
  else delete every[worldKey()];
  await game.settings.set(SYSTEM, "conflictSecrets", every);
};
/** The conflicts whole, for the GC's tools: the shared records with the picks this GC keeps. */
export const getConflicts = () => {
  const held = heldSecrets();
  return Object.fromEntries(
    Object.entries(sharedConflicts()).map(([id, conflict]) => [id, joinConflict(conflict, held[id])])
  );
};
/** What a player's sheet may read of each conflict (never a pick, a rating or a feat), by id. */
export const publicConflicts = () =>
  Object.fromEntries(Object.entries(sharedConflicts()).map(([id, conflict]) => [id, publicConflict(conflict)]));

const newToken = () => globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2);
/**
 * Save every conflict: hidden picks to this browser first, then the shared records without them. The picks a save
 * replaces or reveals stay in the browser until the shared save has gone through, so a save that fails loses nothing.
 */
async function writeConflicts(all) {
  const before = sharedConflicts(),
    held = heldSecrets(),
    shared = {},
    secrets = {};
  for (const [id, conflict] of Object.entries(all)) {
    const split = splitConflict(conflict, {
      userId: game.user?.id ?? "",
      held: held[id] ?? null,
      foreign: before[id]?.sealed && !holdsSecret(before[id], held[id]) ? before[id].sealed : null,
      newToken
    });
    shared[id] = split.shared;
    if (split.secret) secrets[id] = split.secret;
  }
  const staged = { ...secrets };
  for (const [id, old] of Object.entries(held)) {
    if (!before[id]?.sealed || !holdsSecret(before[id], old)) continue;
    if (!staged[id]) staged[id] = old;
    else if (staged[id].token !== old.token) staged[id] = { ...staged[id], prior: old };
  }
  await keepSecrets(staged);
  // Replace the whole object so removed keys do not linger in the stored setting.
  await game.settings.set(SYSTEM, "conflicts", shared);
  await keepSecrets(secrets);
}
export async function saveConflict(id, conflict) {
  requireGC();
  const all = getConflicts();
  if (conflict === null) delete all[id];
  else all[id] = conflict;
  await writeConflicts(all);
  return conflict;
}
export async function saveConflicts(updates) {
  requireGC();
  const all = getConflicts();
  for (const [id, conflict] of Object.entries(updates)) {
    if (conflict === null) delete all[id];
    else all[id] = conflict;
  }
  await writeConflicts(all);
  return all;
}

/** One GC asks another for the hidden picks it keeps: sent to that GC's client alone. */
export const SECRETS_QUERY = "spycraft2.conflictSecrets";
const SECRETS_TIMEOUT_MS = 8000;
/** The asked GC's side: the picks for one conflict, to another GC only. */
export function answerSecretsQuery({ id } = {}, { user } = {}) {
  if (!user?.isGM || !globalThis.game?.user?.isGM) return null;
  return heldSecrets()[String(id)] ?? null;
}
/** The connected GC who keeps a conflict's hidden picks when this one does not, or null. */
function secretHolder(shared, secret) {
  if (holdsSecret(shared, secret)) return null;
  const holder = game.users?.get?.(shared.sealed.by);
  return holder?.active && holder.isGM && holder.id !== game.user?.id && typeof holder.query === "function"
    ? holder
    : null;
}
/**
 * Read the hidden picks other GCs keep, for one conflict or all of them. A world record written before picks were
 * kept apart is moved over on the way. Returns whether anything this GC keeps changed.
 */
export async function syncConflictSecrets(id = null) {
  if (!globalThis.game?.user?.isGM) return false;
  const shared = sharedConflicts(),
    held = heldSecrets(),
    found = {};
  for (const [key, conflict] of Object.entries(shared)) {
    if (id !== null && key !== id) continue;
    const holder = secretHolder(conflict, held[key]);
    if (!holder) continue;
    try {
      const secret = await holder.query(SECRETS_QUERY, { id: key }, { timeout: SECRETS_TIMEOUT_MS });
      if (secret) found[key] = secret;
    } catch {
      // That GC left or did not answer: the picks stay unread, and choosing here starts them again.
    }
  }
  // The answers are added to what this browser keeps now, not to what it kept when asking: a pick recorded here
  // while an answer was on its way stays. An answer the record has moved on from is dropped.
  const latest = storedSecrets(),
    reading = heldSecrets(),
    current = sharedConflicts();
  let changed = false;
  for (const [key, secret] of Object.entries(found)) {
    const record = current[key];
    if (!record?.sealed || !holdsSecret(record, secret) || holdsSecret(record, reading[key])) continue;
    latest[key] = secret;
    changed = true;
  }
  if (changed) await keepSecrets(latest);
  // An older world kept the picks in the shared record: the lead GC takes them out of it.
  const legacy = Object.values(shared).some(
    conflict => !conflict.sealed && splitConflict(conflict, { newToken: () => "legacy" }).secret
  );
  if (legacy && game.users?.activeGM?.id === game.user.id) {
    await writeConflicts(getConflicts());
    changed = true;
  }
  return changed;
}
/** Whether a conflict's hidden picks are kept by a GC this one could not reach: choosing here replaces them. */
export const conflictPicksUnread = id => {
  const shared = sharedConflicts()[id];
  return !!shared && !holdsSecret(shared, heldSecrets()[id]);
};

export { missionReadiness, storySceneXP } from "./missions/readiness.mjs"; // GC Console plan 11.4
