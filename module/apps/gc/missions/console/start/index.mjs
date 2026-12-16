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
import { beginSessionPlan, gcDiceTotal } from "../../plans/start-session.mjs";
import { byPlannedOrder, caliberLabel } from "../../plans/start.mjs";
import { missionState } from "../../record.mjs";
import { consoleAction, registerConsoleActions } from "../registry.mjs";
import { storySceneShort } from "../shell-view.mjs";
import { confirmKeyLabel, consoleDialog } from "../shell.mjs";
import { startChoices, startDialogHtml, startDialogModel } from "./start-view.mjs";

/**
 * A figure typed in place (plan v18 19.1): the value button becomes a number field, focused and selected. Enter or
 * leaving the field keeps the figure (the preview is drawn again with it); Esc keeps the old one.
 */
function typeOver(button, redraw) {
  const name = button.dataset.name,
    hidden = button.parentElement?.querySelector(`input[type="hidden"][name="${CSS.escape(name)}"]`),
    field = document.createElement("input");
  Object.assign(field, { type: "number", min: "0", step: "1", value: button.textContent.trim() });
  field.className = "gc-value-field";
  field.dataset.sc2EnterOwn = "true";
  field.setAttribute("aria-label", button.getAttribute("aria-label") ?? "");
  let done = false;
  const finish = keep => {
    if (done) return;
    done = true;
    const typed = field.value.trim();
    if (keep && hidden && typed !== "" && Number.isSafeInteger(Number(typed)) && Number(typed) >= 0)
      hidden.value = String(Number(typed));
    redraw(`[data-start="value"][data-name="${CSS.escape(name)}"]`);
  };
  field.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    finish(event.key === "Enter");
  });
  // The field's own change must not redraw the preview a second time.
  field.addEventListener("change", event => event.stopPropagation());
  field.addEventListener("blur", () => finish(true));
  button.replaceWith(field);
  field.focus();
  field.select();
}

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
          choices = startChoices(formValues(form));
          const fresh = startPreview(targetId, choices);
          if (fresh.plan.status !== "ready") return dialog.close();
          ({ plan, digest } = fresh);
          const html = startDialogHtml(startDialogModel(plan, { confirmKey }), { settle: Boolean(handlers) });
          body.replaceChildren(document.createRange().createContextualFragment(html));
          (focus ? body.querySelector(focus) : null)?.focus();
        };
        body.addEventListener("change", event => {
          const name = event.target?.name,
            value = event.target?.type === "radio" ? `[value="${event.target.value}"]` : "";
          redraw(name ? `[name="${CSS.escape(name)}"]${value}` : null);
        });
        body.addEventListener("click", async event => {
          const button = event.target?.closest?.("[data-start]");
          if (!button) return;
          const { start, key, agent, field } = button.dataset;
          if (start === "value") return typeOver(button, redraw);
          if (start === "clearValue") {
            const hidden = form?.querySelector(`input[type="hidden"][name="${CSS.escape(button.dataset.name)}"]`);
            if (hidden) hidden.value = "";
            return redraw(`[data-start="value"][data-name="${CSS.escape(button.dataset.name)}"]`);
          }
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
          }
          // After the last owed settlement is answered the focus goes to the identity region.
          const again =
            start === "details"
              ? `[data-start="details"][data-field="${field}"]`
              : start === "setDate"
                ? ".gc-start-identity"
                : `[data-start="settle"]`;
          redraw(again);
          if (!body.contains(document.activeElement)) body.querySelector(".gc-start-identity")?.focus();
        });
      }
    });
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
    choices = startChoices(values);
    const result = await missionOp("start", { journalId: targetId, choices }, { digest });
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
      root?.addEventListener?.("input", () => {
        const present = Math.max(0, Math.trunc(Number(root.querySelector('[name="present"]')?.value)) || 0),
          caliber = Number(root.querySelector('[name="caliber"]')?.value) || plan.caliber.value;
        if (total) total.textContent = gcDiceTotal(present, caliber, team.length);
      });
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
  const typed = String(input.present ?? "").trim(),
    present = typed === "" ? plan.present : Math.max(0, Math.trunc(Number(typed)) || 0),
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
