import { characterName } from "../rules/token-numbers.mjs";
import { campaignPickCaliber } from "../rules/campaign-gear.mjs";
import { currentReserves } from "../rules/gear-acquisition.mjs";
import { refuse } from "../error-notices.mjs";
import { isCareerZeroCreation } from "../rules/career-zero.mjs";
import { enrich } from "../sheets/enrich.mjs";
import { describe } from "../rules/prerequisites.mjs";
import { VEHICLE_RULES } from "../rules/tables.mjs";
import { loc } from "../i18n.mjs";
import { ruleName, sameEntry } from "../rules/rule-name.mjs";
import { announce } from "../announcements.mjs";
import { availableIn, historicalCaliber } from "../rules/gear-era.mjs";
import { campaignRules } from "../rules/campaign-rules.mjs";
import { campaignYear } from "../rules/period-money.mjs";
import { enhanceTooltips } from "./ui-tooltips.mjs";
import { weaponKind } from "../rules/item-order.mjs";
import { classRole } from "../rules/class-roles.mjs";
import { weaponRanges } from "../rules/weapon-ranges.mjs";
import { formatRange } from "../rules/outcome-labels.mjs";
import { armorSlot } from "../rules/gear.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Compendium packs searched for each item type; gear is spread over several. */
const PACKS = {
  gear: [
    "spycraft2.gear",
    "spycraft2.kits",
    "spycraft2.vehicle-upgrades",
    "spycraft2.equipment-upgrades",
    "spycraft2.contagions"
  ],
  vehicle: "spycraft2.vehicles",
  class: "spycraft2.classes",
  origin: "spycraft2.origins",
  feat: "spycraft2.feats",
  weapon: "spycraft2.weapons",
  armor: "spycraft2.armor"
};
const FIELDS = {
  gear: [
    "system.common",
    "system.kitType",
    "system.kitGrade",
    "system.kitSize",
    "system.kitNonPortable",
    "system.weight",
    "system.caliber",
    "system.description",
    "system.gearCategory",
    "system.powerRating",
    "system.streetValue",
    "system.standingOnly",
    "system.standingCost",
    "system.sourceTable",
    "system.year",
    "system.restricted"
  ],
  vehicle: [
    "system.vehicleClass",
    "system.caliber",
    "system.sizeLabel",
    "system.occupancy",
    "system.accelerationTurning",
    "system.mph",
    "system.defenseSave",
    "system.standingOnly",
    "system.standingCost",
    "system.year",
    "system.restricted"
  ],
  class: [
    "system.identifier",
    "system.expert",
    "system.requirements",
    "system.vitalityDie",
    "system.skillPoints",
    "system.description"
  ],
  origin: ["system.originType", "system.description"],
  feat: [
    "system.tree",
    "system.prerequisites",
    "system.prerequisitesNotChecked",
    "system.repeatable",
    "system.maxSelections",
    "system.description"
  ],
  weapon: [
    "system.proficiency",
    "system.weaponCategory",
    "system.caliber",
    "system.damage",
    "system.errorThreat",
    "system.range",
    "system.qualities",
    "system.year"
  ],
  armor: [
    "system.caliber",
    "system.damageReduction",
    "system.damageReductionSubdual",
    "system.defensePenalty",
    "system.armorCheck",
    "system.year"
  ]
};

/** Item types filtered by the game clock's year, Caliber and (where the tables mark it) restriction. */
const DATED = new Set(["gear", "weapon", "armor", "vehicle"]);
const RESTRICTABLE = new Set(["gear", "vehicle"]);

/** Item types an agent can only hold once; the browser won't add a second copy. */
const UNIQUE = new Set(["origin"]);

/** Item types that support being equipped or readied when added from the browser. */
const EQUIPPABLE = new Set(["weapon", "armor"]);

/** Client setting remembering the browser's "Equip / Ready on add" toggle. */
export const BROWSER_EQUIP_ON_ADD_SETTING = "browserEquipOnAdd";
let fallbackEquipOnAdd = false;

/** Register the browser's client-scoped preferences. */
export function registerBrowserSettings() {
  if (typeof globalThis.game?.settings?.register !== "function") return false;
  globalThis.game.settings.register("spycraft2", BROWSER_EQUIP_ON_ADD_SETTING, {
    scope: "client",
    config: false,
    type: Boolean,
    default: false
  });
  return true;
}

/** Read the client-remembered "Equip / Ready on add" preference. */
export function readEquipOnAdd() {
  try {
    const settings = globalThis.game?.settings;
    if (settings?.settings?.has?.(`spycraft2.${BROWSER_EQUIP_ON_ADD_SETTING}`)) {
      return Boolean(settings.get("spycraft2", BROWSER_EQUIP_ON_ADD_SETTING));
    }
    if (typeof settings?.get === "function") {
      const value = settings.get("spycraft2", BROWSER_EQUIP_ON_ADD_SETTING);
      if (typeof value === "boolean") return value;
    }
  } catch {
    /* Setting not registered in standalone/test harnesses; fall back to local value. */
  }
  return fallbackEquipOnAdd;
}

/** Persist the client-remembered "Equip / Ready on add" preference. */
export async function writeEquipOnAdd(value) {
  const next = Boolean(value);
  fallbackEquipOnAdd = next;
  try {
    const settings = globalThis.game?.settings;
    if (typeof settings?.set === "function") {
      await settings.set("spycraft2", BROWSER_EQUIP_ON_ADD_SETTING, next);
    }
  } catch {
    /* Ignore when running outside Foundry settings registration. */
  }
  return next;
}

/** Whether the current user may equip or ready items on this actor. */
export function canEquipForActor(actor) {
  if (!actor || actor.isOwner === false) return false;
  if (typeof actor.canUserModify === "function" && globalThis.game?.user) {
    return Boolean(actor.canUserModify(globalThis.game.user, "update"));
  }
  return true;
}

/** Whether an item's own state allows it to be equipped or readied right away. */
export function canEquipItemData(item) {
  if (!item || !EQUIPPABLE.has(item.type)) return false;
  const sys = item.system ?? {};
  if (sys.reserve || sys.carried === false || sys.destroyed) return false;
  if (sys.quantity !== undefined && (!Number.isSafeInteger(Number(sys.quantity)) || Number(sys.quantity) < 1))
    return false;
  return true;
}

/**
 * Equipped armor IDs on `actor` whose slot conflicts with `armorItem` (matching `SpycraftAgentSheet.#onItemEquip`
 * and `armorTotals()` in `module/rules/gear.mjs`: same slot, or sealed suit vs helmet).
 */
export function conflictingEquippedArmorIds(actor, armorItem, { excludeId = null } = {}) {
  if (!actor || armorItem?.type !== "armor") return [];
  const targetSlot = armorSlot(armorItem);
  const targetSealed = Boolean(armorItem.system?.sealed);
  const ids = [];
  for (const item of actor.items ?? []) {
    if (!item || item.id === excludeId || item.type !== "armor" || !item.system?.equipped) continue;
    const slot = armorSlot(item);
    if (
      slot === targetSlot ||
      (targetSealed && slot === "helmet") ||
      (targetSlot === "helmet" && Boolean(item.system?.sealed))
    ) {
      if (item.id) ids.push(item.id);
    }
  }
  return ids;
}

/**
 * Equip or ready an already-created item on `actor`, respecting permissions, item usability and armor slot rules.
 * Returns true if the item is now equipped.
 */
export async function equipAddedItem(actor, item) {
  if (!actor || !item || !canEquipForActor(actor) || !canEquipItemData(item)) return false;
  const conflictIds = item.type === "armor" ? conflictingEquippedArmorIds(actor, item, { excludeId: item.id }) : [];
  if (conflictIds.length && typeof actor.updateEmbeddedDocuments === "function") {
    if (!item.system?.equipped && !item.id) return false;
    const updates = conflictIds.map(_id => ({ _id, "system.equipped": false }));
    if (!item.system?.equipped) updates.push({ _id: item.id, "system.equipped": true });
    await actor.updateEmbeddedDocuments("Item", updates);
    return true;
  }
  if (!item.system?.equipped) {
    if (typeof item.update === "function") {
      await item.update({ "system.equipped": true });
      return true;
    }
    if (item.id && typeof actor.updateEmbeddedDocuments === "function") {
      await actor.updateEmbeddedDocuments("Item", [{ _id: item.id, "system.equipped": true }]);
      return true;
    }
  }
  return Boolean(item.system?.equipped);
}

/**
 * Compendium index cache keyed per pack instance and requested field set, validated by pack revision.
 * Hook-driven invalidation guarantees stale rows are never served after a pack or its documents change.
 */
const packIndexCache = new WeakMap();
const packRevisions = new Map();
const registeredHooks = new WeakSet();
let globalIndexGeneration = 0;

function packIdOf(pack) {
  return typeof pack === "string" ? pack : (pack?.collection ?? pack?.metadata?.id ?? "");
}

function packRevision(pack) {
  const id = packIdOf(pack);
  const hookRev = id ? (packRevisions.get(id) ?? 0) : 0;
  const nativeRev = pack?.revision ?? pack?._revision ?? pack?.metadata?.revision ?? "";
  const idx = pack?.index ?? null;
  const idxSize = idx ? (idx.size ?? idx.length ?? -1) : -1;
  return { gen: globalIndexGeneration, hookRev, nativeRev, idx, idxSize };
}

function sameRevision(a, b) {
  return (
    a.gen === b.gen &&
    a.hookRev === b.hookRev &&
    a.nativeRev === b.nativeRev &&
    a.idx === b.idx &&
    a.idxSize === b.idxSize
  );
}

/** Invalidate cached compendium index entries for one pack ID, or for all packs when omitted. */
export function invalidateBrowserIndexCache(packId = null) {
  if (packId) {
    packRevisions.set(packId, (packRevisions.get(packId) ?? 0) + 1);
  } else {
    globalIndexGeneration += 1;
    packRevisions.clear();
  }
  // Open browsers also hold plain-text description summaries; clear them so edited descriptions refresh.
  for (const app of foundry.applications?.instances?.values?.() ?? []) {
    if (app instanceof SpycraftBrowser) app.summaries?.clear?.();
  }
}

/** Register Foundry hooks that invalidate cached pack indexes whenever a pack or its documents change. */
export function registerBrowserIndexHooks() {
  const hooks = globalThis.Hooks;
  if (!hooks || typeof hooks.on !== "function" || registeredHooks.has(hooks)) return false;
  registeredHooks.add(hooks);
  const onPack = pack => invalidateBrowserIndexCache(packIdOf(pack) || null);
  const onPackDoc = (doc, ...rest) => {
    const opts = rest.find(arg => arg && typeof arg === "object" && "pack" in arg);
    const id = doc?.pack ?? opts?.pack ?? "";
    if (id) invalidateBrowserIndexCache(id);
  };
  for (const hook of ["updateCompendium", "deleteCompendium", "createCompendium"]) hooks.on(hook, onPack);
  for (const hook of ["createItem", "updateItem", "deleteItem"]) hooks.on(hook, onPackDoc);
  return true;
}

/** Read a pack's index for `fields`, reusing cached entries while the pack revision is unchanged. */
export async function getCachedPackIndex(pack, fields = []) {
  if (!pack) return [];
  registerBrowserIndexHooks();
  const fieldsKey = [...fields].sort().join(",");
  let byFields = packIndexCache.get(pack);
  if (!byFields) {
    byFields = new Map();
    packIndexCache.set(pack, byFields);
  }
  const currentRev = packRevision(pack);
  const cached = byFields.get(fieldsKey);
  if (cached && sameRevision(cached.revision, currentRev)) return cached.promise;
  const startGen = currentRev.gen;
  const startHookRev = currentRev.hookRev;
  const promise = Promise.resolve(pack.getIndex({ fields })).then(
    entries => {
      const list = [...entries];
      const endRev = packRevision(pack);
      if (endRev.gen !== startGen || endRev.hookRev !== startHookRev) {
        if (byFields.get(fieldsKey)?.promise === promise) byFields.delete(fieldsKey);
      } else if (byFields.get(fieldsKey)?.promise === promise) {
        byFields.set(fieldsKey, { revision: endRev, promise: Promise.resolve(list) });
      }
      return list;
    },
    error => {
      if (byFields.get(fieldsKey)?.promise === promise) byFields.delete(fieldsKey);
      throw error;
    }
  );
  byFields.set(fieldsKey, { revision: currentRev, promise });
  return promise;
}

/** When the user last pressed anywhere on the page: a browser's delayed raise never overrides a later choice. */
let lastPress = 0;
globalThis.document?.addEventListener?.("pointerdown", () => (lastPress = Date.now()), {
  capture: true,
  passive: true
});

/** New gear is asked where it comes from once, with a button per source (NP1-03); other items are not asked. */
async function promptAddedGearSource(item) {
  if (!item) return false;
  const { promptGearSource } = await import("./gear-source.mjs");
  return promptGearSource(item);
}

function focusEntry(root, uuid) {
  const selected = [...root.querySelectorAll('.browser-list [data-action="select"]')].find(
    control => control.closest("[data-uuid]")?.dataset.uuid === uuid
  );
  if (selected) {
    selected.tabIndex = 0;
    selected.focus({ preventScroll: true });
  }
}

let browserParser = null;
const VEHICLE_CLASS_BY_CODE = new Map((VEHICLE_RULES?.classes ?? []).map(c => [c.code, c]));

/** Plain text of a stored HTML description (parsed inertly, nothing is loaded or run). */
function plainText(html) {
  if (!html) return "";
  const raw = String(html);
  // Separate block elements so adjacent paragraphs do not run together.
  const spaced = raw.replace(/<\/(p|div|li|h[1-6])>|<br\s*\/?>/gi, "$& ");
  if (!spaced.includes("&") && !spaced.includes("<")) return spaced.replace(/\s+/g, " ").trim();
  browserParser ??= new DOMParser();
  return browserParser.parseFromString(spaced, "text/html").body.textContent.replace(/\s+/g, " ").trim();
}

/** A preview already has a named header; retain the mechanics after a repeated introductory title. */
export function descriptionBody(html, name) {
  browserParser ??= new DOMParser();
  const body = browserParser.parseFromString(String(html ?? ""), "text/html").body;
  const first = body.firstElementChild;
  const same = node => node?.textContent?.trim().toLowerCase() === String(name).trim().toLowerCase();
  if (first && /^H[1-6]$/.test(first.tagName) && same(first)) first.remove();
  else if (
    first?.tagName === "P" &&
    /^(STRONG|B)$/.test(first.firstElementChild?.tagName ?? "") &&
    same(first.firstElementChild)
  ) {
    first.firstElementChild.remove();
    if (first.firstChild?.nodeType === 3)
      first.firstChild.textContent = first.firstChild.textContent.replace(/^\s*[:—–-]\s*/, "");
    if (!first.textContent.trim()) first.remove();
  }
  return body.innerHTML ?? html ?? "";
}

/** One line on what the game clock's year is doing to the list. */
function eraStatus(year, later, showFuture) {
  if (!Number.isSafeInteger(year))
    return globalThis.game?.user?.isGM === false
      ? loc`The GC has not set a campaign date, so gear from every era is listed.`
      : loc`Set a date on the game clock to hide gear that did not exist yet.`;
  if (!later) return loc`Everything listed was available by ${year}.`;
  if (showFuture)
    return later === 1
      ? loc`1 item marked "Not yet" came out after ${year}.`
      : loc`${later} items marked "Not yet" came out after ${year}.`;
  return later === 1
    ? loc`1 item that came out after ${year} is hidden.`
    : loc`${later} items that came out after ${year} are hidden.`;
}

/**
 * Compendium browser that shows which options a character
 * qualifies for (feats, expert classes) and lets the player add them in one click.
 */

/** Everyday words a player types for a kind of weapon or gear, read as the browser's own group names. */
const SEARCH_WORDS = {
  pistol: "handgun",
  pistols: "handgun",
  revolver: "handgun",
  sidearm: "handgun",
  smg: "submachine gun",
  "machine pistol": "submachine gun",
  knife: "edged",
  blade: "edged",
  sword: "edged",
  club: "blunt",
  grenade: "explosives",
  bomb: "explosives",
  carbine: "rifle",
  sniper: "rifle",
  lmg: "squad automatic weapon",
  "light machine gun": "squad automatic weapon"
};

/** Whether a row matches the search: its name, summary, group or facts hold the words, or an everyday name for them. */
export function matchesSearch(search, fields, kind = null) {
  const categoryWord = { pistol: "pistol", pistols: "pistol", revolver: "revolver", revolvers: "revolver" }[
    search.trim().toLowerCase()
  ];
  if (kind?.category && categoryWord) return kind.label.toLowerCase().includes(categoryWord);
  const text = fields
    .filter(Boolean)
    .map(field => String(field).toLowerCase())
    .join(" \n ");
  const term = search.trim().toLowerCase();
  if (!term || text.includes(term)) return true;
  const alias = SEARCH_WORDS[term];
  return !!alias && text.includes(alias);
}

/** A catalog add must have a current, unused way to pay for this tree. */
export function featSlotReason(actor, tree, source = "") {
  if (!actor?.system?.feats?.any) return "";
  if (source) {
    const available = actor.system.featAcquisitionSources?.some(entry => entry.id === source);
    const used = actor.items.some(
      item => item.type === "feat" && !item.system.granted && item.system.acquisitionSource === source
    );
    return available && !used ? "" : loc`This bonus-feat source is no longer available.`;
  }
  const allowance = actor.system.feats.trees?.[tree];
  return (allowance && allowance.slots > allowance.spent) || actor.system.feats.any.remaining > 0
    ? ""
    : loc`No feat pick remains for this tree. Choose an available feat source or remove a feat first.`;
}

/**
 * The weapon browser's group menu: each proficiency, with its subcategories under it in the book's order. A
 * proficiency with subcategories becomes a labelled block whose first entry picks all of them.
 */
export function weaponGroupOptions(weaponGroups, selected = "") {
  if (!weaponGroups.size) return null;
  return [...weaponGroups.entries()]
    .sort((a, b) => a[1].label.localeCompare(b[1].label))
    .map(([value, { label, kinds }]) => {
      const all = { value, label: kinds.size ? loc`${label}, any kind` : label, selected: value === selected };
      return {
        label,
        nested: kinds.size > 0,
        options: [
          all,
          ...[...kinds.entries()]
            .sort((a, b) => a[1].rank - b[1].rank)
            .map(([key, kind]) => ({ value: key, label: kind.label, selected: key === selected }))
        ]
      };
    });
}

/** The highest ordinary Caliber this character can fund from personal or current mission gear. */
export function gearCaliberLimit(system) {
  if (!system) return null;
  const possessions = Object.entries(system.wealth?.possessions?.budget?.available ?? {})
      .filter(([, count]) => count > 0)
      .map(([caliber]) => Number(caliber)),
    mission = currentReserves(system)?.caliber ?? system.missionCaliber,
    limit =
      Number.isSafeInteger(mission) && mission >= 1 && mission <= 5
        ? campaignPickCaliber(mission, system.campaignEffects).caliber
        : 0;
  return Math.max(0, limit, ...possessions) || null;
}

export class SpycraftBrowser extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor({ actor, itemType = "feat", originType = null, featTree = "", acquisitionSource = "", ...options } = {}) {
    const peer = [...(foundry.applications?.instances?.values?.() ?? [])]
      .filter(app => app instanceof SpycraftBrowser && app.rendered)
      .at(-1);
    if (peer && options.position?.left === undefined && options.position?.top === undefined) {
      const room = { width: globalThis.innerWidth ?? 1440, height: globalThis.innerHeight ?? 900 };
      const left = Number(peer.position.left) || 0,
        top = Number(peer.position.top) || 0;
      const maxLeft = Math.max(0, room.width - (options.position?.width ?? 900)),
        maxTop = Math.max(0, room.height - (options.position?.height ?? 720));
      options.position = {
        ...options.position,
        left: Math.max(0, Math.min(maxLeft, left + (left + 28 > maxLeft ? -28 : 28))),
        top: Math.max(0, Math.min(maxTop, top + (top + 28 > maxTop ? -28 : 28)))
      };
    }
    super(options);
    this.actor = actor;
    this.itemType = itemType;
    // With a character open, start with what that character may take; the box is one click from the full list.
    this.filters = {
      search: "",
      group: featTree || originType || "",
      qualifiedOnly: !!actor,
      acquisitionSource,
      showFuture: false,
      caliber: DATED.has(itemType) && gearCaliberLimit(actor?.system) ? "available" : "",
      restricted: "",
      equipOnAdd: EQUIPPABLE.has(itemType) && canEquipForActor(actor) ? readEquipOnAdd() : false
    };
    /** The entry shown in the preview pane. */
    this.selected = null;
    /** Plain-text descriptions by uuid: parsing each one is the costly part of building the list. */
    this.summaries = new Map();
    /** The control that opened the browser, which gets the focus back when it closes. */
    // The page itself (nothing focused) is no opener: closing then finds the step or the button that opened it.
    const doc = globalThis.foundry?.applications?.detached?.focused?.document ?? globalThis.document;
    const active = doc?.activeElement ?? null;
    this.opener = active && active !== doc?.body && active !== doc?.documentElement ? active : null;
    // A sheet that re-renders after an add replaces that control: its window and a selector for it find the new one.
    const opener = this.opener;
    // A typing field left focused while the browser loads would take the keys meant for its search box and save
    // them over the field's value: it lets go of the focus now (its change, if any, saves as it would on Tab).
    if (opener?.matches?.('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="button"])'))
      opener.blur?.();
    this.openerWindow = opener?.closest?.(".application")?.id ?? "";
    this.openerSelector = ["action", "type", "originType"]
      .filter(key => opener?.dataset?.[key])
      .map(key => `[data-${key.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}="${CSS.escape(opener.dataset[key])}"]`)
      .join("");
    this._openingInput = { text: "", enters: 0, escape: false };
    this._openingDocument = doc;
    this._captureOpeningInput = event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
      const active = doc.activeElement;
      if (active && active !== doc.body && active !== doc.documentElement && active !== this.opener) return;
      const pending = this._openingInput;
      if (!pending) return;
      if (event.key.length === 1) pending.text += event.key;
      else if (event.key === "Backspace") pending.text = pending.text.slice(0, -1);
      else if (event.key === "Enter") pending.enters = Math.min(2, pending.enters + 1);
      else if (event.key === "Escape") pending.escape = true;
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    doc?.addEventListener?.("keydown", this._captureOpeningInput, { capture: true });
  }

  _stopOpeningInput() {
    this._openingDocument?.removeEventListener?.("keydown", this._captureOpeningInput, { capture: true });
  }

  async render(...args) {
    try {
      return await super.render(...args);
    } catch (error) {
      this._stopOpeningInput();
      this._openingInput = null;
      throw error;
    }
  }

  async _replayOpeningInput(search, applySearch, choose) {
    this._stopOpeningInput();
    const pending = this._openingInput;
    this._openingInput = null;
    if (!pending) return;
    if (pending.escape) return this.close();
    if (pending.text) {
      search.focus({ preventScroll: true });
      if (!pending.staged) search.value = pending.text;
      search.setSelectionRange?.(search.value.length, search.value.length);
      this.typedSinceSelect = true;
      await applySearch(search);
    }
    if (pending.enters) await choose({ target: search, key: "Enter", preventDefault() {} });
    if (pending.enters > 1)
      this.element.querySelector('.browser-preview .preview-actions [data-action="add"]:not([disabled])')?.click();
  }

  _onClose(options) {
    this._stopOpeningInput();
    this._openingInput = null;
    this._sc2ListObserver?.disconnect();
    this._sc2ListObserver = null;
    this._sc2ObservedList = null;
    super._onClose(options);
    const focus = element => {
      if (element?.isConnected && typeof element.focus === "function") {
        // A plain container (the window's content) takes focus only with a tab index; without one focus would stay
        // on the page body.
        if (!element.matches?.("button, input, select, textarea, a[href], [tabindex]")) element.tabIndex = -1;
        element.focus({ preventScroll: true });
        return true;
      }
      return false;
    };
    // A sheet redraw can replace the opener with a copy: the copy is found by its selector in the same window.
    // The opener can still be on the page now and be replaced a moment later by the redraw an add starts: the watch
    // below then moves the focus on from the page body.
    const doc = this.opener?.ownerDocument ?? this.element?.ownerDocument ?? globalThis.document;
    const schedule = doc?.defaultView?.setTimeout?.bind(doc.defaultView) ?? setTimeout;
    const placed = focus(this.opener);
    if (placed && !this.openerWindow) return;
    if (!this.openerWindow && this.openerSelector && focus(doc?.querySelector(this.openerSelector))) return;
    if (!this.openerWindow) return;
    // The sheet is still redrawing from the add: the focus lands once it has drawn (or after a second at most).
    const windowId = this.openerWindow,
      selector = this.openerSelector;
    let done = false;
    const place = root =>
      focus(root.querySelector('[aria-current="step"]')) ||
      focus(selector ? root.querySelector(selector) : null) ||
      focus(root.querySelector(".window-content"));
    const land = () => {
      if (done) return;
      const root = doc?.getElementById(windowId);
      if (!root) return;
      done = true;
      Hooks.off("renderApplicationV2", onRender);
      // Moved on meanwhile (a click, a key that took the focus elsewhere): the focus is the user's.
      const active = doc?.activeElement;
      if (active && active !== doc.body && !active.matches?.(".window-content")) return;
      place(root);
    };
    // Until the redraw lands, the focus waits in the same window rather than on the page body.
    const waiting = doc?.getElementById(windowId);
    if (waiting && !placed) place(waiting);
    const onRender = app => {
      if (app?.id === windowId) schedule(land, 0);
    };
    Hooks.on("renderApplicationV2", onRender);
    schedule(() => {
      land();
      Hooks.off("renderApplicationV2", onRender);
    }, 1000);
  }

  static DEFAULT_OPTIONS = {
    classes: ["spycraft2", "browser"],
    position: { width: 900, height: 720 },
    window: { resizable: true },
    actions: {
      select(event, target) {
        const keyboard = event?.detail === 0;
        this.selected = target.closest("[data-uuid]")?.dataset.uuid ?? null;
        this.typedSinceSelect = false;
        // Only the preview changes: the chosen row keeps focus, by click or key, so Enter previews it,
        // unless the user has since put the focus somewhere else (the search box, another window).
        // A key or click after the choice is the user moving on: the redraw then leaves the focus where they put it.
        const doc = this.element?.ownerDocument;
        let moved = false;
        const onMove = () => (moved = true);
        // After this press's own events have passed.
        setTimeout(() => {
          doc?.addEventListener?.("pointerdown", onMove, { capture: true, once: true });
          doc?.addEventListener?.("keydown", onMove, { capture: true, once: true });
        }, 0);
        return this.renderPreview().then(() => {
          doc?.removeEventListener?.("pointerdown", onMove, { capture: true });
          doc?.removeEventListener?.("keydown", onMove, { capture: true });
          const active = doc?.activeElement;
          const lost = !active || active === doc?.body || !active.isConnected;
          const inList = !!active?.closest?.(".browser-list");
          if (lost || inList || (keyboard && !moved)) focusEntry(this.element, this.selected);
        });
      },
      add: SpycraftBrowser.#onAdd,
      open: SpycraftBrowser.#onOpen
    }
  };

  // Filtering replaces results; choosing a row replaces only its preview, preserving the list and its scroll.
  static PARTS = {
    filters: { template: "systems/spycraft2/templates/apps/browser-filters.hbs" },
    results: {
      template: "systems/spycraft2/templates/apps/browser-results.hbs",
      scrollable: [".browser-list-scroll", ".browser-list"]
    },
    preview: { template: "systems/spycraft2/templates/apps/browser-preview.hbs" }
  };

  /** Redraw the list and the preview only. */
  renderResults() {
    return this.render({ parts: ["results", "preview"] });
  }

  /** Keep selection immediate without rebuilding the compendium index or replacing focused list controls. */
  renderPreview() {
    for (const row of this.element?.querySelectorAll?.(".browser-list [data-uuid]") ?? []) {
      const selected = row.dataset.uuid === this.selected;
      row.classList.toggle("selected", selected);
      row.querySelector('[data-action="select"]')?.setAttribute("aria-current", String(selected));
    }
    return this.render({ parts: ["preview"] });
  }

  /** The game clock's date changed: gear newer than its year comes and goes. */
  refreshForClock() {
    if (DATED.has(this.itemType)) return this.renderResults();
  }

  get title() {
    // The same plural the sheet's Browse buttons use, so the window is named as the button that opened it.
    const plural = {
      gear: loc`Browse gear`,
      vehicle: loc`Browse vehicles`,
      class: loc`Browse classes`,
      origin: loc`Browse origins`,
      feat: loc`Browse feats`,
      weapon: loc`Browse weapons`,
      armor: loc`Browse armor`
    }[this.itemType];
    return (
      plural ?? game.i18n.format("SPYCRAFT.Browser.Title", { type: game.i18n.localize(`TYPES.Item.${this.itemType}`) })
    );
  }

  async _prepareContext(options) {
    if (options.parts?.length === 1 && options.parts[0] === "preview" && this._resultsContext)
      return { ...this._resultsContext, preview: await this._preparePreview(this._resultsContext.rows) };
    const packs = [PACKS[this.itemType]]
      .flat()
      .map(id => game.packs.get(id))
      .filter(Boolean);
    const index = (await Promise.all(packs.map(pack => getCachedPackIndex(pack, FIELDS[this.itemType])))).flatMap(
      entries => entries
    );
    const cfg = CONFIG.SPYCRAFT;
    const limit = gearCaliberLimit(this.actor?.system);
    // By rule name as well as shown name, so a renamed copy still counts as owned.
    const owned = new Set(
      this.actor?.items
        .filter(i => i.type === this.itemType)
        .flatMap(i => [ruleName(i).toLowerCase(), i.name.toLowerCase()]) ?? []
    );
    const search = this.filters.search.toLowerCase();
    const dated = DATED.has(this.itemType),
      year = dated ? campaignYear() : null,
      effects = campaignRules(),
      caliber = this.filters.caliber;
    let later = 0,
      hiddenUnqualified = 0;

    const freeSources =
      this.itemType === "feat"
        ? (this.actor?.system.featAcquisitionSources ?? []).filter(
            source =>
              !this.actor.items.some(
                item => item.type === "feat" && !item.system.granted && item.system.acquisitionSource === source.id
              )
          )
        : [];
    if (this.filters.acquisitionSource && !freeSources.some(source => source.id === this.filters.acquisitionSource))
      this.filters.acquisitionSource = "";
    const acquisitionSources = Object.fromEntries([
      ["", loc`Career/origin/other feat choice`],
      ...freeSources.map(source => [source.id, source.label])
    ]);
    let groups = {};
    // Weapons also split each proficiency into the book's subcategories (assault rifle, holdout pistol and so on).
    const weaponGroups = new Map();
    const rows = [];
    for (const e of index) {
      const s = e.system ?? {};
      let group = "",
        groupLabel = "",
        req = null,
        extra = "",
        // Rows sort by this, then name: a weapon's proficiency and then its subcategory in the book's order.
        sortGroup = "",
        sortRank = 0,
        searchGroup = "";
      switch (this.itemType) {
        case "feat":
          group = s.tree;
          groupLabel = cfg.featTrees[s.tree] ?? s.tree;
          req = s.prerequisites;
          break;
        case "class":
          group = s.expert ? "expert" : "base";
          groupLabel = game.i18n.localize(s.expert ? "SPYCRAFT.Class.Expert" : "SPYCRAFT.Class.Base");
          req = s.requirements;
          // A base class leads with what it does at the table, before its numbers.
          extra = [classRole(e.name), loc`Vitality d${s.vitalityDie} · ${s.skillPoints} skill points`]
            .filter(Boolean)
            .join(" · ");
          break;
        case "origin":
          group = s.originType;
          groupLabel = game.i18n.localize(cfg.originTypes[s.originType]);
          break;
        case "weapon": {
          const kind = weaponKind(s);
          group = kind.category ? `${kind.proficiency}/${kind.category}` : kind.proficiency;
          groupLabel = kind.label;
          sortGroup = kind.proficiencyLabel;
          sortRank = kind.rank;
          searchGroup = kind.proficiencyLabel;
          if (!weaponGroups.has(kind.proficiency))
            weaponGroups.set(kind.proficiency, { label: kind.proficiencyLabel, kinds: new Map() });
          if (kind.category) weaponGroups.get(kind.proficiency).kinds.set(group, kind);
          // Each figure is named, so a new player can read the line without the rulebook's column heads; the
          // ranges read as they do on the Play tab (style guide 4.4).
          extra = [
            loc`Caliber ${cfg.calibers[s.caliber]}`,
            loc`damage ${s.damage}`,
            ...(ranges => [
              loc`threat ${formatRange("threat", ranges.threat)}`,
              loc`error ${formatRange("error", ranges.error)}`
            ])(weaponRanges(s)),
            Number(s.range) > 0 ? loc`range ${s.range} ft.` : ""
          ]
            .filter(Boolean)
            .join(" · ");
          break;
        }
        case "gear":
          if (s.common === true) {
            group = "common";
            groupLabel = loc`Common Items`;
            extra = loc`Common Item`;
          } else if (s.kitGrade) {
            group = `kit:${s.kitType}`;
            groups.kit = loc`Kits`;
            groupLabel = loc`Kit — ${s.kitType}`;
            extra = `Grade ${s.kitGrade} · Caliber ${cfg.calibers[s.caliber]} · ${s.kitSize} · ${s.kitNonPortable ? "Non-portable" : s.weight + " lbs."}`;
          } else {
            const upgrade = /^Table 4\.2[89]$/.test(s.sourceTable ?? "");
            group = upgrade ? "vehicleUpgrade" : s.gearCategory || "other";
            groupLabel = upgrade ? loc`Vehicle upgrades` : (cfg.gearPicks[s.gearCategory] ?? loc`Other gear`);
            extra = [
              s.standingOnly
                ? `Reputation/Net Worth${s.standingCost ? ` ${s.standingCost}` : ""}`
                : s.caliber
                  ? `Caliber ${cfg.calibers[s.caliber]}`
                  : "",
              s.powerRating ? `PR ${s.powerRating}` : "",
              s.streetValue
            ]
              .filter(Boolean)
              .join(" · ");
          }
          break;
        case "vehicle": {
          const cls = VEHICLE_CLASS_BY_CODE.get(s.vehicleClass);
          group = s.vehicleClass;
          groupLabel = cls?.label ?? s.vehicleClass;
          extra = [
            s.standingOnly
              ? `Reputation/Net Worth${s.standingCost ? ` ${s.standingCost}` : ""}`
              : `Caliber ${cfg.calibers[s.caliber]}`,
            s.sizeLabel,
            s.occupancy ? `Occ ${s.occupancy}` : "",
            s.accelerationTurning ? `A/T ${s.accelerationTurning}` : "",
            s.mph ? `${s.mph} MPH` : "",
            s.defenseSave ? `D/S ${s.defenseSave}` : ""
          ]
            .filter(Boolean)
            .join(" · ");
          break;
        }
        case "armor":
          group = String(s.caliber);
          groupLabel = loc`Caliber ${cfg.calibers[s.caliber]}`;
          extra = `DR ${s.damageReduction}/${s.damageReductionSubdual} · Def ${s.defensePenalty} · ACP ${s.armorCheck}`;
          break;
      }
      groups[group] = groupLabel;
      // Historical (p.407): an item newer than the year is still on offer, as a gadget one Caliber higher (never past V).
      const era = dated ? historicalCaliber(s, { effects, year }) : { caliber: Number(s.caliber), gadget: false };
      // A weapon's proficiency picks every subcategory under it.
      if (
        this.filters.group &&
        group !== this.filters.group &&
        !group.startsWith(`${this.filters.group}/`) &&
        !(this.filters.group === "kit" && group.startsWith("kit:"))
      )
        continue;
      if (caliber === "available" && limit && !s.common && (era.caliber ?? Number(s.caliber)) > limit) continue;
      if (caliber === "common" && (this.itemType !== "gear" || s.common !== true)) continue;
      if (Number(caliber) && (s.common === true || (era.caliber ?? Number(s.caliber)) !== Number(caliber))) continue;
      if (this.filters.restricted === "hide" && s.restricted) continue;
      if (this.filters.restricted === "only" && !s.restricted) continue;
      const future = dated && !availableIn(s.year, year) && !(era.gadget && era.available);
      if (future) later += 1;
      if (future && !this.filters.showFuture) continue;
      if (dated && s.year) extra = extra ? loc`${extra} · from ${s.year}` : loc`From ${s.year}`;
      const gadget = era.gadget && era.available ? loc`Gadget, Caliber ${cfg.calibers[era.caliber]}` : "";
      let summary = this.summaries.get(e.uuid);
      if (summary === undefined) this.summaries.set(e.uuid, (summary = plainText(s.description)));
      if (
        search &&
        !matchesSearch(
          search,
          [e.name, summary, groupLabel, searchGroup, extra],
          this.itemType === "weapon" ? weaponKind(s) : null
        )
      )
        continue;
      const check =
        this.actor && (req || this.itemType === "feat" || this.filters.acquisitionSource)
          ? this.actor.checkPrerequisites(req, {
              classEntry: this.itemType === "class",
              acquisitionSource: this.filters.acquisitionSource,
              featTree: s.tree
            })
          : { ok: true, unmet: [] };
      const slotReason =
        this.itemType === "feat" ? featSlotReason(this.actor, s.tree, this.filters.acquisitionSource) : "";
      if (slotReason) {
        check.ok = false;
        check.unmet = [...check.unmet, slotReason];
      }
      if (this.filters.qualifiedOnly && !check.ok) {
        hiddenUnqualified++;
        continue;
      }
      const nameLower = e.name.toLowerCase();
      const isOwned = owned.has(nameLower);
      rows.push({
        uuid: e.uuid,
        id: e._id,
        name: e.name,
        _nameLower: nameLower,
        groupLabel,
        sortGroup: sortGroup || groupLabel,
        sortRank,
        extra,
        summary,
        owned: isOwned,
        locked: !!slotReason || ((UNIQUE.has(this.itemType) || (this.itemType === "feat" && !s.repeatable)) && isOwned),
        lockedReason: slotReason || game.i18n.localize("SPYCRAFT.Browser.OwnedHint"),
        // What pressing Add does to something already owned: a class gains a level, anything else is added again.
        ...(isOwned
          ? {
              addLabel:
                this.itemType === "class"
                  ? game.i18n.format("SPYCRAFT.Browser.AddLevelIn", { name: e.name })
                  : // Something that cannot be taken twice says it is already on the agent.
                    UNIQUE.has(this.itemType) || (this.itemType === "feat" && !s.repeatable)
                    ? loc`Already on ${this.actor?.name ?? loc`this agent`}`
                    : game.i18n.format("SPYCRAFT.Browser.AddAnother", { name: e.name })
            }
          : {}),
        caliberWarning:
          limit && !s.common && (era.caliber ?? Number(s.caliber)) > limit
            ? loc`Caliber ${cfg.calibers[era.caliber ?? s.caliber]} exceeds your current Caliber ${cfg.calibers[limit]} allowance. Review another acquisition source before adding.`
            : "",
        qualified: check.ok,
        unmet: check.unmet.join("; "),
        prereq: req ? describe(req) : "",
        notChecked: s.prerequisitesNotChecked,
        future,
        gadget
      });
    }
    // While searching, an item whose name holds the words comes before one that only mentions them in its summary.
    const term = search?.trim().toLowerCase() ?? "";
    const named = row => (term && !row._nameLower.includes(term) ? 1 : 0);
    rows.sort(
      (a, b) =>
        (this.itemType === "class" && !term ? Number(b.owned) - Number(a.owned) : 0) ||
        named(a) - named(b) ||
        a.sortGroup.localeCompare(b.sortGroup) ||
        a.sortRank - b.sortRank ||
        a.name.localeCompare(b.name)
    );
    const context = {
      preview: await this._preparePreview(rows),
      acquisitionSources,
      showAcquisitionSources: this.itemType === "feat" && freeSources.length > 0,
      rows,
      emptyReason: hiddenUnqualified
        ? hiddenUnqualified === 1
          ? loc`1 matching entry is hidden by Qualified only. Turn it off to see its unmet requirements or unavailable feat pick.`
          : loc`${hiddenUnqualified} matching entries are hidden by Qualified only. Turn it off to see their unmet requirements or unavailable feat picks.`
        : game.i18n.localize("SPYCRAFT.Browser.Empty"),
      filters: this.filters,
      hasPrereqs: ["feat", "class"].includes(this.itemType),
      groups: Object.fromEntries(Object.entries(groups).sort((a, b) => a[1].localeCompare(b[1]))),
      weaponGroups: weaponGroupOptions(weaponGroups, this.filters.group),
      actor: this.actor,
      missingPack: !packs.length,
      dated,
      restrictable: RESTRICTABLE.has(this.itemType),
      calibers: {
        ...(gearCaliberLimit(this.actor?.system) ? { available: loc`Within your Caliber allowance` } : {}),
        ...(this.itemType === "gear" ? { common: loc`Common Items` } : {}),
        ...Object.fromEntries([1, 2, 3, 4, 5].map(n => [String(n), loc`Caliber ${cfg.calibers[n]}`]))
      },
      restrictedOptions: { hide: loc`Hide restricted`, only: loc`Restricted only` },
      era: dated ? eraStatus(year, later, this.filters.showFuture) : "",
      // With no date on the clock nothing is newer than it, so the box could change nothing.
      futureReason: dated && !Number.isSafeInteger(year) ? loc`Set a date on the game clock first.` : "",
      showEquipOnAdd: EQUIPPABLE.has(this.itemType) && canEquipForActor(this.actor)
    };
    this._resultsContext = context;
    return context;
  }

  async _preparePreview(rows) {
    const chosen = rows.find(row => row.uuid === this.selected) ?? rows[0] ?? null;
    this.selected = chosen?.uuid ?? null;
    for (const row of rows) row.selected = row === chosen;
    if (!chosen) return null;
    const doc = await fromUuid(chosen.uuid);
    return {
      ...chosen,
      img: doc?.img,
      description: await enrich(descriptionBody(doc?.system?.description, doc?.name), doc)
    };
  }

  /**
   * The window's own listeners. Foundry calls this once, when it builds the frame, and the frame outlives every draw:
   * a listener added to it from `_onRender` would be added again by each one. The search box does not exist yet and
   * is replaced by every full draw, so the handlers find it when the key is pressed.
   */
  _attachFrameListeners() {
    super._attachFrameListeners();
    const html = this.element;
    html.addEventListener("click", event => this.#onRowClick(event));
    html.addEventListener("dragstart", event => this.#onRowDragStart(event));
    html.addEventListener("keydown", event => this.#onKeyDown(event));
  }

  /** A click anywhere on a result row selects it, not only on its name. */
  #onRowClick(event) {
    const row = event.target?.closest?.(".browser-list [data-uuid]");
    if (!row || event.target.closest("button, a, input, select, label, [data-action]")) return;
    // Passed on as a pointer click (detail 1), so it acts as a click on the name would, not as a key press.
    row
      .querySelector('[data-action="select"]')
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  }

  /** A row can be dragged onto a sheet or the sidebar like a compendium entry. */
  #onRowDragStart(ev) {
    const uuid = ev.target.closest?.(".browser-list [data-uuid]")?.dataset.uuid;
    if (!uuid || !ev.dataTransfer) return;
    // A bonus-feat source or equip-on-add choice travels with the drag, so dropping and Add match.
    const spycraft2 = {
      ...(this.filters.acquisitionSource ? { acquisitionSource: this.filters.acquisitionSource } : {}),
      ...(this.filters.equipOnAdd && EQUIPPABLE.has(this.itemType) ? { equipOnAdd: true } : {})
    };
    ev.dataTransfer.setData(
      "text/plain",
      JSON.stringify({
        type: "Item",
        uuid,
        ...(Object.keys(spycraft2).length ? { spycraft2 } : {})
      })
    );
  }

  /** Arrow keys move through the results; Escape clears a search first, then closes the browser alone. */
  #onKeyDown(ev) {
    // The search box on screen now: a full draw has replaced the one that was there when the window was built.
    const search = this.element.querySelector("[name=search]");
    if (["ArrowDown", "ArrowUp"].includes(ev.key) && (ev.target === search || ev.target.closest?.(".browser-list"))) {
      ev.preventDefault();
      ev.stopPropagation();
      const rows = [...this.element.querySelectorAll(".browser-list [data-uuid]")];
      // The first arrow from Search enters the list; an automatic preview is not a prior keyboard move.
      const current = ev.target === search ? -1 : rows.findIndex(row => row.dataset.uuid === this.selected);
      const index =
        current < 0
          ? ev.key === "ArrowDown"
            ? 0
            : rows.length - 1
          : Math.max(0, Math.min(rows.length - 1, current + (ev.key === "ArrowDown" ? 1 : -1)));
      const row = rows[index];
      if (row) {
        this.selected = row.dataset.uuid;
        this.typedSinceSelect = false;
        this.renderPreview().then(() => {
          focusEntry(this.element, this.selected);
          this.element
            .querySelector(`.browser-list [data-uuid="${CSS.escape(this.selected)}"]`)
            ?.scrollIntoView?.({ block: "nearest" });
        });
      }
      return;
    }
    // Enter on the row already previewed goes to its Add button, as Enter from Search does: a second Enter adds.
    const listed = ev.key === "Enter" ? ev.target.closest?.(".browser-list [data-uuid]") : null;
    if (listed && listed.dataset.uuid === this.selected && !ev.target.closest?.('[data-action="add"]')) {
      const add = this.element.querySelector('.browser-preview .preview-actions [data-action="add"]:not([disabled])');
      if (add) {
        ev.preventDefault();
        ev.stopPropagation();
        add.focus();
        return;
      }
    }
    // Escape never reaches the sheet behind the browser.
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    if (this._openingInput) this._openingInput.enters = 0;
    if (search && ev.target === search && search.value) {
      search.value = "";
      this.#applySearch(search);
    } else {
      this._openingInput = null;
      this.close();
    }
  }

  /** Filters by the words in the search box, when they are not the ones already shown. */
  async #applySearch(input) {
    if (this.filters.search === input.value) return;
    this.filters.search = input.value;
    await this.renderResults();
  }

  _onRender(context, options) {
    super._onRender(context, options);
    // Just opened, or opened again from a sheet: it comes in front of that sheet, which its click may have raised,
    // so the search that has the keyboard is the one on screen.
    // Raised once for each open: a redraw soon after (a filter, a search) leaves the stacking to the user, and the
    // second raise is dropped when the user has picked another window meanwhile.
    const openedAt = this._sc2OpenedAt ?? 0;
    if (Date.now() - openedAt < 2000 && this._sc2RaisedFor !== openedAt) {
      this._sc2RaisedFor = openedAt;
      this.bringToFront?.();
      setTimeout(() => {
        // A press made after the browser opened is the user choosing a window: it stays where they put it.
        if (this.rendered && !(lastPress > openedAt)) this.bringToFront?.();
      }, 120);
    }
    if (context.rows)
      announce(context.rows.length === 1 ? loc`1 result.` : loc`${context.rows.length} results.`, {
        key: `browser:${this.id}:${JSON.stringify(this.filters)}:${context.rows.length}`
      });
    this._stopOpeningInput();
    // A results-only redraw gets the same button treatment as a full one, scoped to the replaced parts only.
    if (options?.parts && !options.parts.includes("filters")) {
      for (const partName of options.parts) {
        const partEl = this.parts?.[partName] ?? this.element.querySelector(`[data-application-part="${partName}"]`);
        if (partEl) enhanceTooltips(partEl);
      }
    }
    const html = this.element;
    // Only the results part is redrawn on a search or a clock change, so keep the future-gear box in step here.
    const future = html.querySelector("[name=showFuture]");
    if (future) {
      future.disabled = Boolean(context.futureReason);
      if (context.futureReason) future.closest("label").dataset.tooltip = context.futureReason;
      else delete future.closest("label").dataset.tooltip;
    }
    // One container observer watches the list itself (no per-row ResizeObservers); a click right after a resize is checked.
    const list = html.querySelector(".browser-list");
    if (!list) {
      this._sc2ListObserver?.disconnect();
      this._sc2ListObserver = null;
      this._sc2ObservedList = null;
    } else if (globalThis.ResizeObserver && list !== this._sc2ObservedList) {
      // The first report is the container being drawn, not a change under the pointer.
      this._sc2ListObserver?.disconnect();
      this._sc2ObservedList = list;
      let seen = false;
      this._sc2ListObserver = new ResizeObserver(() => {
        if (seen) this._sc2ListMovedAt = Date.now();
        else seen = true;
      });
      this._sc2ListObserver.observe(list);
    }
    // The template sets draggable="true"; keep it enforced when results redraw or in standalone harnesses.
    if (!options?.parts || options.parts.includes("results")) {
      for (const row of html.querySelectorAll(".browser-list [data-uuid]")) row.draggable = true;
    }
    // The window's own listeners (row clicks, drags, keys) are added once, in `_attachFrameListeners`. What follows
    // belongs to the filter controls, which a full draw replaces: it runs once for each new search box.
    const search = html.querySelector("[name=search]");
    if (!search || search.dataset.sc2Wired) return;
    search.dataset.sc2Wired = "true";
    if (this._openingInput?.text) {
      search.value = this._openingInput.text;
      this._openingInput.staged = true;
    }
    // Focus brought back to the search (by Tab, Escape or after Add) selects its words, so typing replaces them
    // rather than being put in front of them. A click places the caret where it lands.
    let pointed = false;
    search.addEventListener("pointerdown", () => (pointed = true));
    search.addEventListener("focus", () => {
      if (!pointed) search.select();
      pointed = false;
    });
    // Another level begins on an owned class; new-class and other browsers begin with search.
    const focusOwnedClass =
      this.itemType === "class" && !this.filters.search.trim() && context.rows?.some(row => row.owned && row.selected);
    if (focusOwnedClass || html.ownerDocument?.activeElement !== search) {
      const applyInitialFocus = () => {
        if (!html.isConnected) return;
        if (focusOwnedClass) return focusEntry(html, this.selected);
        const active = html.ownerDocument?.activeElement;
        if (search.isConnected && (!active || active === html || !html.contains(active)))
          search.focus({ preventScroll: true });
      };
      if (!this._openingInput?.text && typeof globalThis.requestAnimationFrame === "function")
        globalThis.requestAnimationFrame(applyInitialFocus);
      else applyInitialFocus();
    }
    if (this._openingInput?.text) search.setSelectionRange?.(search.value.length, search.value.length);
    // Typing filters after a short pause; Enter applies a search still waiting on that pause before adding.
    const applySearch = input => this.#applySearch(input);
    search.addEventListener(
      "input",
      foundry.utils.debounce(ev => {
        // A search still waiting when the browser closed (an add closes it) has nothing left to draw.
        if (!this.rendered || !this.element?.isConnected) return;
        if (this.filters.search === ev.target.value) return;
        const focused = this.element.ownerDocument.activeElement;
        const selectedUuid = this.element.contains(focused)
          ? focused.closest(".browser-list [data-uuid]")?.dataset.uuid
          : null;
        this.filters.search = ev.target.value;
        // A new search starts a new choice: Enter takes its first match, not an entry picked for the old words.
        if (!selectedUuid) this.typedSinceSelect = true;
        // The search box is not redrawn, so only focus that was on a list entry needs putting back.
        this.renderResults().then(() => {
          if (selectedUuid) focusEntry(this.element, selectedUuid);
        });
      }, 250)
    );
    // Enter in the search previews the selected entry, or the first match, and takes the keyboard to the preview's
    // Add button: adding (or replacing an owned Talent) is always a separate, named press.
    const choose = async ev => {
      if (ev.key !== "Enter") return;
      ev.preventDefault();
      if (this._openingInput) {
        this._openingInput.enters = Math.min(2, this._openingInput.enters + 1);
        return;
      }
      // Words typed and not yet searched are a new search too, even when Enter beats the pause.
      if (this.filters.search !== ev.target.value) this.typedSinceSelect = true;
      await applySearch(ev.target);
      const rows = [...this.element.querySelectorAll(".browser-list [data-uuid]")];
      // In the class browser with nothing searched, Enter goes to a class the character already has (another level)
      // before a new one: the first row is otherwise a multiclass the player never chose.
      const owned =
        this.itemType === "class" && !this.filters.search.trim() ? rows.find(r => r.classList.contains("owned")) : null;
      const row =
        (this.typedSinceSelect ? null : rows.find(r => r.dataset.uuid === this.selected)) ?? owned ?? rows[0] ?? null;
      this.typedSinceSelect = false;
      if (!row) {
        ui.notifications.info(loc`Nothing matches this search.`);
        return;
      }
      if (this.selected !== row.dataset.uuid) {
        this.selected = row.dataset.uuid;
        await this.renderPreview();
      }
      const preview = this.element.querySelector(".browser-preview");
      const target =
        preview?.querySelector('.preview-actions [data-action="add"]:not([disabled])') ??
        this.element.querySelector(`.browser-list [data-uuid="${CSS.escape(row.dataset.uuid)}"]`);
      target?.focus?.();
    };
    search.addEventListener("keydown", choose);
    html.querySelector("[name=acquisitionSource]")?.addEventListener("change", ev => {
      this.filters.acquisitionSource = ev.target.value;
      const source = this.actor?.system.featAcquisitionSources?.find(entry => entry.id === ev.target.value);
      this.filters.group = source?.tree && source.tree !== "any" ? source.tree : "";
      this.selected = null;
      this.render();
    });
    html.querySelector("[name=group]")?.addEventListener("change", ev => {
      this.filters.group = ev.target.value;
      this.renderResults();
    });
    html.querySelector("[name=qualifiedOnly]")?.addEventListener("change", ev => {
      this.filters.qualifiedOnly = ev.target.checked;
      this.renderResults();
    });
    html.querySelector("[name=showFuture]")?.addEventListener("change", ev => {
      this.filters.showFuture = ev.target.checked;
      this.renderResults();
    });
    html.querySelector("[name=equipOnAdd]")?.addEventListener("change", ev => {
      this.filters.equipOnAdd = ev.target.checked;
      writeEquipOnAdd(ev.target.checked);
    });
    for (const key of ["caliber", "restricted"])
      html.querySelector(`[name=${key}]`)?.addEventListener("change", ev => {
        this.filters[key] = ev.target.value;
        this.renderResults();
      });
    // Wait until this first render has completed before requesting a results-only redraw.
    setTimeout(
      () =>
        this._replayOpeningInput(search, applySearch, choose).catch(error => {
          ui.notifications.warn(error.message);
        }),
      0
    );
  }

  static async #onAdd(event, target) {
    if (this._adding) return null;
    // The results moved under the pointer just before this click (rows grew as their details arrived): the row it
    // landed on may not be the one the user aimed at, so nothing is added.
    // A pointer press only (a click reports how many presses it was; Enter, Space and assistive tools report none):
    // a key acts on the focused row, which moving rows do not change.
    if (
      event?.isTrusted &&
      event.detail > 0 &&
      target?.closest?.(".browser-list") &&
      Date.now() - (this._sc2ListMovedAt ?? 0) < 400
    ) {
      ui.notifications.info(loc`The list moved as you clicked, so nothing was added. Click again.`);
      return null;
    }
    this._adding = true;
    try {
      return await SpycraftBrowser.#addChosen.call(this, event, target);
    } finally {
      this._adding = false;
    }
  }

  async closeAfterAdd() {
    // The opener may be replaced by the actor update. Close only once its new control can receive focus.
    if (this.actor?.sheet?.rendered) await this.actor.sheet.render();
    if (this.itemType === "feat" && this.actor?.system?.feats) {
      const feats = this.actor.system.feats;
      if ((feats.any?.remaining ?? 0) > 0 || Object.values(feats.trees ?? {}).some(tree => tree.slots > tree.spent)) {
        this.selected = null;
        this.filters.search = "";
        this.filters.acquisitionSource = "";
        if (!(feats.any?.remaining > 0))
          this.filters.group = Object.entries(feats.trees ?? {}).find(([, tree]) => tree.slots > tree.spent)?.[0] ?? "";
        return this.render();
      }
    }
    return this.close();
  }

  static async #addChosen(event, target) {
    const doc = await fromUuid(target.closest("[data-uuid]").dataset.uuid);
    if (!doc || !this.actor) return;
    if (
      (UNIQUE.has(doc.type) || (doc.type === "feat" && !doc.system.repeatable)) &&
      this.actor.items.some(i => sameEntry(i, doc))
    ) {
      return refuse(game.i18n.format(`SPYCRAFT.Browser.Owned.${doc.type}`, { name: doc.name, actor: this.actor.name }));
    }
    if (doc.type === "feat") {
      const reason = featSlotReason(this.actor, doc.system.tree, this.filters.acquisitionSource);
      if (reason) return refuse(reason);
    }
    // A feat whose prerequisites are not met is asked about first.
    if (doc.type === "feat" && !(await confirmFeatAdd(this.actor, doc, this.filters.acquisitionSource))) return null;
    if (doc.type === "class") {
      const added = await this.actor.addClassLevel(doc, { askOverride: true });
      // One class level per press: the browser closes, so a second press cannot add another level by accident.
      if (added === null || added === false || added === undefined) return null;
      ui.notifications.info(game.i18n.format("SPYCRAFT.Browser.Added", { name: doc.name, actor: this.actor.name }));
      // The sheet turns to Edit with the To do list open, as after every way of gaining a level
      // (sheets/advancement-cues.mjs `afterLevelGained`).
      return this.closeAfterAdd();
    } else {
      // A new talent or specialty replaces the old one only once it is on the sheet, so a failed add loses nothing.
      const old =
        doc.type === "origin"
          ? this.actor.items.filter(i => i.type === "origin" && i.system.originType === doc.system.originType)
          : [];
      const data = doc.toObject();
      delete data._id;
      // Where it came from, as a drag from the compendium records it: rules refresh matches the item by this.
      if (doc.pack) data._stats = { ...data._stats, compendiumSource: doc.uuid };
      if (doc.type === "feat") {
        data.system.acquiredAtCareerZero = isCareerZeroCreation(this.actor.system);
        data.system.acquiredAtLevel = data.system.acquiredAtCareerZero ? 0 : Math.max(1, this.actor.system.level ?? 1);
        data.system.acquisitionSource = this.filters.acquisitionSource;
      }
      const wantsEquip = Boolean(this.filters.equipOnAdd) && canEquipForActor(this.actor) && canEquipItemData(data);
      // Weapons can be created equipped directly; armor equips atomically with slot conflict clearing below.
      if (wantsEquip && doc.type === "weapon") {
        data.system = { ...data.system, equipped: true };
      }
      const errorsBefore = new Set((this.actor.system.todo ?? []).filter(t => t.error).map(t => t.text));
      const made = await this.actor.createEmbeddedDocuments("Item", [data]);
      if (wantsEquip && made?.[0] && doc.type === "armor") {
        await equipAddedItem(this.actor, made[0]);
      }
      if (old.length && made?.length)
        await this.actor.deleteEmbeddedDocuments(
          "Item",
          old.map(i => i.id)
        );
      // An add that overspends a budget is said at once, not with a plain success notice.
      const newError = (this.actor.system.todo ?? []).find(t => t.error && !errorsBefore.has(t.text));
      if (made?.length && ["feat", "weapon"].includes(doc.type)) {
        if (newError)
          ui.notifications.warn(loc`${doc.name} added to ${characterName(this.actor)}, but: ${newError.text}`);
        else
          ui.notifications.info(game.i18n.format("SPYCRAFT.Browser.Added", { name: doc.name, actor: this.actor.name }));
        await this.closeAfterAdd();
        const { promptItemChoice } = await import("./item-choices.mjs");
        await promptItemChoice(made[0]);
        await promptAddedGearSource(made[0]);
        return made;
      }
      if (made?.length && newError) {
        ui.notifications.warn(loc`${doc.name} added to ${characterName(this.actor)}, but: ${newError.text}`);
        if (["origin", "feat"].includes(doc.type)) return this.closeAfterAdd();
        await promptAddedGearSource(made[0]);
        return this.render();
      }
      ui.notifications.info(game.i18n.format("SPYCRAFT.Browser.Added", { name: doc.name, actor: this.actor.name }));
      if (made?.length) await promptAddedGearSource(made[0]);
    }
    // A talent or specialty is a single choice, so the browser closes once it is made.
    if (["origin", "feat"].includes(doc.type)) return this.closeAfterAdd();
    this.render();
  }

  static async #onOpen(event, target) {
    const doc = await fromUuid(target.closest("[data-uuid]").dataset.uuid);
    doc?.sheet.render(true);
  }
}

/**
 * Asks before a feat goes on the sheet when its prerequisites are not met or no feat pick is left for it, whether it
 * comes from the browser's Add or a drop on the sheet. True goes ahead.
 */
export async function confirmFeatAdd(actor, doc, acquisitionSource = "") {
  if (!actor || doc?.type !== "feat") return true;
  const slotReason = featSlotReason(actor, doc.system.tree, acquisitionSource);
  if (slotReason && !game.user?.isGM) return refuse(slotReason);
  // Loaded here: the browser module stands alone elsewhere (the layout harness loads it by itself).
  const ask = async (title, lines) => {
    const { systemDialog } = await import("./dialog-theme.mjs");
    return !!(await systemDialog.confirm({
      window: { title },
      content: lines.map(line => `<p>${foundry.utils.escapeHTML(line)}</p>`).join(""),
      yes: { label: loc`Add anyway` },
      no: { label: loc`Cancel`, default: true },
      rejectClose: false
    }));
  };
  // Checked against the loaded feat and the agent as they are now.
  let check = { ok: true, unmet: [] };
  try {
    if (doc.system.prerequisites || acquisitionSource)
      check = actor.checkPrerequisites(doc.system.prerequisites, { acquisitionSource, featTree: doc.system.tree });
  } catch {
    check = { ok: true, unmet: [] };
  }
  const reasons = [];
  if (!check.ok) {
    const unmet = (check.unmet ?? []).join("; ");
    reasons.push(unmet ? loc`${doc.name} needs: ${unmet}.` : loc`${doc.name}'s prerequisites are not met.`);
  }
  const feats = actor.system.feats,
    tree = feats?.trees?.[doc.system.tree];
  const counts = !doc.system.granted && !["temporary", "virtual"].includes(doc.system.featKind);
  if (counts && feats?.any && !(tree && tree.slots > tree.spent) && feats.any.remaining <= 0)
    reasons.push(loc`${characterName(actor)} has no feat pick left for ${doc.name}.`);
  // One question names every reason, rather than one dialog after another.
  if (reasons.length)
    return ask(
      reasons.length > 1 ? loc`Feat not available yet` : check.ok ? loc`No feat pick left` : loc`Prerequisites not met`,
      [...reasons, loc`Add it anyway? The sheet will flag it until this is put right or the GC allows it.`]
    );
  return true;
}
