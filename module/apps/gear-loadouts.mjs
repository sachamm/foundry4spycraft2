/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Gear tab's packing actions (docs/design/player-experience.md §5.2): Pack suggested, saved loadouts, Return
 * issued and the one-step Undo they share. Every item stays an ordinary owned Item of the actor; a loadout is a
 * record in the actor's flags. Each action returns what its Undo needs, and the sheet keeps the last one.
 */
import { countNoun, loc } from "../i18n.mjs";
import { esc } from "../html.mjs";
import { refuse } from "../error-notices.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { deletionEntry, recordReplacementPatch } from "../rules/record-patch.mjs";
import { queueResources } from "../services/transactions.mjs";
import { buildExceptionCommitPatch, deltaScopedFlags } from "../exceptions.mjs";
import {
  isIssued,
  isPersonal,
  loadoutCommonItems,
  loadoutKey,
  loadoutPlan,
  loadoutRecord,
  packConflicts,
  pickCostSummary,
  returnIssuedPlan,
  savedLoadouts,
  suggestedPack
} from "../rules/gear-readiness.mjs";
import { systemDialog } from "./dialog-theme.mjs";

const CATALOG_PACKS = ["spycraft2.weapons", "spycraft2.armor", "spycraft2.gear", "spycraft2.vehicles"];
const CATALOG_FIELDS = [
  "system.caliber",
  "system.gearCategory",
  "system.restricted",
  "system.common",
  "system.kitType",
  "system.standingOnly",
  "system.ammunitionOnly",
  "system.optionOf",
  "system.pickCount",
  "system.proficiency",
  "system.year"
];
const LOADOUTS = "flags.spycraft2.gearLoadouts";
/** The option our own item writes carry, so the sheet's Undo is not dropped by the action that set it. */
export const GEAR_ACTION = "spycraft2GearAction";
/** What a gear action returns when it changed the gear and has no Undo: the sheet drops the Undo it was offering. */
export const GEAR_DONE = Object.freeze({ kind: "done" });
const ours = () => ({ [GEAR_ACTION]: true });

let catalog = null;
/** The weapons, armor, gear and vehicles of the system's compendiums, as index rows. Read once per session. */
export function loadGearCatalog({ packs = globalThis.game?.packs } = {}) {
  catalog ??= Promise.all(
    CATALOG_PACKS.map(id => packs?.get?.(id))
      .filter(Boolean)
      .map(pack => pack.getIndex({ fields: CATALOG_FIELDS }))
  )
    .then(indexes => indexes.flatMap(index => [...index]))
    .catch(error => {
      console.warn("Field Agent's Handbook | The gear catalog could not be read for suggestions.", error);
      catalog = null;
      return [];
    });
  return catalog;
}
/** For tests: forget the cached catalog. */
export const forgetGearCatalog = () => void (catalog = null);

const names = () => globalThis.CONFIG?.SPYCRAFT?.gearPicks ?? {};
const costLine = entries =>
  pickCostSummary(entries)
    .map(row => `${row.key} ${row.count}`)
    .join(" · ");

/** What `Pack suggested` would add now, with its cost in words: shown beside the button before it is pressed. */
export function suggestionPreview(actor, entries) {
  const list = suggestedPack(actor.system, [...actor.items], entries);
  if (!list.length) return null;
  return {
    list,
    count: list.length,
    cost: costLine(list),
    line: loc`${list.map(entry => entry.name).join(", ")} · uses ${costLine(list)}`
  };
}

/**
 * Ask before a pack that breaks a rule (over Caliber, over a pool's picks, a weapon off the mission's list, mission
 * gear while burned). Cancel keeps
 * the standard rule and changes nothing; Proceed returns the exceptions to log with the pack.
 * @returns {Promise<object[]|null>} the exceptions the player accepted (may be none), or null on cancel
 */
async function confirmPackOverride(actor, entries) {
  const conflicts = packConflicts(actor.system, entries, names());
  if (!conflicts.length) return [];
  const items = conflicts.map(row =>
    row.kind === "caliber"
      ? {
          category: "gear",
          label: loc`${row.name}: Caliber`,
          before: loc`Caliber ${row.before} allowed`,
          after: loc`Caliber ${row.after} issued`,
          reason: loc`Mission picks buy gear up to the mission's Caliber.`
        }
      : row.kind === "restricted"
        ? {
            category: "gear",
            label: loc`${row.name}: not on the mission's weapon list`,
            before: loc`listed weapons only`,
            after: loc`${row.name} issued`,
            reason: loc`This mission's Gear Restriction allows only the weapons the GC listed (p.437).`
          }
        : row.kind === "picks"
          ? {
              category: "gear",
              label: loc`${row.name} picks`,
              before: loc`over by ${row.before}`,
              after: loc`over by ${row.after}`,
              reason: loc`Each issued item spends a pick from its pool.`
            }
          : {
              category: "gear",
              label: loc`Mission gear while burned`,
              before: loc`0 issued`,
              after: loc`${row.after} issued`,
              reason: loc`A burned agent carries only personal Possessions (p.440).`
            }
  );
  const { confirmRuleExceptions } = await import("./exception-dialog.mjs");
  const answer = await confirmRuleExceptions({ actor, items, mode: "discrete" });
  return answer?.decision === "proceed" ? items : null;
}

/** What a pack would add and which rules it would break, as one comparable string. */
const packProof = (actor, entries) =>
  JSON.stringify([
    entries.map(entry => [entry.name, entry.type, entry.system?.pick ?? "", entry.system?.caliber ?? 0]),
    packConflicts(actor.system, entries, names())
  ]);

/**
 * Add issued gear. `plan` reads the character as it is now and returns the entries to add. Any override is asked
 * for first; the items are then written inside the character's resource lock, where the plan is worked out again.
 * A pack made from another window in the meantime changes that plan, and then nothing is added: the same picks are
 * never spent twice, and no override is logged for a pack the player did not see.
 */
async function addIssued(actor, plan, label) {
  const entries = await plan();
  if (!entries.length) return null;
  const proof = packProof(actor, entries);
  const exceptions = await confirmPackOverride(actor, entries);
  if (!exceptions) return null;
  const made = await queueResources([actor], async () => {
    const now = await plan();
    if (packProof(actor, now) !== proof) {
      refuse(loc`${characterName(actor)}'s gear changed in the meantime. Nothing was packed; try again.`);
      return null;
    }
    const created = await actor.createEmbeddedDocuments("Item", now, ours());
    if (!exceptions.length) return created;
    try {
      await actor.update(buildExceptionCommitPatch(actor, exceptions));
    } catch (error) {
      // An override that could not be logged is not an override: the items it let in go back.
      const ids = (created ?? []).map(item => item.id).filter(id => actor.items.get(id));
      await actor.deleteEmbeddedDocuments("Item", ids, ours()).catch(failed => {
        console.error("Field Agent's Handbook | Packed gear could not be taken back.", failed);
        ui.notifications.warn(
          loc`The override could not be logged, and the packed gear could not be taken back. Return it by hand.`
        );
      });
      throw error;
    }
    return created;
  });
  const ids = (made ?? []).map(item => item.id);
  return ids.length ? { kind: "pack", ids, label: label(ids.length) } : null;
}

/** One gear action at a time for a character: a second press while the first is still writing does nothing. */
const working = new Set();
async function oneAtATime(actor, work) {
  if (!actor?.uuid) return work();
  if (working.has(actor.uuid)) return null;
  working.add(actor.uuid);
  try {
    return await work();
  } finally {
    working.delete(actor.uuid);
  }
}

const undoPacking = count => (count === 1 ? loc`Undo packing 1 item` : loc`Undo packing ${count} items`);

/** Pack suggested: one click adds the previewed catalog items as issued gear. */
export const packSuggested = actor => oneAtATime(actor, () => packSuggestedNow(actor));
async function packSuggestedNow(actor) {
  if (!actor?.isOwner) return refuse(loc`Only this character's owner packs its gear.`);
  const catalogRows = await loadGearCatalog();
  if (!suggestionPreview(actor, catalogRows))
    return refuse(loc`Nothing to suggest: no picks are left, or no mission is running.`);
  const plan = async () => {
    const entries = [];
    for (const row of suggestionPreview(actor, catalogRows)?.list ?? []) {
      const document = await fromUuid(row.uuid);
      if (!document) continue;
      const data = document.toObject();
      delete data._id;
      data._stats = { ...data._stats, compendiumSource: document.uuid };
      data.system = { ...data.system, pick: row.pick, equipped: false };
      entries.push(data);
    }
    return entries;
  };
  const undo = await addIssued(actor, plan, undoPacking);
  if (undo)
    ui.notifications.info(
      loc`Packed ${undo.ids.length} suggested ${countNoun(undo.ids.length, loc`item`, loc`items`)}.`
    );
  return undo;
}

/** The saved loadouts of an actor, with what packing each would do now. */
export function loadoutRows(actor) {
  const system = actor.system,
    items = [...actor.items];
  return savedLoadouts(deltaScopedFlags(actor).gearLoadouts).map(record => {
    const plan = loadoutPlan(system, items, record);
    const conflicts = packConflicts(system, plan.add, names());
    const kept = [
      plan.edited.length ? loc`${plan.edited.length} kept as edited` : "",
      plan.personal.length ? loc`${plan.personal.length} personal kept` : "",
      plan.packed.length ? loc`${plan.packed.length} already packed` : ""
    ].filter(Boolean);
    return {
      key: record.key,
      name: record.name,
      count: record.items.length,
      adds: plan.add.length,
      commonCount: (record.commonItems ?? []).length,
      compatible: conflicts.length === 0,
      line: [
        plan.add.length
          ? loc`adds ${plan.add.length} · uses ${costLine(plan.add.map(entry => entry.system)) || "—"}`
          : loc`nothing to add`,
        ...kept,
        conflicts.length ? loc`needs a rule override` : ""
      ]
        .filter(Boolean)
        .join(" · ")
    };
  });
}

/** Save the issued items now carried under a name; the same name in any case replaces the loadout it names. */
export async function saveLoadout(actor, { input = systemDialog.input } = {}) {
  if (!actor?.isOwner) return refuse(loc`Only this character's owner saves its loadouts.`);
  const issued = [...actor.items].filter(isIssued);
  if (!issued.length) return refuse(loc`No issued gear to save. Pack some first.`);
  const answer = await input({
    window: { title: loc`Save loadout` },
    rejectClose: false,
    ok: { label: loc`Save loadout` },
    content: `<p>${esc(loc`Saves ${characterName(actor)}'s ${issued.length} issued ${countNoun(issued.length, loc`item`, loc`items`)}. Personal Possessions are not part of a loadout.`)}</p><label>${esc(loc`Loadout name`)} <input name="name" maxlength="60" required autofocus /></label><p class="hint">${esc(loc`A name already in use replaces that loadout.`)}</p>`
  });
  const record = answer ? loadoutRecord(answer.name, [...actor.items]) : null;
  if (!record) return null;
  const key = loadoutKey(record.name);
  const existing = deltaScopedFlags(actor).gearLoadouts?.[key];
  // One write replaces the stored record whole: an item dropped from the kit does not linger in the loadout, and
  // a write that fails leaves the old loadout as it was.
  await actor.update(recordReplacementPatch(`${LOADOUTS}.${key}`, record, existing));
  ui.notifications.info(existing ? loc`Loadout ${record.name} updated.` : loc`Loadout ${record.name} saved.`);
  return key;
}

export async function deleteLoadout(actor, key) {
  if (!actor?.isOwner) return refuse(loc`Only this character's owner deletes its loadouts.`);
  if (!deltaScopedFlags(actor).gearLoadouts?.[key]) return null;
  await actor.update(Object.fromEntries([deletionEntry(`${LOADOUTS}.${key}`)]));
  return true;
}

/** Pack a saved loadout: missing items are added; what is already carried, edited or personal is left as it is. */
export const packLoadout = (actor, key) => oneAtATime(actor, () => packLoadoutNow(actor, key));
async function packLoadoutNow(actor, key) {
  if (!actor?.isOwner) return refuse(loc`Only this character's owner packs its gear.`);
  const record = deltaScopedFlags(actor).gearLoadouts?.[key];
  if (!record) return refuse(loc`That loadout is gone.`);
  const plan = loadoutPlan(actor.system, [...actor.items], record);
  if (!plan.add.length) {
    ui.notifications.info(loc`${record.name}: everything in it is already on the sheet.`);
    return null;
  }
  const undo = await addIssued(
    actor,
    () => {
      const now = deltaScopedFlags(actor).gearLoadouts?.[key];
      return now ? loadoutPlan(actor.system, [...actor.items], now).add : [];
    },
    undoPacking
  );
  if (undo) {
    const kept = plan.edited.length ? loc` ${plan.edited.join(", ")}: kept as edited.` : "";
    ui.notifications.info(loc`Packed ${undo.ids.length} from ${record.name}.${kept}`);
  }
  return undo;
}

/** Add the Common Items a loadout was saved with, where the agent does not already carry them. */
export const reuseCommonItems = (actor, key) => oneAtATime(actor, () => reuseCommonItemsNow(actor, key));
async function reuseCommonItemsNow(actor, key) {
  if (!actor?.isOwner) return refuse(loc`Only this character's owner packs its gear.`);
  const missing = () => {
    const carried = [...actor.items].filter(item => item.type === "gear").map(item => item.name.toLowerCase());
    return loadoutCommonItems(deltaScopedFlags(actor).gearLoadouts?.[key]).filter(
      entry => !carried.includes(entry.name.toLowerCase())
    );
  };
  if (!missing().length) {
    ui.notifications.info(loc`Those Common Items are already on the sheet.`);
    return null;
  }
  // Worked out again inside the lock, so two windows adding at once do not both add the same items.
  const made = await queueResources([actor], async () => {
    const entries = missing();
    return entries.length ? actor.createEmbeddedDocuments("Item", entries, ours()) : [];
  });
  const ids = (made ?? []).map(item => item.id);
  return ids.length ? { kind: "pack", ids, label: undoPacking(ids.length) } : null;
}

/** `Return 4 issued items (2 personal kept)`: what the button says before it is pressed. */
export function returnIssuedLabel(actor) {
  const plan = returnIssuedPlan([...actor.items], deltaScopedFlags(actor).gearApprovalRequests ?? {});
  if (!plan.returned.length) return null;
  const kept = [
    plan.personalKept ? loc`${plan.personalKept} personal kept` : "",
    plan.grantKept ? loc`${plan.grantKept} granted kept` : ""
  ].filter(Boolean);
  const count = plan.returned.length;
  const base = count === 1 ? loc`Return 1 issued item` : loc`Return ${count} issued items`;
  return kept.length ? `${base} (${kept.join(", ")})` : base;
}

/** Return issued: mission-issued gear leaves the sheet; personal Possessions and GC grants stay. */
export const returnIssued = actor => oneAtATime(actor, () => returnIssuedNow(actor));
async function returnIssuedNow(actor) {
  if (!actor?.isOwner) return refuse(loc`Only this character's owner returns its gear.`);
  // Inside the character's lock, where the GC's answer to a request also lands: an item approved a moment ago
  // is read as approved, and stays.
  return queueResources([actor], () => returnIssuedLocked(actor));
}
async function returnIssuedLocked(actor) {
  const requests = deltaScopedFlags(actor).gearApprovalRequests ?? {};
  const plan = returnIssuedPlan([...actor.items], requests);
  if (!plan.returned.length) return refuse(loc`No issued gear to return.`);
  const data = plan.returned.map(item => item.toObject());
  await actor.deleteEmbeddedDocuments(
    "Item",
    plan.returned.map(item => item.id),
    ours()
  );
  if (plan.clearRequests.length)
    await actor.update(
      Object.fromEntries(plan.clearRequests.map(id => deletionEntry(`flags.spycraft2.gearApprovalRequests.${id}`)))
    );
  const count = data.length;
  const said = count === 1 ? loc`1 issued item returned.` : loc`${count} issued items returned.`;
  // A returned item that had a request, a decision or an approval record cannot come back by Undo: it would be a
  // new item. The sheet is told the gear changed, so an older Undo does not stay on offer.
  ui.notifications.info(plan.invalidatesUndo ? loc`${said} This return has no Undo.` : said);
  if (plan.invalidatesUndo) return GEAR_DONE;
  return {
    kind: "return",
    items: data,
    label: count === 1 ? loc`Undo returning 1 item` : loc`Undo returning ${count} items`
  };
}

/**
 * Return one issued item from its row. Not an approved one (Make personal is its way out); a waiting request for
 * it goes with it. Undo brings the item back unless it had a request, a decision or an approval record.
 */
export const returnGearItem = (actor, itemId) =>
  oneAtATime(actor, () => {
    if (!actor?.isOwner) return refuse(loc`Only this character's owner returns its gear.`);
    return queueResources([actor], () => returnGearItemLocked(actor, itemId));
  });
async function returnGearItemLocked(actor, itemId) {
  const item = actor.items.get(itemId);
  if (!item || !isIssued(item)) return refuse(loc`That item is not issued gear, so it cannot be returned.`);
  if (item.system.possessionApproved === true)
    return refuse(
      loc`${item.name} is approved as a Possession. Make it personal, or ask the GC to withdraw the approval.`
    );
  const data = item.toObject();
  const request = deltaScopedFlags(actor).gearApprovalRequests?.[item.id];
  await item.delete(ours());
  if (request?.status === "pending")
    await actor.update(Object.fromEntries([deletionEntry(`flags.spycraft2.gearApprovalRequests.${item.id}`)]));
  return request || data.flags?.spycraft2?.approvalAudit
    ? GEAR_DONE
    : { kind: "return", items: [data], label: loc`Undo returning ${data.name}` };
}

/** Take back the last gear action. Pins and edits made since stay: only the items it touched change. */
export const undoGearAction = (actor, undo) => oneAtATime(actor, () => undoGearActionNow(actor, undo));
async function undoGearActionNow(actor, undo) {
  if (!actor?.isOwner || !undo) return false;
  if (undo.kind === "pack") {
    const done = await queueResources([actor], async () => {
      // Only what is still mission-issued goes: an item since approved or made personal is the agent's to keep.
      const ids = undo.ids.filter(id => {
        const item = actor.items.get(id);
        return item && !isPersonal(item) && item.system?.possessionApproved !== true;
      });
      if (!ids.length) return true;
      // A request made for a packed item since goes with the item it asked about.
      const requests = deltaScopedFlags(actor).gearApprovalRequests ?? {};
      // A declined request stays: the decision is the GC's record, and only the GC may remove it.
      const asked = ids.filter(id => requests[id]?.status === "pending");
      await actor.deleteEmbeddedDocuments("Item", ids, ours());
      if (asked.length)
        await actor.update(
          Object.fromEntries(asked.map(id => deletionEntry(`flags.spycraft2.gearApprovalRequests.${id}`)))
        );
      return true;
    });
    return done === true;
  }
  if (undo.kind === "return") {
    await actor.createEmbeddedDocuments(
      "Item",
      undo.items.filter(data => !actor.items.has(data._id)),
      { keepId: true, spycraft2GearRestore: true, ...ours() }
    );
    return true;
  }
  return false;
}
