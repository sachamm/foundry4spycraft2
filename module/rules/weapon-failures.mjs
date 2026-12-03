import { loc } from "../i18n.mjs";

const specs = {
  dud: () => ({ label: loc`Dud`, cost: "half", recovery: loc`Clear dud (half action)` }),
  jam: () => ({ label: loc`Jammed`, cost: "full", recovery: loc`Clear jam (full action)` }),
  drop: () => ({ label: loc`Dropped`, cost: "half", recovery: loc`Pick up (half action)` }),
  stuck: () => ({ label: loc`Stuck`, cost: "full", recovery: loc`Free weapon (full action)` }),
  broken: () => ({ label: loc`Broken`, cost: null, recovery: loc`Mark repaired` }),
  destroyed: () => ({ label: loc`Destroyed`, cost: null, recovery: loc`Correct weapon state` })
};

/** Only a chosen Table 5.4 weapon effect creates a stored weapon restriction. */
export function criticalWeaponFailure(check, source) {
  if (check?.checkKind !== "attack" || !check.criticalFailure) return null;
  const preset = check.criticalActivation?.preset ?? "";
  const match = /^miss\.(melee|hurled|firearm)\.(\w+)$/.exec(preset);
  if (!match) return null;
  const kind = match[2] === "dropExplosive" ? "drop" : match[2];
  return Object.hasOwn(specs, kind) ? { version: 1, kind, source } : null;
}

/** One source for sheet markers and the attack refusal, retained across reloads. */
export function weaponFailureState(actor, item) {
  const saved = actor?.flags?.spycraft2?.weaponFailures?.[item?.id];
  if (!saved) return null;
  const entries = Array.isArray(saved) ? saved : [saved];
  if (!entries.length) return null;
  const order = ["destroyed", "broken", "stuck", "jam", "drop", "dud"];
  const invalid = entries.some(row => row?.version !== 1 || !Object.hasOwn(specs, row.kind) || !row.source);
  const active = [...entries].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))[0];
  const spec = !invalid ? specs[active.kind]() : null;
  if (!spec)
    return {
      label: loc`Needs review`,
      reason: loc`The GC must review this weapon's saved condition.`,
      cost: null,
      recovery: loc`Correct weapon state`
    };
  return {
    ...spec,
    kind: active.kind,
    source: active.source,
    reason: loc`${item.name}: ${spec.label}. ${spec.recovery} before attacking again.`
  };
}
