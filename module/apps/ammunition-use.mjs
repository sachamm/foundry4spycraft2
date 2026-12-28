/** Shots spent by attacks and restored by Reload actions; the rules are in module/rules/ammunition-use.mjs. */
import { esc } from "../html.mjs";
import { refuse } from "../error-notices.mjs";
import {
  ammunitionState,
  reloadPlan,
  resupplyPlan,
  spendShotsPlan,
  unlimitedAmmunition
} from "../rules/ammunition-use.mjs";
import { deletionEntry } from "../rules/record-patch.mjs";
import { currentCampaignRules } from "../rules/gc/campaign.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { weaponErrorState } from "../rules/weapon-use.mjs";
import { withUndo } from "./undo.mjs";
import { systemDialog } from "./dialog-theme.mjs";

/** Recovery from Table 5.4 does not reload the weapon or erase unrelated damage. */
export async function clearWeaponError(item) {
  if (!item?.isOwner) return null;
  const state = weaponErrorState(item.system);
  if (!state?.recovery) return null;
  if (item.system.errorState === "broken") {
    if (!game.user?.isGM) return refuse(loc`Ask the GC to confirm this weapon's repair.`);
    const repaired = await systemDialog.confirm({
      window: { title: loc`Confirm weapon repair` },
      content: `<p>${loc`Has ${esc(item.name)} been repaired? Clear its broken state only after the repair succeeds.`}</p>`,
      yes: { label: loc`Repair completed` },
      no: { label: loc`Keep broken`, default: true },
      rejectClose: false
    });
    if (!repaired) return null;
  }
  return withUndo([item], loc`${state.recovery}: ${item.name}`, async () => {
    // A repair question may have waited while another user changed the weapon.
    if (weaponErrorState(item.system)?.label !== state.label)
      return refuse(loc`The weapon's state changed. Review its row and try again.`);
    await item.update({ "system.errorState": "", "system.errorStateByRoll": "" });
    return state;
  });
}

/** World setting "Count ammunition"; on unless turned off. */
export function ammunitionCounted() {
  try {
    return globalThis.game?.settings?.get?.("spycraft2", "countAmmunition") !== false;
  } catch {
    return true;
  }
}

/** A weapon item's ammunition state, or null when shots are not counted for it. */
export const weaponHasUnlimitedAmmunition = item =>
  item?.type === "weapon" && unlimitedAmmunition(item.system, currentCampaignRules().effects);

export function weaponAmmunition(item) {
  if (!ammunitionCounted() || item?.type !== "weapon" || typeof item.update !== "function" || !item.parent) return null;
  const state = ammunitionState(item.system);
  if (weaponHasUnlimitedAmmunition(item)) return null;
  return state.tracked ? state : null;
}

/**
 * The shots a fire action may draw on: what a counted weapon holds, or a full load under Bottomless Clip (p.405),
 * where shots are never spent. Null when the player has to enter it.
 */
export function weaponShotsLeft(item) {
  if (item?.type !== "weapon") return null;
  const counted = weaponAmmunition(item);
  if (counted) return counted.loaded;
  const state = ammunitionState(item.system);
  return state.bottomless ? state.capacity : null;
}

/** Take shots out of a weapon after an attack. Returns the plan, or null when shots are not counted or already charged. */
export async function spendWeaponShots(item, shots, { mobOperationId = null, declarationId = null, onPaid } = {}) {
  const state = weaponAmmunition(item);
  if (!state || !shots) return null;
  const rawKey = declarationId || mobOperationId;
  // Injective dot-free encoding: keeps mob operation IDs literal while preventing dots in UUIDs from splitting Foundry paths.
  const receiptKey = rawKey ? String(rawKey).replace(/~/g, "~t").replace(/\./g, "~d") : null;
  if (receiptKey && item.flags?.spycraft2?.mobAmmoReceipts?.[receiptKey]) return null;
  let plan;
  try {
    plan = spendShotsPlan(state, shots);
  } catch (error) {
    ui.notifications.warn(`${item.name}: ${error.message}`);
    return null;
  }
  const update = { "system.shotsLoaded": plan.shotsLoaded, "system.shotsSpare": plan.shotsSpare };
  let receipts;
  if (receiptKey) {
    const existing = item.flags?.spycraft2?.mobAmmoReceipts ?? {};
    if (onPaid) receipts = { ...existing, [receiptKey]: shots };
    const keys = Object.keys(existing).filter(k => k !== receiptKey);
    update[`flags.spycraft2.mobAmmoReceipts.${receiptKey}`] = shots;
    // Use Foundry deletion operators via deletionEntry() so recursive Document#update merges prune old receipts cleanly.
    if (keys.length >= 32) {
      for (const oldKey of keys.slice(0, keys.length - 31)) {
        if (receipts) delete receipts[oldKey];
        const [delPath, delVal] = deletionEntry(`flags.spycraft2.mobAmmoReceipts.${oldKey}`);
        update[delPath] = delVal;
      }
    }
  }
  // Capture the actual debit, never unrelated edits made while the roll or update was pending.
  let entry;
  if (receipts) {
    entry = {
      uuid: item.uuid,
      name: item.name,
      ammoPayment: true,
      restore: ["shotsLoaded", "shotsSpare"]
        .filter(key => item.system[key] !== update[`system.${key}`])
        .map(key => [`system.${key}`, item.system[key] ?? null]),
      unset: [`flags.spycraft2.mobAmmoReceipts.${receiptKey}`],
      expect: [
        ["system.shotsLoaded", plan.shotsLoaded],
        ["system.shotsSpare", plan.shotsSpare],
        ["flags.spycraft2.mobAmmoReceipts", receipts],
        ...["ammo", "ammoCodeOptions", "ammoCodeChoice", "loadedAmmoId", "ammunitionOnly"]
          .filter(key => item.system[key] !== undefined)
          .map(key => [`system.${key}`, structuredClone(item.system[key])])
      ]
    };
  }
  await item.update(update);
  if (entry) onPaid(entry);
  if (plan.shotsLoaded === 0) ui.notifications.info(loc`${item.name} is empty.`);
  return plan;
}

/** One Reload action (a half action, p.359). */
export async function reloadWeapon(item) {
  if (!item?.isOwner) return null;
  if (unlimitedAmmunition(item.system, currentCampaignRules().effects))
    return refuse(loc`Bottomless Clip supplies this weapon without a Reload.`);
  let plan;
  try {
    plan = reloadPlan(ammunitionState(item.system));
  } catch (error) {
    return refuse(`${item.name}: ${error.message}`);
  }
  await item.update({ "system.shotsLoaded": plan.shotsLoaded, "system.shotsSpare": plan.shotsSpare });
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: item.parent }),
    content: `<div class="spycraft2 chat-note"><p>${loc`Reload: ${esc(item.name)} takes ${plan.moved} ${countNoun(plan.moved, loc`shot`, loc`shots`)} — ${plan.shotsLoaded} loaded, ${plan.shotsSpare} in reserve. A half action.`}</p></div>`
  });
  return plan;
}

/** Restore a weapon's printed supply, between missions or when the GC hands out more. */
export async function resupplyWeapon(item) {
  if (!item?.isOwner) return null;
  try {
    const plan = resupplyPlan(ammunitionState(item.system));
    await item.update({ "system.shotsLoaded": plan.shotsLoaded, "system.shotsSpare": plan.shotsSpare });
  } catch (error) {
    return refuse(`${item.name}: ${error.message}`);
  }
  return true;
}
