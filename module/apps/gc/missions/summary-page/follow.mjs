/**
 * Puts open Mission summaries on the redraw list (redraw.mjs) and hands its triggers to Foundry: the thin layer
 * between the registry and the sheet, the embed card and the hooks.
 */
import { isWorldMissionJournal, missionRecordOf } from "../access.mjs";
import { clockDate } from "../dates.mjs";
import { missionsNextEnabled } from "../gate.mjs";
import { embedContext } from "./embed.mjs";
import { MISSION_PAGE_TYPE } from "./constants.mjs";
import {
  createRedrawRegistry,
  currentPage,
  redrawHooks,
  selectionInside,
  showsSummary,
  writeSummary
} from "./redraw.mjs";
import { summaryContext, SUMMARY_TEMPLATES } from "./sheet.mjs";

const renderTemplate = (path, context) => globalThis.foundry.applications.handlebars.renderTemplate(path, context);

/** The page a view draws from now: looked up again for a world journal, `null` once that journal or page is gone. */
const pageOf = view => currentPage(view, globalThis.game?.journal, MISSION_PAGE_TYPE);
/** What every view notes of its source when it is first followed. */
const sourceOf = page => ({
  page,
  journalId: page.parent?.id ?? null,
  pageId: page.id ?? null,
  world: !page.pack && !page.parent?.pack && page.parent?.inCompendium !== true
});

let registry = null;
/** The one list of open views, made on first use. */
export function summaryRedraws() {
  registry ??= createRedrawRegistry({
    // A source that is gone draws as the one line for a page with no mission.
    render: view =>
      view.kind === "embed"
        ? renderTemplate(SUMMARY_TEMPLATES.embed, embedContext(pageOf(view)))
        : renderTemplate(SUMMARY_TEMPLATES.body, summaryContext(pageOf(view))),
    apply: (view, html) => writeSummary(view.element, html, { unwrap: view.kind === "embed" }),
    connected: view => view.element?.isConnected === true,
    selecting: view => selectionInside(view.element),
    // A popped-out window has a document of its own, and its selection changes there.
    scope: view => view.element?.ownerDocument ?? globalThis.document,
    onSelectionChange: (fn, view) =>
      (view?.element?.ownerDocument ?? globalThis.document).addEventListener("selectionchange", fn, { once: true })
  });
  return registry;
}

/** The element that holds a summary: `element` itself, or the first one inside it. */
const holderIn = element =>
  element?.matches?.("[data-mission-summary]") ? element : (element?.querySelector?.("[data-mission-summary]") ?? null);

/** One entry per element: following an element again takes its earlier entry off the list. */
const followed = new WeakMap();
function follow(view) {
  followed.get(view.element)?.();
  const remove = summaryRedraws().add(view);
  followed.set(view.element, remove);
  return remove;
}

const teamOf = page => {
  const team = missionRecordOf(page?.parent)?.team;
  return Array.isArray(team) ? [...team] : [];
};

/**
 * Note what a view shows now, so that a redraw with nothing new touches nothing. The world may have changed between
 * the draw and this call: only HTML the element really shows is noted, and anything else is redrawn.
 */
function noteShown(view, template, context, unwrap) {
  renderTemplate(template, context)
    .then(html => {
      if (view.html !== null) return;
      if (showsSummary(view.element, html, { unwrap })) view.html = html;
      else summaryRedraws().request(other => other === view);
    })
    // A draw that fails, or an element that cannot be compared: the next redraw writes it.
    .catch(() => {});
}

/** A page view was rendered: follow the element that holds its body. A redraw by Foundry makes a new element. */
export function followView(sheet) {
  const element = holderIn(sheet.element);
  if (!element || !missionsNextEnabled()) return;
  const page = sheet.document,
    view = {
      kind: "view",
      ...sourceOf(page),
      element,
      // Read at each use: the team can change while the page is open.
      get team() {
        // A copy in a compendium names another world's agents: no actor of this one stands for them.
        return view.world ? teamOf(pageOf(view)) : [];
      },
      html: null
    };
  follow(view);
  noteShown(view, SUMMARY_TEMPLATES.body, summaryContext(page), false);
}

/** An embed card was attached: follow it until its signal aborts. A card never follows an actor. */
export function followEmbed(page, element, { signal } = {}) {
  const card = holderIn(element);
  // A card already taken away is not followed: its signal would never say so again.
  if (!card || signal?.aborted || !missionsNextEnabled()) return;
  const view = { kind: "embed", ...sourceOf(page), element: card, team: [], html: null };
  const remove = follow(view);
  signal?.addEventListener?.("abort", remove, { once: true });
  noteShown(view, SUMMARY_TEMPLATES.embed, embedContext(page), true);
}

/** Hand the redraw triggers to Foundry. Called once in `init`; each returns at once while the switch is off. */
export function registerSummaryRedraw() {
  const handlers = redrawHooks({
    registry: { request: matches => summaryRedraws().request(matches) },
    enabled: missionsNextEnabled,
    isMission: isWorldMissionJournal,
    clockMonth: () => {
      const date = clockDate();
      return date ? `${date.year}-${date.month ?? ""}` : null;
    },
    // A journal just deleted is no longer in the world; its own flag still says what it was.
    wasMission: entry => !entry?.pack && entry?.inCompendium !== true && missionRecordOf(entry) !== null
  });
  for (const [name, handler] of Object.entries(handlers)) globalThis.Hooks.on(name, handler);
}
