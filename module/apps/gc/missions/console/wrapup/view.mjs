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
import { wireValueButtons } from "../value-button.mjs";
import { BASE_XP_MAX } from "./dialog-content.mjs";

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
    scope: baseXpScope(),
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
 * Whose base XP the Wrap-up's value button shows: the mission in the setting, by journal and run (`periodKey`). A
 * save typed for one never lands on another (value-button.mjs `scope`).
 */
const baseXpScope = () => JSON.stringify([settingJournalId(), getMission()?.periodKey ?? null]);

/** Write the GC's base XP (`null`: the rules' figure) for the mission it was typed on, else refuse. */
async function saveBaseXp(value, scope) {
  if (scope !== baseXpScope()) throw new Refusal(loc`The mission in the setting changed; that base XP was not saved.`);
  const result = await missionOp("setBaseXp", { value });
  if (!result.ok) throw new Refusal(result.message ?? loc`That could not be saved.`);
  return result;
}

/**
 * A base XP field still being typed when the view is drawn again (another GC's write redraws the console): the shared
 * control keeps what was typed only in its field, which a redraw takes away unsaved. Kept here by window and mission,
 * it is opened again with its text in the new drawing. Enter, Esc, a write, or leaving the field ends it.
 */
let draft = null,
  draws = 0;
const FIELD_KEY = "wrapup-base-xp-field";
const scopeOf = node => node?.closest?.(".gc-value-wrap")?.dataset?.valueScope ?? "";

const wiredRoots = new WeakSet();
/**
 * The view's `onRender`: the shared value button (plan v18, 19.1) on the base XP. A figure kept by leaving its field
 * with a press (Post XP report) is written only after that press's click (value-button.mjs); its write is also put in
 * the console's write queue the moment it is announced (`sc2-commit`), so the action that click runs, which flushes
 * the queue first, reads the new figure.
 */
function wireBaseXp(element, app) {
  if (!element) return;
  draws++;
  wireValueButtons(element, {
    onSet: (name, value, control, scope) => saveBaseXp(value, scope),
    onClear: (name, control, scope) => saveBaseXp(null, scope),
    max: BASE_XP_MAX
  });
  if (!wiredRoots.has(element)) {
    wiredRoots.add(element);
    element.addEventListener("sc2-commit", event => {
      draft = null;
      const write = event.detail?.write;
      // The value button reports its own failure; the queue only waits for it.
      if (write?.then) deferWrite("wrapup.baseXp", () => write.catch(() => null), 0);
    });
    element.addEventListener("focusin", event => {
      const field = event.target?.closest?.(".gc-value-field");
      if (!field) return;
      // The shell puts the focus back on this key after a redraw (focusSelector), so the field opened again keeps it.
      field.dataset.focusKey = FIELD_KEY;
      draft = { app, scope: scopeOf(field), text: field.value };
    });
    element.addEventListener("input", event => {
      if (draft && event.target?.matches?.(".gc-value-field")) draft.text = event.target.value;
    });
    element.addEventListener(
      "keydown",
      event => {
        if (event.target?.matches?.(".gc-value-field") && (event.key === "Enter" || event.key === "Escape"))
          draft = null;
      },
      true
    );
    // Left by the GC: ended, unless the view was drawn again meanwhile (that took the field away, not the GC).
    element.addEventListener("focusout", event => {
      if (!event.target?.matches?.(".gc-value-field")) return;
      const at = draws;
      setTimeout(() => {
        if (draws === at && !event.target.isConnected) draft = null;
      });
    });
  }
  // The field taken away by this drawing comes back, for the same window and mission only.
  const open = draft;
  if (!open || (open.app && app && open.app !== app)) return;
  if (open.scope !== baseXpScope()) return void (draft = null);
  const button = [...element.querySelectorAll('[data-value-button][data-name="baseXp"]')].find(
    node => scopeOf(node) === open.scope
  );
  if (!button) return;
  button.click();
  const field = element.querySelector(".gc-value-field");
  if (!field) return;
  field.value = open.text;
  field.dataset.focusKey = FIELD_KEY;
  draft = open;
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
  onRender: (element, context, app) => wireBaseXp(element, app),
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
