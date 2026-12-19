/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Optional 16 starting plans (docs/design/player-experience.md §4.1).
 *
 * Reads the system's 16 bundled sample agents from `spycraft2.sample-agents` and applies their Career Level 1
 * mechanical build (class, origin, attributes, level-1 skills, training, and feats) to a level-0 or level-1 draft
 * while preserving the player's identity, biography, portrait, XP, action dice, standing, and carried kit.
 */
import { Refusal } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";
import { classRole } from "./class-roles.mjs";
import { deletionEntry } from "./record-patch.mjs";

const BUILD_ITEM_TYPES = new Set(["class", "origin", "feat"]);
const ABILITY_KEYS = ["str", "dex", "con", "int", "wis", "cha"];
const DEFAULT_ABILITY_BASE = 8;

const esc = value =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const plain = value => (typeof value?.toObject === "function" ? value.toObject() : structuredClone(value));

/** Summarize a sample-agent document into a compact card entry for Edit mode. */
export function summarizeStartingPlan(doc) {
  const items = [...(doc?.items ?? [])];
  const cls = items.find(i => i.type === "class");
  const talent = items.find(i => i.type === "origin" && i.system?.originType === "talent");
  const specialty = items.find(i => i.type === "origin" && i.system?.originType === "specialty");
  const className = cls?.name ?? "";
  return {
    id: doc?.id ?? doc?._id ?? "",
    name: doc?.name ?? "",
    className,
    role: classRole(className),
    talentName: talent?.name ?? "",
    specialtyName: specialty?.name ?? ""
  };
}

/** Load the 16 starting-plan summaries from the `spycraft2.sample-agents` compendium pack. */
export async function loadStartingPlans(pack = globalThis.game?.packs?.get?.("spycraft2.sample-agents")) {
  if (!pack?.getDocuments) return [];
  const docs = await pack.getDocuments();
  return docs
    .filter(doc => doc?.type === "agent")
    .map(summarizeStartingPlan)
    .sort((a, b) => a.className.localeCompare(b.className) || a.name.localeCompare(b.name));
}

/** Return true if a level-0/1 agent already has mechanical build edits that applying a plan would replace. */
export function hasBuildEdits(actor) {
  if (!actor) return false;
  const items = [...(actor.items ?? [])];
  if (items.some(item => BUILD_ITEM_TYPES.has(item.type))) return true;
  if (actor.flags?.spycraft2?.startingPlanId) return true;
  const abilities = actor.system?.abilities ?? {};
  if (ABILITY_KEYS.some(key => Number(abilities[key]?.base ?? DEFAULT_ABILITY_BASE) !== DEFAULT_ABILITY_BASE))
    return true;
  const firstSkills = actor.system?.progression?.[0]?.skills ?? {};
  if (Object.values(firstSkills).some(ranks => Number(ranks) > 0)) return true;
  const profs = actor.system?.proficiencies ?? {};
  if (Object.values(profs).some(p => p?.proficient || p?.forte)) return true;
  if ((actor.system?.skillFortes ?? []).length > 0) return true;
  if (Object.values(actor.system?.focuses ?? {}).some(list => Array.isArray(list) && list.length > 0)) return true;
  if (String(actor.system?.interests ?? "").trim().length > 0) return true;
  return false;
}

/**
 * Compute the identity-preserving Career Level 1 update patch + embedded item swap for a starting plan.
 * Strictly scoped to Career Level 0 or 1 drafts so higher-level progression history is never desynchronized.
 */
export function buildStartingPlanPatch(actor, templateDoc) {
  const currentLevel = Number(actor?.system?.level ?? 0);
  if (currentLevel > 1) {
    throw new Refusal(loc`Starting plans can only be applied to Career Level 0 or 1 drafts.`);
  }
  if (!templateDoc || templateDoc.type !== "agent") {
    throw new Refusal(loc`Choose a valid starting plan.`);
  }

  const tplItems = [...(templateDoc.items ?? [])].map(plain);
  const cls = tplItems.find(i => i.type === "class");
  const origins = tplItems.filter(i => i.type === "origin");
  const feats = tplItems.filter(i => i.type === "feat");
  if (!cls) throw new Refusal(loc`That starting plan has no base class.`);

  // Clone build items without `_id` so repeatable feats with distinct choices receive unique IDs cleanly.
  const createItems = [cls, ...origins, ...feats].map(item => {
    const copy = plain(item);
    delete copy._id;
    return copy;
  });

  const deleteItemIds = [...(actor.items ?? [])].filter(item => BUILD_ITEM_TYPES.has(item.type)).map(item => item.id);

  const tplSys = templateDoc.system ?? {};
  const abilitiesPatch = {};
  for (const key of ABILITY_KEYS) {
    const base = Number(tplSys.abilities?.[key]?.base ?? DEFAULT_ABILITY_BASE);
    abilitiesPatch[`system.abilities.${key}.base`] = base;
  }

  const tplFirst = tplSys.progression?.[0] ? plain(tplSys.progression[0]) : {};
  const firstEntry = {
    classId: cls.system?.identifier || cls.name,
    vitality: Number(tplFirst.vitality ?? cls.system?.vitalityDie ?? 0),
    skills: plain(tplFirst.skills ?? {})
  };
  // Clear cached level-1 intelligenceModifier strictly for Career Level 1 so the calculation engine derives fresh totals.
  delete firstEntry.intelligenceModifier;

  const nextProfs = plain(tplSys.proficiencies ?? {});
  const nextFocuses = plain(tplSys.focuses ?? {});
  const existingProfs = actor.system?._source?.proficiencies ?? actor.system?.proficiencies ?? {};
  const existingFocuses = actor.system?._source?.focuses ?? actor.system?.focuses ?? {};
  const staleDeletions = {};
  for (const key of Object.keys(existingProfs)) {
    if (!Object.hasOwn(nextProfs, key)) {
      const [dk, dv] = deletionEntry(`system.proficiencies.${key}`);
      staleDeletions[dk] = dv;
    }
  }
  for (const key of Object.keys(existingFocuses)) {
    if (!Object.hasOwn(nextFocuses, key)) {
      const [dk, dv] = deletionEntry(`system.focuses.${key}`);
      staleDeletions[dk] = dv;
    }
  }

  const updateData = {
    ...abilitiesPatch,
    ...staleDeletions,
    "system.progression": [firstEntry],
    "system.proficiencies": nextProfs,
    "system.skillFortes": plain(tplSys.skillFortes ?? []),
    "system.interests": String(tplSys.interests ?? ""),
    "system.focuses": nextFocuses,
    "system.startingIntelligenceModifier": null,
    "flags.spycraft2.startingPlanId": templateDoc.id ?? templateDoc._id ?? templateDoc.name
  };

  const talent = origins.find(i => i.system?.originType === "talent");
  const specialty = origins.find(i => i.system?.originType === "specialty");
  return {
    updateData,
    deleteItemIds,
    createItems,
    preview: {
      planName: templateDoc.name ?? "",
      className: cls.name ?? "",
      talentName: talent?.name ?? "",
      specialtyName: specialty?.name ?? "",
      featNames: feats.map(f => f.name).filter(Boolean)
    }
  };
}

/** Build the concise overwrite-vs-kept confirmation HTML for applying a starting plan to an edited draft. */
export function startingPlanConfirmHtml(preview) {
  const originLine = [preview.talentName, preview.specialtyName].filter(Boolean).join(" / ");
  return `<div class="sc2-starting-plan-confirm">
    <p>${esc(loc`Apply the ${preview.className} starting plan (${preview.planName})?`)}</p>
    <p>${esc(loc`Replaces: class, origin (${originLine || "—"}), base attributes, level-1 skills, training, and starting feats.`)}</p>
    <p>${esc(loc`Keeps: name, codename, portrait, biography, contacts, subplots, XP, action dice, standing, and carried kit.`)}</p>
  </div>`;
}

/**
 * Apply a starting plan to a level-0 or level-1 draft actor, confirming only when the draft already has
 * non-identity build edits.
 */
export async function applyStartingPlan(actor, templateDoc, { confirm = null } = {}) {
  let plan = buildStartingPlanPatch(actor, templateDoc);
  if (hasBuildEdits(actor)) {
    if (typeof confirm !== "function") return { applied: false, preview: plan.preview };
    const ok = await confirm(plan.preview);
    if (!ok) return { applied: false, preview: plan.preview };
    // Re-validate and rebuild after confirmation in case items or level changed while the dialog was open.
    plan = buildStartingPlanPatch(actor, templateDoc);
  }

  if (plan.deleteItemIds.length) {
    await actor.deleteEmbeddedDocuments("Item", plan.deleteItemIds);
  }
  if (plan.createItems.length) {
    await actor.createEmbeddedDocuments("Item", plan.createItems);
  }
  await actor.update(plan.updateData, { spycraft2: { editBatch: true } });
  return { applied: true, preview: plan.preview };
}
