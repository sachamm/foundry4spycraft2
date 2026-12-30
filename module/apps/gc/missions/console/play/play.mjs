/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Play view of the new GC Console (docs/design/gc-console.md 6.6 and 6.7; workstream M, #487): the story scene
 * panel with At stake, Next story scene, and today's Play tools under them. Registered with the shell at load.
 *
 * The tools under the panel (checks, the Combat section, GC dice, Dramatic Conflicts, the clock and the reference
 * tables) are the ones the console kept from before the switch-over: their handlers are `console-actions.mjs`, and the
 * Combat section's template and figures are the old console's, so a fight runs as it did (6.8).
 */
import { loc } from "../../../../../i18n.mjs";
import { refuse } from "../../../../../error-notices.mjs";
import { countUnreadExceptions } from "../../../../../exceptions.mjs";
import { isFieldRuleValid } from "../../../../../rules/exception-fields.mjs";
import { openExceptionLogDialog } from "../../../../exception-dialog.mjs";
import { allPendingPossessionRequests, openPossessionRequestsDialog } from "../../../../gear-approval.mjs";
import { consoleContext } from "../../../console.mjs";
import { renderGCConsole } from "../../../console-refresh.mjs";
import { CONSOLE_ACTIONS, wireHotbarTools } from "../../../console-actions.mjs";
import { addNpcToScene, placeNpcOnScene, wireNpcDrop } from "../../../add-npc.mjs";
import { installResolutionGuide } from "../../../../resolution-guide.mjs";
import {
  applyConsoleButtonTips,
  explainUnavailableControls,
  pinConsoleTurnBar,
  revealActingRow
} from "../../../console-view.mjs";
import { hoverCombatant, openCombatant } from "../../../console-turn.mjs";
import { getMission, getSceneState, teamActors } from "../../../state.mjs";
import { missionRecordOf } from "../../access.mjs";
import { openMissionRepair } from "../../ops-dialogs.mjs";
import { missionOp } from "../../ops.mjs";
import { countHereState, missionRun, shownKey, storySceneInPlay, storySceneLong } from "../../plans/closing.mjs";
import { mapOffer } from "../../plans/next-story-scene.mjs";
import { noteScriptedDramatic } from "../../plans/next-story-scene-ops.mjs";
import { missionState } from "../../record.mjs";
import { setGoToStoryScene } from "../../maps-directory.mjs";
import { playerIds, plainJournal, showToPlayers, shownPages } from "../../ownership.mjs";
import {
  consoleAction,
  consoleFact,
  registerConsoleActions,
  registerConsolePanel,
  registerConsoleView
} from "../registry.mjs";
import { numberedStoryScenes } from "../shell-view.mjs";
import { flushWrites } from "../writes.mjs";
import { rememberChoice, rememberedChoice } from "../../choices.mjs";
import { HAPPENED_HINTS } from "./play-view.mjs";
import {
  allAtStake,
  openRollsFold,
  playOpenSections,
  playPanel,
  preparedAntagonistRows,
  tokenMatchesPrepared
} from "./play-view.mjs";
import { sceneHandoff } from "./play-view.mjs";
import { openAllAtStake, openNextStoryScene, quickNextStoryScene } from "./dialogs.mjs";

const TEMPLATES = "systems/spycraft2/templates/apps/gc/missions/play";
const COMBAT_TEMPLATE = "systems/spycraft2/templates/apps/gc-console-combat.hbs";
const renderTemplate = (path, data) =>
  (foundry.applications.handlebars?.renderTemplate ?? globalThis.renderTemplate)(path, data);
let playTemplatesPromise = null;
function loadPlayTemplates() {
  const load = globalThis.foundry?.applications?.handlebars?.loadTemplates ?? globalThis.loadTemplates;
  if (typeof load !== "function") return Promise.resolve();
  return (playTemplatesPromise ??= Promise.resolve()
    .then(() =>
      load([
        `${TEMPLATES}/play.hbs`,
        `${TEMPLATES}/stake-rows.hbs`,
        `${TEMPLATES}/fight.hbs`,
        COMBAT_TEMPLATE,
        `${TEMPLATES}/next-story-scene.hbs`,
        `${TEMPLATES}/all-at-stake.hbs`
      ])
    )
    .catch(error => {
      playTemplatesPromise = null;
      throw error;
    }));
}
const QUICKSTART = "https://github.com/sachamm/foundry4spycraft2/blob/main/docs/gc-quickstart.md";
const word = key => game.i18n.localize(key);

/** A row lit on the map stays lit until the pointer leaves it; a redraw takes the row away first. */
let hovered = null;
function clearHover() {
  if (hovered) hoverCombatant(game.combat, hovered, false);
  hovered = null;
}

/** The story scene being played, with the record it belongs to. */
function playing(shell = null) {
  const stored = shell ? shell.record : getMission();
  const record = stored && ["active", "ended"].includes(missionState(stored)) ? stored : null,
    sceneState = getSceneState(),
    sceneId = record ? storySceneInPlay(record, sceneState) : null;
  return { record, sceneState, sceneId, scene: sceneId ? record.storyScenes[sceneId] : null };
}

/** The story scene's first linked map that still exists. */
function mapOf(scene) {
  const map = (scene?.maps ?? []).map(id => game.scenes?.get(id)).find(Boolean);
  return map
    ? { id: map.id, name: map.name, viewing: globalThis.canvas?.scene?.id === map.id, active: !!map.active }
    : null;
}

/** Tokens on the map the GC is looking at: the team's agents, then NPCs grouped by name. */
function tokensOnMap(record) {
  const tokens = [...(globalThis.canvas?.scene?.tokens ?? [])];
  if (!globalThis.canvas?.scene) return null;
  const team = new Set(teamActors(record).map(actor => actor.id));
  const groups = new Map();
  let agents = 0;
  for (const token of tokens) {
    if (team.has(token.actorId)) {
      agents += 1;
      continue;
    }
    if (token.actor?.type !== "npc") continue;
    const name = token.actor?.prototypeToken?.name || token.actor?.name || token.name;
    const group = groups.get(name) ?? { name, count: 0, hidden: 0 };
    group.count += 1;
    if (token.hidden) group.hidden += 1;
    groups.set(name, group);
  }
  return { agents, groups: [...groups.values()] };
}

/** Listed NPCs with an actor and remaining copies to place on their destination map. */
function notPlaced(record, scene) {
  const tokensCache = new Map();
  const tokensFor = mapId => {
    const key = mapId || "__viewed__";
    if (tokensCache.has(key)) return tokensCache.get(key);
    const targetScene = mapId ? game.scenes?.get?.(mapId) : globalThis.canvas?.scene;
    const list = [...(targetScene?.tokens ?? [])];
    tokensCache.set(key, list);
    return list;
  };
  const placedCountForMap = (mapId, match) =>
    tokensFor(mapId).filter(token => tokenMatchesPrepared(token, match)).length;
  return preparedAntagonistRows(record, scene, { placedCountForMap, scenes: game.scenes });
}

/** Read preserved prepared-NPC placement options from a Play-row button's dataset. */
function preparedPlacementOptions(target) {
  const data = target?.dataset ?? {};
  const parsedCount = data.count ? Math.trunc(Number(data.count)) : null;
  return {
    uuid: data.uuid || null,
    copies: Number.isSafeInteger(parsedCount) && parsedCount >= 1 ? parsedCount : null,
    preparedKey: data.key || null,
    mapId: data.mapId || null,
    disposition: data.disposition || "hostile",
    hidden: data.hidden === "true"
  };
}

/** The Intel Phase's briefing and handouts, as rows. */
function handoutsOf(scene) {
  const journal = game.journal?.get(game.settings.get("spycraft2", "mission")?.missionId);
  const pages = [];
  const notes = scene?.notesPageId ? journal?.pages?.get(scene.notesPageId) : null;
  if (notes) pages.push(notes);
  for (const uuid of scene?.handouts ?? []) {
    const page = globalThis.fromUuidSync?.(uuid);
    if (page) pages.push(page);
  }
  return pages.map(page => ({
    id: page.uuid,
    name: page.name,
    empty: !String(page.text?.content ?? "").trim() && !page.src,
    shown: shownLine(page)
  }));
}

/** "shown to all" or "shown to Mara", from the page's ownership (plan 4.1); null while only the GC reads it. */
function shownLine(page) {
  const entry = page.parent;
  if (!entry) return null;
  const players = playerIds();
  const row = shownPages(plainJournal(entry), { players }).find(shown => shown.id === page.id);
  if (!row) return null;
  if (row.all) return loc`shown to all`;
  const names = row.users.map(id => game.users?.get(id)?.name).filter(Boolean);
  return names.length ? loc`shown to ${names.join(", ")}` : null;
}

const labels = () => ({
  panel: loc`Story scene`,
  goToCampaign: loc`Go to Campaign`,
  goThere: loc`Go there`,
  notNow: loc`Not now`,
  notes: loc`Notes`,
  chooseNext: loc`Choose…`,
  chooseHint: loc`Choose the next story scene, what counted, the map and the clock`,
  happened: loc`What happened`,
  happenedHint: loc`Optional: a line for the record`,
  addHappened: loc`Add what happened here`,
  addHappenedKind: loc`Kind of row to add`,
  add: loc`Add`,
  viewMap: loc`View`,
  activate: loc`Activate for players`,
  activateHint: loc`Shows this map to every player`,
  onMap: loc`On the map:`,
  open: loc`Open`,
  show: loc`Show to players`,
  openJournal: loc`Open journal`,
  place: loc`Place on map…`,
  countHere: loc`Count here`,
  choose: loc`Choose what is at stake…`,
  spend: loc`Spend…`,
  endMission: loc`End mission…`,
  goToWrapup: loc`Go to Wrap-up`,
  resume: loc`Resume mission`,
  beginSession: loc`Begin session…`,
  dismiss: loc`Dismiss`,
  dismissQuickstartHint: loc`Hide the first-session quickstart reminder`,
  dramaticOn: word("SPYCRAFT.Template.AppsGcConsole.ScriptedDramaticSceneNoCost"),
  dramaticOff: word("SPYCRAFT.Template.AppsGcConsole.ReturnToAStandardScene"),
  conflicts: word("SPYCRAFT.Template.AppsGcConsole.DramaticConflicts"),
  startConflict: word("SPYCRAFT.Template.AppsGcConsole.Start"),
  nextStep: word("SPYCRAFT.Template.AppsGcConsole.NextStep"),
  manage: word("SPYCRAFT.Template.AppsGcConsole.Manage"),
  securityDevice: word("SPYCRAFT.Template.AppsGcConsole.SecurityDevice"),
  hazards: word("SPYCRAFT.Template.AppsGcConsole.HazardsNatureSFury"),
  eventsRef: word("SPYCRAFT.Template.AppsGcConsole.Events"),
  possessions: word("SPYCRAFT.Template.AppsGcConsole.RandomPossessions"),
  npcKnowledge: word("SPYCRAFT.Template.AppsGcConsole.NpcKnowledge"),
  combatReference: loc`Combat reference`,
  glossary: word("SPYCRAFT.Console.Glossary"),
  exceptionLog: loc`Rule-override log`
});

/** At stake rows as HTML (the panel and the All at stake dialog draw them the same way). */
export const stakeRowsHtml = (rows, readOnly = false, shownIn = null) =>
  renderTemplate(`${TEMPLATES}/stake-rows.hbs`, {
    rows,
    readOnly: !!readOnly,
    // The story scene these rows were drawn for: a press sends it, so a stale row never writes into a later one.
    shownIn: shownIn ?? "",
    countHere: loc`Count here`
  });

/** Today's Combat section as HTML, drawn by today's template from today's context. */
async function combatSection(today) {
  return renderTemplate(COMBAT_TEMPLATE, {
    ...today,
    hiddenSections: {},
    sections: { ...today.sections, combat: { ...(today.sections?.combat ?? {}), open: !!today.combat } }
  });
}

/**
 * The rolls the GC has not narrated yet, as one closed summary with the count, drawn only while a roll is open (plan
 * 6.6 leaves Play 8px spare between fights, so never an open list). Its Narrate done rolls sits beside the summary.
 */
async function openRollsSection(today) {
  const rolls = today.openRolls;
  const fold = openRollsFold(rolls?.total ?? 0, openSections().openRolls);
  if (fold.reset) setSection("openRolls", false);
  if (!rolls?.total) return "";
  return renderTemplate(`${TEMPLATES}/open-rolls.hbs`, {
    title: loc`Open rolls`,
    rows: (rolls.rows ?? []).map(row => ({
      ...row,
      closeLabel: loc`Close ${row.name}: ${row.what}`
    })),
    total: rolls.total,
    ready: rolls.ready,
    open: fold.open,
    closeAll: loc`Close all`,
    closeAllHint: loc`Closes and clears all open rolls listed here`,
    closeRollHint: loc`Close and clear this open roll`
  });
}

async function prepare(shell) {
  await loadPlayTemplates();
  const { record, sceneState, scene } = playing(shell);
  const today = consoleContext();
  let noCanvas = false;
  try {
    noCanvas = !!game.settings?.get?.("core", "noCanvas");
  } catch {
    // Setting may not be registered in headless tests.
  }
  const panel = playPanel(record, {
    sceneState,
    primary: shell.primary,
    map: mapOf(scene),
    onMap: record ? tokensOnMap(record) : null,
    notPlaced: record && scene ? notPlaced(record, scene) : [],
    canvasReady: !noCanvas && !!(globalThis.canvas?.ready && globalThis.canvas?.scene),
    canvasDisabledReason: noCanvas ? loc`The map canvas is disabled. Enable the canvas to place tokens.` : null,
    handouts: scene?.kind === "intel" ? handoutsOf(scene) : [],
    hasNotes: !!scene?.notesPageId,
    happenedKind: rememberedChoice("addHappened", "kind", "objective")
  });
  const running = (today.conflicts ?? []).filter(row => !row.winner).length;
  const conflictsRunning = running > 0;
  const open = openSections({ inFight: !!shell.fight, conflictsRunning });
  if (open.resetConflicts) setSection("conflicts", false, "idle");
  const waitingRequests = allPendingPossessionRequests().length;
  // A map made active that another story scene lists (4.6); nothing shows during a fight.
  // Only while the story scene it was offered under is still the one being played.
  const offer =
    !shell.fight && offered && offered.from === storySceneInPlay(record, sceneState)
      ? mapOffer(record, sceneState, offered.mapId)
      : null;
  return {
    ...panel,
    handoff: sceneHandoff(
      record?.storyScenes?.[panel.next?.to],
      [...(game.scenes ?? [])],
      noCanvas ? null : globalThis.canvas?.scene
    ),
    inFight: !!shell.fight,
    mapOffer: offer ? { ...offer, text: loc`This map is ${offer.label}` } : null,
    lastLine: panel.last ?? null,
    retryMap:
      record?.pending?.failed && record.pending.notes?.mapPending && !record.pending.notes?.mapMoved
        ? loc`Review failed map switch`
        : null,
    nextPrimary: shell.primary?.action === "nextStoryScene",
    stakeHtml: panel.stake
      ? await stakeRowsHtml(panel.stake.rows, panel.readOnly, shownKey(record, panel.sceneId))
      : "",
    t: labels(),
    // A fight's own block is the shell's panel; between fights the Combat section sits here, as today.
    combatHtml: shell.fight ? "" : await combatSection(today),
    // Rolls not narrated yet (kept from the old console): after Combat here, after the turn order in a fight.
    openRollsHtml: shell.fight ? "" : await openRollsSection(today),
    dramatic: !!today.scene?.dramatic,
    conflicts: (today.conflicts ?? []).map(row => ({
      id: row.id,
      canAdvance: !!row.canAdvance,
      line: row.rowSummary || `${row.name} (${row.type})`,
      nextLabel: row.nextVerb || labels().nextStep,
      advanceLabel: row.nextVerb ? `${row.nextVerb}: ${row.name}` : loc`Next step: ${row.name}`,
      manageLabel: loc`Manage ${row.name}`
    })),
    conflictsNote: running ? String(running) : loc`none`,
    conflictsPromoted: !shell.fight && conflictsRunning,
    clock: today.clock ?? { steps: [] },
    // Until the first mission is filed the last summary also offers the quickstart (5.3).
    quickstart: consoleFact("guide", null)?.quickstart
      ? { line: loc`First session?`, button: loc`Open quickstart`, href: QUICKSTART }
      : null,
    clockTitle: (() => {
      const unread = countUnreadExceptions({ isFieldRuleValid });
      return [
        loc`Reference`,
        unread ? loc`${unread} unread` : "",
        waitingRequests === 1 ? loc`1 request` : waitingRequests ? loc`${waitingRequests} requests` : ""
      ]
        .filter(Boolean)
        .join(" · ");
    })(),
    // Possession requests left for the GC (asked while away, or not answered on their card): shown only when any wait.
    possessionRequests: waitingRequests
      ? {
          label:
            waitingRequests === 1
              ? loc`Possession requests · 1 waiting`
              : loc`Possession requests · ${waitingRequests} waiting`
        }
      : null,
    open
  };
}

/**
 * Which of Play's own sections (conflicts, clock, open rolls) the GC left open: kept per client in today's console
 * sections setting under "play:<section>", so a redraw after any action keeps them as the GC left them.
 */
const SECTIONS_SETTING = "gcConsoleSections";
const PLAY_SECTIONS = ["conflicts", "clock", "openRolls"];
function storedSections() {
  try {
    return game.settings.get("spycraft2", SECTIONS_SETTING) ?? {};
  } catch {
    return {};
  }
}
function openSections(state = {}) {
  return playOpenSections(state, storedSections());
}
function watchSections(element) {
  // A section action opens its section, then acts (plan 5.1): what Narrate done rolls leaves stays in view.
  for (const button of element.querySelectorAll?.(".gc-open-rolls-actions button") ?? [])
    button.addEventListener("click", () => {
      const details = button.closest(".gc-open-rolls")?.querySelector("details");
      if (details) details.open = true;
      // Stored at once: the toggle event comes a task later, and the action's redraw may come first.
      setSection("openRolls", true);
    });
  for (const details of element.querySelectorAll?.("details.gc-section[data-section]") ?? []) {
    const key = details.dataset.section;
    if (!PLAY_SECTIONS.includes(key)) continue;
    const state = details.dataset.sectionState || undefined;
    // Drawing an open section fires a toggle too: only a change from what was drawn is the GC's choice.
    let last = details.open;
    details.addEventListener("toggle", () => {
      if (details.open === last) return;
      last = details.open;
      setSection(key, details.open, state);
    });
  }
}
function setSection(key, open, state) {
  const current = storedSections()[`play:${key}`];
  const next = state ? { open, state } : { open };
  if (current?.open === next.open && current?.state === next.state) return;
  Promise.resolve(
    game.settings.set("spycraft2", SECTIONS_SETTING, { ...storedSections(), [`play:${key}`]: next })
  ).catch(error => console.error("spycraft2 | could not keep a Play section's fold", error));
}

/** The map most lately made active for the players, until the GC answers its line or another story scene begins. */
let offered = null;

/** One row's state, by the write path; a refusal is shown and the console redraws to the stored state. */
async function setRowState({ kind, key, state, shownIn = null }) {
  const result = await missionOp("setRowState", {
    kind,
    key,
    state: state ?? countHereState(kind),
    ...(shownIn ? { shownIn } : {})
  });
  return result.ok ? result : refuse(result.message ?? loc`That state could not be saved.`);
}
const splitRowId = id => {
  const at = String(id ?? "").indexOf(":");
  return at < 0 ? { kind: null, key: id } : { kind: id.slice(0, at), key: id.slice(at + 1) };
};

/**
 * A mission's record and id (the mission in play when `journalId` is absent): the setting's while that mission is
 * in play, else its journal's. The id is kept so a dialog stays on that mission if it is filed and another started.
 */
function recordFor(journalId) {
  const inPlay = game.settings.get("spycraft2", "mission")?.missionId ?? null;
  const id = journalId || inPlay;
  if (id === inPlay) return { record: getMission(), journalId: inPlay };
  const journal = id ? game.journal?.get(id) : null;
  return { record: journal ? missionRecordOf(journal) : null, journalId: id };
}

/**
 * All at stake for any played story scene of any mission (plan 19.1): the GC fixes its row states after the fact,
 * also when the mission has ended or is filed. Wrap-up and Prep open it through the `playedStoryScene` action
 * (`data-story-scene-id`, and `data-journal-id` for a mission that is not the one in play).
 */
export async function openPlayedStoryScene({ storySceneId, journalId = null }) {
  await flushWrites();
  const first = recordFor(journalId);
  if (!first.record?.storyScenes?.[storySceneId]?.played)
    return refuse(loc`That story scene has not been played, so nothing can be counted in it.`);
  const filed = missionState(first.record) === "filed";
  // The run and play shown: an open dialog never changes a story scene taken back and played again since.
  const run = missionRun(first.record);
  const play = first.record.storyScenes[storySceneId].played.play ?? "";
  return openAllAtStake({
    title: loc`At stake: ${storySceneLong(first.record, storySceneId)}`,
    intro: filed
      ? loc`This mission is filed: a change here changes its record and report, not XP agents have already settled.`
      : null,
    rowsHtml: () => {
      const { record } = recordFor(first.journalId);
      const same =
        record?.storyScenes?.[storySceneId]?.played &&
        missionRun(record) === run &&
        (record.storyScenes[storySceneId].played.play ?? "") === play;
      // Taken back or played again since it opened: no rows, as every press would be refused.
      return stakeRowsHtml(same ? allAtStake(record, storySceneId) : []);
    },
    setRowState: async ({ kind, key, state }) => {
      const result = await missionOp("setRowState", {
        ...(first.journalId ? { journalId: first.journalId } : {}),
        sceneId: storySceneId,
        run,
        play,
        kind,
        key,
        state: state ?? countHereState(kind)
      });
      return result.ok ? result : refuse(result.message ?? loc`That state could not be saved.`);
    }
  });
}

registerConsoleActions("playedStoryScene", {
  playedStoryScene: (event, target) =>
    openPlayedStoryScene({ storySceneId: target?.dataset?.storySceneId, journalId: target?.dataset?.journalId || null })
});

/** Open Next story scene (Choose…, the map menu, the map line). `mapId`: the map the GC chose it from. */
export async function goToNextStoryScene({ storySceneId = null, mapId = null, missionId = null } = {}) {
  // An unsaved What happened line stops here: the panel keeps it for the GC to save or clear.
  if (!(await saveNoteDraft())) return null;
  await flushWrites();
  // Chosen from a map: still that mission, in play, after the waits above (the dialog checks the story scene).
  if (missionId) {
    const inPlay = game.settings.get("spycraft2", "mission")?.missionId ?? null;
    if (missionId !== inPlay || missionState(getMission()) !== "active")
      return refuse(loc`That map belongs to a mission that is not in play.`);
  }
  return openNextStoryScene({ storySceneId, mapId, strict: !!missionId, missionId });
}

/**
 * The map menu's "Go to … here…" (O's `setGoToStoryScene`, called as `fn({ missionId, storySceneId, sceneId })`):
 * opens Next story scene with that story scene chosen, only while that mission is the one in play (story scene ids
 * are unique only within a mission).
 */
export function goToStorySceneFromMap({ missionId = null, storySceneId = null, sceneId = null } = {}) {
  const inPlay = game.settings.get("spycraft2", "mission")?.missionId ?? null;
  const record = getMission();
  if (!missionId || missionId !== inPlay || missionState(record) !== "active")
    return refuse(loc`That map belongs to a mission that is not in play.`);
  return goToNextStoryScene({ storySceneId, mapId: sceneId, missionId });
}

/** Go on to the next story scene at once, as the dialog would by default (the filled button, Alt+Shift+N). */
async function goOnToNextStoryScene(target) {
  // The story scene the button was drawn for (the shell may have flushed writes before this runs): if another GC
  // moved on meanwhile, the dialog opens on what stands instead of the click going on from a later story scene.
  const record = getMission();
  const drawn = target?.dataset?.run !== undefined;
  const expect = drawn
    ? {
        run: target.dataset.run,
        fromId: target.dataset.from || null,
        fromPlay: target.dataset.fromPlay ?? "",
        toId: target.dataset.to || null,
        signature: target.dataset.signature
      }
    : (() => {
        const fromId = record ? storySceneInPlay(record, getSceneState()) : null;
        return {
          run: record ? missionRun(record) : ":",
          fromId,
          fromPlay: fromId ? (record.storyScenes?.[fromId]?.played?.play ?? "") : "",
          // As the button does: the planned next story scene, so a change while writes wait opens the dialog.
          toId: (record ? numberedStoryScenes(record).find(entry => !entry.played)?.id : null) ?? null
        };
      })();
  if (!(await saveNoteDraft())) return null;
  await flushWrites();
  return quickNextStoryScene({ expect });
}

/**
 * What this GC has typed on the "What happened" line and not saved yet, by mission and story scene play, kept apart
 * from the field (a redraw replaces the field, the draft stays): `{ sceneId, run, play, value, was }`, `was` being the
 * saved note it was typed over, so a note another GC saved meanwhile is caught when this one saves. After such a
 * refusal (`conflict` holds their note) only the GC's own next edit or Enter saves over it, never a blur or a click.
 * Saves run one at a time per draft; text typed while one ran is saved by a follow-up. One draft per play on this
 * client on purpose: the sidebar and a pop-out console are the same GC typing, so their latest text is that GC's word,
 * and `was` guards only against other GCs (other clients).
 */
const noteDrafts = new Map();
const noteSaves = new Map();
const missionKey = () => game.settings.get("spycraft2", "mission")?.missionId ?? "";
const noteKey = ({ sceneId, run, play }) => `${missionKey()}:${sceneId ?? ""}@${run ?? ""}@${play ?? ""}`;
const fieldKey = input => noteKey(input.dataset);
const savedNote = sceneId => {
  const note = getMission()?.storyScenes?.[sceneId]?.played?.note;
  return typeof note === "string" ? note : "";
};
const unsavedDraft = draft => !!draft && draft.value.trim() !== draft.was;

/** The field's text becomes the draft for its play (typed, or the GC pressed Enter). */
function draftFrom(input, { accept = false } = {}) {
  const key = fieldKey(input);
  const draft = noteDrafts.get(key) ?? {
    sceneId: input.dataset.sceneId,
    run: input.dataset.run,
    play: input.dataset.play,
    was: input.defaultValue
  };
  draft.value = input.value;
  // The GC acted again after being shown the other GC's note: their next save may replace it.
  if (accept && draft.conflict !== undefined) {
    draft.was = draft.conflict;
    delete draft.conflict;
  }
  noteDrafts.set(key, draft);
  return key;
}

/** Save the What happened draft of the story scene being played before it moves on, with or without its field. */
async function saveNoteDraft() {
  const record = getMission();
  const sceneId = record ? storySceneInPlay(record, getSceneState()) : null;
  if (!sceneId) return true;
  const key = noteKey({
    sceneId,
    run: missionRun(record),
    play: record.storyScenes?.[sceneId]?.played?.play ?? ""
  });
  // The draft is the GC's text (every keystroke and Enter keep it current): fields are never read here, so a second,
  // untouched console showing the same line cannot replace it. Text typed while a save ran is saved before going on.
  for (let pass = 0; pass < 3; pass++) {
    if (!(await saveNote(key))) return false;
    if (!unsavedDraft(noteDrafts.get(key))) return true;
  }
  refuse(loc`What happened is still being saved. Try again in a moment.`);
  return false;
}

/** Save one draft; resolves true when nothing is left unsaved for it. */
function saveNote(key) {
  const running = noteSaves.get(key);
  if (running) return running.then(ok => (ok && unsavedDraft(noteDrafts.get(key)) ? saveNote(key) : ok));
  const saving = writeNote(key)
    .catch(error => {
      console.error("spycraft2 | What happened could not be saved", error);
      refuse(loc`What happened could not be saved; the text is kept on the line.`);
      return false;
    })
    .finally(() => noteSaves.delete(key));
  noteSaves.set(key, saving);
  return saving;
}
async function writeNote(key) {
  const draft = noteDrafts.get(key);
  if (!unsavedDraft(draft)) {
    if (draft && draft.conflict === undefined) noteDrafts.delete(key);
    return draft?.conflict === undefined || conflictRefused(draft.conflict);
  }
  if (draft.conflict !== undefined) return conflictRefused(draft.conflict);
  const { sceneId, run, play, was } = draft;
  const note = draft.value;
  const result = await missionOp("setStorySceneNote", { sceneId, note, run, play, was });
  if (!result.ok) {
    const theirs = savedNote(sceneId);
    const current = getMission();
    const samePlay =
      missionState(current) === "active" &&
      missionRun(current) === run &&
      (current?.storyScenes?.[sceneId]?.played?.play ?? "") === play;
    // Only a note changed under the same play is a conflict the GC can save over; anything else is refused as is.
    if (samePlay && theirs !== was) {
      draft.conflict = theirs;
      return conflictRefused(theirs);
    }
    refuse(result.message ?? loc`That note could not be saved.`);
    return false;
  }
  // What this save wrote (stored trimmed) is the base for text typed on since; a note another GC saved after it is
  // then still caught by the next save.
  const saved = note.trim();
  for (const input of document.querySelectorAll('input[name="storySceneNote"]'))
    if (fieldKey(input) === key) input.defaultValue = saved;
  if (draft.value.trim() === saved) noteDrafts.delete(key);
  else draft.was = saved;
  return true;
}
function conflictRefused(theirs) {
  refuse(
    theirs
      ? loc`Another GC wrote What happened meanwhile: "${theirs}". Edit the line or press Enter to save yours over it.`
      : loc`Another GC cleared What happened meanwhile. Edit the line or press Enter to save yours.`
  );
  return false;
}

/** Lines on their way, so a second Enter on the same text while the first is written adds nothing. */
const addingHappened = new Set();
/**
 * What is typed on the quick-add line, kept outside the field (any console redraw replaces it), by mission run and
 * story scene play: put back after a redraw, never into another story scene or another play of it.
 */
const happenedDrafts = new Map();
const happenedKey = field => `${field.dataset.run}@${field.dataset.sceneId}@${field.dataset.play}`;

/**
 * "+ Add what happened here" (plan 19.3): the typed line becomes a row of the mission, listed in the story scene being
 * played and counted there (Done, Faced here, Overcome), in one write. The field is cleared at once and given back if
 * the write is refused; the kind chosen is remembered on this client.
 */
async function addHappenedHere(target) {
  const line = target?.closest?.(".gc-play-add-happened");
  const input = line?.querySelector?.('input[name="addHappened"]'),
    select = line?.querySelector?.('select[name="addHappenedKind"]');
  if (!input || !select) return null;
  const text = input.value.trim();
  if (!text) {
    // A second Enter right after the first: the field was cleared for the line on its way, so nothing is said.
    if (addingHappened.size) return null;
    input.focus();
    return refuse(loc`Type what happened first.`);
  }
  const { sceneId, run, play } = input.dataset,
    kind = select.value,
    pending = `${run}\n${sceneId}\n${play}\n${kind}\n${text}`;
  if (addingHappened.has(pending)) return null;
  addingHappened.add(pending);
  input.value = "";
  const key = happenedKey(input);
  if ((happenedDrafts.get(key) ?? "").trim() === text) happenedDrafts.delete(key);
  try {
    const result = await missionOp("addHappenedHere", {
      kind,
      text,
      id: foundry.utils.randomID(16),
      sceneId,
      run,
      play
    });
    if (!result.ok) {
      // Given back to the line as drawn now (a redraw replaces the field) when it is still for the same story scene
      // play and empty; the refusal always quotes the line, so it is never lost.
      const same = field =>
        field.dataset.sceneId === sceneId && field.dataset.run === run && field.dataset.play === play;
      const now = [...document.querySelectorAll('input[name="addHappened"]')].find(same);
      if (!(happenedDrafts.get(key) ?? "").trim()) happenedDrafts.set(key, text);
      if (now && !now.value.trim()) now.value = text;
      return refuse(loc`${result.message ?? loc`That row could not be added.`} The line was: "${text}"`);
    }
    const added = result.result ?? {};
    ui.notifications.info(
      added.noXp
        ? loc`Added ${added.name}, counted here. It has no XP yet: set it in Prep.`
        : loc`Added ${added.name}, counted here.`
    );
    return result;
  } finally {
    addingHappened.delete(pending);
  }
}

registerConsoleView("play", {
  template: `${TEMPLATES}/play.hbs`,
  prepare,
  actions: {
    ...CONSOLE_ACTIONS,
    // The kept "Scripted dramatic scene", then the planned dramatic story scene being played is marked as run.
    dramaticOn: async (event, target, app) => {
      await CONSOLE_ACTIONS.dramaticOn(event, target, app);
      return noteScriptedDramatic();
    },
    // The filled button acts at once with the dialog's defaults; the Undo note it leaves is the way back.
    retrySceneMap: () => openMissionRepair(),
    nextStoryScene: (event, target) => goOnToNextStoryScene(target),
    chooseNextStoryScene: () => goToNextStoryScene(),
    addHappenedHere: (event, target) => addHappenedHere(target),
    // The last line's End mission: What happened is saved first (a refused save stops it, the text kept on the line),
    // then the End mission action, which the Wrap-up view owns.
    endMissionFromPlay: async (event, target, app) => {
      if (!(await saveNoteDraft())) return null;
      await flushWrites();
      const end = consoleAction("endMission");
      return end ? end(event, target, app) : refuse(loc`End mission is not available in this console yet.`);
    },
    goToWrapup: (event, target, app) => app.showView("wrapup"),
    recordInfraction: (event, target, app) => {
      const action = consoleAction("recordExposure");
      return action ? action(event, target, app) : refuse(loc`Record exposure infraction is not available yet.`);
    },
    /** A state choice (the shell calls it with the row's group once the choice has settled). */
    setRowState: (event, group, app, choice = {}) =>
      setRowState({
        ...splitRowId(choice.key ?? group?.dataset?.key),
        state: choice.value ?? event?.target?.closest?.("[data-value]")?.dataset?.value,
        shownIn: group?.dataset?.shownIn || null
      }),
    countHere: (event, target) =>
      setRowState({ kind: target.dataset.kind, key: target.dataset.key, shownIn: target.dataset.shownIn || null }),
    allAtStake: () => {
      const { record, sceneId } = playing();
      // Ended: the GC may still fix the story scene it ended in (plan 19.1), named so the write is a fix.
      if (record && sceneId && missionState(record) === "ended") return openPlayedStoryScene({ storySceneId: sceneId });
      return openAllAtStake({
        rowsHtml: () => {
          const now = playing();
          return stakeRowsHtml(
            now.record ? allAtStake(now.record, now.sceneId) : [],
            missionState(getMission()) !== "active",
            shownKey(now.record, now.sceneId)
          );
        },
        setRowState
      });
    },
    storySceneNotes: () => {
      const journal = game.journal?.get(game.settings.get("spycraft2", "mission")?.missionId);
      const { scene } = playing();
      const page = scene?.notesPageId ? journal?.pages?.get(scene.notesPageId) : null;
      return page ? journal.sheet.render(true, { pageId: page.id }) : refuse(loc`That notes page is gone.`);
    },
    /** The handouts past the three the panel has room for are in the mission's journal. */
    openMissionJournal: () => {
      const journal = game.journal?.get(game.settings.get("spycraft2", "mission")?.missionId);
      return journal ? journal.sheet.render(true) : refuse(loc`The mission's journal is gone.`);
    },
    reviewPossessionRequests: async (_event, _target, app) => {
      await openPossessionRequestsDialog();
      return app?.render?.();
    },
    openExceptionLog: async (_event, _target, app) => {
      await openExceptionLogDialog();
      return app?.render?.();
    },
    openHandout: async (event, target) => {
      const page = await fromUuid(target.dataset.id);
      return page ? page.parent.sheet.render(true, { pageId: page.id }) : refuse(loc`That page is gone.`);
    },
    showHandout: async (event, target, app) => {
      const page = await fromUuid(target.dataset.id);
      if (!page) return refuse(loc`That page is gone.`);
      if (!(await showToPlayers(page))) return refuse(loc`That page could not be shown to the players.`);
      // The row's "shown to" note is read from the page's ownership, which no mission write announces.
      return app?.render?.();
    },
    goToMapStoryScene: async (event, target) => {
      const storySceneId = target.dataset.id;
      const result = await goToNextStoryScene({ storySceneId, mapId: target.dataset.mapId });
      // The offer goes once the story scene has begun; a cancelled dialog leaves it on the Map row.
      if (result?.ok) offered = null;
      return result;
    },
    dismissMapOffer: (event, target, app) => {
      offered = null;
      // No mission write follows, so nothing else redraws the panel.
      return app?.render?.();
    },
    placePreparedNpc: (event, target) => placeNpcOnScene(preparedPlacementOptions(target)),
    placePreparedNpcCenter: (event, target) => placeNpcOnScene({ ...preparedPlacementOptions(target), atCenter: true }),
    placePreparedNpcOptions: (event, target) => addNpcToScene(preparedPlacementOptions(target)),
    viewStoryMap: (event, target) => game.scenes?.get(target.dataset.id)?.view(),
    activateStoryMap: (event, target) => game.scenes?.get(target.dataset.id)?.activate()
  },
  onRender(element) {
    if (!element) return;
    watchSections(element);
    // The kept buttons between fights get the same tips and explanations as in the fight panel.
    applyConsoleButtonTips(element);
    explainUnavailableControls(element);
    wireHotbarTools(element);
    wireNpcDrop(element);
    // What the system does for you and what is left to the GC: closed, at the end of Game clock and Reference.
    installResolutionGuide(element.querySelector?.('details.gc-section[data-section="clock"]'), "gc", {
      collapsed: true,
      append: true
    });
    const input = element.querySelector?.('input[name="storySceneNote"]');
    // A read-only line (the mission ended) shows the saved note, never a draft that was not saved.
    if (input && !input.disabled && noteDrafts.has(fieldKey(input)))
      input.value = noteDrafts.get(fieldKey(input)).value;
    input?.addEventListener("input", () => draftFrom(input, { accept: true }));
    // Leaving the field (change, or blur for a draft put back after a redraw) saves; never over another GC's note.
    const leave = () => (noteDrafts.has(fieldKey(input)) ? saveNote(fieldKey(input)) : null);
    input?.addEventListener("change", leave);
    input?.addEventListener("blur", leave);
    // The line keeps its own Enter: it saves, and nothing else on the console runs. Enter is the GC's own word: it
    // saves over another GC's note they were just shown.
    input?.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      saveNote(draftFrom(input, { accept: true }));
    });
    // The quick-add keeps its own Enter (adds the line); the kind chosen is kept on this client, with its example.
    const quick = element.querySelector?.('input[name="addHappened"]'),
      kindField = element.querySelector?.('select[name="addHappenedKind"]');
    if (quick && !quick.value && happenedDrafts.has(happenedKey(quick)))
      quick.value = happenedDrafts.get(happenedKey(quick));
    quick?.addEventListener("input", () => {
      // Only the story scene being played keeps a draft: one for an earlier play is never put back.
      for (const key of happenedDrafts.keys()) if (key !== happenedKey(quick)) happenedDrafts.delete(key);
      if (quick.value) happenedDrafts.set(happenedKey(quick), quick.value);
      else happenedDrafts.delete(happenedKey(quick));
    });
    quick?.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      addHappenedHere(quick);
    });
    kindField?.addEventListener("change", () => {
      if (quick) quick.placeholder = HAPPENED_HINTS[kindField.value]?.() ?? quick.placeholder;
      rememberChoice("addHappened", "kind", kindField.value);
    });
  },
  find: () => [
    { label: loc`Next story scene`, words: loc`next story scene change scene`, action: "nextStoryScene" },
    { label: loc`Choose the next story scene…`, words: loc`choose next story scene`, action: "chooseNextStoryScene" },
    { label: loc`All at stake`, words: loc`at stake objectives complications counted`, action: "allAtStake" }
  ]
});

/** A running fight's block, above every view (6.8): today's Combat section with today's wiring. */
registerConsolePanel("fight", {
  template: `${TEMPLATES}/fight.hbs`,
  when: shell => !!shell.fight,
  prepare: async () => {
    await loadPlayTemplates();
    const today = consoleContext();
    return { combatHtml: await combatSection({ ...today, openRollsHtml: await openRollsSection(today) }) };
  },
  onRender(element) {
    if (!element) return;
    applyConsoleButtonTips(element);
    pinConsoleTurnBar(element);
    const activeCombat = globalThis.game?.combat;
    if (activeCombat?.started) {
      revealActingRow(
        element,
        `${activeCombat.id}:${activeCombat.round}:${activeCombat.turn}:${activeCombat.combatant?.id ?? ""}`
      );
    }
    explainUnavailableControls(element);
    wireHotbarTools(element);
    wireNpcDrop(element);
    watchSections(element);
    // The row under the pointer was replaced by this redraw: its token is not left lit on the map.
    clearHover();
    // Combat rows follow the tracker: a double press opens the sheet, and the pointer over a row lights its token.
    for (const row of element.querySelectorAll('.gc-combat-rows [data-action="openCombatant"]')) {
      row.addEventListener("dblclick", () => openCombatant(game.combat, row.dataset.id, { sheet: true }));
      row.addEventListener("pointerenter", () => {
        hovered = row.dataset.id;
        hoverCombatant(game.combat, row.dataset.id, true);
      });
      row.addEventListener("pointerleave", clearHover);
    }
  }
});

/** Preload the view's templates and watch for a map made active. Called once in `init`. */
export function registerPlayView() {
  // The map menu's "Go to … here…" opens Next story scene with that story scene chosen (it never acts at once).
  setGoToStoryScene(goToStorySceneFromMap);
  // 4.6: a newly active map that another story scene lists is offered on the panel's Map row. Nothing moves.
  Hooks.on("updateScene", (scene, changes) => {
    if (changes?.active !== true || !game.user?.isGM) return;
    const { record, sceneState } = playing();
    offered =
      record && mapOffer(record, sceneState, scene.id)
        ? { mapId: scene.id, from: storySceneInPlay(record, sceneState) }
        : null;
    renderGCConsole();
  });
  // On the map and Not placed read the map being viewed and its tokens: redraw when either changes.
  const mapChanged = foundry.utils.debounce(() => {
    if (game.user?.isGM) renderGCConsole();
  }, 100);
  for (const hook of ["canvasReady", "createToken", "deleteToken"]) Hooks.on(hook, mapChanged);
  Hooks.on("updateToken", (token, changes) => {
    if ("hidden" in (changes ?? {}) || "actorId" in (changes ?? {})) mapChanged();
  });
  loadPlayTemplates().catch(error =>
    console.warn("Field Agent's Handbook | Play view templates failed to preload", error)
  );
}
