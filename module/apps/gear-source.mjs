/**
 * Asked once when an agent gains a piece of gear with no recorded source (NP1-03): is it a Possession, a feat's free
 * item, a GC grant or a mission pick? One press records it; "Decide later" leaves the item as it was, so the To do
 * reminder and the item sheet's source field still offer the choice.
 */
import { loc } from "../i18n.mjs";
import { esc } from "../html.mjs";
import { announce } from "../announcements.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { gearSourceKind } from "../rules/gear.mjs";
import { pickCategory } from "../rules/mission-gear.mjs";
import { FEAT_SOURCES, possessionSourceOptions } from "../rules/favored-gear.mjs";

const PICK_CATEGORIES = ["E", "G", "R", "S", "T", "V", "W"];

/** The item types that carry a gear source. */
export const GEAR_TYPES = Object.freeze(["weapon", "armor", "gear", "vehicle"]);

/**
 * The buttons offered for a new item, each with the update it writes; empty when nothing needs asking (not an
 * agent's gear, or the item already has a source). Feat sources appear only for feats the agent has.
 */
export function gearSourceChoices(item, { gearPicks = {} } = {}) {
  const actor = item?.actor ?? item?.parent;
  if (actor?.type !== "agent" || !GEAR_TYPES.includes(item.type)) return [];
  if (gearSourceKind(item, [...(actor.items ?? [])]) !== "unclassified") return [];
  const sources = possessionSourceOptions(item, {
    wealth: true,
    ...Object.fromEntries(Object.keys(FEAT_SOURCES).map(source => [source, true])),
    gcGrant: true
  });
  const choices = [];
  if (sources.wealth)
    choices.push({ action: "wealth", label: loc`Possession`, update: { "system.possessionSource": "wealth" } });
  if (item.type === "gear" && Number(item.system?.caliber) === 0)
    choices.push({ action: "common", label: loc`Common Item`, update: { "system.common": true } });
  const category = pickCategory(item);
  if (PICK_CATEGORIES.includes(category))
    choices.push({
      action: "pick",
      label: gearPicks[category] ? loc`Mission pick (${gearPicks[category]})` : loc`Mission pick`,
      update: { "system.pick": category }
    });
  // A feat's free item is a weapon, armor or gear, never a vehicle (the vehicle sheet offers Wealth and GC only).
  for (const [source, feat] of Object.entries(FEAT_SOURCES))
    if (sources[source] && item.type !== "vehicle")
      choices.push({ action: source, label: feat, update: { "system.possessionSource": source } });
  if (sources.gcGrant)
    choices.push({ action: "gcGrant", label: loc`GC grant`, update: { "system.possessionSource": "gcGrant" } });
  return choices;
}

/** Ask where a newly added item comes from. Returns true once a source is written. */
export async function promptGearSource(item) {
  const actor = item?.actor ?? item?.parent;
  if (!actor?.isOwner) return false;
  const choices = gearSourceChoices(item, { gearPicks: CONFIG.SPYCRAFT?.gearPicks });
  if (!choices.length) return false;
  const chosen = await systemDialog.wait({
    window: { title: loc`${item.name}: source` },
    rejectClose: false,
    content: `<p>${esc(loc`Where does ${item.name} come from? A Possession stays between missions; a mission pick is issued for one mission.`)}</p>`,
    buttons: [
      ...choices.map((choice, index) => ({ action: choice.action, label: choice.label, default: index === 0 })),
      { action: "later", label: loc`Decide later` }
    ]
  });
  const choice = choices.find(entry => entry.action === chosen);
  // Removed meanwhile, or set elsewhere while the question was open: nothing to write.
  if (!choice || !actor.items.has(item.id) || gearSourceKind(item, [...actor.items]) !== "unclassified") return false;
  await item.update(choice.update);
  announce(loc`${item.name}: source saved.`);
  return true;
}
