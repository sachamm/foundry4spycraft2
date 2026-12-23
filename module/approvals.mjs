import { Refusal } from "./error-notices.mjs";
import { readSetting } from "./settings.mjs";
import { loc } from "./i18n.mjs";

export const ITEM_APPROVALS = [
  "possessionApproved",
  "contactThemeConfirmed",
  "manualPrerequisitesConfirmed",
  "historicalPrerequisitesConfirmed"
];
const isItem = document =>
  document?.documentName === "Item" ||
  ["gear", "feat", "weapon", "armor", "class", "origin"].includes(document?.type) ||
  document?.parent?.documentName === "Actor";

/** This setting delegates only confirmations on the owner's PC, never GC tools or world documents. */
export function canApprove(document, user = globalThis.game?.user) {
  if (user?.isGM) return true;
  const actor = isItem(document) ? document.parent : document;
  return !!(
    user?.id &&
    actor?.type === "agent" &&
    actor.testUserPermission?.(user, "OWNER") === true &&
    ownerApprovalsEnabled()
  );
}

/**
 * The setting as it applies now. Until a GC's start writes it (pinOwnerApprovalsDefault), a world from an earlier
 * version keeps the old default, off, even though the registered default is on.
 */
function ownerApprovalsEnabled(settings = globalThis.game?.settings) {
  if (readSetting("ownerApprovals", false) !== true) return false;
  const world = settings?.storage?.get?.("world");
  if (typeof world?.getSetting !== "function" || world.getSetting("spycraft2.ownerApprovals")) return true;
  return !(Number(readSetting("schemaVersion", 0)) > 0);
}

/**
 * Owner approvals are on by default for new worlds only. A world this system ran in before (its schema version is
 * already stored) keeps the old default, off, until its GC turns the setting on, so an update never hands players
 * new approval rights by itself. The choice is written once, so later starts leave it alone. Run on the lead GC's
 * client before the world migrations raise the schema version.
 */
export async function pinOwnerApprovalsDefault(settings = globalThis.game?.settings) {
  const world = settings?.storage?.get?.("world");
  if (typeof world?.getSetting !== "function" || world.getSetting("spycraft2.ownerApprovals")) return null;
  const earlierWorld = Number(settings.get("spycraft2", "schemaVersion")) > 0;
  await settings.set("spycraft2", "ownerApprovals", !earlierWorld);
  return !earlierWorld;
}

const at = (object, path) => {
  const parts = path.split(".");
  for (let count = parts.length; count > 0; count--) {
    const prefix = parts.slice(0, count).join(".");
    if (Object.hasOwn(object ?? {}, prefix))
      return count === parts.length ? object[prefix] : at(object[prefix], parts.slice(count).join("."));
  }
};
const supplied = (object, path) => at(object, path) !== undefined;

export function approvalHistory(document) {
  return Object.entries(document.flags?.spycraft2?.approvalAudit ?? {}).flatMap(([key, row]) =>
    row && typeof row.userId === "string" && Number.isFinite(row.at)
      ? [
          {
            field:
              {
                possessionApproved: loc`Possession`,
                contactThemeConfirmed: loc`Contact theme`,
                manualPrerequisitesConfirmed: loc`Manual prerequisites`,
                historicalPrerequisitesConfirmed: loc`Acquisition history`
              }[key] ?? loc`Contact approval`,
            text: row.approved
              ? loc`Approved by ${row.userName || row.userId} on ${new Date(row.at).toLocaleString()}`
              : loc`Approval cleared by ${row.userName || row.userId} on ${new Date(row.at).toLocaleString()}`
          }
        ]
      : []
  );
}

/** Validate the submitted values before derived acquisition checks run; stamp the actual initiating user. */
export function approvalUpdate(document, changed, user, { creating = false } = {}) {
  user ??= globalThis.game?.user;
  const item = isItem(document);
  const before = creating ? {} : (document.system ?? {});
  const changes = [];
  if (item) {
    for (const field of ITEM_APPROVALS) {
      const value = supplied(changed, `system.-=${field}`) ? false : at(changed, `system.${field}`);
      if (value !== undefined && typeof value !== "boolean")
        throw new Refusal(loc`Approval boxes require a boolean value.`);
      if (value !== undefined && value !== before[field] && (value === true || before[field] === true))
        changes.push({ key: field, value: value === true });
    }
  } else if (document.type === "agent") {
    const contacts = at(changed, "system.contacts");
    const indices = new Set([
      ...Object.keys(before.contacts ?? {}),
      ...Object.keys(contacts ?? {}),
      ...Object.keys(changed).flatMap(key => /^system\.contacts\.(\d+)/.exec(key)?.[1] ?? [])
    ]);
    for (const index of indices) {
      const row = before.contacts?.[index] ?? {};
      const path = `system.contacts.${index}.networkingFeatConfirmed`,
        value = at(changed, path);
      if (value !== undefined && typeof value !== "boolean")
        throw new Refusal(loc`Approval boxes require a boolean value.`);
      if (
        value !== undefined &&
        value !== row.networkingFeatConfirmed &&
        (value === true || row.networkingFeatConfirmed === true)
      )
        changes.push({ key: `contact:${index}:networkingFeatConfirmed`, value: value === true });
    }
  }
  // An owner may always give up their own Possession approval (it only ever costs them): a changed item is
  // revoked this way (player-experience.md 5.3). Granting one still needs the right to approve.
  const ownRevocation =
    item &&
    changes.every(entry => entry.key === "possessionApproved" && entry.value === false) &&
    document.parent?.testUserPermission?.(user, "OWNER") === true;
  if (changes.length && !ownRevocation && !canApprove(document, user))
    throw new Refusal(loc`Only the GC can change these approvals unless owner approvals are enabled for your PC.`);
  const auditPath = "flags.spycraft2.approvalAudit";
  if (
    !user?.isGM &&
    (supplied(changed, auditPath) ||
      supplied(changed, "flags.spycraft2.-=approvalAudit") ||
      (document.flags?.spycraft2?.approvalAudit &&
        (supplied(changed, "flags.-=spycraft2") || supplied(changed, "-=flags"))) ||
      Object.keys(changed).some(key => key.startsWith(`${auditPath}.`)))
  )
    throw new Refusal(loc`Approval records are written by the approval control.`);
  for (const entry of changes) {
    const key = encodeURIComponent(entry.key).replaceAll(".", "%2E");
    changed[`${auditPath}.${key}`] = {
      userId: user.id,
      userName: user.name ?? "",
      approved: entry.value,
      at: Date.now(),
      delegated: !user.isGM
    };
  }
  return changed;
}

/** Actor imports embed initial items without necessarily calling each item's creation hook. */
export function creationApprovals(document, data, user) {
  const patch = approvalUpdate(document, { ...data }, user, { creating: true });
  const prefix = "flags.spycraft2.approvalAudit.";
  const records = Object.fromEntries(
    Object.entries(patch)
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => [key.slice(prefix.length), value])
  );
  const result = { ...data };
  if (Object.keys(records).length)
    result.flags = {
      ...data.flags,
      spycraft2: { ...data.flags?.spycraft2, approvalAudit: { ...data.flags?.spycraft2?.approvalAudit, ...records } }
    };
  if (!isItem(document) && Array.isArray(data.items))
    result.items = data.items.map(item =>
      creationApprovals({ documentName: "Item", type: item.type, parent: document }, item, user)
    );
  return result;
}
