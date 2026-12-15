/**
 * The End mission and File mission dialogs of the new console (GC Console plan 6.9, 6.10). The contents come from
 * the pure plans (`endPlan`, `filePlan`); `endDialogContent` and `fileDialogContent` only lay them out, and
 * `endChoices` reads the form back. The Foundry-bound halves gather the world, open the dialog and run the
 * operation with the digest of what was shown.
 */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";
import { Refusal, refuse } from "../../../../../error-notices.mjs";
import { characterName } from "../../../../../rules/token-numbers.mjs";
import { withUndo } from "../../../../undo.mjs";
import { missionSettlementDefaults } from "../../../mission-defaults.mjs";
import { getCampaign, getMission, getSceneState, missionEpoch, teamActors } from "../../../state.mjs";
import { gcSay } from "../../../ui.mjs";
import { clockDate } from "../../dates.mjs";
import { missionOp } from "../../ops.mjs";
import { playerIds, plainJournal, shownPages } from "../../ownership.mjs";
import { DOWNTIME_PATH, criticalExposure, dramaticXPLine, endPlan } from "../../plans/end.mjs";
import { filePlan, namedUuids } from "../../plans/file.mjs";
import { getSeasons } from "../../seasons.mjs";
import { consoleAction } from "../registry.mjs";
import { consoleDialog } from "../dialog.mjs";
import { standingOf } from "./settle.mjs";

const money = value => `$${Math.abs(value).toLocaleString("en-US")}`;
const list = items => `<ul>${items.map(item => `<li>${esc(item)}</li>`).join("")}</ul>`;
const tick = (name, label, { on = false, locked = false, first = false, attrs = "" } = {}) =>
  `<label><input type="checkbox" name="${name}"${on ? " checked" : ""}${locked ? " disabled" : ""}${first ? " data-sc2-first" : ""}${attrs}> <span>${label}</span></label>`;

/* ------------------------------------------------------------------------------------------------ End mission */

/** The End mission dialog's body. `critical`: the exposure line for critical objectives not completed, or "". */
export function endDialogContent(plan, { critical = "" } = {}) {
  const open = plan.openObjectives;
  const today = [
    loc`The mission stops being active: NPCs that follow the mission's Threat Level go back to their own.`,
    loc`Its details are kept, so the XP report, each agent's XP and the standing payout still work.`,
    ...(open ? [open === 1 ? loc`1 objective is not marked done.` : loc`${open} objectives are not marked done.`] : []),
    loc`Resume mission reopens it with nothing changed.`
  ];
  const parts = [`<ol>${today.map(line => `<li>${esc(line)}</li>`).join("")}</ol>`];
  if (critical) parts.push(tick("recordCritical", esc(critical), { on: true }));
  const { closing } = plan;
  if (closing) {
    const rows = closing.rows
      .map(
        (row, index) =>
          `<li>${tick(
            `row-${index}`,
            `${esc(row.name)} (<span data-note="${esc(row.note)}" data-other="${esc(row.other)}">${esc(row.note)}</span>)`,
            { on: row.ticked }
          )}</li>`
      )
      .join("");
    parts.push(
      `<fieldset class="gc-wrapup-group"><legend>${esc(loc`Ending: ${closing.label}`)}</legend>${
        closing.intel
          ? ""
          : `${tick("counted", esc(closing.countLabel), { on: true, first: true })}<ul class="gc-wrapup-list" data-counted-list>${rows}</ul>`
      }</fieldset>`
    );
  }
  if (plan.dramatic.length) {
    const choice = (index, row, value, label) =>
      [
        `<label><input type="radio" name="dram-${index}" value="${value}"`,
        row.choice === value ? " checked" : "",
        `> <span>${esc(label)}</span></label>`
      ].join("");
    const rows = plan.dramatic.map((row, index) =>
      [
        `<fieldset class="gc-wrapup-group">`,
        `<legend>${esc(loc`${row.name} did not run dramatic:`)}</legend>`,
        `<div class="gc-wrapup-choices">`,
        choice(index, row, "none", loc`Did not come up`),
        choice(index, row, "bypassed", loc`Bypassed by the team (half)`),
        `</div>`,
        `<p class="gc-note gc-wrapup-sub">${esc(dramaticXPLine(row))}</p>`,
        `</fieldset>`
      ].join("")
    );
    parts.push(
      `<div class="gc-wrapup-group"><p class="gc-wrapup-heading">${esc(loc`Scripted dramatic story scenes`)}</p>`,
      ...rows,
      `</div>`
    );
  }
  if (plan.counts.length)
    parts.push(
      `<div class="gc-wrapup-group"><p class="gc-wrapup-heading">${esc(loc`Counts against the plan`)}</p>${list(plan.counts)}</div>`
    );
  if (plan.missionWide.length)
    parts.push(
      `<fieldset class="gc-wrapup-group"><legend>${esc(loc`Mission-wide complications`)}</legend>${plan.missionWide
        .map((row, index) => tick(`ign-${index}`, esc(loc`${row.label} ignored (half, p.435)`), { on: row.ignored }))
        .join("")}</fieldset>`
    );
  if (plan.endDateLabel) parts.push(`<p>${esc(loc`End date: ${plan.endDateLabel}`)}</p>`);
  return `<div class="gc-wrapup-dialog">${parts.join("")}</div>`;
}

/** The dialog's answers as `endPlan` choices: only the ticks the GC changed. */
export function endChoices(plan, input = {}) {
  const rows = {};
  (plan.closing?.rows ?? []).forEach((row, index) => {
    const ticked = input[`row-${index}`] === true;
    if (`row-${index}` in input && ticked !== row.ticked) rows[row.id] = ticked;
  });
  return {
    counted: input.counted !== false,
    rows,
    dramatic: Object.fromEntries(
      plan.dramatic.map((row, index) => [row.id, input[`dram-${index}`] === "bypassed" ? "bypassed" : "none"])
    ),
    ignored: Object.fromEntries(plan.missionWide.map((row, index) => [row.id, input[`ign-${index}`] === true]))
  };
}

/** Local ticks (6.7): an unticked row reads "(not here)", and unticking "Count it" hides the list. */
export function wireEndDialog(root) {
  const counted = root?.querySelector?.('input[name="counted"]'),
    rows = root?.querySelector?.("[data-counted-list]");
  counted?.addEventListener("change", () => {
    if (rows) rows.hidden = !counted.checked;
  });
  for (const box of rows?.querySelectorAll?.('input[type="checkbox"]') ?? [])
    box.addEventListener("change", () => {
      const note = box.closest("label")?.querySelector("[data-note]");
      if (!note) return;
      const start = box.defaultChecked;
      note.textContent = box.checked === start ? note.dataset.note : note.dataset.other;
    });
}

/** What `endPlan` and the `end` operation need from the world, read once when the dialog opens. */
function endWorldNow(record) {
  return {
    storySceneId: getSceneState().storySceneId ?? null,
    seasons: getSeasons(),
    campaign: getCampaign(),
    clock: clockDate(),
    team: teamActors(record).map(actor => ({
      id: actor.id,
      name: characterName(actor),
      downtimeFrom: foundry.utils.getProperty(actor, DOWNTIME_PATH) ?? null
    })),
    triumph: missionSettlementDefaults().triumph === true
  };
}

/** Charge the exposure for critical objectives not completed, as today's End does, with its Undo note. */
async function chargeCriticalExposure() {
  const record = getMission(),
    { dueFor } = criticalExposure(record),
    team = teamActors(record),
    recorded = [];
  await withUndo(
    team,
    loc`Critical objectives: exposure charged`,
    async () => {
      for (const actor of team) {
        const currency = actor.system.affiliationType === "freelance" ? "netWorth" : "reputation",
          due = dueFor(actor.id);
        if (!due.length) continue;
        const total = due.reduce((sum, entry) => sum + entry.penalty[currency], 0);
        await actor.update({ [`system.${currency}`]: (actor.system[currency] ?? 0) + total });
        recorded.push({
          id: foundry.utils.randomID(),
          actor: actor.id,
          name: loc`Critical objectives not completed`,
          currency,
          penalty: total,
          criticalObjectives: due.map(({ objective }) => objective.id),
          at: Date.now()
        });
      }
      const saved = await missionOp("addInfractions", { rows: recorded });
      if (!saved.ok) throw new Refusal(saved.message ?? loc`The exposure rows could not be saved.`);
    },
    // Undo takes the exposure rows off too, so a later End mission can record them again.
    () => ({ addedInfractions: { period: missionEpoch(), ids: recorded.map(entry => entry.id) } })
  );
}

/** End mission… (the shell action `endMission`). */
export async function endMissionDialog() {
  const record = getMission(),
    world = endWorldNow(record),
    plan = endPlan(record, world);
  if (plan.refuse) return refuse(plan.refuse);
  const exposure = criticalExposure(record),
    pending = teamActors(record).some(actor => exposure.dueFor(actor.id).length);
  const critical = pending
    ? loc`Record exposure for each agent for the critical objectives not completed: ${exposure.failed
        .map(({ objective, penalty }) => `${objective.name} (${penalty.reputation} / −${money(-penalty.netWorth)})`)
        .join("; ")}`
    : "";
  const input = await consoleDialog("input", {
    window: { title: loc`End mission: ${plan.name}` },
    content: endDialogContent(plan, { critical }),
    ok: { label: loc`End mission` },
    rejectClose: false,
    render: (event, dialog) => wireEndDialog(dialog?.element ?? event?.target)
  });
  if (!input) return null;
  const choices = endChoices(plan, input);
  // The digest is of the mission as the dialog read it, with the GC's choices: the lead refuses if it reads otherwise.
  const result = await missionOp(
    "end",
    { ...world, at: Date.now(), choices },
    { digest: endPlan(record, world, choices).digest }
  );
  if (!result.ok) return refuse(result.message ?? loc`The mission could not be ended.`);
  if (input.recordCritical === true && pending) await chargeCriticalExposure();
  await gcSay(
    `<b>${esc(loc`Mission ${plan.name} ended.`)}</b> ${esc(loc`Its details stay for the XP report, each agent's XP and standing. Resume mission reopens it.`)}`,
    { whisper: true }
  );
  return result;
}

/* ----------------------------------------------------------------------------------------------- File mission */

/** The File mission dialog's body. */
export function fileDialogContent(plan) {
  const parts = [`<p>${esc(plan.intro)}</p>`];
  if (plan.open.length)
    parts.push(
      `<div class="gc-wrapup-group"><p class="gc-wrapup-heading">${esc(loc`Still open; Wrap-up keeps them until the next Start:`)}</p>${plan.open
        .map(
          step =>
            `<p class="gc-wrapup-open gc-tag-warn"><span>${esc(step.text)}</span>${
              step.action
                ? `<button type="button" data-file-step="${step.action}">${esc(step.action === "postXPReport" ? loc`Post XP report` : loc`Award standing…`)}</button>`
                : ""
            }</p>`
        )
        .join("")}</div>`
    );
  if (plan.maps)
    parts.push(
      tick("moveMaps", esc(loc`Move its maps folder into Missions › Filed`), {
        on: plan.maps.ticked,
        locked: plan.maps.locked
      }) +
        [...plan.maps.lines, ...(plan.maps.reason ? [plan.maps.reason] : [])]
          .map(line => `<p class="gc-note gc-wrapup-sub">${esc(line)}</p>`)
          .join("")
    );
  if (plan.hide) parts.push(tick("hidePages", esc(plan.hide.label), { on: plan.hide.ticked }));
  return `<div class="gc-wrapup-dialog">${parts.join("")}</div>`;
}

/** A mission whose Start waits on this File (6.5): Wrap-up's header names it and File's button starts it. */
let waiting = null;
export const nextStart = () => waiting;
export function setNextStart(mission) {
  waiting = mission?.id ? { id: mission.id, name: mission.name ?? "" } : null;
}

const settingJournalId = () => game.settings.get("spycraft2", "mission")?.missionId ?? null;

/** What `filePlan` and the `file` operation need from the world. */
function fileWorldNow(record, journalId) {
  const journal = game.journal?.get(journalId) ?? null,
    standing = standingOf(record);
  const names = namedUuids(record, journalId)
    .map(uuid => {
      const document = fromUuidSync(uuid, { strict: false });
      if (!document?.name) return null;
      const text =
        document.type === "agent" && document.system?.level
          ? loc`${characterName(document)}, level ${document.system.level}`
          : document.name;
      return { uuid, text };
    })
    .filter(Boolean);
  return {
    journalId,
    team: [
      ...standing.settled.map(agent => ({ ...agent, settled: true })),
      ...standing.owed.map(agent => ({ ...agent, settled: false })),
      ...standing.waived.map(agent => ({ ...agent, settled: false, waived: true }))
    ],
    names,
    shown: journal
      ? shownPages(plainJournal(journal), { players: playerIds() }).map(page => ({ id: page.id, name: page.name }))
      : [],
    maps: null,
    next: waiting
  };
}

/**
 * File mission… (the shell action `fileMission`). An open step's button closes the dialog, runs that step and
 * opens the dialog again, so its lines are always the mission as it now reads.
 */
export async function fileMissionDialog(app = null) {
  for (;;) {
    const record = getMission(),
      journalId = settingJournalId(),
      world = fileWorldNow(record, journalId),
      plan = filePlan(record, world);
    if (plan.refuse) return refuse(plan.refuse);
    let step = null;
    const input = await consoleDialog("input", {
      window: { title: loc`File mission: ${plan.name}` },
      content: fileDialogContent(plan),
      ok: { label: plan.ok },
      rejectClose: false,
      render: (event, dialog) => {
        const root = dialog?.element ?? event?.target;
        for (const button of root?.querySelectorAll?.("[data-file-step]") ?? [])
          button.addEventListener("click", () => {
            step = button.dataset.fileStep;
            dialog.close();
          });
      }
    });
    if (step) {
      await consoleAction(step)?.call(app, null, null, app);
      continue;
    }
    if (!input) return null;
    const choices = { moveMaps: input.moveMaps !== false, hidePages: input.hidePages === true },
      result = await missionOp("file", {
        ...world,
        choices,
        digest: filePlan(record, world, choices).digest
      });
    if (!result.ok) return refuse(result.message ?? loc`The mission could not be filed.`);
    const next = waiting;
    waiting = null;
    // "File and start Paper Moon": the Start dialog opens on the mission that was waiting (6.5).
    if (next)
      await consoleAction("startMission")?.call(app, null, { dataset: { missionId: next.id, key: next.id } }, app);
    return result;
  }
}
