/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Pure wire-privacy payload diffing and secret-leak scanning helpers for Gate 2.
 * Compares observed client payloads against a captured core-replication baseline
 * and flags any unauthorized private adjudication data.
 */

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** Flatten a JSON-serializable structure into dot-path -> primitive/summary entries. */
export function flattenPayload(value, prefix = "", out = new Map(), depth = 0) {
  if (depth > 12) {
    out.set(prefix || "$", "[max-depth]");
    return out;
  }
  if (value === null || value === undefined || typeof value !== "object") {
    out.set(prefix || "$", value);
    return out;
  }
  if (Array.isArray(value)) {
    if (!value.length) {
      out.set(prefix || "$", "[]");
      return out;
    }
    for (let i = 0; i < value.length; i++) {
      flattenPayload(value[i], prefix ? `${prefix}[${i}]` : `[${i}]`, out, depth + 1);
    }
    return out;
  }
  const keys = Object.keys(value);
  if (!keys.length) {
    out.set(prefix || "$", "{}");
    return out;
  }
  for (const key of keys) {
    const nextPrefix = prefix ? `${prefix}.${key}` : key;
    flattenPayload(value[key], nextPrefix, out, depth + 1);
  }
  return out;
}

/** Compute added and changed paths between a baseline snapshot and an observed snapshot. */
export function diffCapturedPayloads(baseline, observed) {
  const baseMap = flattenPayload(baseline ?? {});
  const obsMap = flattenPayload(observed ?? {});
  const added = [];
  const changed = [];
  const removed = [];

  for (const [path, val] of obsMap.entries()) {
    if (!baseMap.has(path)) {
      added.push({ path, value: val });
    } else if (baseMap.get(path) !== val) {
      changed.push({ path, before: baseMap.get(path), after: val });
    }
  }
  for (const [path, val] of baseMap.entries()) {
    if (!obsMap.has(path)) {
      removed.push({ path, before: val });
    }
  }
  return { added, changed, removed };
}

/**
 * Scan any captured payload (documents, settings, flags, socket frames, storage, DOM)
 * for forbidden secret values or forbidden key patterns that must not reach an unauthorized client.
 *
 * `secrets`: array of `{ label, value?, valuePattern?, keyPattern?, allowPaths? }`
 */
export function scanForForbiddenSecrets(payload, secrets = []) {
  const flat = flattenPayload(payload ?? {});
  const findings = [];

  for (const [path, val] of flat.entries()) {
    const strVal = val === null || val === undefined ? "" : String(val);
    for (const secret of secrets) {
      if (secret.allowPaths?.some(p => (p instanceof RegExp ? p.test(path) : path.includes(p)))) {
        continue;
      }
      if (secret.keyPattern) {
        const re =
          secret.keyPattern instanceof RegExp
            ? new RegExp(secret.keyPattern.source, secret.keyPattern.flags.replace(/[gy]/g, ""))
            : new RegExp(secret.keyPattern, "i");
        if (re.test(path) && val !== null && val !== undefined && val !== "" && val !== false) {
          findings.push({
            label: secret.label,
            kind: "key",
            path,
            value: strVal.slice(0, 120)
          });
          continue;
        }
      }
      if (secret.valuePattern) {
        const re =
          secret.valuePattern instanceof RegExp
            ? new RegExp(secret.valuePattern.source, secret.valuePattern.flags.replace(/[gy]/g, ""))
            : new RegExp(secret.valuePattern);
        if (re.test(strVal) || re.test(path)) {
          findings.push({
            label: secret.label,
            kind: re.test(strVal) ? "value-pattern" : "key-path-pattern",
            path,
            value: strVal.slice(0, 120)
          });
          continue;
        }
      }
      if (secret.value !== undefined && secret.value !== null && secret.value !== "") {
        const needle = String(secret.value);
        if (strVal.includes(needle) || path.includes(needle)) {
          findings.push({
            label: secret.label,
            kind: strVal.includes(needle) ? "value" : "key-path",
            path,
            value: strVal.slice(0, 120)
          });
        }
      }
    }
  }

  return findings;
}

/** Helper to classify whether a pageerror stack/message originated in spycraft2. */
export function isSpycraftOriginatedError(errorLike) {
  const text = isPlainObject(errorLike)
    ? `${errorLike.message ?? ""}\n${errorLike.stack ?? ""}\n${errorLike.url ?? ""}`
    : String(errorLike ?? "");
  return /systems\/spycraft2|spycraft2\.mjs/i.test(text);
}

const ALLOWED_RESOURCE_LOCK_KEYS = new Set(["token", "userId", "started"]);

function validateLockCreateItem(item, forbiddenTerms) {
  if (!isPlainObject(item)) return "lock create result is not an object";
  if (item._id !== "sc2ResourceLock1") return `unexpected lock item _id "${item._id}"`;
  if (item.name !== "Spycraft resource transaction") return `unexpected lock item name "${item.name}"`;
  if (item.type !== "gear") return `unexpected lock item type "${item.type}"`;
  const spyFlags = item.flags?.spycraft2;
  if (!isPlainObject(spyFlags)) return "lock item missing flags.spycraft2";
  const spyFlagKeys = Object.keys(spyFlags);
  if (spyFlagKeys.length !== 1 || spyFlagKeys[0] !== "resourceLock") {
    return `lock item has unexpected flags.spycraft2 keys: ${spyFlagKeys.join(", ")}`;
  }
  const lockObj = spyFlags.resourceLock;
  if (!isPlainObject(lockObj)) return "lock item flags.spycraft2.resourceLock is not an object";
  const lockKeys = Object.keys(lockObj);
  if (lockKeys.some(k => !ALLOWED_RESOURCE_LOCK_KEYS.has(k))) {
    return `lock item resourceLock has unexpected keys: ${lockKeys.join(", ")}`;
  }
  const raw = JSON.stringify(item);
  for (const term of forbiddenTerms) {
    if (term && raw.includes(String(term))) {
      return `lock item contains forbidden Blast term "${term}"`;
    }
  }
  return null;
}

/**
 * Strictly validate every player-received wire frame naming a hidden token during a Blast.
 *
 * Rules:
 * - Allows a core `Token` or `ActorDelta` update for that hidden token ONLY if it contains zero
 *   `forbiddenBlastTerms` (no Blast name, message id, attacker, area, or outcome text).
 * - Allows a `sc2ResourceLock1` `Item` create/delete pair ONLY if the created item has strictly
 *   the allowed generic lock fields AND a real state update (`Token` or `ActorDelta` update) for
 *   the same hidden token arrives strictly between its create and delete.
 * - Fails on any other frame, any orphan lock with no intervening state update, or any extra/Blast fields.
 */
export function validateHiddenTokenBlastFrames(
  frames,
  { hiddenTokId, canaryName = "", forbiddenBlastTerms = [], requireZeroFrames = false } = {}
) {
  const violations = [];
  const matchingFrames = [];
  const terms = (forbiddenBlastTerms ?? []).filter(Boolean).map(String);

  let lockOpen = false;
  let sawStateUpdateInsideLock = false;
  let stateUpdateCount = 0;
  let lockPairCount = 0;

  for (const frame of frames ?? []) {
    const raw = String(frame?.raw ?? JSON.stringify(frame?.payload ?? ""));
    const mentionsHidden =
      (hiddenTokId && raw.includes(String(hiddenTokId))) || (canaryName && raw.includes(String(canaryName)));
    if (!mentionsHidden) continue;

    matchingFrames.push({
      seq: frame.seq ?? null,
      key: frame.key ?? null,
      type: Array.isArray(frame.payload) ? (frame.payload[1]?.type ?? null) : null,
      action: Array.isArray(frame.payload) ? (frame.payload[1]?.action ?? null) : null,
      parentUuid: Array.isArray(frame.payload) ? (frame.payload[1]?.operation?.parentUuid ?? null) : null
    });

    if (requireZeroFrames) {
      violations.push({
        kind: "unexpected-frame-when-zero-required",
        seq: frame.seq ?? null,
        key: frame.key ?? null,
        detail: raw.slice(0, 200)
      });
      continue;
    }

    const body = Array.isArray(frame.payload) ? frame.payload[1] : null;
    const type = body?.type ?? null;
    const action = body?.action ?? null;
    const parentUuid = String(body?.operation?.parentUuid ?? "");
    const results = Array.isArray(body?.result) ? body.result : [];

    // 1. Core state update for the hidden token (`Token`, `ActorDelta`, or `ActiveEffect` condition)
    const isHiddenStateUpdate =
      (action === "update" &&
        ((type === "Token" && results.some(r => r?._id === hiddenTokId)) ||
          (type === "ActorDelta" && parentUuid.includes(`Token.${hiddenTokId}`)))) ||
      (type === "ActiveEffect" &&
        (action === "create" || action === "update" || action === "delete") &&
        parentUuid.includes(`Token.${hiddenTokId}`));

    if (isHiddenStateUpdate) {
      for (const term of terms) {
        if (raw.includes(term)) {
          violations.push({
            kind: "forbidden-blast-term-in-state-update",
            seq: frame.seq ?? null,
            term,
            detail: raw.slice(0, 200)
          });
        }
      }
      stateUpdateCount += 1;
      if (lockOpen) sawStateUpdateInsideLock = true;
      continue;
    }

    // 2. Resource lock `Item` create on the hidden token's ActorDelta
    const isLockCreate =
      type === "Item" && action === "create" && parentUuid.includes(`Token.${hiddenTokId}.ActorDelta.${hiddenTokId}`);
    if (isLockCreate) {
      for (const term of terms) {
        if (raw.includes(term)) {
          violations.push({
            kind: "forbidden-blast-term-in-lock-create",
            seq: frame.seq ?? null,
            term,
            detail: raw.slice(0, 200)
          });
        }
      }
      if (results.length !== 1) {
        violations.push({
          kind: "unexpected-item-create-count",
          seq: frame.seq ?? null,
          detail: `expected 1 lock item, got ${results.length}`
        });
      } else {
        const err = validateLockCreateItem(results[0], terms);
        if (err) {
          violations.push({ kind: "invalid-lock-item", seq: frame.seq ?? null, detail: err });
        }
      }
      if (lockOpen) {
        violations.push({
          kind: "nested-or-unclosed-lock",
          seq: frame.seq ?? null,
          detail: "lock create while already open"
        });
      }
      lockOpen = true;
      sawStateUpdateInsideLock = false;
      continue;
    }

    // 3. Resource lock `Item` delete on the hidden token's ActorDelta
    const isLockDelete =
      type === "Item" && action === "delete" && parentUuid.includes(`Token.${hiddenTokId}.ActorDelta.${hiddenTokId}`);
    if (isLockDelete) {
      for (const term of terms) {
        if (raw.includes(term)) {
          violations.push({
            kind: "forbidden-blast-term-in-lock-delete",
            seq: frame.seq ?? null,
            term,
            detail: raw.slice(0, 200)
          });
        }
      }
      const validIds = results.length === 1 && results[0] === "sc2ResourceLock1";
      if (!validIds) {
        violations.push({
          kind: "invalid-lock-delete",
          seq: frame.seq ?? null,
          detail: `unexpected deleted item ids: ${JSON.stringify(results)}`
        });
      }
      if (!lockOpen) {
        violations.push({
          kind: "orphan-lock-delete",
          seq: frame.seq ?? null,
          detail: "lock delete without prior create"
        });
      } else if (!sawStateUpdateInsideLock) {
        violations.push({
          kind: "lock-without-state-update",
          seq: frame.seq ?? null,
          detail: "lock create/delete occurred with NO intervening state update for hidden token"
        });
      } else {
        lockPairCount += 1;
      }
      lockOpen = false;
      sawStateUpdateInsideLock = false;
      continue;
    }

    // Anything else mentioning the hidden token is a violation!
    violations.push({
      kind: "disallowed-frame",
      seq: frame.seq ?? null,
      key: frame.key ?? null,
      type,
      action,
      detail: raw.slice(0, 220)
    });
  }

  if (lockOpen) {
    violations.push({ kind: "unclosed-lock", seq: null, detail: "lock create was never followed by lock delete" });
  }

  return {
    pass: violations.length === 0,
    matchingFrameCount: matchingFrames.length,
    stateUpdateCount,
    lockPairCount,
    matchingFrames,
    violations
  };
}
