/**
 * Lightweight eager registration for the `mission` JournalEntryPage type.
 * Registers the data model, document class, sheet class, and cheap repair guard hooks at `init` without
 * pulling the full view/context/embed/redraw/glossary modules into the initial startup bundle. The full
 * summary-page runtime loads lazily via `lazy-ui.mjs` only when a summary page/embed is opened or repaired.
 */
import { loc, locKey } from "../../../../i18n.mjs";
import { isLeadGM } from "../../../../writers.mjs";
import { ensureTemplates } from "../../../../templates/registry.mjs";
import { loadLazyUI } from "../../gm-loader.mjs";
import { missionRecordOf } from "../access.mjs";
import { MISSION_PAGE_ID, MISSION_PAGE_TYPE, SUMMARY_TEMPLATES, missionTitle } from "./constants.mjs";
import { inWorldJournal, missionPageDataModel, missionPageDocumentClass } from "./model.mjs";
import { missionPageRepairs, repairsEmpty } from "./repairs.mjs";

let redrawInstalled = false;
async function loadSummaryRuntime() {
  const mod = await loadLazyUI();
  const runtime = mod.summaryPage;
  if (!redrawInstalled && typeof runtime?.registerSummaryRedraw === "function") {
    redrawInstalled = true;
    runtime.registerSummaryRedraw();
  }
  return runtime;
}

function plainSummaryJournal(journal, restore = null) {
  return {
    restore,
    world: inWorldJournal(journal),
    inCompendium: Boolean(journal?.inCompendium || journal?.pack),
    record: missionRecordOf(journal),
    pages: [...(journal?.pages ?? [])].map(page => ({
      _id: page.id,
      type: page.type,
      name: page.name,
      sort: page.sort,
      ownership: { ...page.ownership }
    }))
  };
}

function registerLazySummaryPageHooks() {
  const report = error => console.error("spycraft2 | Mission summary: repair failed", error);
  const ours = options => options?.spycraft2?.ensure === true;
  const needsRepair = journal => !repairsEmpty(missionPageRepairs(plainSummaryJournal(journal)));
  const hasSummary = journal => journal?.pages?.get?.(MISSION_PAGE_ID)?.type === MISSION_PAGE_TYPE;
  const repair = (journal, restore = null) => {
    if (!isLeadGM()) return;
    const options = restore ? { ownership: "ifRepaired", restore } : { ownership: "ifRepaired" };
    loadSummaryRuntime()
      .then(rt => rt.ensureMissionPage(journal, options))
      .catch(report);
  };
  const hooks = {
    createJournalEntry(journal, options) {
      if (ours(options) || !inWorldJournal(journal)) return;
      if (needsRepair(journal)) repair(journal);
    },
    updateJournalEntry(journal, changes, options) {
      if (ours(options) || !inWorldJournal(journal)) return;
      const touched = "pages" in (changes ?? {}) || Boolean(changes?.flags);
      if (touched && needsRepair(journal)) repair(journal);
    },
    createJournalEntryPage(page, options) {
      if (ours(options) || page?.type !== MISSION_PAGE_TYPE) return;
      if (inWorldJournal(page.parent)) repair(page.parent);
    },
    updateJournalEntryPage(page, changes, options) {
      if (ours(options) || !inWorldJournal(page?.parent)) return;
      const touched = ["name", "sort", "type"].some(key => key in (changes ?? {}));
      if (touched && needsRepair(page.parent)) repair(page.parent);
    },
    deleteJournalEntryPage(page, options, userId) {
      if (ours(options) || page?.type !== MISSION_PAGE_TYPE) return;
      const journal = page.parent;
      const record = inWorldJournal(journal) ? missionRecordOf(journal) : null;
      if (!record || !needsRepair(journal)) return;
      if (userId === (globalThis.game?.user?.id ?? null) && (page.id === MISSION_PAGE_ID || !hasSummary(journal))) {
        globalThis.ui?.notifications?.info(
          loc`The Mission summary only shows ${missionTitle(record, journal)}'s record, so it was put back; to remove the mission, use Delete… on its Campaign row.`
        );
      }
      repair(journal, page.id === MISSION_PAGE_ID ? { name: page.name, sort: page.sort } : null);
    }
  };
  for (const [name, handler] of Object.entries(hooks)) globalThis.Hooks.on(name, handler);
}

function createLazyMissionSummarySheetClass(
  Base = globalThis.foundry.applications.sheets.journal.JournalEntryPageHandlebarsSheet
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

    get isEditable() {
      return this.isView ? false : super.isEditable;
    }

    async _preRender(context, options) {
      const [rt] = await Promise.all([loadSummaryRuntime(), ensureTemplates(Object.values(SUMMARY_TEMPLATES))]);
      this._sc2SummaryRuntime = rt;
      await super._preRender(context, options);
    }

    async _prepareContentContext(context, options) {
      await super._prepareContentContext(context, options);
      const rt = this._sc2SummaryRuntime ?? (await loadSummaryRuntime());
      this._sc2SummaryRuntime = rt;
      Object.assign(context, rt.summaryContext(this.document));
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const rt = this._sc2SummaryRuntime ?? (await loadSummaryRuntime());
      rt.bindConsoleButton(this.element);
      if (this.isView) rt.followView(this);
    }
  }
  if (MissionSummarySheet.name !== "MissionSummarySheet")
    Object.defineProperty(MissionSummarySheet, "name", { value: "MissionSummarySheet", configurable: true });
  return MissionSummarySheet;
}

export function registerMissionSummaryPage() {
  const { CONFIG, foundry } = globalThis;
  CONFIG.JournalEntryPage.dataModels[MISSION_PAGE_TYPE] = missionPageDataModel(foundry.abstract.TypeDataModel, {
    toEmbed: async (page, config, options) => {
      const rt = await loadSummaryRuntime();
      return rt.summaryEmbed(page, config, options);
    },
    onEmbed: (page, element, options) => {
      loadSummaryRuntime()
        .then(rt => rt.followEmbed(page, element, options))
        .catch(error => console.error("spycraft2 | Mission summary embed follow failed", error));
    }
  });
  CONFIG.JournalEntryPage.typeIcons[MISSION_PAGE_TYPE] = "fa-solid fa-clipboard-list";
  CONFIG.JournalEntryPage.documentClass = missionPageDocumentClass(CONFIG.JournalEntryPage.documentClass);
  foundry.applications.apps.DocumentSheetConfig.registerSheet(
    CONFIG.JournalEntryPage.documentClass,
    "spycraft2",
    createLazyMissionSummarySheetClass(),
    { types: [MISSION_PAGE_TYPE], makeDefault: true, label: locKey`Mission summary` }
  );
  registerLazySummaryPageHooks();
}
