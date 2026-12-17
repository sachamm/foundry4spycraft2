/**
 * The Start dialog's content, from a plan (GC Console plan v17, 6.5 and 5.1's Start exception). Pure.
 *
 * `startDialogModel(plan, { confirmKey })` returns what the template draws, in the dialog's order: the identity
 * region, the Check lines (warnings first), owed settlements, the season, clock, prices, map and dramatic rows,
 * readiness, the "Start will" lines and the footer. A "hold" plan (another mission in play) gives only its line.
 * `startChoices(values)` turns the form's values back into the operation's `choices`.
 *
 * Field names: `season`, `setClock`, `behind` (radio: "redate" | "back"), `map`, `dramatic`, `briefing`,
 * `fromClock.<agentId>`; each "Start will" effect `do.liquidation.<agentId>`, `do.healing.<agentId>`,
 * `do.sessionDice`, `do.gcDice` (ticked: Start does it); `gcDice`, the GC's own figure for the pool ("" for the rule's).
 */
import { loc } from "../../../../../i18n.mjs";
import { startChecks, typedDice } from "../../plans/start.mjs";
import { valueButtonHtml } from "../value-button.mjs";

export function startDialogModel(plan, { confirmKey = "Ctrl+Enter" } = {}) {
  if (plan?.status !== "ready")
    return {
      status: plan?.status ?? "refused",
      message: plan?.message ?? "",
      inPlayId: plan?.inPlay?.id ?? null,
      help: wrongStartHelp()
    };
  const checks = startChecks(plan),
    clock = plan.clockRow;
  return {
    status: "ready",
    title: plan.title,
    identity: plan.identity,
    warnings: checks.filter(check => check.weight === "warning"),
    notes: checks.filter(check => check.weight === "note"),
    owed: plan.owed,
    // Focus starts on the first owed Settle…, else on the identity region; never on the Start button (5.1).
    firstFocus: plan.owed.missions.length ? "owed" : "identity",
    seasonRow: plan.seasonRow ? { name: "season", text: plan.seasonRow.text, ticked: plan.seasonRow.ticked } : null,
    clockTick:
      clock?.kind === "set" || clock?.kind === "forward"
        ? { name: "setClock", text: clock.text, ticked: clock.ticked }
        : null,
    clockOptions:
      clock?.kind === "behind"
        ? clock.options.map(option => ({
            name: "behind",
            value: option.value,
            text: option.text,
            chosen: option.chosen
          }))
        : null,
    clockHint: clock?.kind === "behind" ? (clock.hint ?? "") : "",
    clockLine: clock && ["flashback", "noDate", "fromClock"].includes(clock.kind) ? clock.text : "",
    setDate: clock?.kind === "noDate",
    prices: plan.prices?.text ?? "",
    pricesHelp: [
      loc`Prices and gear follow the mission's year: its own year if it has one, else its season's Historical year.`,
      loc`A season set to each mission's date uses the mission's date.`
    ].join(" "),
    mapTick:
      plan.mapRow?.kind === "activate" ? { name: "map", text: plan.mapRow.text, ticked: plan.mapRow.ticked } : null,
    mapLine: plan.mapRow?.kind === "none" ? plan.mapRow.text : "",
    dramaticTick: plan.dramaticRow
      ? { name: "dramatic", text: plan.dramaticRow.text, ticked: plan.dramaticRow.ticked }
      : null,
    briefingTick: plan.briefingRow
      ? { name: "briefing", text: plan.briefingRow.text, ticked: plan.briefingRow.ticked }
      : null,
    readiness: plan.readiness,
    will: plan.will.map(line => ({
      id: line.id,
      text: line.text,
      tick: line.tick ? { name: `fromClock.${line.tick.key}`, label: line.tick.label, ticked: line.tick.ticked } : null,
      apply: line.apply ?? null,
      under: line.under ?? null,
      value: line.value ? { ...line.value, lead: line.lead, after: line.after } : null
    })),
    footer: {
      warning: loc`Start cannot be undone. ${confirmKey} starts ${plan.name}.`,
      help: [
        loc`Start as a whole cannot be undone. Check the mission, date, team and Caliber first.`,
        loc`Started too early? Nothing to do: keep preparing it in Prep.`,
        wrongStartHelp()
      ].join(" "),
      hint: loc`Press ${confirmKey}, or ${plan.confirm}, to start.`,
      confirm: plan.confirm
    }
  };
}

/** The two sentences about a wrong start (plan 4.2), for the `?` of the Start footer and of the hold dialog. */
export function wrongStartHelp() {
  return [
    loc`A wrong start still counts as a start: end that mission and file it like any other, then start the one you meant.`,
    loc`Start's Undo notes in chat take back its healing, liquidation count and starting dice.`,
    loc`The clock and season it moved are put right in the next Start dialog.`,
    loc`There, choose "Set the clock back" where it is offered, and tick the season row if it is unticked.`,
    loc`Or put them right by hand: Set the date… under Play's Game clock and Reference, and Switch… in Prep.`
  ].join(" ");
}

/** The operation's `choices` from the dialog's form values; a row that was not shown is left out. */
export function startChoices(values = {}) {
  const choices = {},
    fromClock = {};
  for (const key of ["season", "setClock", "map", "dramatic", "briefing"])
    if (key in values) choices[key] = values[key] === true;
  // An unticked effect is one Start leaves alone; the period has no tick and always begins.
  const skip = { liquidation: [], healing: [], sessionDice: false, gcDice: false };
  for (const [key, value] of Object.entries(values)) {
    if (value !== false) continue;
    const [lead, kind, ...rest] = key.split("."),
      id = rest.join(".");
    if (lead !== "do") continue;
    if ((kind === "liquidation" || kind === "healing") && id) skip[kind].push(id);
    else if (kind === "sessionDice" || kind === "gcDice") skip[kind] = true;
  }
  if (skip.liquidation.length || skip.healing.length || skip.sessionDice || skip.gcDice) choices.skip = skip;
  // A `skip` object stands only when no tick was sent at all: a tick given (even back on) always wins.
  const ticks = Object.keys(values).some(key => key.startsWith("do."));
  if (values.skip && typeof values.skip === "object" && !ticks) choices.skip = values.skip;
  const typed = typedDice(values.gcDice);
  if (typed !== null) choices.gcDice = typed;
  if (values.behind === "back" || values.behind === "redate") choices.behind = values.behind;
  for (const [key, value] of Object.entries(values))
    if (key.startsWith("fromClock.") && value === true) fromClock[key.slice("fromClock.".length)] = true;
  if (values.fromClock && typeof values.fromClock === "object")
    for (const [id, value] of Object.entries(values.fromClock)) if (value === true) fromClock[id] = true;
  if (Object.keys(fromClock).length) choices.fromClock = fromClock;
  return choices;
}

/**
 * The choices sent with the confirm: the dialog's, plus the Briefing as the GC last saw it. A Briefing ticked keeps
 * its page (`briefingPageId`), so a repair shows only that page; with no Briefing ticked (none, or unticked),
 * `briefing: false`, so a repair never shows a page that appeared after the confirm.
 */
export function confirmedChoices(values, plan) {
  const choices = startChoices(values);
  if (choices.briefing !== false && plan?.briefingPageId) choices.briefingPageId = plan.briefingPageId;
  else choices.briefing = false;
  return choices;
}

const esc = text =>
  String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const tick = ({ name, text, ticked }) =>
  `<label class="gc-start-tick"><input type="checkbox" name="${esc(name)}"${ticked ? " checked" : ""} /> <span>${esc(text)}</span></label>`;
/** The GC's figure for the pool: the shared value button (19.1), its hidden field read with the dialog's other fields. */
const valueButton = ({ name, shown, rule, set }) =>
  valueButtonHtml({ name, value: shown, rule, set, field: true, label: loc`GC dice` });
const lineBody = line =>
  line.value ? `${esc(line.value.lead)} ${valueButton(line.value)} ${esc(line.value.after)}` : esc(line.text);
const subTick = line =>
  line.tick ? `<div class="gc-start-sub">${tick({ ...line.tick, text: line.tick.label })}</div>` : "";
/** The "Start will" list: an effect the GC can leave out has its tick before it, with its other lines under it. */
const willList = lines =>
  lines
    .filter(line => !line.under || !lines.some(other => other.apply?.name === line.under))
    .map(line => {
      if (!line.apply) return `<li>${lineBody(line)}${subTick(line)}</li>`;
      const rest = lines.filter(other => other.under === line.apply.name),
        off = line.apply.ticked ? "" : " gc-start-off",
        name = esc(line.apply.name),
        checked = line.apply.ticked ? " checked" : "",
        body = `<span>${[line, ...rest].map(lineBody).join("<br>")}</span>`,
        // A line holding a value button is not a <label>: a click on the figure, its Clear or around them must never
        // toggle the tick. Its checkbox is named by the line's text instead.
        held = [line, ...rest].some(entry => entry.value)
          ? `<span class="gc-start-tick"><input type="checkbox" name="${name}"${checked} aria-label="${esc(line.text)}" /> ${body}</span>`
          : `<label class="gc-start-tick"><input type="checkbox" name="${name}"${checked} /> ${body}</label>`;
      return `<li class="gc-start-apply${off}">${held}${[line, ...rest].map(subTick).join("")}</li>`;
    })
    .join("");
const help = (text, label) =>
  `<button type="button" class="gc-start-help" data-tooltip="${esc(text)}" aria-label="${esc(label)}">?</button>`;

/**
 * The Start dialog's body as markup, from its model. Buttons inside carry `data-start`: "details" (with
 * `data-field`), "instead" (with `data-key`), "settle" and "waive" (with `data-key` and `data-agent`), "prep" and
 * "setDate". `labels` are the few words the body needs beyond the plan's own lines.
 */
export function startDialogHtml(model, { settle = false } = {}) {
  if (model.status !== "ready")
    return `<div class="gc-start"><p class="gc-start-hold">${esc(model.message)} ${help(model.help, loc`About a wrong start`)}</p></div>`;
  const first = key => (model.firstFocus === key ? " data-sc2-first" : "");
  const details = (field, name) =>
    `<button type="button" class="gc-start-link" data-start="details" data-field="${field}" aria-label="${esc(name)}">${esc(loc`Edit details…`)}</button>`;
  const check = entry =>
    `<p class="gc-start-check gc-start-${entry.weight}">${esc(entry.text)}${
      entry.action?.startInstead
        ? ` <button type="button" data-start="instead" data-key="${esc(entry.action.startInstead)}">${esc(entry.action.label)}</button>`
        : ""
    }</p>`;
  let firstOwed = first("owed");
  const owed = model.owed.missions
    .map(
      mission =>
        `<div class="gc-start-owed"><p>${esc(mission.text)}</p>${
          settle
            ? mission.agents
                .map(agent => {
                  const mark = firstOwed;
                  firstOwed = "";
                  const at = `data-key="${esc(mission.id)}" data-agent="${esc(agent.id)}"`,
                    settleName = esc(loc`Settle ${agent.name} late for ${mission.name}`),
                    waiveName = esc(loc`${agent.name} won't settle for ${mission.name}`);
                  return [
                    `<p class="controls"><span>${esc(agent.name)}</span>`,
                    `<button type="button" data-start="settle" ${at}${mark} aria-label="${settleName}">${esc(loc`Settle…`)}</button>`,
                    `<button type="button" data-start="waive" ${at} aria-label="${waiveName}">${esc(loc`Won't settle`)}</button></p>`
                  ].join(" ");
                })
                .join("")
            : ""
        }</div>`
    )
    .join("");
  // With no Settle… button to take it, the focus starts on the identity region.
  const region = model.firstFocus === "identity" || !settle ? " data-sc2-first" : "";
  const parts = [
    `<div class="gc-start-identity" tabindex="0" role="group" aria-label="${esc(model.identity.aria)}"${region}>
      <p>${esc(model.identity.first)} ${details("caliber", loc`Edit details: Caliber`)}</p>
      <p>${esc(model.identity.season)}</p>
      <p>${esc(model.identity.team)} ${details("team", loc`Edit details: team`)}</p></div>`,
    ...model.warnings.map(check),
    ...model.notes.map(check),
    owed,
    model.owed.more ? `<p class="gc-start-owed">${esc(model.owed.more)}</p>` : "",
    model.seasonRow ? tick(model.seasonRow) : "",
    model.clockTick ? tick(model.clockTick) : "",
    model.clockOptions
      ? `<div class="gc-start-radios" role="radiogroup" aria-label="${esc(loc`The mission's date and the clock`)}">${model.clockOptions
          .map(
            option =>
              `<label class="gc-start-tick"><input type="radio" name="${option.name}" value="${option.value}"${option.chosen ? " checked" : ""} /> <span>${esc(option.text)}</span></label>`
          )
          .join("")}${model.clockHint ? `<p class="gc-note">${esc(model.clockHint)}</p>` : ""}</div>`
      : "",
    model.clockLine
      ? `<p>${esc(model.clockLine)}${model.setDate ? ` <button type="button" data-start="setDate">${esc(loc`Set a date…`)}</button>` : ""}</p>`
      : "",
    model.prices ? `<p>${esc(model.prices)} ${help(model.pricesHelp, loc`About prices and gear`)}</p>` : "",
    model.mapTick ? tick(model.mapTick) : "",
    model.mapLine ? `<p>${esc(model.mapLine)}</p>` : "",
    model.dramaticTick ? tick(model.dramaticTick) : "",
    model.briefingTick ? tick(model.briefingTick) : "",
    model.readiness.count
      ? `<div class="gc-start-readiness"><p>${esc(model.readiness.title)}</p><ul>${model.readiness.lines
          .map(line => `<li>${esc(line)}</li>`)
          .join(
            ""
          )}</ul><p class="controls">${model.readiness.more ? `<span>${esc(model.readiness.more)}</span> ` : ""}<button type="button" data-start="prep">${esc(loc`Open in Prep`)}</button></p></div>`
      : "",
    `<div class="gc-start-will"><p>${esc(loc`Start will:`)}</p><ul>${willList(model.will)}</ul></div>`,
    `<p class="gc-start-footer">${esc(model.footer.warning)} ${help(model.footer.help, loc`About starting a mission`)}</p>`
  ];
  return `<div class="gc-start">${parts.filter(Boolean).join("\n")}</div>`;
}
