/** The fixed ids of the lock items module/services/transactions.mjs creates on a character, one per lock scope. */
export const RESOURCE_LOCK_ID = "sc2ResourceLock1";
export const RULE_RESOURCE_LOCK_ID = "sc2RuleStateLk01";
export const GC_RESOURCE_LOCK_ID = "sc2GCResourceLk1";
export const JOURNAL_RESOURCE_LOCK_ID = "sc2OpJournalLk01";

export const boostCardScope = scope => typeof scope === "string" && /^sc2D[A-Za-z0-9]{12}$/.test(scope);
export const resourceScope = scope =>
  [RESOURCE_LOCK_ID, GC_RESOURCE_LOCK_ID, RULE_RESOURCE_LOCK_ID, JOURNAL_RESOURCE_LOCK_ID].includes(scope) ||
  boostCardScope(scope);
/** A live lock item (it carries a token), as opposed to an ordinary item that happens to reuse an id. */
export const isResourceLock = item =>
  resourceScope(item?.id ?? item?._id) && !!item.flags?.spycraft2?.resourceLock?.token;
