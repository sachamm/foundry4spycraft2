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
import { bindConsoleButton, openMissionConsole } from "./console-button.mjs";
import { ensureTemplates } from "../../../../templates/registry.mjs";

export { bindConsoleButton, openMissionConsole };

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

export function missionSummarySheetClass(
  Base = globalThis.foundry.applications.sheets.journal.JournalEntryPageHandlebarsSheet,
  hooks = {}
) {
  class MissionSummarySheet extends Base {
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

    async _preRender(context, options) {
      await ensureTemplates(Object.values(SUMMARY_TEMPLATES));
      await super._preRender(context, options);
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
  }
  if (MissionSummarySheet.name !== "MissionSummarySheet")
    Object.defineProperty(MissionSummarySheet, "name", { value: "MissionSummarySheet", configurable: true });
  return MissionSummarySheet;
}
