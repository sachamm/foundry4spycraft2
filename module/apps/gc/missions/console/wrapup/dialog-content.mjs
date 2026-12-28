/**
 * What the End mission and File mission dialogs show, and how End's form reads back (GC Console plan v17, 6.9,
 * 6.10). Pure: no Foundry and no write path, so the tests and the layout tests load it alone.
 */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";
import { dramaticXPLine } from "../../plans/end.mjs";
import { valueButtonHtml, wireValueButtons } from "../value-button.mjs";
import { BASE_XP_MAX } from "./base-xp.mjs";

const list = items => `<ul>${items.map(item => `<li>${esc(item)}</li>`).join("")}</ul>`;
const tick = (name, label, { on = false, locked = false, first = false, attrs = "" } = {}) =>
  `<label><input type="checkbox" name="${name}"${on ? " checked" : ""}${locked ? " disabled" : ""}${first ? " data-sc2-first" : ""}${attrs}> <span>${label}</span></label>`;

/* ------------------------------------------------------------------------------------------------ End mission */

const numberField = (name, label, { value = "", placeholder = "", note = "", min = 0, max = 1000000 } = {}) =>
  `<label class="gc-wrapup-field"><span>${esc(label)}</span><input type="number" name="${name}" min="${min}" max="${max}" step="1"${
    value === "" || value === null ? "" : ` value="${esc(String(value))}"`
  }${placeholder ? ` placeholder="${esc(placeholder)}"` : ""}></label>${note ? `<p class="gc-note gc-wrapup-sub">${esc(note)}</p>` : ""}`;

/**
 * The End mission dialog's body. `critical`: the exposure line for critical objectives not completed, or "".
 * `reportPosted`: whether the XP report is already in the chat (the "Post the XP report" tick then starts off).
 * `fileNow`: this client's remembered "File it now" tick; ticked, the one confirm also files with File's defaults.
 * The quick path (Sacha, 2026-12-16): "What happened", a narrated mission's story-scene count and the GC's own base
 * XP sit in this one dialog, so a mission played without story scenes ends, with its XP, in one press.
 */
export function endDialogContent(plan, { critical = "", reportPosted = false, fileNow = false } = {}) {
  const today = [
    loc`The mission stops being active: NPCs that follow the mission's Threat Level go back to their own.`,
    loc`Its details are kept, so the XP report, each agent's XP and the standing payout still work.`,
    loc`Resume mission reopens it with nothing changed.`
  ];
  const parts = [`<ol>${today.map(line => `<li>${esc(line)}</li>`).join("")}</ol>`];
  const done = plan.done ?? [];
  if (done.length)
    parts.push(
      `<fieldset class="gc-wrapup-group"><legend>${esc(loc`What happened`)}</legend>${done
        .map((row, index) =>
          tick(`done-${index}`, esc(row.list === "objectives" ? loc`${row.name}: done` : loc`${row.name}: faced`), {
            on: row.done,
            first: index === 0
          })
        )
        .join("")}</fieldset>`
    );
  if (plan.narrated)
    parts.push(numberField("scenesPlayed", loc`Story scenes played`, { value: plan.scenesPlayed ?? 0, max: 1000 }));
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
          : `${tick("counted", esc(closing.countLabel), { on: plan.counted, first: !done.length })}<ul class="gc-wrapup-list" data-counted-list${plan.counted ? "" : " hidden"}>${rows}</ul>`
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
  // Base XP as the shared value button (plan v18, 19.1; value-button.mjs): click, type, Enter; Clear goes back to the
  // rules' figure. Its hidden field carries the GC's figure ("" while the rules' stands) with the dialog's answers.
  parts.push(
    `<p class="gc-wrapup-value-row"><span>${esc(loc`Base XP:`)}</span> ${valueButtonHtml({
      name: "baseXP",
      value: plan.baseXP,
      rule: plan.rulesXP ?? plan.baseXP,
      set: plan.baseXPSet === true,
      label: loc`Base XP`,
      field: true
    })}</p>`,
    tick("postReport", esc(loc`Post the XP report`), { on: !reportPosted }),
    tick("fileNow", esc(loc`File it now`), { on: fileNow })
  );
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
    counted: "counted" in input ? input.counted !== false : plan.counted !== false,
    rows,
    dramatic: Object.fromEntries(
      plan.dramatic.map((row, index) => [row.id, input[`dram-${index}`] === "bypassed" ? "bypassed" : "none"])
    ),
    ignored: Object.fromEntries(plan.missionWide.map((row, index) => [row.id, input[`ign-${index}`] === true])),
    // Every Done answer shown is sent, changed or not: what the GC sees ticked is what End saves, also when a
    // closing-row choice above would have set it otherwise.
    done: Object.fromEntries(
      (plan.done ?? [])
        .map((row, index) => [row.id, `done-${index}`])
        .filter(([, name]) => name in input)
        .map(([id, name]) => [id, input[name] === true])
    ),
    ...(plan.narrated && blankless(input.scenesPlayed) !== null ? { scenesPlayed: blankless(input.scenesPlayed) } : {}),
    // The figure's hidden field: the GC's own, or "" for the rules' figure, which clears one the record held.
    ...(blankless(input.baseXP) !== null
      ? { baseXP: blankless(input.baseXP) }
      : plan.baseXPSet === true && input.baseXP !== undefined
        ? { baseXP: null }
        : {})
  };
}
/** A form's number, or null for a blank field ("" or null, as Foundry's form data gives them). */
const blankless = value =>
  value === null || value === undefined || (typeof value === "string" && value.trim() === "") ? null : Number(value);

/** Local ticks (6.7): an unticked row reads "(not here)", and unticking "Count it" hides the list. */
export function wireEndDialog(root) {
  // No callbacks: the figure goes in its hidden field, and the deliberate dialog waits for it before End reads it.
  // The ceiling is End's own (`wholeOrNull`): a larger figure is never kept, so End never closes on one it refuses.
  wireValueButtons(root, { max: BASE_XP_MAX });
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
/* ----------------------------------------------------------------------------------------------- File mission */

/** The File mission dialog's body. */
export function fileDialogContent(plan, requests = 0) {
  const parts = [`<p>${esc(plan.intro)}</p>`];
  if (requests)
    parts.push(
      `<p class="gc-tag-warn">${esc(loc`Waiting requests: ${requests}. Filing leaves them unanswered. Cancel to review them in Wrap-up.`)}</p>`
    );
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
