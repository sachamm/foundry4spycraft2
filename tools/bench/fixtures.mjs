/**
 * Deterministic fixture builder for Track A (and shared by Track B).
 * Uses fixed IDs and a deterministic PRNG (never randomID() or Date.now())
 * so Map/Set iteration orders and object shapes stay identical across runs.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SKILLS, TABLES } from "../../module/rules/tables.mjs";
import { drainedApplicationPlan, drainedChoiceRows } from "../../module/rules/drained.mjs";
import { buildPacks } from "../lib/pack-docs.mjs";
import { createPrng } from "./lib/stats.mjs";

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const FIXTURE_SCHEMA_VERSION = 1;
const FIXED_TIMESTAMP = 1700000000000;

const PROF_KEYS = [
  "unarmed",
  "blunt",
  "exoticBlunt",
  "edged",
  "exoticEdged",
  "explosives",
  "guided",
  "handgun",
  "hurled",
  "exoticHurled",
  "indirectFire",
  "rifle",
  "shotgun",
  "submachineGun",
  "tactical",
  "vehicleWeapon"
];

/** Minimal CONFIG.SPYCRAFT matching tools/check-engine-fixtures.mjs. */
export function minimalConfig() {
  return {
    skills: Object.fromEntries(SKILLS.map(s => [s.key, s])),
    tables: TABLES,
    pointBuy: 36,
    abilityIncreaseLevels: [4, 8, 12, 16, 20],
    featTrees: Object.fromEntries(
      [
        "basicCombat",
        "meleeCombat",
        "rangedCombat",
        "unarmedCombat",
        "chance",
        "chase",
        "covert",
        "gear",
        "basicSkill",
        "advancedSkill",
        "style",
        "terrain",
        "tradecraft"
      ].map(k => [k, k])
    ),
    proficiencies: Object.fromEntries(PROF_KEYS.map(k => [k, { label: k }]))
  };
}

function deterministicId(namespace, index) {
  return createHash("sha1").update(`${namespace}:${index}`).digest("hex").slice(0, 16);
}

function blankAgentSystem() {
  return {
    abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { base: 10, misc: 0 }])),
    pointBuyBudget: 36,
    originOnlyCreation: false,
    abilityIncreases: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`l${i + 1}`, ""])),
    progression: [],
    xp: 1000,
    codename: "",
    details: { faction: "Bench", gender: "", age: "", height: "", weight: "", eyes: "", hair: "" },
    skills: Object.fromEntries(SKILLS.map(s => [s.key, { ability: "", misc: 0, classSkill: false, classSkillAt: 1 }])),
    proficiencies: Object.fromEntries(
      PROF_KEYS.map(k => [k, { proficient: false, forte: false, proficientAt: 0, forteAt: 0 }])
    ),
    focuses: { cultures: [], drive: [], profession: [], science: [], fortes: [] },
    skillFortes: [],
    interests: "",
    contacts: [],
    subplots: [],
    identities: [],
    activeIdentity: "",
    wealthAllocation: { dressedForLifestyle: false, lifestyle: 0, possessions: 0, spendingCash: 0 },
    affiliationType: "faction",
    resourcesInitialized: true,
    reputation: 2,
    netWorth: 0,
    standingBurned: false,
    featTrades: { purchased: 0, modular: 0, purchaseMission: "" },
    relinquishedInterests: 0,
    misc: {},
    vitality: { value: 0 },
    wounds: { value: 0 },
    actionDice: { value: 0 },
    fortuneTeammateIds: [],
    biography: ""
  };
}

function makePackLookups(packs) {
  const byName = name => Object.fromEntries(packs[name].docs.map(d => [d.name, d]));
  return {
    classes: byName("classes"),
    origins: byName("origins"),
    feats: byName("feats"),
    weapons: byName("weapons"),
    armor: byName("armor"),
    gear: byName("gear"),
    vehicles: byName("vehicles")
  };
}

function buildCanonicalFixture(spec, packs, cfg, ns) {
  const sys = blankAgentSystem();
  const items = [];
  let seq = 0;
  const add = (doc, patch = {}) => {
    const clone = structuredClone(doc);
    const id = deterministicId(ns, seq++);
    Object.assign(clone.system, patch);
    items.push({
      id,
      _id: id,
      uuid: `Item.${id}`,
      name: clone.name,
      type: clone.type,
      system: clone.system,
      flags: {}
    });
    return clone;
  };
  Object.entries(spec.abilities).forEach(([k, v]) => (sys.abilities[k].base = v));
  Object.assign(sys.abilityIncreases, spec.increases ?? {});
  if (spec.talent) add(packs.origins[spec.talent]);
  if (spec.specialty) add(packs.origins[spec.specialty]);
  const classDocs = {};
  for (const [i, cname] of spec.classes.entries()) {
    if (!classDocs[cname]) classDocs[cname] = add(packs.classes[cname]);
    sys.progression.push({
      classId: classDocs[cname].system.identifier,
      vitality: spec.vitality?.[i] ?? 0,
      skills: spec.skillPoints?.[i] ?? {}
    });
  }
  for (const f of spec.feats ?? []) add(packs.feats[f]);
  const granted = new Set(spec.grantedFeats ?? []);
  for (const it of items) if (it.type === "origin") (it.system.grants ?? []).forEach(g => granted.add(g));
  const lv = {};
  for (const c of spec.classes) lv[c] = (lv[c] ?? 0) + 1;
  for (const [c, l] of Object.entries(lv))
    for (const g of packs.classes[c].system.featGrants) if (g.level <= l) granted.add(g.feat);
  for (const f of granted)
    if (packs.feats[f] && !(spec.feats ?? []).includes(f)) add(packs.feats[f], { granted: true });
  for (const [k, v] of Object.entries(spec.proficiencies ?? {})) sys.proficiencies[k].proficient = v;
  sys.xp = Math.max(1000, spec.classes.length * 1000);
  return { sys, items, cfg };
}

function makeRichDescription(label, uuidTarget, rollExpr = "1d6") {
  return `<p>${label} [[${rollExpr}]] @UUID[${uuidTarget}]{Reference}</p>`;
}

function buildCustomAgent({
  id,
  name,
  codename,
  abilities,
  increases = {},
  talentName,
  specialtyName,
  classSchedule,
  featNames = [],
  temporaryFeatNames = [],
  virtualFeatNames = [],
  weaponCount = 1,
  armorCount = 1,
  gearCount = 0,
  vehicleCount = 0,
  statuses = [],
  fortuneTeammateIds = [],
  withDrained = false,
  packs,
  rawPacks,
  cfg
}) {
  const sys = blankAgentSystem();
  const items = [];
  let seq = 0;
  const ns = `agent-${id}`;
  const addItem = (doc, patch = {}) => {
    const itemId = deterministicId(ns, seq++);
    const system = structuredClone(doc.system);
    Object.assign(system, patch);
    if (!system.description || withDrained || gearCount > 0) {
      system.description = makeRichDescription(
        `Bench entry ${doc.name}`,
        `Compendium.spycraft2.feats.Item.${deterministicId("ref", seq)}`
      );
    }
    const item = {
      id: itemId,
      _id: itemId,
      uuid: `Actor.${id}.Item.${itemId}`,
      name: doc.name,
      type: doc.type,
      sort: seq * 1000,
      system,
      flags: {}
    };
    items.push(item);
    return item;
  };

  Object.entries(abilities).forEach(([k, v]) => (sys.abilities[k].base = v));
  Object.assign(sys.abilityIncreases, increases);
  sys.codename = codename;
  sys.xp = classSchedule.length >= 20 ? 1000000 : Math.max(1000, classSchedule.length * 1000);
  sys.fortuneTeammateIds = [...fortuneTeammateIds];

  const talentDoc = packs.origins[talentName];
  const specialtyDoc = packs.origins[specialtyName];
  if (talentDoc) addItem(talentDoc);
  if (specialtyDoc) addItem(specialtyDoc);

  const classSeen = new Set();
  for (const [levelIdx, entry] of classSchedule.entries()) {
    const clsDoc = packs.classes[entry.name];
    if (!classSeen.has(entry.name)) {
      classSeen.add(entry.name);
      addItem(clsDoc);
    }
    sys.progression.push({
      classId: clsDoc.system.identifier,
      vitality: levelIdx === 0 ? 0 : (entry.vitality ?? 6),
      skills: entry.skills ?? {},
      ...(clsDoc.system.expert ? { expertEntry: { ok: true, unmet: [] } } : {})
    });
  }

  // Class & origin grants
  const grantedNames = new Set(specialtyDoc?.system?.grants ?? []);
  const classCounts = {};
  for (const entry of classSchedule) classCounts[entry.name] = (classCounts[entry.name] ?? 0) + 1;
  for (const [cname, lvl] of Object.entries(classCounts)) {
    for (const grant of packs.classes[cname].system.featGrants ?? []) {
      if (grant.level <= lvl) grantedNames.add(grant.feat);
    }
  }
  for (const gName of grantedNames) {
    if (packs.feats[gName]) addItem(packs.feats[gName], { granted: true, featKind: "permanent", acquiredAtLevel: 1 });
  }

  for (const [idx, fName] of featNames.entries()) {
    const doc = packs.feats[fName];
    if (!doc) continue;
    addItem(doc, {
      granted: false,
      featKind: "permanent",
      acquiredAtLevel: Math.min(classSchedule.length, Math.max(1, (idx % classSchedule.length) + 1))
    });
  }

  for (const fName of temporaryFeatNames) {
    const doc = packs.feats[fName];
    if (!doc) continue;
    addItem(doc, {
      granted: true,
      featKind: "temporary",
      grantSource: "Professor",
      acquiredAtLevel: 0,
      temporaryGrant: { period: "session", epoch: "initial" }
    });
  }

  for (const fName of virtualFeatNames) {
    const doc = packs.feats[fName];
    if (!doc) continue;
    addItem(doc, {
      granted: true,
      featKind: "virtual",
      grantSource: "Class",
      acquiredAtLevel: 0
    });
  }
  const currentVirtual = items.filter(i => i.type === "feat" && i.system.featKind === "virtual").length;
  if (currentVirtual < 2) {
    const owned = new Set(items.filter(i => i.type === "feat").map(i => i.name));
    const extras = rawPacks.feats.docs.filter(f => !owned.has(f.name)).slice(0, 2 - currentVirtual);
    for (const doc of extras) {
      addItem(doc, {
        granted: true,
        featKind: "virtual",
        grantSource: "Class",
        acquiredAtLevel: 0
      });
    }
  }

  // Weapons, armor, gear, vehicles (60 items for realistic sheet/engine stress)
  const wDocs = rawPacks.weapons.docs;
  for (let i = 0; i < weaponCount; i++) {
    const src = wDocs[i % wDocs.length];
    addItem(src, {
      equipped: i === 0,
      carried: i < 2,
      possessionSource: "wealth",
      possessionApproved: true,
      shotsLoaded: src.system.shotsMax || 10,
      shotsSpare: 20
    });
  }
  const aDocs = rawPacks.armor.docs;
  for (let i = 0; i < armorCount; i++) {
    addItem(aDocs[i % aDocs.length], {
      equipped: i === 0,
      carried: i === 0,
      possessionSource: "wealth",
      possessionApproved: true
    });
  }
  const gDocs = rawPacks.gear.docs;
  for (let i = 0; i < gearCount; i++) {
    addItem(gDocs[i % gDocs.length], {
      carried: i < 5,
      quantity: 1,
      possessionSource: "wealth",
      possessionApproved: true
    });
  }
  const vDocs = rawPacks.vehicles.docs;
  for (let i = 0; i < vehicleCount; i++) {
    addItem(vDocs[i % vDocs.length], {
      carried: false,
      possessionSource: "wealth",
      possessionApproved: true
    });
  }

  sys.proficiencies.handgun.proficient = true;
  sys.proficiencies.rifle.proficient = true;
  sys.proficiencies.edged.proficient = true;
  sys.proficiencies.tactical.proficient = true;
  sys.vitality = { value: 30 };
  sys.wounds = { value: 12 };
  sys.actionDice = { value: 4 };
  sys.biography = makeRichDescription(`Agent dossier for ${name}`, `Actor.${id}`, "2d6");

  const flags = {
    spycraft2: {
      sessionDiceReset: { session: "initial", id: "initial", actorUuid: `Actor.${id}`, value: 4 },
      creationPolicy: { version: 1, confirmed: true, effects: {} }
    }
  };

  if (withDrained) {
    const effective = Math.max(1, classSchedule.length - 1);
    const retained = drainedChoiceRows(sys, items, effective)
      .filter(r => !r.later)
      .map(r => r.id);
    flags.spycraft2.drained = drainedApplicationPlan(sys, items, null, {
      id: "bench-drain-1",
      levels: 1,
      source: "Bench stress hazard",
      note: "Benchmark stress drain state",
      reviewer: "gc-bench",
      at: FIXED_TIMESTAMP,
      retained,
      wealth: { lifestyle: 0, possessions: 0, spendingCash: 0 }
    });
  }

  return {
    id,
    _id: id,
    uuid: `Actor.${id}`,
    name,
    type: "agent",
    img: "icons/svg/mystery-man.svg",
    system: sys,
    items,
    flags,
    statuses: [...statuses],
    effects: []
  };
}

function buildNpcActor({
  id,
  name,
  threatLevel,
  npcType,
  rawPacks,
  pkgData,
  roleId = "soldier",
  packageId = "veteran"
}) {
  const template =
    rawPacks["core-npcs"].docs.find(d => d.flags?.spycraft2?.npcTemplate === roleId) ?? rawPacks["core-npcs"].docs[0];
  const rolePkg = pkgData.roles?.[roleId]?.packages?.find(p => p.id === packageId);
  const rawItems = rolePkg?.items ?? template.embedded?.items ?? [];
  const items = rawItems.map((it, idx) => {
    const itemId = deterministicId(`npc-${id}`, idx);
    return {
      ...structuredClone(it),
      id: itemId,
      _id: itemId,
      uuid: `Actor.${id}.Item.${itemId}`,
      flags: it.flags ?? {}
    };
  });
  const sys = structuredClone(template.system);
  sys.defense ??= { bonus: 0 };
  sys.initiative ??= { bonus: 0 };
  sys.bab ??= 0;
  sys.saves ??= { fort: { base: 0 }, ref: { base: 0 }, will: { base: 0 } };
  sys.vitality ??= { value: 0, max: 0 };
  sys.wounds ??= { value: 0, max: 0 };
  sys.defenseExtras ??= { misc: 0, dodge: 0 };
  sys.threatLevel = threatLevel;
  sys.npcType = npcType;
  sys.followMission = false;
  if (rolePkg?.profile) sys.npcProfile = structuredClone(rolePkg.profile);
  sys.npcProfile.enabled = true;
  sys.biography = makeRichDescription(`NPC brief for ${name}`, `Actor.${id}`, "1d8");
  return {
    id,
    _id: id,
    uuid: `Actor.${id}`,
    name,
    type: "npc",
    img: "icons/svg/skull.svg",
    system: sys,
    items,
    flags: {
      spycraft2: { npcTemplate: roleId, ...(rolePkg ? { npcPackage: { id: packageId, label: rolePkg.label } } : {}) }
    },
    statuses: [],
    effects: []
  };
}

function buildChatLog200(rng, actorUuids) {
  const kinds = ["attack", "skill", "damage", "save"];
  const labels = ["Base attack", "Attribute", "Ranks", "Class", "Feat", "Misc"];
  const messages = [];
  for (let i = 0; i < 200; i++) {
    const id = `msg-${String(i).padStart(3, "0")}`;
    const checkKind = kinds[i % kinds.length];
    const naturalDie = ((i * 7 + Math.floor(rng() * 5)) % 20) + 1;
    const parts = [
      { label: labels[i % labels.length], value: (i % 7) + 2 },
      { label: labels[(i + 1) % labels.length], value: (i % 5) + 1 }
    ];
    const bonusSum = parts.reduce((s, p) => s + p.value, 0);
    const rawTotal = checkKind === "damage" ? bonusSum + 6 : naturalDie + bonusSum;
    const actorUuid = actorUuids[i % actorUuids.length];
    messages.push({
      id,
      _id: id,
      uuid: `ChatMessage.${id}`,
      isAuthor: true,
      isContentVisible: true,
      visible: true,
      blind: false,
      timestamp: FIXED_TIMESTAMP + i * 1000,
      speaker: { actor: actorUuid.split(".").at(-1), alias: `Actor ${i % 4}` },
      flavor:
        checkKind === "attack"
          ? "Attack: Bench Pistol"
          : checkKind === "damage"
            ? "Damage: Bench Pistol"
            : "Notice (Wis)",
      content: `<div class="dice-roll"><div class="dice-total">${rawTotal}</div></div>`,
      rolls: [{ formula: checkKind === "damage" ? "2d6 + 4" : `1d20 + ${bonusSum}`, total: rawTotal }],
      flags: {
        spycraft2: {
          checkKind,
          checkMethod: "roll",
          naturalDie: checkKind === "damage" ? null : naturalDie,
          rawTotal,
          effectiveTotal: rawTotal,
          resolved: i % 3 === 0,
          actorUuid,
          skillKey: checkKind === "skill" ? "notice" : undefined,
          breakdown: parts,
          pipelineModifiers: [{ label: "Bench situational", value: i % 2 }]
        }
      }
    });
  }
  return messages;
}

/**
 * Build the complete deterministic Track A fixture bundle.
 * @returns {object}
 */
export function buildFixtureBundle() {
  const rng = createPrng(0x20c4f1a9);
  const cfg = minimalConfig();
  const built = buildPacks();
  const rawPacks = built.packs;
  const packs = makePackLookups(rawPacks);
  const pkgData = JSON.parse(built.generated["module/data/npc-packages.json"]);

  const packSampleAgents = rawPacks["sample-agents"].docs.map(doc => ({
    id: doc._id,
    _id: doc._id,
    uuid: `Actor.${doc._id}`,
    name: doc.name,
    type: doc.type,
    img: doc.img ?? "icons/svg/mystery-man.svg",
    system: structuredClone(doc.system),
    flags: structuredClone(doc.flags ?? {}),
    items: (doc.embedded?.items ?? []).map(it => ({
      ...structuredClone(it),
      id: it._id,
      uuid: `Actor.${doc._id}.Item.${it._id}`
    })),
    statuses: [],
    effects: []
  }));

  const fixDir = join(REPO_ROOT, "tools", "fixtures");
  const fixFiles = existsSync(fixDir)
    ? readdirSync(fixDir)
        .filter(f => f.endsWith(".json"))
        .sort()
    : [];
  const engineFixtures = fixFiles.map((file, idx) => {
    const parsed = JSON.parse(readFileSync(join(fixDir, file), "utf8"));
    const builtFx = buildCanonicalFixture(parsed.spec, packs, cfg, `canon-${idx}`);
    return {
      name: parsed.name,
      system: builtFx.sys,
      items: builtFx.items
    };
  });

  const agentL1 = buildCustomAgent({
    id: "agent-l1-0001",
    name: "Bench Starter L1",
    codename: "Rook",
    abilities: { str: 14, dex: 14, con: 12, int: 12, wis: 10, cha: 10 },
    talentName: "Agile",
    specialtyName: "Contract Pro",
    classSchedule: [{ name: "Soldier", skills: { athletics: 4, notice: 4, tactics: 4 } }],
    featNames: ["Armor Basics"],
    weaponCount: 1,
    armorCount: 1,
    packs,
    rawPacks,
    cfg
  });

  const agentL10 = buildCustomAgent({
    id: "agent-l10-0001",
    name: "Bench Operative L10",
    codename: "Cipher",
    abilities: { str: 12, dex: 16, con: 14, int: 14, wis: 12, cha: 12 },
    increases: { l4: "dex", l8: "int" },
    talentName: "Fit",
    specialtyName: "Criminal",
    classSchedule: [
      ...Array.from({ length: 6 }, (_, i) => ({
        name: "Soldier",
        skills: i === 0 ? { athletics: 4, notice: 4, tactics: 4 } : { athletics: 1, notice: 1 }
      })),
      ...Array.from({ length: 4 }, () => ({ name: "Pointman", skills: { notice: 1, senseMotive: 1 } }))
    ],
    featNames: [
      "Armor Basics",
      "Armor Mastery",
      "Combat Mobility",
      "Mobile Defense",
      "Mobile Offense",
      "Combat Instincts",
      "Quick Draw",
      "Guts",
      "Quick Healer",
      "Combat Expertise",
      "Expert Disarm",
      "Battle Hardened"
    ],
    weaponCount: 8,
    armorCount: 2,
    gearCount: 15,
    statuses: ["shaken-1", "crouched", "fatigued"],
    packs,
    rawPacks,
    cfg
  });

  const teammatePointman = buildCustomAgent({
    id: "agent-pm-0001",
    name: "Bench Pointman L12",
    codename: "Beacon",
    abilities: { str: 10, dex: 14, con: 12, int: 14, wis: 14, cha: 16 },
    increases: { l4: "cha", l8: "cha", l12: "wis" },
    talentName: "Clever",
    specialtyName: "Authority",
    classSchedule: Array.from({ length: 12 }, (_, i) => ({
      name: "Pointman",
      skills: i === 0 ? { impress: 4, notice: 4, tactics: 4 } : { impress: 1, notice: 1 }
    })),
    featNames: ["Fire-Team Basics", "Fire-Team Mastery", "Fire-Team Supremacy"],
    weaponCount: 2,
    armorCount: 1,
    packs,
    rawPacks,
    cfg
  });

  const agentL20Stress = buildCustomAgent({
    id: "agent-l20-0001",
    name: "Bench Veteran L20",
    codename: "Vanguard",
    abilities: { str: 14, dex: 14, con: 14, int: 13, wis: 12, cha: 10 },
    increases: { l4: "dex", l8: "dex", l12: "con", l16: "int", l20: "str" },
    talentName: "Fit",
    specialtyName: "Contract Pro",
    classSchedule: [
      ...Array.from({ length: 6 }, (_, i) => ({
        name: "Soldier",
        skills: i === 0 ? { athletics: 4, notice: 4, sneak: 4, acrobatics: 4 } : { athletics: 1, notice: 1 }
      })),
      ...Array.from({ length: 4 }, () => ({
        name: "Intruder",
        skills: { sneak: 1, acrobatics: 1, security: 1, sleightOfHand: 1 }
      })),
      ...Array.from({ length: 10 }, () => ({
        name: "Raptor",
        skills: { sneak: 1, acrobatics: 1, notice: 1 }
      }))
    ],
    featNames: [
      "Burglar",
      "Melee Basics",
      "Armor Basics",
      "Armor Mastery",
      "Armor Supremacy",
      "Battle Hardened",
      "Superior Cover",
      "Combat Expertise",
      "Expert Disarm",
      "Combat Mobility",
      "Mobile Defense",
      "Mobile Offense",
      "Combat Instincts",
      "Opportunist",
      "Containment Basics",
      "Containment Mastery",
      "Containment Supremacy",
      "Fire-Team Basics",
      "Fire-Team Mastery",
      "Fire-Team Supremacy",
      "Guts",
      "Quick Healer",
      "Horde Basics",
      "Horde Mastery",
      "Horde Supremacy",
      "Quick Draw",
      "Snake Strike",
      "Tac-Squad Basics",
      "Tac-Squad Mastery",
      "Tac-Squad Supremacy",
      "Two-Weapon Basics",
      "Two-Weapon Mastery"
    ],
    temporaryFeatNames: ["Contempt", "Explosive Basics"],
    virtualFeatNames: ["Bullseye", "Dead Aim"],
    weaponCount: 20,
    armorCount: 6,
    gearCount: 30,
    vehicleCount: 4,
    statuses: ["shaken-1", "crouched", "fatigued", "entangled", "blind", "deaf", "sickened", "prone"],
    fortuneTeammateIds: [teammatePointman.id],
    withDrained: true,
    packs,
    rawPacks,
    cfg
  });

  const npcSpecialStress = buildNpcActor({
    id: "npc-special-0001",
    name: "Bench Villain TL15",
    threatLevel: 15,
    npcType: "special",
    rawPacks,
    pkgData,
    roleId: "soldier",
    packageId: "veteran"
  });

  const combatActors = [
    agentL20Stress,
    agentL10,
    agentL1,
    teammatePointman,
    npcSpecialStress,
    buildNpcActor({
      id: "npc-spec-0002",
      name: "Bench Enforcer TL12",
      threatLevel: 12,
      npcType: "special",
      rawPacks,
      pkgData,
      roleId: "bodyguard"
    }),
    ...Array.from({ length: 6 }, (_, i) =>
      buildNpcActor({
        id: `npc-std-${String(i + 1).padStart(4, "0")}`,
        name: `Bench Minion ${i + 1}`,
        threatLevel: 8 + (i % 4),
        npcType: "standard",
        rawPacks,
        pkgData,
        roleId: i % 2 === 0 ? "security-guard" : "police-officer",
        packageId: "basic"
      })
    )
  ];

  const combat12 = {
    id: "combat-bench-1",
    _id: "combat-bench-1",
    round: 2,
    turn: 3,
    started: true,
    _stats: { createdTime: FIXED_TIMESTAMP },
    combatants: combatActors.map((actor, idx) => ({
      id: `comb-${String(idx + 1).padStart(2, "0")}`,
      _id: `comb-${String(idx + 1).padStart(2, "0")}`,
      actorId: actor.id,
      actorUuid: actor.uuid,
      tokenId: `tok-${String(idx + 1).padStart(2, "0")}`,
      sceneId: "scene-bench-1",
      initiative: 24 - idx,
      isDefeated: false,
      hasPlayerOwner: actor.type === "agent",
      flags: { spycraft2: { actions: { round: 2, used: idx === 0 ? 1 : 0, sources: idx === 0 ? ["Bench move"] : [] } } }
    }))
  };

  const chatLog200 = buildChatLog200(rng, [agentL20Stress.uuid, agentL10.uuid, npcSpecialStress.uuid, agentL1.uuid]);

  return {
    schemaVersion: FIXTURE_SCHEMA_VERSION,
    cfg,
    "pack-sample-agents": packSampleAgents,
    "engine-fixtures": engineFixtures,
    "agent-l1": agentL1,
    "agent-l10": agentL10,
    "agent-l20-stress": agentL20Stress,
    "pointman-teammate": teammatePointman,
    "npc-special-stress": npcSpecialStress,
    "combat-12": combat12,
    "combat-actors": combatActors,
    "chat-log-200": chatLog200
  };
}

/**
 * Serialize a pre-built fixture bundle once to disk.
 * @param {string} filePath
 * @param {object} [bundle]
 */
export function writeFixtureBundle(filePath, bundle = buildFixtureBundle()) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(bundle), "utf8");
  return bundle;
}

/**
 * Load a serialized fixture bundle from disk.
 * @param {string} filePath
 */
export function loadFixtureBundle(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}
