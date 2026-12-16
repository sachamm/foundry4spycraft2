/**
 * The Wrap-up view of the new console (GC Console plan 6.10): registered with the shell, drawn from
 * `wrapupModel`, and the handlers of its buttons. Steps 2, 4 and 5 are today's dialogs (`mission.mjs`); End,
 * Resume, File, Undo file and Won't settle are named operations.
 */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";
import { Refusal, refuse } from "../../../../../error-notices.mjs";
import { characterName } from "../../../../../rules/token-numbers.mjs";
import { formDialog } from "../../../../dialog-kit.mjs";
import * as today from "../../../mission.mjs";
import { getCampaign, getMission, missionXP, teamActors } from "../../../state.mjs";
import { gcSay } from "../../../ui.mjs";
import { missionRecordOf } from "../../access.mjs";
import { missionOp } from "../../ops.mjs";
import { missionState } from "../../record.mjs";
import { rowKey } from "../../counts.mjs";
import { rewardKey, settlementPeriod } from "../../plans/settle.mjs";
import { rulesBaseXP } from "../../plans/end.mjs";
import { setOwedSettlementsSource } from "../../plans/start-host.mjs";
import { registerConsoleFact, registerConsoleView } from "../registry.mjs";
import { deferWrite } from "../writes.mjs";
import { filingMovesFor } from "../../maps.mjs";
import { forgetWaitingStart, openStartMission, waitingStart } from "../start/index.mjs";
import { endMissionDialog, fileMissionDialog, fileStrayDialog, setFileHost } from "./dialogs.mjs";
import { setStrayFiler } from "../../ops-dialogs.mjs";
import { wrapupModel } from "./model.mjs";
import { postXPReportCard } from "./report-card.mjs";
import { afterActionPage, runningPeriod } from "./ops.mjs";
import { owedMissions, settleLate, standingOf, wontSettle } from "./settle.mjs";
import { openPlayedStoryScene } from "../play/play.mjs";

const TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/wrapup/wrapup.hbs";
const settingJournalId = () => game.settings.get("spycraft2", "mission")?.missionId ?? null;
const settingJournal = () => game.journal?.get(settingJournalId()) ?? null;

/** Run an operation; a refusal becomes a notice. */
async function run(name, args = {}) {
  const result = await missionOp(name, args);
  return result.ok ? result : refuse(result.message ?? loc`That could not be saved.`);
}
/** Today's dialogs write the setting themselves; the journal's copy follows at once. */
async function withMirror(work) {
  const result = await work();
  await missionOp("mirror").catch(() => null);
  return result;
}

function prepare(shell) {
  const record = shell.record;
  if (!record) return wrapupModel();
  // While the mission is in play the figures kept at End are stale: it reads live, as the report card does.
  const over = shell.setting !== "active",
    kept = over ? record.settlementFigures?.baseXP : null;
  return wrapupModel({
    record,
    setting: shell.setting,
    team: teamActors(record).map(actor => ({
      id: actor.id,
      name: characterName(actor),
      rewards: actor.system?.missionXPRewards ?? {}
    })),
    running: runningPeriod(),
    baseXP: Number.isSafeInteger(kept) ? kept : missionXP().total,
    rulesXP: rulesBaseXP(record, (over ? record.qualitiesAtEnd : null) ?? getCampaign().qualities ?? []),
    afterAction: !!afterActionPage(settingJournal()),
    next: waitingStart(),
    primary: shell.primary
  });
}

/** The team's agents holding a reward for the mission in the setting that is not reopened yet. */
function settledAgents(record = getMission()) {
  const key = rewardKey(settlementPeriod(record, runningPeriod()));
  return teamActors(record).filter(actor => {
    const reward = actor.system?.missionXPRewards?.[key];
    return reward && !reward.reopened;
  });
}

/**
 * The base XP value button (plan v18, 19.1): it turns into a number field in place, focused and selected. Enter or
 * leaving the field writes the GC's own figure; Esc puts the button back unchanged. A blank field writes nothing.
 * The field lives in `editing`, not in the page: the press only marks it open, and every drawing of the view (the
 * action's own redraw, or one the world causes while the GC types) puts it back with what was typed.
 */
let editing = null;
/** Which mission an open field belongs to: a field opened on one is never drawn on another. */
const editingOf = () => ({ journalId: settingJournalId(), periodKey: getMission()?.periodKey ?? null });
function editBaseXp(event, target, app) {
  // The window it was opened in: with the console both in the sidebar and popped out, only that one draws it.
  if (target?.isConnected) editing = { text: null, app, ...editingOf() };
  return null;
}

/** The view's `onRender`: the open base XP field, drawn again in place of its button. */
function drawBaseXpEditor(element, app) {
  if (!editing || (editing.app && app && editing.app !== app)) return;
  const now = editingOf();
  if (now.journalId !== editing.journalId || now.periodKey !== editing.periodKey) {
    editing = null;
    return;
  }
  const target = element?.querySelector?.('[data-action="editBaseXp"]');
  if (!target) {
    editing = null;
    return;
  }
  const mine = editing,
    input = target.ownerDocument.createElement("input");
  Object.assign(input, {
    type: "number",
    min: 0,
    max: 1_000_000,
    step: 1,
    value: mine.text ?? target.dataset.value ?? ""
  });
  input.className = "gc-value-input";
  input.setAttribute("aria-label", loc`Base XP`);
  // The button's focus key: the shell, putting the focus back after a redraw (the button pressed, or the field
  // itself), finds the field, so it is never blurred and closed by that.
  input.dataset.focusKey = target.dataset.focusKey || "editBaseXp";
  input.addEventListener("input", () => (mine.text = input.value));
  let done = false;
  const finish = async (write, refocus) => {
    // A field a later drawing replaced is not this one: only the field on screen ends the edit.
    if (done || editing !== mine || !input.isConnected) return null;
    done = true;
    editing = null;
    const text = input.value.trim();
    input.replaceWith(target);
    // Enter or Esc gives the button the focus back; leaving the field leaves the focus where the GC put it.
    if (refocus) target.focus();
    if (!write || text === "" || Number(text) === Number(target.dataset.value)) return null;
    const value = Number(text);
    if (!Number.isSafeInteger(value) || value < 0) return refuse(loc`Enter a whole number of base XP, 0 or more.`);
    // Through the console's write queue, which every action flushes first: a press right after leaving the field
    // (Post XP report) waits for the new figure. Only for the mission it was typed on.
    const { journalId, periodKey } = mine;
    deferWrite(
      "wrapup.baseXp",
      async () => {
        const at = editingOf();
        if (at.journalId !== journalId || at.periodKey !== periodKey)
          throw new Refusal(loc`The mission in the setting changed; that base XP was not saved.`);
        const result = await missionOp("setBaseXp", { value });
        if (!result.ok) throw new Refusal(result.message ?? loc`That could not be saved.`);
        return result;
      },
      0,
      error => refuse(error.message)
    );
    return null;
  };
  input.addEventListener("keydown", keyEvent => {
    if (keyEvent.key !== "Enter" && keyEvent.key !== "Escape") return;
    keyEvent.preventDefault();
    keyEvent.stopPropagation();
    finish(keyEvent.key === "Enter", true);
  });
  input.addEventListener("blur", () => finish(true, false));
  const fresh = mine.text === null;
  target.replaceWith(input);
  input.focus();
  if (fresh) input.select();
}

/**
 * Settle again… for an agent who settled at other figures: today's prompt opens on
 * the mission's figures, paying the difference (more or less) once the GC confirms. Cancelled, nothing changes.
 */
async function settleAgain(event, target) {
  const record = getMission(),
    actor = game.actors?.get(target.dataset.key),
    key = rewardKey(settlementPeriod(record, runningPeriod()));
  const before = actor?.system?.missionXPRewards?.[key];
  if (!before) return refuse(loc`That agent has no settlement for this mission.`);
  const journalId = settingJournalId();
  // The settlement is replaced by its settlementId when the GC confirms; nothing is reopened before, so a cancelled
  // or lost prompt leaves it as it was.
  if (journalId && before.settlementId) return settleLate(journalId, actor.id, { resettle: before.settlementId });
  // A mission from before journals (or a settlement without an id) reopens it first, as Resume would.
  const path = `system.missionXPRewards.${key}.reopened`;
  await actor.update({ [path]: true });
  let result = null;
  try {
    result = await (journalId ? settleLate(journalId, actor.id) : actor.settleMissionXP());
  } finally {
    // Cancelled or failed: close it again, unless a Resume of this mission meanwhile reopened it for good.
    const reward = actor.system?.missionXPRewards?.[key],
      now = journalId ? missionRecordOf(game.journal?.get(journalId)) : getMission(),
      unchanged = !!now && missionState(now) !== "active" && rewardKey(settlementPeriod(now, runningPeriod())) === key;
    if (!result && unchanged && reward?.reopened && reward.settlementId === before.settlementId && !before.reopened)
      await actor.update({ [path]: false });
  }
  return result;
}

async function resumeMission() {
  const record = getMission(),
    settled = settledAgents(record);
  // Each reward by its settlementId, so a replayed Resume never reopens a newer settlement.
  const key = rewardKey(settlementPeriod(record, runningPeriod())),
    entries = settled.map(actor => ({
      uuid: actor.uuid,
      settlementId: actor.system?.missionXPRewards?.[key]?.settlementId ?? null
    }));
  const result = await run("resume", { settled: entries });
  if (!result) return null;
  forgetWaitingStart();
  await gcSay(
    `<b>${esc(loc`Mission ${record.name || ""} resumed.`)}</b>${settled.length ? ` ${esc(loc`XP reopened for ${settled.map(characterName).join(", ")}: settling again adds only the difference.`)}` : ""}`,
    { whisper: true }
  );
  // Threat Level dice taken back by an adjustment made while the mission was ended are returned.
  if (game.settings.get("spycraft2", "usagePeriods")?.session) await today.applySessionDiceAdjustments({ quiet: true });
  return result;
}

/** The GC's own story-scene count for an objective or an antagonist ("2 story scenes (set by GC)"). */
async function setScenesOverride(event, target) {
  const { list, key } = target.dataset,
    opened = getMission(),
    journalId = settingJournalId(),
    entry = (opened[list] ?? []).find(row => rowKey(row) === key);
  if (!entry) return refuse(loc`That row is gone.`);
  const input = await formDialog({
    title: loc`Story scenes counted: ${entry.name || ""}`,
    intro: loc`Your own count replaces the one worked out from the story scenes, until you clear it.`,
    fields: [
      {
        number: "value",
        label: loc`Story scenes`,
        min: 0,
        max: 1000,
        value: entry.scenesOverride ?? entry.scenes ?? 1,
        required: true
      }
    ],
    ok: loc`Set the count`
  });
  if (!input) return null;
  if (settingJournalId() !== journalId)
    return refuse(loc`The mission in the setting changed since that was opened. Open it again.`);
  return run("setScenesOverride", { list, key, value: Number(input.value), periodKey: opened.periodKey ?? null });
}

/** "journalId:actorId" on a late line's button (Prep's banner, Campaign's row). */
const lateKey = target => {
  const [journalId, actorId] = String(target?.dataset?.key ?? "").split(":");
  return { journalId, actorId };
};

/** Prep's banner for a filed mission with agents still to settle (6.3), as K's view draws it. */
function prepSettleBanner(journalId) {
  if (!journalId || journalId === settingJournalId()) return null;
  const journal = game.journal?.get(journalId),
    record = journal ? missionRecordOf(journal) : null;
  if (!record || missionState(record) !== "filed" || record.periodKey == null) return null;
  const owed = standingOf(record).owed;
  if (!owed.length) return null;
  const later = getMission().name;
  const names = owed.map(agent => agent.name).join(", ");
  return {
    text: later ? loc`${names} did not settle before ${later} started.` : loc`${names} did not settle.`,
    buttons: owed.flatMap(agent => [
      { action: "settleLate", label: loc`Settle ${agent.name} late…`, key: `${journalId}:${agent.id}` },
      {
        action: "wontSettleLate",
        label: owed.length > 1 ? loc`${agent.name} won't settle` : loc`Won't settle`,
        key: `${journalId}:${agent.id}`
      }
    ])
  };
}

registerConsoleView("wrapup", {
  template: TEMPLATE,
  prepare,
  onRender: (element, context, app) => drawBaseXpEditor(element, app),
  actions: {
    endMission: (event, target, app) => endMissionDialog(app),
    resumeMission,
    postXPReport: () => postXPReportCard(),
    recordExposure: () => withMirror(() => today.recordInfraction()),
    awardStanding: () => withMirror(() => today.awardStanding()),
    fileMission: (event, target, app) => fileMissionDialog(app),
    undoFile: () => run("undoFile"),
    afterActionNotes() {
      const journal = settingJournal(),
        page = afterActionPage(journal);
      return page ? journal.sheet.render(true, { pageId: page.id }) : null;
    },
    settleAgent(event, target) {
      const journalId = settingJournalId(),
        actor = game.actors?.get(target.dataset.key);
      // A mission from before journals has no id: it settles as today, under the period running.
      return journalId ? settleLate(journalId, target.dataset.key) : actor?.settleMissionXP();
    },
    wontSettle: (event, target) => wontSettle(settingJournalId(), target.dataset.key),
    undoWontSettle: (event, target) =>
      run("undoWontSettle", {
        ...(settingJournalId() ? { journalId: settingJournalId() } : {}),
        actorId: target.dataset.key
      }),
    settleLate: (event, target) => settleLate(lateKey(target).journalId, lateKey(target).actorId),
    wontSettleLate: (event, target) => wontSettle(lateKey(target).journalId, lateKey(target).actorId),
    forgetNextStart: () => forgetWaitingStart(),
    // M's All at stake for the played story scene chosen (play.mjs `openPlayedStoryScene`): its row states stay
    // editable after End, so the GC fixes a count in place.
    openPlayed: (event, target) => openPlayedStoryScene({ storySceneId: target.dataset.storySceneId }),
    setScenesOverride,
    clearScenesOverride: (event, target) =>
      run("setScenesOverride", { list: target.dataset.list, key: target.dataset.key, value: null }),
    toggleIgnored: (event, target) =>
      run("setIgnored", {
        rowId: target.dataset.key,
        label: target.dataset.label,
        ignored: target.getAttribute("aria-pressed") !== "true"
      }),
    toggleDone: (event, target) =>
      run("setDone", {
        list: target.dataset.list,
        key: target.dataset.key,
        done: target.getAttribute("aria-pressed") !== "true"
      }),
    editBaseXp,
    clearBaseXp: () => run("setBaseXp", { value: null }),
    settleAgain,
    leaveFigures: (event, target) =>
      run("leaveFigures", { actorId: target.dataset.key, expect: JSON.parse(target.dataset.expect || "null") })
  }
});
registerConsoleFact("canUndoFile", () => missionState(getMission()) === "filed" && !!settingJournalId());
registerConsoleFact("prepSettleBanner", () => prepSettleBanner);
setFileHost({ filingMovesFor, waitingStart, forgetWaitingStart, openStartMission });
// D's dialog for a stray mission (one that says it is in play but is not the setting's) offers File it….
setStrayFiler(fileStrayDialog);
// Start lists the filed missions still to settle and offers the same two buttons (6.5).
setOwedSettlementsSource(owedMissions, { settleLate, wontSettle });
