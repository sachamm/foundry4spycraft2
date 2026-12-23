/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Advisory rule-exception core, per-category GC logging settings, delta-scoped flag reader, and
 * Foundry v14 `_preCreate`/`_preUpdate` tamper guards (docs/design/player-experience.md §4.2, §5.3, §8.2, §9).
 */
import { canApprove } from "./approvals.mjs";
import { Refusal } from "./error-notices.mjs";
import { loc, locKey } from "./i18n.mjs";
import { deletionEntry } from "./rules/record-patch.mjs";
import { readSetting } from "./settings.mjs";

export const EXCEPTION_CATEGORIES = Object.freeze(
  Object.assign(Object.create(null), {
    dice: Object.freeze({
      key: "dice",
      setting: "exceptionLogDice",
      label: () => loc`Action dice`,
      settingName: () => locKey`Log rule overrides: Action dice`,
      settingHint: () =>
        locKey`Record manual action-die edits, below-zero spends and open-card boost undos in the rule-override log.`,
      manualDelta: true
    }),
    xp: Object.freeze({
      key: "xp",
      setting: "exceptionLogXp",
      label: () => loc`Experience points`,
      settingName: () => locKey`Log rule overrides: Experience points`,
      settingHint: () => locKey`Record direct manual XP edits outside GC mission settling in the rule-override log.`,
      manualDelta: true
    }),
    level: Object.freeze({
      key: "level",
      setting: "exceptionLogLevel",
      label: () => loc`Career Level`,
      settingName: () => locKey`Log rule overrides: Career Level`,
      settingHint: () => locKey`Record manual Career Level edits and off-window advancement in the rule-override log.`,
      manualDelta: true
    }),
    creation: Object.freeze({
      key: "creation",
      setting: "exceptionLogCreation",
      label: () => loc`Character creation`,
      settingName: () => locKey`Log rule overrides: Character creation`,
      settingHint: () =>
        locKey`Record out-of-catalog choices, point-buy or level-1 skill overrides in the rule-override log.`,
      manualDelta: false
    }),
    override: Object.freeze({
      key: "override",
      setting: "exceptionLogOverride",
      label: () => loc`Manual overrides`,
      settingName: () => locKey`Log rule overrides: Manual overrides`,
      settingHint: () =>
        locKey`Record overrides to calculated totals and out-of-bounds health or standing values in the rule-override log.`,
      manualDelta: false
    }),
    gear: Object.freeze({
      key: "gear",
      setting: "exceptionLogGear",
      label: () => loc`Mission gear and possessions`,
      settingName: () => locKey`Log rule overrides: Mission gear and possessions`,
      settingHint: () =>
        locKey`Record pick-pool deficits, over-Caliber items, Caliber drops and manual gear term edits in the rule-override log.`,
      manualDelta: false
    })
  })
);

export const PROTECTED_FLAG_KEYS = Object.freeze([
  "exceptionLog",
  "pendingExceptionBaseline",
  "gearApprovalRequests",
  "pendingMissionReports"
]);

export const EXCEPTION_LAST_SEEN_SETTING = "exceptionLogLastSeenAt";

/** Register the 6 GC-only world settings (all enabled by default) and GC client unread cursor. */
export function registerExceptionSettings(settings = globalThis.game?.settings) {
  if (!settings?.register) return;
  settings.register("spycraft2", "exceptionLogDice", {
    name: EXCEPTION_CATEGORIES.dice.settingName(),
    hint: EXCEPTION_CATEGORIES.dice.settingHint(),
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  settings.register("spycraft2", "exceptionLogXp", {
    name: EXCEPTION_CATEGORIES.xp.settingName(),
    hint: EXCEPTION_CATEGORIES.xp.settingHint(),
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  settings.register("spycraft2", "exceptionLogLevel", {
    name: EXCEPTION_CATEGORIES.level.settingName(),
    hint: EXCEPTION_CATEGORIES.level.settingHint(),
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  settings.register("spycraft2", "exceptionLogCreation", {
    name: EXCEPTION_CATEGORIES.creation.settingName(),
    hint: EXCEPTION_CATEGORIES.creation.settingHint(),
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  settings.register("spycraft2", "exceptionLogOverride", {
    name: EXCEPTION_CATEGORIES.override.settingName(),
    hint: EXCEPTION_CATEGORIES.override.settingHint(),
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  settings.register("spycraft2", "exceptionLogGear", {
    name: EXCEPTION_CATEGORIES.gear.settingName(),
    hint: EXCEPTION_CATEGORIES.gear.settingHint(),
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  settings.register("spycraft2", EXCEPTION_LAST_SEEN_SETTING, {
    scope: "client",
    config: false,
    type: Number,
    default: 0
  });
}

export function isExceptionLoggingEnabled(category) {
  const meta = Object.hasOwn(EXCEPTION_CATEGORIES, category) ? EXCEPTION_CATEGORIES[category] : null;
  if (!meta) return true;
  return readSetting(meta.setting, true) !== false;
}

/** Opaque, dot-safe key for Foundry flag maps (avoids `expandObject` nesting on dotted paths). */
export const encodeFieldKey = fieldPath => encodeURIComponent(String(fieldPath ?? "")).replaceAll(".", "%2E");

/**
 * Standardized delta-scoped flag reader (§9.3): synthetic unlinked token actors read strictly from
 * `actor.token.delta.flags.spycraft2` so base-actor flags never bleed onto unlinked tokens.
 */
export function deltaScopedFlags(actor) {
  if (!actor) return {};
  if (actor.isToken) return actor.token?.delta?.flags?.spycraft2 ?? {};
  return actor.flags?.spycraft2 ?? {};
}

export function randomEntryId() {
  const gen = globalThis.foundry?.utils?.randomID ?? globalThis.randomID;
  if (typeof gen === "function") return gen(16);
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

const BLOCKED_PROPS = new Set(["__proto__", "constructor", "prototype"]);
const getDocumentPath = (doc, path) => {
  if (!doc || !path) return undefined;
  const parts = String(path).split(".");
  if (parts.some(p => BLOCKED_PROPS.has(p))) return undefined;
  const getProp = globalThis.foundry?.utils?.getProperty;
  if (typeof getProp === "function") return getProp(doc, path);
  let current = doc;
  for (const seg of parts) {
    if (current == null || typeof current !== "object" || !(seg in current)) return undefined;
    current = current[seg];
  }
  return current;
};

const getAtPath = (object, path) => {
  if (!object || !path) return undefined;
  const parts = String(path).split(".");
  let current = object;
  for (let i = 0; i < parts.length; i++) {
    if (current == null || typeof current !== "object") return undefined;
    // Support flattened dot-keys in change objects.
    const rest = parts.slice(i).join(".");
    if (Object.hasOwn(current, rest)) return current[rest];
    let matched = false;
    for (let len = parts.length - i; len > 0; len--) {
      const prefix = parts.slice(i, i + len).join(".");
      if (Object.hasOwn(current, prefix)) {
        current = current[prefix];
        i += len - 1;
        matched = true;
        break;
      }
    }
    if (!matched) return undefined;
  }
  return current;
};

const isPlainObject = value => {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const hasOwnKeyOrPrefix = (object, prefix) => {
  if (!object || typeof object !== "object") return false;
  const dotPrefix = `${prefix}.`;
  const walk = (obj, currentPath) => {
    if (!obj || typeof obj !== "object") return false;
    for (const [k, v] of Object.entries(obj)) {
      const full = currentPath ? `${currentPath}.${k}` : k;
      if (full === prefix || full.startsWith(dotPrefix)) return true;
      if (prefix.startsWith(`${full}.`) && v && typeof v === "object") {
        if (walk(v, full)) return true;
      }
    }
    return false;
  };
  return walk(object, "");
};

const isForcedDeletion = value => {
  const Op = globalThis.foundry?.data?.operators?.ForcedDeletion;
  return Boolean(Op && value instanceof Op);
};
const isForcedReplacement = value => {
  const Op = globalThis.foundry?.data?.operators?.ForcedReplacement;
  return Boolean(Op && value instanceof Op);
};

const cleanSeg = seg => (seg.startsWith("-=") || seg.startsWith("==") ? seg.slice(2) : seg);

const hasOperator = (object, parentPath, key) => {
  if (!object || typeof object !== "object") return false;
  const targetParts = [...(parentPath ? parentPath.split(".") : []), key];
  const targetLast = targetParts.at(-1);
  const walk = (obj, prefixParts) => {
    if (!obj || typeof obj !== "object") return false;
    for (const [rawK, v] of Object.entries(obj)) {
      const segs = rawK.split(".");
      const nextParts = [...prefixParts, ...segs];
      if (nextParts.length >= targetParts.length) {
        const prefixMatch = targetParts.slice(0, -1).every((p, idx) => cleanSeg(nextParts[idx]) === p);
        const atTarget = nextParts[targetParts.length - 1];
        if (prefixMatch) {
          if (atTarget === `-=${targetLast}` || atTarget === `==${targetLast}`) return true;
          if (nextParts.length === targetParts.length && atTarget === targetLast && !isPlainObject(v)) {
            return true;
          }
        }
      }
      if (nextParts.length < targetParts.length && isPlainObject(v)) {
        const ancestorMatch = nextParts.every((p, idx) => cleanSeg(p) === targetParts[idx]);
        if (ancestorMatch && walk(v, nextParts)) return true;
      }
    }
    return false;
  };
  return walk(object, []);
};

/** Detect sibling ancestor/descendant key collisions (e.g. `"a"` alongside `"a.b"`) at any object level. */
function hasCollidingKeyPaths(obj) {
  if (!isPlainObject(obj)) return false;
  const entries = Object.entries(obj);
  const paths = entries.map(([k]) => k.split(".").map(cleanSeg));
  for (let i = 0; i < paths.length; i++) {
    for (let j = i + 1; j < paths.length; j++) {
      const a = paths[i];
      const b = paths[j];
      const minLen = Math.min(a.length, b.length);
      let samePrefix = true;
      for (let k = 0; k < minLen; k++) {
        if (a[k] !== b[k]) {
          samePrefix = false;
          break;
        }
      }
      if (samePrefix) return true;
    }
  }
  for (const [, v] of entries) {
    const unwrapped = isForcedReplacement(v) ? v.value : v;
    if (isPlainObject(unwrapped) && hasCollidingKeyPaths(unwrapped)) return true;
  }
  return false;
}

/** Recursively detect any `==`/`-=` key segment or `ForcedReplacement`/`ForcedDeletion` operator inside a value. */
function hasNestedOperator(value) {
  if (isForcedDeletion(value) || isForcedReplacement(value)) return true;
  if (!value || typeof value !== "object") return false;
  for (const [k, v] of Object.entries(value)) {
    if (k.split(".").some(s => s.startsWith("==") || s.startsWith("-="))) return true;
    if (hasNestedOperator(v)) return true;
  }
  return false;
}

/**
 * Find whether `changed` mutates `targetPath`, even when `==`/`-=` or `ForcedReplacement`/`ForcedDeletion`
 * appears on the target leaf or any ancestor segment, or when an ancestor replacement omits the child.
 */
function findSubmittedField(changed, targetPath) {
  const targetParts = String(targetPath).split(".");
  let found = false;
  let value = undefined;
  let usedOperator = false;
  let matchCount = 0;
  const walk = (obj, prefixParts, sawOp) => {
    if (!obj || typeof obj !== "object") return;
    for (const [rawK, v] of Object.entries(obj)) {
      const segs = rawK.split(".");
      const nextParts = [...prefixParts, ...segs];
      const segOp =
        segs.some(s => s.startsWith("==") || s.startsWith("-=")) || isForcedDeletion(v) || isForcedReplacement(v);
      const unwrapped = isForcedReplacement(v) ? v.value : v;
      if (nextParts.length === targetParts.length && targetParts.every((p, i) => cleanSeg(nextParts[i]) === p)) {
        found = true;
        matchCount += 1;
        value = isForcedDeletion(v) ? undefined : unwrapped;
        if (sawOp || segOp || hasNestedOperator(unwrapped)) usedOperator = true;
        continue;
      }
      if (nextParts.length > targetParts.length && targetParts.every((p, i) => cleanSeg(nextParts[i]) === p)) {
        found = true;
        matchCount += 1;
        value = undefined;
        usedOperator = true;
        continue;
      }
      if (nextParts.length < targetParts.length && nextParts.every((p, i) => cleanSeg(p) === targetParts[i])) {
        if (Array.isArray(unwrapped) && !isForcedDeletion(v)) {
          // A list is always written whole: the followed value is read from its place in the new list. A value
          // the new list no longer holds reads as undefined, which a caller compares with the start value.
          let at = unwrapped;
          for (const part of targetParts.slice(nextParts.length))
            at = at != null && typeof at === "object" && !BLOCKED_PROPS.has(part) ? at[part] : undefined;
          found = true;
          matchCount += 1;
          value = at;
          if (sawOp || segOp || hasNestedOperator(at)) usedOperator = true;
          continue;
        }
        if (isForcedDeletion(v) || !isPlainObject(unwrapped)) {
          found = true;
          matchCount += 1;
          value = undefined;
          usedOperator = true;
        } else {
          const beforeCount = matchCount;
          walk(unwrapped, nextParts, sawOp || segOp);
          if ((sawOp || segOp) && matchCount === beforeCount) {
            found = true;
            matchCount += 1;
            value = undefined;
            usedOperator = true;
          }
        }
      }
    }
  };
  walk(changed, [], false);
  return { found, value, usedOperator, conflict: matchCount > 1 };
}

/** Recursively check whether a mutation value contains nested `==` / `ForcedReplacement` or a normalized `status === "denied"`. */
function inspectNestedValue(value) {
  let hasReplacement = isForcedReplacement(value);
  let setsDenied = false;
  const walk = obj => {
    if (!obj || typeof obj !== "object") return;
    if (isForcedReplacement(obj)) {
      hasReplacement = true;
      if (obj.value === "denied") setsDenied = true;
      return;
    }
    for (const [k, v] of Object.entries(obj)) {
      const segs = k.split(".");
      if (segs.some(s => s.startsWith("==")) || isForcedReplacement(v)) hasReplacement = true;
      const leaf = cleanSeg(segs.at(-1));
      if (leaf === "status" && (v === "denied" || (isForcedReplacement(v) && v.value === "denied"))) {
        setsDenied = true;
      }
      if (v && typeof v === "object") walk(v);
    }
  };
  walk(value);
  return { hasReplacement, setsDenied };
}

/**
 * Extract all mutations under a given dot-path prefix grouped by normalized entry key,
 * preserving every branch without overwriting earlier mutations or mutating caller objects.
 */
function collectMapMutations(changed, mapPath) {
  const result = new Map();
  const push = (rawKey, val) => {
    const dotIdx = rawKey.indexOf(".");
    const topRaw = dotIdx === -1 ? rawKey : rawKey.slice(0, dotIdx);
    const subKey = dotIdx === -1 ? null : rawKey.slice(dotIdx + 1);
    const normKey = baseKeyOf(topRaw);
    if (!result.has(normKey)) result.set(normKey, []);
    result.get(normKey).push({ rawKey: topRaw, subKey, value: subKey ? { [subKey]: val } : val });
  };
  const walk = (obj, currentPath) => {
    if (!obj || typeof obj !== "object") return;
    for (const [k, v] of Object.entries(obj)) {
      const full = currentPath ? `${currentPath}.${k}` : k;
      if (full === mapPath) {
        if (isPlainObject(v)) {
          for (const [entryKey, entryVal] of Object.entries(v)) push(entryKey, entryVal);
        }
      } else if (full.startsWith(`${mapPath}.`)) {
        push(full.slice(mapPath.length + 1), v);
      } else if (mapPath.startsWith(`${full}.`) && isPlainObject(v)) {
        walk(v, full);
      }
    }
  };
  walk(changed, "");
  return result;
}

function valuesEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (a == null || b == null || typeof a !== "object" || typeof b !== "object") return false;
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime());
  }
  if (a instanceof Set || b instanceof Set) {
    if (!(a instanceof Set) || !(b instanceof Set) || a.size !== b.size) return false;
    for (const item of a) if (!b.has(item)) return false;
    return true;
  }
  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map) || !(b instanceof Map) || a.size !== b.size) return false;
    for (const [k, v] of a.entries()) if (!b.has(k) || !valuesEqual(v, b.get(k))) return false;
    return true;
  }
  if (a instanceof RegExp || b instanceof RegExp) {
    return a instanceof RegExp && b instanceof RegExp && a.source === b.source && a.flags === b.flags;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => valuesEqual(v, b[i]));
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(k => Object.hasOwn(b, k) && valuesEqual(a[k], b[k]));
}

/**
 * Whether two values of a followed field are the same. Every followed field is a number, and one that is not
 * stored (a skill with no points spent, a field with no start on record) reads as 0.
 */
const sameTracked = (a, b) => valuesEqual(a ?? 0, b ?? 0);

/** Materialize a nested map at `mapPath` when `changed` already carries a nested ancestor without dotted-key collisions. */
function ensureNestedMap(changed, mapPath) {
  const existing = getAtPath(changed, mapPath);
  if (isPlainObject(existing)) return existing;
  const parts = mapPath.split(".");
  if (!isPlainObject(changed[parts[0]])) return null;
  let probe = changed;
  for (const seg of parts) {
    if (Object.keys(probe).some(k => k.startsWith(`${seg}.`))) return null;
    if (!isPlainObject(probe[seg])) break;
    probe = probe[seg];
  }
  let cur = changed;
  for (const seg of parts) {
    if (!isPlainObject(cur[seg])) cur[seg] = {};
    cur = cur[seg];
  }
  return cur;
}

/** Write a stamped value cleanly, recursively removing ALL colliding flat/nested/mixed keys for `${mapPath}.${key}` and its descendants. */
function writeStampedEntry(changed, mapPath, key, value) {
  const targetParts = [...mapPath.split("."), key];
  const prune = (obj, prefixParts) => {
    if (!isPlainObject(obj)) return;
    for (const [rawK, v] of Object.entries(obj)) {
      const nextParts = [...prefixParts, ...rawK.split(".")];
      if (
        nextParts.length >= targetParts.length &&
        targetParts.every((p, idx) => {
          const seg = nextParts[idx];
          return seg === p || seg === `==${p}` || seg === `-=${p}`;
        })
      ) {
        delete obj[rawK];
        continue;
      }
      if (
        nextParts.length < targetParts.length &&
        nextParts.every((p, idx) => p === targetParts[idx]) &&
        isPlainObject(v)
      ) {
        prune(v, nextParts);
      }
    }
  };
  prune(changed, []);
  const nestedMap = ensureNestedMap(changed, mapPath);
  if (nestedMap) {
    nestedMap[key] = value;
  } else {
    changed[`${mapPath}.${key}`] = value;
  }
}

const isDeletionKey = (key, value) => key.startsWith("-=") || value === null || isForcedDeletion(value);
const isReplacementKey = (key, value) => key.startsWith("==") || isForcedReplacement(value);
const baseKeyOf = key => (key.startsWith("-=") || key.startsWith("==") ? key.slice(2) : key);
const setDeletion = (target, path) => {
  const [k, v] = deletionEntry(path);
  target[k] = v;
};

function setMapDeletion(changed, mapPath, key) {
  const nestedMap = ensureNestedMap(changed, mapPath);
  if (nestedMap) {
    delete nestedMap[key];
    const [dk, dv] = deletionEntry(key);
    nestedMap[dk] = dv;
  } else {
    setDeletion(changed, `${mapPath}.${key}`);
  }
}

/** Track `(options, resolvedActor)` pairs already guarded in the current update operation (avoids ActorDelta + Actor double-run). */
const guardedUpdateOps = new WeakMap();

/**
 * Strip protected flags on document creation (§9.3).
 * Allowed to persist only when `user?.isGM && (options?.keepId === true || options?.spycraft2?.internalRestore === true)`.
 */
export function stripProtectedFlagsOnCreate(
  data,
  options = {},
  user = globalThis.game?.user,
  { scope = "actor", doc = null } = {}
) {
  if (!data || typeof data !== "object") return false;
  if (user?.isGM && (options?.keepId === true || options?.spycraft2?.internalRestore === true)) return false;
  const rootParts = scope === "token" ? ["delta", "flags", "spycraft2"] : ["flags", "spycraft2"];
  let stripped = false;

  const walk = (obj, prefixParts) => {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
    for (const [rawK, v] of Object.entries(obj)) {
      const segs = rawK.split(".");
      const nextParts = [...prefixParts, ...segs];
      if (nextParts.length > rootParts.length) {
        const matchesRoot = rootParts.every((p, idx) => cleanSeg(nextParts[idx]) === p);
        const targetKey = nextParts[rootParts.length];
        const cleanKey = cleanSeg(targetKey);
        if (matchesRoot && PROTECTED_FLAG_KEYS.includes(cleanKey)) {
          delete obj[rawK];
          stripped = true;
          continue;
        }
      }
      if (nextParts.length <= rootParts.length && nextParts.every((p, idx) => cleanSeg(p) === rootParts[idx])) {
        const unwrapped = isForcedReplacement(v) ? v.value : v;
        if (unwrapped && typeof unwrapped === "object") walk(unwrapped, nextParts);
      }
    }
  };
  walk(data, []);

  const sourceFlags = scope === "token" ? doc?._source?.delta?.flags?.spycraft2 : doc?._source?.flags?.spycraft2;
  if (sourceFlags && typeof sourceFlags === "object") {
    for (const key of PROTECTED_FLAG_KEYS) {
      if (Object.hasOwn(sourceFlags, key)) stripped = true;
    }
  }
  return stripped;
}

/** Check whether a pending baseline entry represents an active rule conflict (§4.2, §9.3). */
export function isBaselineActiveConflict(entry, preValue, resolvedActor, isFieldRuleValid, changed = null) {
  if (!entry) return false;
  if (sameTracked(preValue, entry.baselineValue)) return false;
  const meta = Object.hasOwn(EXCEPTION_CATEGORIES, entry.category) ? EXCEPTION_CATEGORIES[entry.category] : null;
  if (meta?.manualDelta) return true;
  if (typeof isFieldRuleValid === "function") {
    return isFieldRuleValid(resolvedActor, entry.fieldPath, preValue, changed) !== true;
  }
  return true;
}

/** The log reason when someone other than the author of a change confirms it: the change stays the author's. */
export const confirmedByReason = (reason, user) =>
  [reason, user?.isGM ? loc`Confirmed by ${user?.name ?? ""} (GC).` : loc`Confirmed by ${user?.name ?? ""}.`]
    .filter(Boolean)
    .join(" ");

/** The log reason when another owner put a change back: the entry shows what was undone, and by whom. */
const revertedByReason = (reason, user) =>
  [reason, loc`Put back to the standard value by ${user?.name ?? ""}.`].filter(Boolean).join(" ");

/** Construct a flushed `exceptionLog` record directly from a verified stored baseline entry. */
function makeFlushedEntry(entry, resolvedActor, preValue, reason) {
  return {
    actorUuid: resolvedActor?.uuid ?? resolvedActor?.id ?? "",
    actorName: resolvedActor?.name ?? "",
    userId: entry.userId ?? "",
    userName: entry.userName ?? "",
    role: entry.role === "GC" ? "GC" : "Owner",
    at: Date.now(),
    category: entry.category ?? "override",
    label: entry.label ?? entry.fieldPath ?? "",
    before: entry.baselineValue,
    after: preValue,
    reason: reason ?? entry.reason ?? loc`Unconfirmed Edit-mode override`
  };
}

/**
 * Enforce §9.3 tamper, baseline-flush, possession-request, and pending-mission-report guards
 * across `SpycraftActor#_preUpdate` (`scope: "actor"`), `ActorDelta#_preUpdate` (`scope: "delta"`),
 * and `TokenDocument#_preUpdate` (`scope: "token"`).
 */
export function guardProtectedFlagsUpdate(
  targetDoc,
  changed,
  options = {},
  user = globalThis.game?.user,
  { scope = "actor", resolvedActor = targetDoc, isFieldRuleValid = null } = {}
) {
  if (!changed || typeof changed !== "object") return changed;
  const opKey = options && typeof options === "object" ? options : null;
  const actorKey =
    scope === "token" && targetDoc?.actorLink === true
      ? targetDoc
      : resolvedActor && typeof resolvedActor === "object"
        ? resolvedActor
        : targetDoc;
  const prevGuard = opKey && actorKey ? guardedUpdateOps.get(opKey)?.get(actorKey) : null;
  if (
    prevGuard &&
    prevGuard.scope !== scope &&
    (prevGuard.changed === changed || (prevGuard.scope === "token" && prevGuard.changed?.delta === changed))
  ) {
    return changed;
  }
  const isGM = !!user?.isGM;
  const rootPrefix = scope === "token" ? "delta.flags.spycraft2" : "flags.spycraft2";
  const flagsParent = scope === "token" ? "delta.flags" : "flags";
  const deltaParent = scope === "token" ? "delta" : "";
  const existing =
    scope === "token"
      ? (targetDoc?.delta?.flags?.spycraft2 ?? {})
      : scope === "delta"
        ? (targetDoc?.flags?.spycraft2 ?? {})
        : deltaScopedFlags(resolvedActor);

  const hasAnyProtected = PROTECTED_FLAG_KEYS.some(k => existing[k] && Object.keys(existing[k]).length > 0);
  const touchesAnyProtected =
    hasOwnKeyOrPrefix(changed, rootPrefix) ||
    PROTECTED_FLAG_KEYS.some(k => hasOperator(changed, rootPrefix, k)) ||
    hasOperator(changed, flagsParent, "spycraft2") ||
    hasOperator(changed, deltaParent, "flags") ||
    (scope === "token" && hasOperator(changed, "", "delta"));
  const trackedRoots = Object.values(existing.pendingExceptionBaseline ?? {})
    .map(e => String(e?.fieldPath ?? "").split(".")[0])
    .filter(Boolean);
  const touchesProtectedAncestor =
    hasOwnKeyOrPrefix(changed, "flags") ||
    (scope === "token" && (hasOwnKeyOrPrefix(changed, "delta") || hasOwnKeyOrPrefix(changed, "actorLink")));
  const touchesTrackedRoot = trackedRoots.some(root =>
    hasOwnKeyOrPrefix(changed, scope === "token" ? `delta.${root}` : root)
  );

  // 1. Whole-map, ancestor-operator, colliding-path, and non-recursive tamper guards for non-GM users.
  if (!isGM) {
    if ((hasAnyProtected || touchesAnyProtected) && hasCollidingKeyPaths(changed)) {
      throw new Refusal(loc`Conflicting nested and dotted update keys are not allowed.`);
    }
    if (
      options?.recursive === false &&
      (touchesAnyProtected || (hasAnyProtected && touchesProtectedAncestor) || touchesTrackedRoot)
    ) {
      throw new Refusal(loc`Protected rule-override records cannot be replaced in bulk.`);
    }
    if (scope === "token" && hasOperator(changed, "", "delta")) {
      throw new Refusal(loc`Protected rule-override records cannot be deleted or replaced.`);
    }
    if (scope === "token" && targetDoc?.actorLink !== true && hasAnyProtected) {
      const linkHit = findSubmittedField(changed, "actorLink");
      const isTruthyLink =
        linkHit.usedOperator ||
        (typeof linkHit.value === "string"
          ? !["", "false", "0"].includes(linkHit.value.trim().toLowerCase())
          : Boolean(linkHit.value));
      if (linkHit.found && isTruthyLink) {
        throw new Refusal(loc`Unlinked tokens with rule-override records cannot be linked by a player.`);
      }
    }
    if (hasOperator(changed, deltaParent, "flags") || hasOperator(changed, flagsParent, "spycraft2")) {
      throw new Refusal(loc`Protected rule-override records cannot be deleted or replaced.`);
    }
    for (const mapKey of PROTECTED_FLAG_KEYS) {
      if (hasOperator(changed, rootPrefix, mapKey)) {
        throw new Refusal(loc`Protected rule-override records cannot be deleted or replaced.`);
      }
    }
  }

  // 2. `pendingMissionReports`: strictly GM-only mutations.
  const reportsPath = `${rootPrefix}.pendingMissionReports`;
  if (!isGM && (hasOwnKeyOrPrefix(changed, reportsPath) || hasOperator(changed, rootPrefix, "pendingMissionReports"))) {
    throw new Refusal(loc`Only the GC can update pending mission report status.`);
  }

  // 3. `gearApprovalRequests`: transition guards (§5.3) — validate every collected mutation branch.
  const gearReqPath = `${rootPrefix}.gearApprovalRequests`;
  const existingGearReqs = existing.gearApprovalRequests ?? {};
  const gearMutations = collectMapMutations(changed, gearReqPath);
  if (!isGM && gearMutations.size > 0) {
    const approver = resolvedActor ? canApprove(resolvedActor, user) : false;
    for (const [key, entries] of gearMutations.entries()) {
      const prev = existingGearReqs[key];
      for (const { rawKey, subKey, value } of entries) {
        const deleting = !subKey && isDeletionKey(rawKey, value);
        const nested = inspectNestedValue(value);
        if (isReplacementKey(rawKey, value) || nested.hasReplacement || (!deleting && hasNestedOperator(value))) {
          throw new Refusal(loc`Possession request records cannot be replaced in bulk.`);
        }
        if (prev?.status === "denied" || (!deleting && (value?.status === "denied" || nested.setsDenied))) {
          throw new Refusal(loc`Only the GC can reopen or set a declined possession decision.`);
        }
        if (!approver) {
          if (deleting) {
            if (prev?.status !== "pending") {
              throw new Refusal(loc`Only pending possession requests can be withdrawn.`);
            }
          } else if (prev || value?.status !== "pending") {
            throw new Refusal(loc`Only new pending possession requests can be submitted.`);
          }
        }
      }
    }
  }

  // 4. `exceptionLog`: append-only for non-GM owners; stamp active user on fresh entries.
  const logPath = `${rootPrefix}.exceptionLog`;
  const existingLog = existing.exceptionLog ?? {};
  const logMutations = collectMapMutations(changed, logPath);
  const appendedLogKeys = new Set();
  for (const [key, entries] of logMutations.entries()) {
    let anyAppended = false;
    for (const { rawKey, subKey, value } of entries) {
      const deleting = !subKey && isDeletionKey(rawKey, value);
      if (!isGM) {
        if (deleting || isReplacementKey(rawKey, value)) {
          throw new Refusal(loc`Rule-override log entries cannot be deleted or replaced.`);
        }
        if (Object.hasOwn(existingLog, key)) {
          throw new Refusal(loc`Existing rule-override log entries cannot be modified.`);
        }
        if (
          subKey ||
          entries.length > 1 ||
          !isPlainObject(value) ||
          hasNestedOperator(value) ||
          Object.keys(value).some(k => k.includes("."))
        ) {
          throw new Refusal(loc`Rule-override log entries must be structured records.`);
        }
        writeStampedEntry(changed, logPath, key, {
          category: value.category,
          label: value.label ?? "",
          before: value.before,
          after: value.after,
          reason: value.reason ?? "",
          actorUuid: resolvedActor?.uuid ?? resolvedActor?.id ?? "",
          actorName: resolvedActor?.name ?? "",
          userId: user?.id ?? "",
          userName: user?.name ?? "",
          role: "Owner",
          at: Date.now()
        });
      }
      if (!deleting) anyAppended = true;
    }
    if (anyAppended) appendedLogKeys.add(key);
  }

  // 5. `pendingExceptionBaseline`: capture, cross-author handoff, GM/Play flush, and clear guards.
  const basePath = `${rootPrefix}.pendingExceptionBaseline`;
  const existingBaselines = existing.pendingExceptionBaseline ?? {};
  const baseMutations = collectMapMutations(changed, basePath);
  const isEditBatch = options?.spycraft2?.editBatch === true;
  const isRelativeUpdate = options?.spycraft2?.relativeUpdate === true;
  const isAbsoluteReset = options?.spycraft2?.absoluteReset === true;
  const isRevertToStandard = options?.spycraft2?.revertToStandard === true;
  const fieldPrefix = scope === "token" ? "delta." : "";

  const appendFlushed = (entry, preValue, reason) => {
    if (!isExceptionLoggingEnabled(entry.category)) return null;
    const entryId = randomEntryId();
    writeStampedEntry(changed, logPath, entryId, makeFlushedEntry(entry, resolvedActor, preValue, reason));
    return entryId;
  };

  // Validate explicit baseline mutations from non-GM callers.
  const usedCondBKeys = new Set();
  for (const [key, entries] of baseMutations.entries()) {
    const prev = existingBaselines[key];
    if (!isGM && entries.length > 1) {
      throw new Refusal(loc`Pending rule-override baselines cannot receive conflicting mutations.`);
    }
    for (const { rawKey, subKey, value } of entries) {
      const deleting = !subKey && isDeletionKey(rawKey, value);
      if (!isGM) {
        if (isReplacementKey(rawKey, value)) {
          throw new Refusal(loc`Pending rule-override baselines cannot be replaced.`);
        }
        if (!deleting) {
          if (
            subKey ||
            !isPlainObject(value) ||
            hasNestedOperator(value) ||
            Object.keys(value).some(k => k.includes("."))
          ) {
            throw new Refusal(loc`Pending rule-override baselines must be plain records.`);
          }
          if (!prev) {
            const fieldPath = value.fieldPath;
            if (!fieldPath || typeof fieldPath !== "string") {
              throw new Refusal(loc`Pending rule-override baselines require a field path.`);
            }
            const preVal = getDocumentPath(resolvedActor, fieldPath);
            writeStampedEntry(changed, basePath, key, {
              fieldPath,
              category: value.category,
              label: value.label ?? "",
              reason: value.reason ?? "",
              baselineValue: preVal ?? 0,
              userId: user?.id ?? "",
              userName: user?.name ?? "",
              role: "Owner",
              at: Date.now()
            });
          } else if (isEditBatch && user?.id && user.id !== prev.userId) {
            const preVal = getDocumentPath(resolvedActor, prev.fieldPath);
            if (isBaselineActiveConflict(prev, preVal, resolvedActor, isFieldRuleValid, changed)) {
              appendFlushed(prev, preVal);
            }
            writeStampedEntry(changed, basePath, key, {
              fieldPath: prev.fieldPath,
              category: prev.category,
              label: prev.label ?? "",
              reason: value.reason ?? prev.reason ?? "",
              baselineValue: preVal ?? 0,
              userId: user.id,
              userName: user.name ?? "",
              role: "Owner",
              at: Date.now()
            });
          } else {
            throw new Refusal(loc`Existing pending rule-override baselines cannot be modified.`);
          }
        } else if (prev) {
          // Non-GM clearing an existing pending baseline entry: resolve tracked field with findSubmittedField.
          const preVal = getDocumentPath(resolvedActor, prev.fieldPath);
          const hit = findSubmittedField(changed, `${fieldPrefix}${prev.fieldPath}`);
          if (hit.found && (hit.usedOperator || hit.conflict)) {
            throw new Refusal(loc`Tracked rule-override fields cannot be replaced with update operators.`);
          }
          const postVal = hit.found ? hit.value : preVal;
          const sameAuthor = Boolean(user?.id && user.id === prev.userId);
          const explicitRevert = (isEditBatch || isRevertToStandard) && sameAuthor;
          const condA =
            sameTracked(postVal, prev.baselineValue) && (sameTracked(preVal, prev.baselineValue) || explicitRevert);
          const flushNamed = options?.spycraft2?.flushBaselineKeys?.includes?.(key) === true;
          // A log entry a player submits is always stamped as theirs, so it never settles another owner's record
          // that this save hands over to be flushed: that one gets its own entry, under its author.
          const matchedLogKey = [...appendedLogKeys].find(k => {
            if (usedCondBKeys.has(k) || (flushNamed && !sameAuthor)) return false;
            const rec = getAtPath(changed, `${logPath}.${k}`);
            return (
              rec &&
              rec.category === prev.category &&
              sameTracked(rec.before, prev.baselineValue) &&
              sameTracked(rec.after, postVal)
            );
          });
          // Another owner's Revert to standard puts the field back where it started. The override it undoes is
          // still noted under its author's name, so one owner cannot quietly erase what another did.
          const revertedByOther =
            flushNamed && isRevertToStandard && !sameAuthor && hit.found && sameTracked(postVal, prev.baselineValue);
          const canFlushBaseline = Boolean(
            (flushNamed && (!hit.found || sameTracked(postVal, preVal))) || revertedByOther
          );
          const condB = Boolean(canFlushBaseline || matchedLogKey);
          if (matchedLogKey) usedCondBKeys.add(matchedLogKey);
          const condC = !isExceptionLoggingEnabled(prev.category);
          const meta = Object.hasOwn(EXCEPTION_CATEGORIES, prev.category) ? EXCEPTION_CATEGORIES[prev.category] : null;
          const condD =
            !meta?.manualDelta &&
            typeof isFieldRuleValid === "function" &&
            isFieldRuleValid(resolvedActor, prev.fieldPath, postVal, changed) === true;

          if (!condA && !condB && !condC && !condD) {
            throw new Refusal(loc`Unconfirmed rule overrides must be confirmed or reverted before clearing.`);
          }
          if (
            !matchedLogKey &&
            canFlushBaseline &&
            isBaselineActiveConflict(prev, preVal, resolvedActor, isFieldRuleValid, changed)
          ) {
            appendFlushed(
              prev,
              preVal,
              sameAuthor ? undefined : (revertedByOther ? revertedByReason : confirmedByReason)(prev.reason, user)
            );
          }
        }
      } else if (
        isEditBatch &&
        prev &&
        !deleting &&
        !subKey &&
        isPlainObject(value) &&
        user?.id &&
        user.id !== prev.userId
      ) {
        const preVal = getDocumentPath(resolvedActor, prev.fieldPath);
        if (isBaselineActiveConflict(prev, preVal, resolvedActor, isFieldRuleValid, changed)) {
          appendFlushed(prev, preVal);
        }
        writeStampedEntry(changed, basePath, key, {
          ...value,
          fieldPath: prev.fieldPath,
          category: prev.category,
          label: prev.label,
          baselineValue: preVal ?? 0,
          userId: user.id,
          userName: user.name ?? "",
          role: "GC",
          at: Date.now()
        });
      }
    }
  }

  // Automatic reconciliation when an update mutates a field that currently has a pending baseline entry.
  for (const [key, entry] of Object.entries(existingBaselines)) {
    if (!entry?.fieldPath) continue;
    // Skip if already explicitly mutated above (baseMutations is keyed by normalized key).
    if (baseMutations.has(key)) continue;
    const hit = findSubmittedField(changed, `${fieldPrefix}${entry.fieldPath}`);
    if (!hit.found) continue;
    if (!isGM && (hit.usedOperator || hit.conflict)) {
      throw new Refusal(loc`Tracked rule-override fields cannot be replaced with update operators.`);
    }
    const submittedVal = hit.value;
    const preVal = getDocumentPath(resolvedActor, entry.fieldPath);
    // A sheet save sends its whole form: a followed field sent back unchanged, still away from where it started,
    // is not a change to reconcile. A relative update or a reset names the field on purpose and still settles it.
    if (
      !isRelativeUpdate &&
      !isAbsoluteReset &&
      !hit.usedOperator &&
      !hit.conflict &&
      sameTracked(submittedVal, preVal) &&
      !sameTracked(submittedVal, entry.baselineValue)
    )
      continue;

    if (isEditBatch) {
      if (user?.id && user.id === entry.userId) {
        // Same-author Edit save: clear immediately if returned to baselineValue; otherwise preserve baseline.
        if (sameTracked(submittedVal, entry.baselineValue)) {
          setMapDeletion(changed, basePath, key);
        }
      } else {
        // Cross-author Edit save: flush prior author's active conflict and re-baseline for new author.
        if (isBaselineActiveConflict(entry, preVal, resolvedActor, isFieldRuleValid, changed)) {
          appendFlushed(entry, preVal);
        }
        writeStampedEntry(changed, basePath, key, {
          ...entry,
          baselineValue: preVal ?? 0,
          userId: user?.id ?? "",
          userName: user?.name ?? "",
          role: isGM ? "GC" : "Owner",
          at: Date.now()
        });
      }
      continue;
    }

    if (isGM) {
      // Non-editBatch GM update: relativeUpdate takes precedence over postValue === baselineValue.
      if (isRelativeUpdate) {
        if (isBaselineActiveConflict(entry, preVal, resolvedActor, isFieldRuleValid, changed)) {
          appendFlushed(entry, preVal);
        }
        setMapDeletion(changed, basePath, key);
      } else if (isAbsoluteReset || sameTracked(submittedVal, entry.baselineValue)) {
        setMapDeletion(changed, basePath, key);
      } else {
        if (isBaselineActiveConflict(entry, preVal, resolvedActor, isFieldRuleValid, changed)) {
          appendFlushed(entry, preVal);
        }
        setMapDeletion(changed, basePath, key);
      }
    } else {
      // Non-editBatch Play action by non-GM Owner: flush active prior Edit conflict (even if landing on baselineValue).
      if (isBaselineActiveConflict(entry, preVal, resolvedActor, isFieldRuleValid, changed)) {
        appendFlushed(entry, preVal);
      }
      setMapDeletion(changed, basePath, key);
    }
  }

  if (opKey && actorKey) {
    let seen = guardedUpdateOps.get(opKey);
    if (!seen) {
      seen = new WeakMap();
      guardedUpdateOps.set(opKey, seen);
    }
    seen.set(actorKey, { scope, changed });
  }
  return changed;
}

/** Build an atomic update payload committing confirmed overrides and clearing baseline keys. */
export function buildExceptionCommitPatch(
  actor,
  items = [],
  { user = globalThis.game?.user, clearBaselineKeys = [] } = {}
) {
  const patch = {};
  const role = user?.isGM ? "GC" : "Owner";
  for (const item of items) {
    if (!item || !isExceptionLoggingEnabled(item.category)) continue;
    const id = randomEntryId();
    // `item.author` is the stored author of a change that someone else confirms: the entry stays theirs and names
    // who confirmed it. Only the GC's write keeps it; the update guard stamps a player's entry as that player's.
    const author = item.author?.userId && item.author.userId !== user?.id ? item.author : null;
    patch[`flags.spycraft2.exceptionLog.${id}`] = {
      actorUuid: actor?.uuid ?? actor?.id ?? "",
      actorName: actor?.name ?? "",
      userId: author ? author.userId : (user?.id ?? ""),
      userName: author ? (author.userName ?? "") : (user?.name ?? ""),
      role: author ? (author.role === "GC" ? "GC" : "Owner") : role,
      at: Date.now(),
      category: item.category,
      label: item.label ?? "",
      before: item.before,
      after: item.after,
      reason: author ? confirmedByReason(item.reason ?? "", user) : (item.reason ?? "")
    };
  }
  for (const key of clearBaselineKeys) {
    setDeletion(patch, `flags.spycraft2.pendingExceptionBaseline.${key}`);
  }
  return patch;
}

/** Read confirmed `exceptionLog` entries for one actor (newest-first, delta-scoped). */
export function actorExceptionLog(actor) {
  const map = deltaScopedFlags(actor).exceptionLog ?? {};
  return Object.entries(map)
    .filter(([, row]) => row && typeof row === "object")
    .map(([entryId, row]) => ({
      entryId,
      ...row,
      actorUuid: actor?.uuid || row.actorUuid || "",
      actorName: row.actorName || actor?.name || ""
    }))
    .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
}

/** Read active-conflict `pendingExceptionBaseline` entries for one actor (delta-scoped). */
export function actorPendingBaselines(actor, { isFieldRuleValid = null } = {}) {
  const map = deltaScopedFlags(actor).pendingExceptionBaseline ?? {};
  const list = [];
  for (const [keyId, entry] of Object.entries(map)) {
    if (!entry?.fieldPath) continue;
    const current = getDocumentPath(actor, entry.fieldPath);
    if (!isBaselineActiveConflict(entry, current, actor, isFieldRuleValid)) continue;
    list.push({
      keyId,
      ...entry,
      actorUuid: actor?.uuid ?? actor?.id ?? "",
      actorName: actor?.name ?? "",
      current
    });
  }
  return list.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
}

/**
 * Aggregate confirmed `exceptionLog` and active-conflict `pendingExceptionBaseline` entries across
 * `game.actors` and unlinked tokens across `game.scenes` (§9.3), deduplicated by `[actorUuid, entryId]`.
 */
export function collectAllExceptionEntries({
  actors = globalThis.game?.actors ?? [],
  scenes = globalThis.game?.scenes ?? [],
  actorUuid = null,
  isFieldRuleValid = null
} = {}) {
  const seenActors = new Set();
  const pool = [];
  for (const actor of actors) {
    const uuid = actor?.uuid ?? actor?.id;
    if (!uuid || seenActors.has(uuid)) continue;
    seenActors.add(uuid);
    pool.push(actor);
  }
  for (const scene of scenes) {
    for (const token of scene?.tokens ?? []) {
      if (token?.actorLink) continue;
      const deltaFlags = token?.delta?.flags?.spycraft2;
      const hasDeltaEntries =
        (deltaFlags?.exceptionLog && Object.keys(deltaFlags.exceptionLog).length > 0) ||
        (deltaFlags?.pendingExceptionBaseline && Object.keys(deltaFlags.pendingExceptionBaseline).length > 0);
      if (!hasDeltaEntries) continue;
      const synthetic = token?.actor;
      const uuid = synthetic?.uuid;
      if (!uuid || seenActors.has(uuid)) continue;
      seenActors.add(uuid);
      pool.push(synthetic);
    }
  }

  const seenLogKeys = new Set();
  const confirmed = [];
  const unconfirmed = [];

  for (const actor of pool) {
    const uuid = actor?.uuid ?? actor?.id ?? "";
    if (actorUuid && uuid !== actorUuid) continue;
    for (const row of actorExceptionLog(actor)) {
      const dedupeKey = `${row.actorUuid || uuid}::${row.entryId}`;
      if (seenLogKeys.has(dedupeKey)) continue;
      seenLogKeys.add(dedupeKey);
      confirmed.push(row);
    }
    for (const pending of actorPendingBaselines(actor, { isFieldRuleValid })) {
      unconfirmed.push(pending);
    }
  }

  confirmed.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  unconfirmed.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  return { confirmed, unconfirmed };
}

/** Count unread confirmed entries (`at > lastSeenAt`) plus active unconfirmed baselines. */
export function countUnreadExceptions({
  actors = globalThis.game?.actors ?? [],
  scenes = globalThis.game?.scenes ?? [],
  lastSeenAt = readSetting(EXCEPTION_LAST_SEEN_SETTING, 0),
  isFieldRuleValid = null
} = {}) {
  const { confirmed, unconfirmed } = collectAllExceptionEntries({ actors, scenes, isFieldRuleValid });
  const cutoff = Number(lastSeenAt) || 0;
  const unreadConfirmed = confirmed.filter(row => (Number(row.at) || 0) > cutoff).length;
  return unreadConfirmed + unconfirmed.length;
}
