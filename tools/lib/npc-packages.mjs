/** Compile optional packages through the same feat, loadout and XP validators as fixed templates. */
import { npcPackageBands } from "../../module/rules/npc-packages.mjs";
import { buildNpcTemplates } from "./npc-templates.mjs";

function mostCommonDefaults(records) {
  const counts = {};
  const present = {};
  for (const sys of records) {
    for (const [k, v] of Object.entries(sys ?? {})) {
      if (v === undefined) continue;
      present[k] = (present[k] ?? 0) + 1;
      const s = JSON.stringify(v);
      (counts[k] ??= new Map()).set(s, (counts[k].get(s) ?? 0) + 1);
    }
  }
  const def = {};
  for (const [k, m] of Object.entries(counts)) {
    if (present[k] !== records.length) continue;
    let best = null,
      bestN = 0;
    for (const [s, n] of m) if (n > bestN) ((best = s), (bestN = n));
    if (bestN >= 2) def[k] = JSON.parse(best);
  }
  return def;
}

function stripDefaults(sys, def) {
  const out = {};
  for (const [k, v] of Object.entries(sys ?? {})) {
    if (def && k in def && JSON.stringify(v) === JSON.stringify(def[k])) continue;
    out[k] = v;
  }
  return out;
}

/** Losslessly compact roles + featCatalog by deduplicating item templates and stripping per-type defaults. */
export function compactNpcPackages(roles, featCatalog, stats) {
  const byType = {};
  for (const role of Object.values(roles))
    for (const pkg of role.packages) for (const it of pkg.items) (byType[it.type] ??= []).push(it.system);
  const itemDefaults = Object.fromEntries(
    Object.entries(byType).map(([type, list]) => [type, mostCommonDefaults(list)])
  );
  const pool = [],
    poolIdx = new Map();
  const compactRoles = {};
  for (const [roleId, role] of Object.entries(roles)) {
    compactRoles[roleId] = {
      name: role.name,
      packages: role.packages.map(pkg => ({
        ...pkg,
        items: pkg.items.map(it => {
          const { _id, system, effects, folder, sort, ownership, _stats, flags, ...rest } = it;
          const cleanFlags = structuredClone(flags ?? {});
          const managed = cleanFlags.spycraft2?.npcPackageManaged;
          if (managed === roleId) {
            delete cleanFlags.spycraft2.npcPackageManaged;
            if (!Object.keys(cleanFlags.spycraft2).length) delete cleanFlags.spycraft2;
          }
          const body = {
            ...rest,
            system: stripDefaults(system, itemDefaults[it.type]),
            ...(Object.keys(cleanFlags).length ? { flags: cleanFlags } : {}),
            ...(effects?.length ? { effects } : {}),
            ...(folder != null ? { folder } : {}),
            ...(ownership && JSON.stringify(ownership) !== '{"default":0}' ? { ownership } : {}),
            ...(_stats && JSON.stringify(_stats) !== JSON.stringify(stats) ? { _stats } : {}),
            ...(managed !== roleId ? { _unmanaged: true } : {})
          };
          const key = JSON.stringify(body);
          let idx = poolIdx.get(key);
          if (idx === undefined) ((idx = pool.length), poolIdx.set(key, idx), pool.push(body));
          return sort ? [_id, idx, sort] : [_id, idx];
        })
      }))
    };
  }
  const featDefaults = mostCommonDefaults(featCatalog.map(f => f.system));
  const compactFeats = featCatalog.map(f => {
    const entry = { name: f.name, system: stripDefaults(f.system, featDefaults) };
    if (f.flags?.spycraft2?.ruleName && f.flags.spycraft2.ruleName !== f.name)
      entry.ruleName = f.flags.spycraft2.ruleName;
    return entry;
  });
  return {
    version: 2,
    stats,
    itemDefaults,
    featDefaults,
    itemPool: pool,
    roles: compactRoles,
    featCatalog: compactFeats
  };
}

export function assembleNpcPackages(definitions, templates, packs, options) {
  const roles = {};
  for (const row of definitions.roles) {
    const template = templates.templates.find(t => t.id === row.templateId);
    if (!template || roles[row.templateId]) throw new Error(`Unknown or duplicate package role: ${row.templateId}`);
    const fixed = packs["core-npcs"].docs.find(a => a.flags.spycraft2.npcTemplate === row.templateId);
    const ids = new Set();
    const packages = row.packages.map(p => {
      if (!p.id || p.id === "fixed" || ids.has(p.id)) throw new Error(`${template.name}: duplicate package ID.`);
      ids.add(p.id);
      const variant = { ...template, feats: p.feats ?? template.feats, loadout: p.loadout ?? template.loadout };
      const doc = buildNpcTemplates({ ...templates, templates: [variant] }, packs, options).docs[0];
      return {
        id: p.id,
        label: p.label,
        minTL: p.minTL,
        maxTL: p.maxTL,
        profile: doc.system.npcProfile,
        items: doc.embedded.items
      };
    });
    roles[row.templateId] = {
      name: template.name,
      packages: [
        { id: "fixed", label: "Fixed loadout", profile: fixed.system.npcProfile, items: fixed.embedded.items },
        ...packages
      ]
    };
  }
  if (Object.keys(roles).length !== templates.templates.length) throw new Error("Every core template needs packages.");
  for (const role of Object.values(roles)) npcPackageBands(role);
  const featCatalog = packs.feats.docs.map(feat => {
    const { description: _description, ...system } = feat.system;
    return {
      name: feat.name,
      system,
      flags: { spycraft2: { ruleName: feat.flags?.spycraft2?.ruleName ?? feat.name } }
    };
  });
  return { roles, featCatalog };
}

export function buildNpcPackages(definitions, templates, packs, options) {
  const { roles, featCatalog } = assembleNpcPackages(definitions, templates, packs, options);
  return compactNpcPackages(roles, featCatalog, options.stats);
}
