/**
 * The Start mission and Begin session dialogs of the new GC Console (plan v17, 6.5; 5.1's Start exception). Reached
 * only through the console's `startMission` and `beginSession` actions, which exist only while the missions switch
 * is on.
 *
 *  - `openStartMission(journalId, app)`: the complete preview; nothing is written until its Start button.
 *  - `openBeginSession(app)`.
 *  - `waitingStart()` / `forgetWaitingStart()`: the mission whose Start waits for a Wrap-up to finish (client
 *    memory only): `{ id, name }` or null. Wrap-up shows it and opens the Start dialog after File.
 */
import { Refusal } from "../../../../../error-notices.mjs";
import { esc } from "../../../../../html.mjs";
import { loc } from "../../../../../i18n.mjs";
import {
  gcDiceStatus,
  initializeGCDice,
  playerAttendanceHint,
  withGCDicePool
} from "../../../../../services/gc-dice.mjs";
import { startUsagePeriod } from "../../../../../services/periods.mjs";
import { formValues } from "../../../../dialog-theme.mjs";
import { settleFavoredGearSession } from "../../../../favored-gear-session.mjs";
import { setClockDateDialog } from "../../../../game-clock.mjs";
import { applySessionDiceAdjustments } from "../../../mission.mjs";
import { missionInPlay, missionJournals, missionRecordOf } from "../../access.mjs";
import { teamActors } from "../../../state.mjs";
import { missionsNextEnabled } from "../../gate.mjs";
import { missionOp } from "../../ops.mjs";
import { owedSettlementHandlers, startPreview } from "../../plans/start-host.mjs";
import { beginSessionPlan, gcDiceTotal, presentOf } from "../../plans/start-session.mjs";
import { byPlannedOrder, caliberLabel } from "../../plans/start.mjs";
import { missionState } from "../../record.mjs";
import { consoleAction, registerConsoleActions } from "../registry.mjs";
import { storySceneShort } from "../shell-view.mjs";
import { confirmKeyLabel, consoleDialog } from "../shell.mjs";
import { wireValueButtons } from "../value-button.mjs";
import { valueFieldChanged } from "./value-change.mjs";
import { confirmedChoices, startChoices, startDialogHtml, startDialogModel } from "./start-view.mjs";

let waiting = null;
export const waitingStart = () => waiting;
export const forgetWaitingStart = () => (waiting = null);

const journalName = id => game.journal?.get(id)?.name ?? "";

/** Another mission is in play: one line, and the way to its Wrap-up. */
async function holdDialog(journalId, model, app) {
  const go = await consoleDialog("confirm", {
    window: { title: loc`Start mission: ${journalName(journalId)}` },
    rejectClose: false,
    content: startDialogHtml(model),
    yes: { label: loc`Go to Wrap-up`, default: true },
    no: { label: loc`Cancel` }
  });
  if (go !== true) return null;
  waiting = { id: journalId, name: journalName(journalId) };
  await app?.showView?.("wrapup");
  return null;
}

export async function openStartMission(journalId, app = globalThis.ui?.gc) {
  if (!missionsNextEnabled()) return null;
  if (!game.user?.isGM) throw new Refusal(loc`Only the GC starts a mission.`);
  let choices = {},
    targetId = journalId;
  for (;;) {
    let { plan, digest } = startPreview(targetId, choices);
    const confirmKey = confirmKeyLabel(),
      handlers = owedSettlementHandlers(),
      model = startDialogModel(plan, { confirmKey });
    if (model.status === "refused") throw new Refusal(model.message);
    if (model.status === "hold") return holdDialog(targetId, model, app);
    let leave = null;
    const values = await consoleDialog("input", {
      window: { title: model.title },
      classes: ["gc-start-dialog"],
      rejectClose: false,
      deliberate: { hint: model.footer.hint },
      content: `<div data-start-body>${startDialogHtml(model, { settle: Boolean(handlers) })}</div>`,
      ok: { label: model.footer.confirm },
      render(event, dialog) {
        const root = dialog?.element ?? event?.target,
          body = root?.querySelector?.("[data-start-body]"),
          form = root?.querySelector?.("form");
        if (!body) return;
        const confirm = root.querySelector('.form-footer button[data-action="ok"]');
        confirm?.setAttribute("data-tooltip", model.footer.confirm);
        /** Draw the preview again from the world as it is now, keeping the ticks and the focus. */
        const redraw = focus => {
          // Closed while a dialog it opened was waiting: nothing to draw.
          if (!body.isConnected) return;
          choices = startChoices(formValues(form));
          const fresh = startPreview(targetId, choices);
          // No longer startable (another GC started a mission, …): close and go round again, which shows the hold
          // dialog or the reason instead of closing without a word.
          if (fresh.plan.status !== "ready") {
            leave = { start: "again" };
            return dialog.close();
          }
          ({ plan, digest } = fresh);
          const shown = startDialogModel(plan, { confirmKey }),
            html = startDialogHtml(shown, { settle: Boolean(handlers) });
          // The mission's name can change under the dialog (Edit details…): the title and the confirm follow it.
          const title = root.querySelector(".window-title");
          if (title) title.textContent = shown.title;
          if (confirm) {
            (confirm.querySelector("span") ?? confirm).textContent = shown.footer.confirm;
            confirm.setAttribute("data-tooltip", shown.footer.confirm);
          }
          body.replaceChildren(document.createRange().createContextualFragment(html));
          (focus ? body.querySelector(focus) : null)?.focus();
        };
        // The GC dice figure is the shared value button (19.1): typed over or cleared, it sets its hidden field and sends
        // a change, and the preview is drawn again from it like any other field.
        wireValueButtons(body);
        body.addEventListener("change", event => {
          const target = event.target,
            name = target?.name;
          const figure = valueFieldChanged(body, target);
          if (figure) return redraw(figure);
          // The value button's own editor stops its change (value-button.mjs); this guard keeps a redraw from ever
          // tearing it down before its blur commits, should one get through.
          if (!name || target.closest?.(".gc-value-wrap")) return;
          const value = target?.type === "radio" ? `[value="${target.value}"]` : "";
          redraw(name ? `[name="${CSS.escape(name)}"]${value}` : null);
        });
        body.addEventListener("click", async event => {
          const button = event.target?.closest?.("[data-start]");
          if (!button) return;
          const { start, key, agent, field } = button.dataset;
          if (start === "instead" || start === "prep") {
            choices = startChoices(formValues(form));
            leave = { start, key };
            return dialog.close();
          }
          button.disabled = true;
          try {
            if (start === "details")
              await consoleAction("editDetails")?.call(app, event, { dataset: { key: targetId, field } }, app);
            else if (start === "setDate") await setClockDateDialog();
            else if (start === "settle") await handlers?.settleLate(key, agent);
            else if (start === "waive") await handlers?.wontSettle(key, agent);
          } catch (error) {
            if (!(error instanceof Refusal)) throw error;
            ui.notifications?.warn(error.message);
          } finally {
            button.disabled = false;
          }
          // After the last owed settlement is answered the focus goes to the identity region.
          const again =
            start === "details"
              ? `[data-start="details"][data-field="${field}"]`
              : start === "setDate"
                ? ".gc-start-identity"
                : `[data-start="settle"]`;
          redraw(again);
          if (body.isConnected && !body.contains(document.activeElement))
            body.querySelector(".gc-start-identity")?.focus();
        });
      }
    });
    if (leave?.start === "again") continue;
    if (leave?.start === "instead") {
      targetId = leave.key;
      choices = {};
      continue;
    }
    if (leave?.start === "prep") {
      await app?.showView?.("prep", { missionId: targetId });
      return null;
    }
    if (!values) return null;
    // The dialog's own choices stay as the GC gave them (a stale confirm reopens the dialog with them); only the
    // op's copy also carries the Briefing as the GC saw it (see `confirmedChoices`). `plan` is the last preview
    // drawn (every redraw replaces it), so a tick given in the dialog is in it.
    choices = startChoices(values);
    const result = await missionOp(
      "start",
      { journalId: targetId, choices: confirmedChoices(values, plan) },
      { digest }
    );
    if (result.ok) {
      app?.announce?.(loc`${plan.name} has started.`);
      return result;
    }
    if (result.status !== "changed") throw new Refusal(result.message || loc`${plan.name} did not start.`);
    // A line changed while the dialog was open: say so and show the fresh preview.
    ui.notifications?.warn(result.message);
  }
}

/* -------------------------------------------- */
/*  Begin session                                */
/* -------------------------------------------- */

const runningFights = () =>
  [...(game.combats ?? [])]
    .filter(combat => combat.started)
    .map(combat => loc`${combat.scene?.name ?? loc`no scene`}, round ${combat.round}`)
    .join("; ");
const teamOf = record => (record?.team ?? []).map(id => game.actors?.get(id)).filter(actor => actor?.type === "agent");

/** What Begin session reads of the mission in play, as one value to compare before and after its dialog. */
function sessionMission() {
  const held = missionInPlay(),
    record = held && missionState(held.record) === "active" ? held.record : null;
  // The session period too: a second GC who began the session meanwhile must not have it reset under them.
  return JSON.stringify([
    held?.journal?.id ?? null,
    record?.caliber ?? null,
    record?.team ?? null,
    game.settings.get("spycraft2", "usagePeriods")?.session ?? null
  ]);
}

export async function openBeginSession(app = globalThis.ui?.gc) {
  if (!missionsNextEnabled()) return null;
  if (!game.user?.isGM) throw new Refusal(loc`Only the GC begins a session.`);
  const held = missionInPlay(),
    record = held && missionState(held.record) === "active" ? held.record : null,
    team = teamOf(record),
    shown = sessionMission(),
    planned = missionJournals()
      .map(journal => ({ id: journal.id, name: journal.name, record: missionRecordOf(journal) }))
      .filter(entry => entry.record && missionState(entry.record) === "planned")
      .map(entry => ({ ...entry, order: entry.record.order }))
      .sort(byPlannedOrder)[0],
    stored = game.settings.get("spycraft2", "gcActionDice") ?? {},
    scene = record ? storySceneShort(record, game.settings.get("spycraft2", "sceneState")?.storySceneId) : null;
  const plan = beginSessionPlan({
    mission: record,
    missionName: held?.journal?.name ?? record?.name ?? "",
    next: planned ? { name: planned.name, caliber: planned.record.caliber } : null,
    team: team.length,
    levels: team.map(actor => actor.system?.level).filter(level => Number.isSafeInteger(level) && level > 0),
    pool: stored,
    now: Date.now(),
    offset: -new Date().getTimezoneOffset(),
    fights: runningFights(),
    storyScene: scene ? `${scene.title}${scene.suffix}` : null
  });
  const caliberField = plan.caliber.choose
    ? `<label>${esc(loc`Caliber`)} <select name="caliber">${[1, 2, 3, 4, 5]
        .map(
          value =>
            `<option value="${value}"${value === plan.caliber.value ? " selected" : ""}>${caliberLabel(value)}</option>`
        )
        .join("")}</select> <span class="gc-note">(${esc(plan.caliber.note)})</span></label>`
    : "";
  const input = await consoleDialog("input", {
    window: { title: loc`Begin a session` },
    rejectClose: false,
    ok: { label: loc`Begin session` },
    content: `<div class="gc-start"><ul>${plan.lines.map(line => `<li>${esc(line)}</li>`).join("")}</ul>
      <label data-tooltip="${esc(playerAttendanceHint())}">${esc(loc`Player characters present`)} <input type="number" name="present" min="0" step="1" value="${plan.present}" /></label>
      ${caliberField}
      <p class="gc-note" data-gc-dice-total aria-live="polite">${esc(gcDiceTotal(plan.present, plan.caliber.value, team.length))}</p></div>`,
    render(event, dialog) {
      const root = dialog?.element ?? event?.target,
        total = root?.querySelector?.("[data-gc-dice-total]");
      // The total follows what is typed, so the GC sees the pool before beginning.
      const follow = () => {
        const present = presentOf(root.querySelector('[name="present"]')?.value, plan.present),
          caliber = Number(root.querySelector('[name="caliber"]')?.value) || plan.caliber.value;
        if (total) total.textContent = gcDiceTotal(present, caliber, team.length);
      };
      // `change` too: a select can send it without `input`.
      root?.addEventListener?.("input", follow);
      root?.addEventListener?.("change", follow);
    }
  });
  if (!input) return null;
  // Another GC may have started, ended or changed the mission while this was open: its Caliber sizes the pool, so
  // the dialog is shown again with what is true now instead of beginning on what was.
  // Known limit, kept on purpose: the writes below are the same services, in the same order, as the Begin session
  // this replaces (period, pool, dice, Favored Gear), each guarded by its own lock, and they are not one mission
  // operation. Two GCs who both confirm within the same instant can still both begin; this check covers the case
  // that happens at a table, a dialog left open while another GC begins.
  if (sessionMission() !== shown) {
    ui.notifications?.warn(loc`The mission or the session changed while this was open. Look again, then begin.`);
    return openBeginSession(app);
  }
  // The GC's count stands, none included (a rule warns, never refuses: plan v18 19); a blank keeps the suggestion.
  const present = presentOf(input.present, plan.present),
    caliber = plan.caliber.choose
      ? Math.min(5, Math.max(1, Math.trunc(Number(input.caliber)) || 1))
      : plan.caliber.value;
  await startUsagePeriod("session");
  await initializeGCDice({ playersPresent: present, caliber, replaceExisting: gcDiceStatus().current });
  // The pool is sized for this Caliber from now, and the session day is counted in the presser's own offset.
  await withGCDicePool(pool =>
    game.settings.set("spycraft2", "gcActionDice", {
      ...pool,
      caliber,
      caliberShortfall: 0,
      startedOffset: plan.offset
    })
  );
  // The team as it is now, not as it was when the dialog opened: another GC may have changed it meanwhile.
  const now = missionInPlay(),
    named = now && missionState(now.record) === "active" ? (now.record.team ?? []) : [];
  // The Threat Level and campaign dice go to a named team only: with none, the older adjustment would fall back to
  // every player's agent, which Start avoids too.
  if (named.length) await applySessionDiceAdjustments({ quiet: true });
  // Favored Gear is different: the session's reset marked every agent, so with no Active mission, or one with no
  // team yet, every player's agent settles; it would otherwise stay unavailable until the next session.
  const teamNow = teamActors({ team: named });
  for (const actor of teamNow) await settleFavoredGearSession(actor, { missionCaliber: caliber, fresh: true });
  app?.announce?.(loc`The session has begun. ${gcDiceTotal(present, caliber)}`);
  return true;
}

const firstPlannedId = () =>
  missionJournals()
    .map(journal => ({ id: journal.id, record: missionRecordOf(journal) }))
    .filter(entry => entry.record && missionState(entry.record) === "planned")
    .map(entry => ({ ...entry, order: entry.record.order }))
    .sort(byPlannedOrder)[0]?.id ?? null;

registerConsoleActions("start", {
  /** The mission comes from the button (`data-mission-id`, else `data-key`), else the one open in Prep, else the next planned. */
  startMission(event, target, app) {
    const id = target?.dataset?.missionId ?? target?.dataset?.key ?? app?.missionId ?? firstPlannedId();
    if (!id) throw new Refusal(loc`Choose a mission to start.`);
    return openStartMission(id, app);
  },
  beginSession(event, target, app) {
    return openBeginSession(app);
  }
});
