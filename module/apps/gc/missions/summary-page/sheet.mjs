/**
 * The Mission summary's sheet (design 6.12): one class, drawn in the journal's page column (view mode) and as the
 * contents list's Edit window (edit mode). It is a view-only document: no input, one button, which opens the GC
 * Console on this mission. The record is drawn only for a GC, tested here, since core's Show Players forces a page
 * open whatever its ownership.
 *
 * Built from Foundry's base class when `init` runs, so this file loads in Node.
 */
import { loc } from "../../../../i18n.mjs";
import { termMeans } from "../../../glossary.mjs";
import { summaryFacts, withAnchors } from "./context.mjs";
import { missionSummaryView } from "./view.mjs";

/** Written out in full: tools/test-templates.mjs checks each partial is preloaded by its full path. */
export const SUMMARY_TEMPLATES = Object.freeze({
  page: "systems/spycraft2/templates/apps/gc/missions/summary-page.hbs",
  body: "systems/spycraft2/templates/apps/gc/missions/summary-body.hbs",
  line: "systems/spycraft2/templates/apps/gc/missions/summary-line.hbs",
  edit: "systems/spycraft2/templates/apps/gc/missions/summary-edit.hbs",
  embed: "systems/spycraft2/templates/apps/gc/missions/summary-embed.hbs"
});

/** Glossary sentences for the parts that carry a "?" (style guide 4.7). */
function withMeanings(value) {
  if (Array.isArray(value)) return value.map(withMeanings);
  if (!value || typeof value !== "object") return value;
  const out = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withMeanings(entry)]));
  if (typeof value.help === "string") out.means = termMeans(value.help);
  return out;
}

/** The template context for one summary page: what `summary-body.hbs` draws. */
export function summaryContext(page) {
  const { record, world } = summaryFacts(page);
  return {
    journalId: page?.parent?.id ?? "",
    summary: withMeanings(withAnchors(missionSummaryView(record, world))),
    labels: {
      outcome: loc`Outcome`,
      pages: loc`Pages`,
      editNote: loc`The plan is changed in the GC Console.`
    }
  };
}

/**
 * Open the GC Console on a mission and view, as Alt+G does. The new console registers its own opener; until it
 * has, today's console opens.
 */
export function openMissionConsole({ missionId, view }) {
  const gc = globalThis.game?.spycraft2?.gc;
  if (typeof gc?.missions?.openConsole === "function") return gc.missions.openConsole({ missionId, view });
  return gc?.open?.();
}

/** One click listener per root, so the button still works after the body is redrawn in place. */
export function bindConsoleButton(root) {
  if (!root || root.dataset.missionConsoleBound) return;
  root.dataset.missionConsoleBound = "true";
  root.addEventListener("click", event => {
    const button = event.target?.closest?.("button[data-mission-console]");
    if (!button || !root.contains(button)) return;
    event.preventDefault();
    const missionId = button.closest("[data-mission-summary]")?.dataset.missionSummary || root.dataset.missionSummary;
    openMissionConsole({ missionId, view: button.dataset.missionConsole });
  });
}

export function missionSummarySheetClass(
  Base = globalThis.foundry.applications.sheets.journal.JournalEntryPageHandlebarsSheet,
  hooks = {}
) {
  return class MissionSummarySheet extends Base {
    static DEFAULT_OPTIONS = {
      classes: ["spycraft2", "mission-summary"],
      includeTOC: false,
      window: { icon: "fa-solid fa-clipboard-list" }
    };

    static VIEW_PARTS = {
      content: {
        template: SUMMARY_TEMPLATES.page,
        templates: [SUMMARY_TEMPLATES.body, SUMMARY_TEMPLATES.line],
        root: true
      }
    };

    static EDIT_PARTS = {
      header: super.EDIT_PARTS.header,
      content: { template: SUMMARY_TEMPLATES.edit },
      footer: super.EDIT_PARTS.footer
    };

    /** No pencil over the page: it has nothing to edit. The contents list's Edit still opens the edit window. */
    get isEditable() {
      return this.isView ? false : super.isEditable;
    }

    async _prepareContentContext(context, options) {
      await super._prepareContentContext(context, options);
      Object.assign(context, summaryContext(this.document));
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      // Outside any form and bound here, so it is live in a view that is not editable.
      bindConsoleButton(this.element);
      if (this.isView) hooks.onViewRender?.(this);
    }
  };
}
