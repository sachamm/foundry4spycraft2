/**
 * Puts open Mission summaries on the redraw list (redraw.mjs) and hands its triggers to Foundry: the thin layer
 * between the registry and the sheet, the embed card and the hooks.
 */
import { isWorldMissionJournal, missionRecordOf } from "../access.mjs";
import { missionsNextEnabled } from "../gate.mjs";
import { embedContext } from "./embed.mjs";
import { createRedrawRegistry, redrawHooks, selectionInside, writeSummary } from "./redraw.mjs";
import { summaryContext, SUMMARY_TEMPLATES } from "./sheet.mjs";

const renderTemplate = (path, context) => globalThis.foundry.applications.handlebars.renderTemplate(path, context);

let registry = null;
/** The one list of open views, made on first use. */
export function summaryRedraws() {
  registry ??= createRedrawRegistry({
    render: view =>
      view.kind === "embed"
        ? renderTemplate(SUMMARY_TEMPLATES.embed, embedContext(view.page))
        : renderTemplate(SUMMARY_TEMPLATES.body, summaryContext(view.page)),
    apply: (view, html) => writeSummary(view.element, html, { unwrap: view.kind === "embed" }),
    connected: view => view.element?.isConnected === true,
    selecting: view => selectionInside(view.element),
    onSelectionChange: fn => globalThis.document.addEventListener("selectionchange", fn, { once: true })
  });
  return registry;
}

const teamOf = page => [...(missionRecordOf(page?.parent)?.team ?? [])];

/** A page view was rendered: follow the element that holds its body. A redraw by Foundry makes a new element. */
export function followView(sheet) {
  const element = sheet.element?.querySelector?.("[data-mission-summary]");
  if (!element || !missionsNextEnabled()) return;
  const page = sheet.document,
    view = {
      kind: "view",
      page,
      element,
      journalId: page.parent?.id ?? null,
      // Read at each use: the team can change while the page is open.
      get team() {
        return teamOf(page);
      },
      html: null
    };
  summaryRedraws().add(view);
  // What it shows now, so that a redraw with nothing new touches nothing.
  renderTemplate(SUMMARY_TEMPLATES.body, summaryContext(page)).then(
    html => (view.html ??= html),
    () => {}
  );
}

/** An embed card was attached: follow it until its signal aborts. A card never follows an actor. */
export function followEmbed(page, element, { signal } = {}) {
  const card = element?.querySelector?.("[data-mission-summary]");
  if (!card || !missionsNextEnabled()) return;
  const view = { kind: "embed", page, element: card, journalId: page.parent?.id ?? null, team: [], html: null };
  const remove = summaryRedraws().add(view);
  signal?.addEventListener?.("abort", remove, { once: true });
  renderTemplate(SUMMARY_TEMPLATES.embed, embedContext(page)).then(
    html => (view.html ??= html),
    () => {}
  );
}

/** Hand the redraw triggers to Foundry. Called once in `init`; each returns at once while the switch is off. */
export function registerSummaryRedraw() {
  const handlers = redrawHooks({
    registry: { request: matches => summaryRedraws().request(matches) },
    enabled: missionsNextEnabled,
    isMission: isWorldMissionJournal,
    // A journal just deleted is no longer in the world; its own flag still says what it was.
    wasMission: entry => missionRecordOf(entry) !== null
  });
  for (const [name, handler] of Object.entries(handlers)) globalThis.Hooks.on(name, handler);
}
