/** Canonical focus names shared by imported data, Training and the rules (p.98). */
import { originRuleName } from "./rule-name.mjs";
export const FOCUS_GROUPS = ["cultures", "drive", "profession", "science"];
const key = value =>
  String(value ?? "")
    .normalize("NFKC")
    .trim()
    .replace(/\b(?:inc|incl)\.?\s+(?=[^)]*\))/gi, "including ")
    .replace(/\s+/g, " ")
    .toLowerCase();

const focusLookupCache = new WeakMap();
function focusLookupFor(cfg, skill) {
  if (!cfg || typeof cfg !== "object") return null;
  let bySkill = focusLookupCache.get(cfg);
  if (!bySkill) {
    bySkill = new Map();
    focusLookupCache.set(cfg, bySkill);
  }
  const listed = cfg.focuses?.[skill] ?? [];
  const aliases = cfg.tables?.focusAliases ?? {};
  const cached = bySkill.get(skill);
  if (cached && cached.listed === listed && cached.aliases === aliases) return cached.map;
  const map = new Map();
  const listedSet = new Set(listed);
  for (const name of listed) {
    const k = key(name);
    if (!map.has(k)) map.set(k, name);
  }
  for (const [name, target] of Object.entries(aliases)) {
    if (!listedSet.has(target)) continue;
    const k = key(name);
    if (!map.has(k)) map.set(k, target);
  }
  bySkill.set(skill, { listed, aliases, map });
  return map;
}

/** Only known spellings are translated; custom Profession names and unknown entries survive. */
export function focusName(skill, value, cfg) {
  if (typeof value !== "string") return value;
  const text = value.trim();
  const map = focusLookupFor(cfg, skill);
  if (map) return map.get(key(text)) ?? text;
  const wanted = key(text),
    listed = cfg.focuses?.[skill] ?? [],
    aliases = cfg.tables?.focusAliases ?? {};
  const exact = listed.find(name => key(name) === wanted);
  if (exact) return exact;
  const alias = Object.entries(aliases).find(([name, target]) => key(name) === wanted && listed.includes(target));
  return alias?.[1] ?? text;
}

export function knownFocus(skill, value, cfg) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 200 &&
    (skill === "profession" || cfg.focuses?.[skill]?.includes(focusName(skill, value, cfg)) === true)
  );
}

export function focusSelections(skill, values, cfg) {
  if (!Array.isArray(values)) return values;
  const seen = new Set();
  return values
    .map(value => focusName(skill, value, cfg))
    .filter(value => {
      // Invalid non-string data stays available for schema validation instead of being discarded.
      if (typeof value !== "string") return true;
      const identity = key(value);
      if (seen.has(identity)) return false;
      seen.add(identity);
      return true;
    });
}

/** Normalize only focus fields actually present; partial document updates stay partial. */
export function normalizedFocusSystem(system, cfg) {
  if (!system || typeof system !== "object") return system;
  const result = { ...system };
  if (system.focuses && typeof system.focuses === "object") {
    result.focuses = { ...system.focuses };
    for (const skill of FOCUS_GROUPS)
      if (Array.isArray(system.focuses[skill]))
        result.focuses[skill] = focusSelections(skill, system.focuses[skill], cfg);
  }
  if (Array.isArray(system.skillFortes))
    result.skillFortes = system.skillFortes.map(row =>
      row && FOCUS_GROUPS.includes(row.skill) ? { ...row, focus: focusName(row.skill, row.focus, cfg) } : row
    );
  return result;
}

export function normalizedFocusUpdate(changed, cfg) {
  if (changed.system) changed.system = normalizedFocusSystem(changed.system, cfg);
  for (const skill of FOCUS_GROUPS) {
    const path = `system.focuses.${skill}`;
    if (Array.isArray(changed[path])) changed[path] = focusSelections(skill, changed[path], cfg);
  }
  return changed;
}

/** An exported agent may also carry focus references on its owned class, origin and temporary feats. */
export function normalizedFocusImport(data, cfg, type = data?.type) {
  if (type !== "agent" || !data || typeof data !== "object") return data;
  const result = { ...data, system: normalizedFocusSystem(data.system, cfg) };
  if (Array.isArray(data.items))
    result.items = data.items.map(item => {
      const system = item?.system;
      if (!system) return item;
      const fixed = { ...system };
      if (item.type === "class") {
        if (system.keySkill && typeof system.keyFocus === "string")
          fixed.keyFocus = focusName(system.keySkill, system.keyFocus, cfg);
        if (typeof system.professionFocus === "string") fixed.professionFocus = system.professionFocus.trim();
      }
      if (item.type === "origin" && system.originChoices?.grantedFocus) {
        const skill = cfg.tables?.originFocuses?.[originRuleName(item)]?.choiceSkill;
        if (skill)
          fixed.originChoices = {
            ...system.originChoices,
            grantedFocus: focusName(skill, system.originChoices.grantedFocus, cfg)
          };
      }
      if (Array.isArray(system.focusChoices))
        fixed.focusChoices = system.focusChoices.map(row =>
          row && FOCUS_GROUPS.includes(row.skill) ? { ...row, focus: focusName(row.skill, row.focus, cfg) } : row
        );
      return { ...item, system: fixed };
    });
  return result;
}
