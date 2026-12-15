/**
 * The `mission` JournalEntryPage type (design 4.9): its data model, which stores nothing, and the document class
 * mixin that keeps the type out of "Add page" and labels a link to it.
 *
 * Both are built from Foundry's base classes when `init` runs, so this file loads in Node.
 */
import { loc } from "../../../../i18n.mjs";
import { isWorldMissionJournal, missionRecordOf } from "../access.mjs";
import { MISSION_PAGE_ID, MISSION_PAGE_TYPE } from "./constants.mjs";
import { missionTitle } from "./view.mjs";

/** True for a journal of this world: every rule of the summary applies there and nowhere else. */
export const inWorldJournal = journal =>
  !!journal && !journal.inCompendium && !journal.pack && globalThis.game?.journal?.get?.(journal.id) === journal;

/**
 * Whether a `mission` page may be created on its own (a page arriving inside a new journal runs no page hook; the
 * lead's repair deals with those). Pure over what `_preCreate` knows.
 * @param {object} facts
 * @param {boolean} facts.world     the parent is a world journal
 * @param {boolean} facts.mission   the parent holds a mission record
 * @param {boolean} facts.hasOne    the parent already has a `mission` page
 * @param {string} facts.id         the id the new page asks for
 * @param {boolean} facts.ensure    the system's own repair write (options.spycraft2.ensure)
 * @param {string} facts.name       the mission's name
 * @returns {{ allow: boolean, notice?: string }}
 */
export function summaryCreateRuling({ world, mission, hasOne, id, ensure, name }) {
  // Outside the world (a compendium journal) nothing is refused and nothing repaired.
  if (!world) return { allow: true };
  if (mission && hasOne)
    return {
      allow: false,
      notice: loc`${name} already has its Mission summary; to copy the mission, use Duplicate on its Campaign row.`
    };
  // One per mission journal, under the fixed id, made by the system: `ensure` lifts only the last.
  if (mission && ensure && id === MISSION_PAGE_ID) return { allow: true };
  return {
    allow: false,
    notice: loc`A Mission summary stays in its mission's journal; to show a mission here, drag its summary into a page's text.`
  };
}

/** The type's data model: an empty schema. The page is a window onto its journal's record and keeps nothing. */
export function missionPageDataModel(Base = globalThis.foundry.abstract.TypeDataModel, hooks = {}) {
  return class MissionPageData extends Base {
    static defineSchema() {
      return {};
    }

    /** Refuse a second summary, and one in a journal that is no mission; say why on the creating client. */
    async _preCreate(data, options, user) {
      if ((await super._preCreate(data, options, user)) === false) return false;
      const journal = this.parent?.parent ?? null,
        record = journal ? missionRecordOf(journal) : null,
        ruling = summaryCreateRuling({
          world: inWorldJournal(journal),
          mission: journal ? isWorldMissionJournal(journal) : false,
          hasOne: [...(journal?.pages ?? [])].some(page => page.type === MISSION_PAGE_TYPE),
          id: data?._id ?? this.parent?.id ?? null,
          ensure: options?.spycraft2?.ensure === true,
          name: record ? missionTitle(record, journal) : ""
        });
      if (ruling.allow) return undefined;
      if (ruling.notice) globalThis.ui?.notifications?.info(ruling.notice);
      return false;
    }

    /** The embed card (design 6.12). Core checks no permission for an embed, so the card does. */
    async toEmbed(config, options) {
      return hooks.toEmbed ? hooks.toEmbed(this.parent, config, options) : null;
    }

    /** Called when an embed card is attached: it joins the redraw list until its signal aborts. */
    onEmbed(element, options) {
      hooks.onEmbed?.(this.parent, element, options);
    }
  };
}

/**
 * The JournalEntryPage class with the two things only a document class can do:
 *   - "Add page" never offers the type, whatever list a caller passes;
 *   - a link dragged into text is labelled with the mission ("Paper Moon (PM)"), not "Mission summary".
 */
export function missionPageDocumentClass(Base) {
  return class extends Base {
    static async createDialog(data = {}, createOptions = {}, options = {}, ...rest) {
      // With no list given core offers every type of the document; ours is taken out of either.
      const offered = options?.types ?? allPageTypes();
      const types = [...new Set(offered)].filter(type => type !== MISSION_PAGE_TYPE);
      return super.createDialog(data, createOptions, { ...options, types }, ...rest);
    }

    _createDocumentLink(eventData, options = {}) {
      if (this.type !== MISSION_PAGE_TYPE || options?.label) return super._createDocumentLink(eventData, options);
      const journal = this.parent,
        record = journal ? missionRecordOf(journal) : null;
      if (!record) return super._createDocumentLink(eventData, options);
      return super._createDocumentLink(eventData, { ...options, label: missionTitle(record, journal) });
    }
  };
}

/** Every page type a world has, as core's own dialog lists them. */
function allPageTypes() {
  const types = globalThis.game?.documentTypes?.JournalEntryPage ?? [];
  return types.filter(type => type !== (globalThis.CONST?.BASE_DOCUMENT_TYPE ?? "base"));
}
