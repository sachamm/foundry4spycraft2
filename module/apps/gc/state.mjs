/** World state for the Game Control tools: the mission record, campaign qualities, scene state, organizations and Dramatic Conflicts. */
import { Refusal } from "../../error-notices.mjs";
import { renderOpenSheet } from "../../services/refresh.mjs";
import { defaultMission, threatLevel, threatBonusActionDice, missionBaseXP } from "../../rules/gc/mission.mjs";
import { setMissionCountsSource } from "../../rules/gc/mission.mjs";
import { engineCounts } from "./missions/counts.mjs";
import { activeQualities, campaignEffects } from "../../rules/gc/campaign.mjs";
import { setCampaignRulesSource } from "../../rules/campaign-rules.mjs";
import { setGearRestrictionSource, missionGearRestrictions } from "../../rules/gear-restrictions.mjs";
import { GC_DATA } from "../../rules/gc-tables.mjs";
import { setOrganizationToolsSource } from "../../rules/npc-organization.mjs";
import { toolsCalibers } from "../../rules/gc/organization.mjs";
import { missionCatalog } from "../../rules/gc/mission-catalog.mjs";
import { loc, locKey } from "../../i18n.mjs";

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
  globalThis.game?.spycraft2?.gc?.console?.render(false);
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
  if (lastMissionSignature !== null && next === lastMissionSignature) {
    refreshConsole();
    return;
  }
  lastMissionSignature = next;
  refresh();
};
const refreshOrganizations = () => refreshActors(actor => actor.type === "npc");

/** Scene state and conflicts are shown only in the GC Console; no sheet and no derived number reads them. */
const refreshConsole = () => globalThis.game?.spycraft2?.gc?.console?.render(false);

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
  game.settings.register(SYSTEM, "campaign", hidden({ qualities: [] }));
  // Missions prepared ahead, by id: { name, savedAt, plan }. Loading one replaces the plan of a mission not yet begun.
  game.settings.register(SYSTEM, "missionDrafts", hidden({}, refreshConsole));
  game.settings.register(
    SYSTEM,
    "sceneState",
    hidden({ scene: null, dramatic: false, source: null, dcBoosts: 0 }, refreshConsole)
  );
  game.settings.register(SYSTEM, "conflicts", hidden({}, refreshConsole));
  // The Agency and the other enduring organizations (pp.389–395), by id. Their Tools cap affiliated NPCs' gear, so a
  // change recomputes the NPCs too.
  game.settings.register(SYSTEM, "organizations", hidden({}, refreshOrganizations));
  // Which console sections this GC has opened or closed, kept in the browser rather than the world.
  game.settings.register(SYSTEM, "gcConsoleSections", { scope: "client", config: false, type: Object, default: {} });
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

/** Recalculate and store the Threat Level from the current team (done at mission start, p.423). */
export async function fixThreatLevel() {
  const mission = getMission(),
    levels = teamLevels(mission),
    tl = threatLevel(mission, levels);
  // The adjustment in the fixed level is kept beside it: the standing reward follows the level applied, not one
  // typed into the record later and not yet applied.
  await setMission({
    ...mission,
    threatLevel: tl.value,
    threatBase: tl.base,
    teamLevels: levels,
    threatAdjustApplied: tl.override ? 0 : tl.adjust
  });
  return { ...tl, bonusDice: threatBonusActionDice(tl.value, levels) };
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
setMissionCountsSource(engineCounts); // GC Console plan 4.3: story-scene counts, dark until missionsNext is on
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
export const getMissionDrafts = () => ({ ...read("missionDrafts", {}) });
export async function setMissionDrafts(drafts) {
  requireGC();
  await game.settings.set(SYSTEM, "missionDrafts", drafts);
  return getMissionDrafts();
}
export const getConflicts = () => ({ ...read("conflicts", {}) });
export async function saveConflict(id, conflict) {
  requireGC();
  const all = getConflicts();
  if (conflict === null) delete all[id];
  else all[id] = conflict;
  // Replace the whole object so removed keys do not linger in the stored setting.
  await game.settings.set(SYSTEM, "conflicts", all);
  return conflict;
}
export async function saveConflicts(updates) {
  requireGC();
  const all = getConflicts();
  for (const [id, conflict] of Object.entries(updates)) {
    if (conflict === null) delete all[id];
    else all[id] = conflict;
  }
  await game.settings.set(SYSTEM, "conflicts", all);
  return all;
}

export { missionReadiness, storySceneXP } from "./missions/readiness.mjs"; // GC Console plan 11.4
