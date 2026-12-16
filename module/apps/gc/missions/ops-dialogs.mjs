/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The three questions the mission write path puts to a GC (docs/design/gc-console.md 4.2 and 10):
 *
 *   a step that keeps failing     [Try again] [Skip this part] [Skip the rest]      on the lead GC's console
 *   a lead that does not answer   [Apply here] [Cancel]                             on the GC who asked
 *   a stray mission               [File it…] [Make it Planned]                      on the lead GC's console
 *
 * `missionOpDialogs(deps)` holds the rules and is tested in Node with a stand-in dialog; `registerMissionOpDialogs()`
 * binds it to Foundry and plugs it into `ops.mjs`. Nothing opens unless `spycraft2.missionsNext` is on, since
 * nothing in the write path runs then.
 *
 * For other workstreams: `openMissionRepair()` opens the failing-step dialog again (a Repair button);
 * `setStrayFiler(fn)` gives the stray dialog its "File it…" button, `fn(journalId)` opening the filing dialog.
 */
import { loc } from "../../../i18n.mjs";
import { esc } from "../../../html.mjs";
import { consoleDialog } from "./console/dialog.mjs";
import { missionsNextEnabled } from "./gate.mjs";
import { isWorldMissionJournal, missionInPlay, missionRecordOf } from "./access.mjs";
import { missionState } from "./record.mjs";
import { missionOp, missionOpFailure, reconcileMissions, setMissionOpPresenter } from "./ops.mjs";

const p = text => `<p>${text}</p>`;

/**
 * @param {object} deps
 * @param {(kind: string, options: object) => Promise<any>} deps.dialog   `consoleDialog`
 * @param {(name: string, args: object, opts: object) => Promise<object>} deps.run   the engine's `missionOp`
 * @param {(options?: object) => Promise<object>} deps.reconcile
 * @param {() => object|null} deps.failure
 * @param {() => boolean} deps.isLead
 * @param {(id: string|null) => string} deps.missionName   plain text: escaped here for a dialog, not for a notice
 * @param {() => string} deps.leadName                     plain text
 * @param {(level: "info"|"warn", text: string) => void} deps.say
 * @param {() => ((journalId: string) => any)|null} [deps.filer]
 * @param {() => string|null} [deps.inPlayId]   the mission in play, which an operation with no `journalId` is about
 * @param {(journalId: string) => boolean} [deps.stillStray]   whether the journal still says it is in play and is not
 */
export function missionOpDialogs({
  dialog,
  run,
  reconcile,
  failure,
  isLead,
  missionName,
  leadName,
  say,
  filer,
  stillStray,
  inPlayId
}) {
  let asking = false;
  const asked = new Set();
  let strays = Promise.resolve();

  /** The step that stopped: asked until it is finished, closed, or no longer this console's to answer. */
  async function failedStep() {
    if (asking) return null;
    asking = true;
    try {
      for (;;) {
        const stopped = failure();
        if (!stopped) return null;
        const name = missionName(stopped.journalId);
        if (!isLead()) {
          say("warn", loc`${name}: a step could not be finished. The choice is made on ${leadName()}'s console.`);
          return null;
        }
        const choice = await dialog("wait", {
          window: { title: loc`A mission change stopped` },
          content: stopped.known
            ? p(
                loc`${esc(name)}: ${stopped.label ? esc(stopped.label) : loc`A change`} stopped at step ${stopped.number} of ${stopped.of} (${esc(stopped.message)}).`
              ) +
              p(loc`Nothing more is written until you choose.`) +
              (stopped.canSkipPart
                ? p(loc`Skip this part leaves out what could not be written and finishes everything else.`)
                : "") +
              p(
                loc`Skip the rest runs only the steps that are safe on their own, then closes the change. What it leaves out is not done later.`
              )
            : p(
                loc`${esc(name)}: this console does not know the step another console began. Reload this console, then try again.`
              ),
          rejectClose: false,
          buttons: [
            { action: "again", label: loc`Try again`, default: true },
            ...(stopped.known && stopped.canSkipPart ? [{ action: "step", label: loc`Skip this part` }] : []),
            ...(stopped.known ? [{ action: "rest", label: loc`Skip the rest` }] : []),
            { action: "cancel", label: loc`Cancel` }
          ]
        });
        if (!["again", "step", "rest"].includes(choice)) {
          say("warn", loc`${name}: the change is still unfinished. This console asks again when it is reloaded.`);
          return null;
        }
        // Skip the rest is not undone: it is asked once more, by name.
        if (choice === "rest") {
          const sure = await dialog("confirm", {
            window: { title: loc`Skip the rest` },
            content: p(
              loc`Close ${esc(name)}'s unfinished change without its remaining steps? They are not done later.`
            ),
            rejectClose: false,
            yes: { label: loc`Skip the rest` },
            no: { label: loc`Cancel`, default: true }
          });
          if (!sure) continue;
        }
        // A skip names the failure it answers; one that changed meanwhile answers `changed` and is shown again.
        const result = await reconcile(
          choice === "again" ? {} : { skip: choice, failure: { run: stopped.run, step: stopped.step } }
        );
        if (result?.status === "done") {
          // Another change can have stopped while this one was being finished: it is asked about in turn.
          if (failure()) continue;
          say("info", loc`${name}: the change is finished.`);
          return result;
        }
        if (result?.status === "off") return result;
        // No longer the lead: the next round says whose console has the choice.
        if (result?.status === "notLead") continue;
        if (result?.status !== "failed" && result?.status !== "changed") {
          if (result?.message) say("warn", result.message);
          if (!failure()) return result;
        }
      }
    } finally {
      asking = false;
    }
  }

  /** The lead did not acknowledge: apply on this console, or leave it. Answers the operation's result. */
  async function silentLead(name, args, opts, result) {
    const apply = await dialog("wait", {
      window: { title: loc`The lead GC did not answer` },
      content:
        p(loc`The lead GC (${esc(leadName())}) did not answer.`) +
        // Which change this is: two that time out together are told apart by their mission.
        p(loc`The change to ${esc(missionName(args?.journalId ?? inPlayId?.() ?? null))} was not made.`) +
        (result?.uncertain
          ? p(
              loc`Their console may have received this change and could still make it. Applying it here as well could make it twice.`
            )
          : "") +
        p(loc`Apply here makes the change on this console and tells the lead GC in a whisper.`),
      rejectClose: false,
      buttons: [
        { action: "apply", label: loc`Apply here`, default: !result?.uncertain },
        { action: "cancel", label: loc`Cancel`, default: Boolean(result?.uncertain) }
      ]
    });
    if (apply !== "apply") return { ...result, cancelled: true };
    const applied = await run(name, args, { ...opts, applyHere: true });
    if (applied?.status === "pending") say("warn", applied.message);
    return applied;
  }

  /** Journals that say Active or Ended while another mission is in play: each is asked about once per session. */
  async function ask(id) {
    const name = missionName(id);
    const file = filer?.() ?? null;
    const choice = await dialog("wait", {
      window: { title: loc`A mission out of place` },
      content:
        p(loc`${esc(name)} says it is in play but is not.`) +
        p(
          loc`Only one mission is in play at a time. Make it Planned keeps everything in it and only changes its state.`
        ),
      rejectClose: false,
      buttons: [
        ...(file ? [{ action: "file", label: loc`File it…` }] : []),
        { action: "planned", label: loc`Make it Planned`, default: true },
        { action: "cancel", label: loc`Cancel` }
      ]
    });
    if (choice === "file" && file) await file(id);
    else if (choice === "planned") {
      const result = await run("makePlanned", { journalId: id }, {});
      if (!result?.ok && result?.message) say("warn", result.message);
      // Not made for a reason that passes (an unfinished step, a lead that did not answer): asked about again
      // at the next reconciliation. A refusal is final: the journal is no stray any more.
      if (!result?.ok && result?.status !== "refused") asked.delete(id);
    }
  }
  function stray(ids) {
    const fresh = ids.filter(id => !asked.has(id));
    fresh.forEach(id => asked.add(id));
    strays = strays.then(async () => {
      for (const id of fresh) {
        // One journal's failure (a write that was stopped) is said and does not keep the others, or a later
        // reconciliation's, from being asked about; that journal is asked about again next time.
        try {
          // No longer the lead (the wait for an earlier dialog can be long): the new lead's console asks. What a
          // GC answers after that is still theirs to do: any GC may run `makePlanned`, which the lead carries out.
          if (!isLead()) {
            asked.delete(id);
            continue;
          }
          // Put right meanwhile (by another GC, or while an earlier dialog was open): nothing to ask.
          if (stillStray && !stillStray(id)) {
            asked.delete(id);
            continue;
          }
          await ask(id);
        } catch (error) {
          asked.delete(id);
          say("warn", loc`${missionName(id)}: the change could not be saved (${error?.message ?? String(error)}).`);
        }
      }
    });
    return strays;
  }

  return { failedStep, silentLead, stray };
}

let strayFiler = null;
/** The filing workstream's dialog for a stray mission: `fn(journalId)`. Without one the button is not offered. */
export function setStrayFiler(fn) {
  strayFiler = typeof fn === "function" ? fn : null;
}

let dialogs = null;
/** Open the failing-step dialog again (nothing happens when no step is stopped). */
export const openMissionRepair = () => dialogs?.failedStep() ?? Promise.resolve(null);

/** Called once in `init`, after `registerMissionOps()`. */
export function registerMissionOpDialogs() {
  const report = error => console.error(loc`Field Agent's Handbook | Mission write path`, error);
  const quietly = promise => void Promise.resolve(promise).catch(report);
  dialogs = missionOpDialogs({
    dialog: consoleDialog,
    // The bare operation: a second silence is answered as it is, not with a second dialog.
    run: (name, args, opts) => missionOp(name, args, { ...opts, ask: false }),
    reconcile: reconcileMissions,
    failure: missionOpFailure,
    isLead: () => Boolean(game.user?.id) && game.users?.activeGM?.id === game.user.id,
    // Plain text: Foundry's notifications escape what they are given; the dialogs escape it themselves.
    missionName: id => game.journal?.get(id)?.name ?? loc`The mission`,
    leadName: () => game.users?.activeGM?.name ?? loc`nobody`,
    say: (level, text) => ui.notifications?.[level]?.(text),
    filer: () => strayFiler,
    inPlayId: () => missionInPlay()?.id ?? null,
    stillStray(id) {
      const journal = game.journal?.get(id);
      if (!journal || !isWorldMissionJournal(journal) || missionInPlay()?.id === id) return false;
      return ["active", "ended"].includes(missionState(missionRecordOf(journal)));
    }
  });
  setMissionOpPresenter({
    failed: () => quietly(dialogs.failedStep()),
    stray: ids => quietly(dialogs.stray(ids)),
    silentLead: dialogs.silentLead
  });
  // A step that stopped on another console (a GC who chose Apply here) reaches the lead as a change of the setting.
  const settingChanged = setting => {
    if (setting?.key !== "spycraft2.mission" || !missionsNextEnabled() || !game.user?.isGM) return;
    if (game.users?.activeGM?.id === game.user.id && missionOpFailure()) quietly(dialogs.failedStep());
  };
  Hooks.on("createSetting", settingChanged);
  Hooks.on("updateSetting", settingChanged);
}
