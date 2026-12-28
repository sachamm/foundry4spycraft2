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
 * `secrets`: array of `{ label, value?, keyPattern?, allowPaths? }`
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
      if (secret.value !== undefined && secret.value !== null && secret.value !== "") {
        const needle = String(secret.value);
        if (strVal.includes(needle)) {
          findings.push({
            label: secret.label,
            kind: "value",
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
