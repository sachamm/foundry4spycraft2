/**
 * The Wrap-up view of the new console (GC Console plan 6.10): registered with the shell, drawn from
 * `wrapupModel`, and the handlers of its buttons. Steps 2, 4 and 5 are today's dialogs (`mission.mjs`); End,
 * Resume, File, Undo file and Won't settle are named operations.
 */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";
import { refuse } from "../../../../../error-notices.mjs";
import { characterName } from "../../../../../rules/token-numbers.mjs";
import { formDialog } from "../../../../dialog-kit.mjs";
import * as today from "../../../mission.mjs";
import { getMission, missionXP, teamActors } from "../../../state.mjs";
import { gcSay } from "../../../ui.mjs";
import { missionRecordOf } from "../../access.mjs";
import { missionOp } from "../../ops.mjs";
import { missionState } from "../../record.mjs";
import { rewardKey, settlementPeriod } from "../../plans/settle.mjs";
import { setOwedSettlementsSource } from "../../plans/start-host.mjs";
import { registerConsoleFact, registerConsoleView } from "../registry.mjs";
import { filingMovesFor } from "../../maps.mjs";
import { forgetWaitingStart, openStartMission, waitingStart } from "../start/index.mjs";
import { endMissionDialog, fileMissionDialog, setFileHost } from "./dialogs.mjs";
import { wrapupModel } from "./model.mjs";
import { afterActionPage, runningPeriod } from "./ops.mjs";
import { owedMissions, settleLate, standingOf, wontSettle } from "./settle.mjs";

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
  const kept = record.settlementFigures?.baseXP;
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
 * Run a Wrap-up change that can move an ended mission's settlement figures. Agents who settled already are reopened
 * by the operation when they move, and the GC is told: settling again adds only the difference.
 */
async function runFigures(name, args = {}) {
  const record = getMission(),
    before = record.settlementFigures,
    settled = before ? settledAgents(record) : [];
  const result = await run(name, { ...args, settled: settled.map(actor => actor.uuid) });
  if (!result || !before || !settled.length) return result;
  const after = getMission().settlementFigures;
  if (after?.baseXP !== before.baseXP || after?.threatLevel !== before.threatLevel)
    await gcSay(
      esc(
        loc`Figures changed to ${Number(after?.baseXP ?? 0).toLocaleString("en-US")} base XP, Threat Level ${after?.threatLevel ?? "—"}. XP reopened for ${settled.map(characterName).join(", ")}: settling again adds only the difference.`
      ),
      { whisper: true }
    );
  return result;
}

/** Set… on step 2: the GC's own base XP and Threat Level for every settlement of this mission. */
async function setFigures() {
  const figures = getMission().settlementFigures;
  if (!figures) return refuse(loc`End the mission first: its figures are fixed when it ends.`);
  const input = await formDialog({
    title: loc`Settlement figures: ${getMission().name || ""}`,
    intro: loc`Every agent settles on these, whatever the rules work out. Clear goes back to the rules' figures.`,
    fields: [
      { number: "baseXP", label: loc`Base XP`, min: 0, value: figures.baseXP ?? 0, required: true },
      {
        number: "threatLevel",
        label: loc`Threat Level`,
        min: 1,
        max: 20,
        value: figures.threatLevel ?? 1,
        required: true
      }
    ],
    ok: loc`Set the figures`
  });
  if (!input) return null;
  const baseXP = Number(input.baseXP),
    threatLevel = Number(input.threatLevel);
  // A figure left as it was keeps its source: only what the GC changed becomes their own.
  return runFigures("setFigures", {
    ...(baseXP !== figures.baseXP ? { baseXP } : {}),
    ...(threatLevel !== figures.threatLevel ? { threatLevel } : {})
  });
}

async function resumeMission() {
  const record = getMission(),
    settled = settledAgents(record);
  const result = await run("resume", { settled: settled.map(actor => actor.uuid) });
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
    entry = (getMission()[list] ?? []).find(row => (row.key ?? row.id) === key);
  if (!entry) return refuse(loc`That row is gone.`);
  const input = await formDialog({
    title: loc`Story scenes counted: ${entry.name || ""}`,
    intro: loc`Your own count replaces the one worked out from the story scenes, until you clear it.`,
    fields: [
      {
        number: "value",
        label: loc`Story scenes`,
        min: 0,
        value: entry.scenesOverride ?? entry.scenes ?? 1,
        required: true
      }
    ],
    ok: loc`Set the count`
  });
  if (!input) return null;
  return runFigures("setScenesOverride", { list, key, value: Number(input.value) });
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
  actions: {
    endMission: (event, target, app) => endMissionDialog(app),
    resumeMission,
    postXPReport: async () => {
      const result = await withMirror(() => today.missionReport()),
        figures = getMission().settlementFigures;
      // The report works the figures out by the rules; the GC's own are what agents settle on.
      if (figures?.baseXPSet || figures?.threatLevelSet)
        await gcSay(
          esc(
            loc`Agents settle on the figures you set: ${Number(figures.baseXP).toLocaleString("en-US")} base XP, Threat Level ${figures.threatLevel ?? "—"}.`
          ),
          { whisper: true }
        );
      return result;
    },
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
    undoWontSettle: (event, target) => run("undoWontSettle", { actorId: target.dataset.key }),
    settleLate: (event, target) => settleLate(lateKey(target).journalId, lateKey(target).actorId),
    wontSettleLate: (event, target) => wontSettle(lateKey(target).journalId, lateKey(target).actorId),
    forgetNextStart: () => forgetWaitingStart(),
    setScenesOverride,
    clearScenesOverride: (event, target) =>
      runFigures("setScenesOverride", { list: target.dataset.list, key: target.dataset.key, value: null }),
    toggleIgnored: (event, target) =>
      runFigures("setIgnored", { rowId: target.dataset.key, ignored: target.getAttribute("aria-pressed") !== "true" }),
    toggleDone: (event, target) =>
      runFigures("setDone", {
        list: target.dataset.list,
        key: target.dataset.key,
        done: target.getAttribute("aria-pressed") !== "true"
      }),
    setFigures,
    clearFigures: () => runFigures("setFigures", { baseXP: null, threatLevel: null })
  }
});
registerConsoleFact("canUndoFile", () => missionState(getMission()) === "filed" && !!settingJournalId());
registerConsoleFact("prepSettleBanner", () => prepSettleBanner);
setFileHost({ filingMovesFor, waitingStart, forgetWaitingStart, openStartMission });
// Start lists the filed missions still to settle and offers the same two buttons (6.5).
setOwedSettlementsSource(owedMissions, { settleLate, wontSettle });
