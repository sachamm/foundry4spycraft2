/**
 * Deterministic fixture builder for Track A (shared by Track B).
 * Uses fixed IDs and a seeded PRNG so Map/Set orders stay identical across runs.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SKILLS, TABLES } from "../../module/rules/tables.mjs";
import { drainedApplicationPlan, drainedChoiceRows } from "../../module/rules/drained.mjs";
import { hydrateNpcPackages } from "../../module/rules/npc-packages.mjs";
import { buildPacks } from "../lib/pack-docs.mjs";
import { createPrng } from "./lib/stats.mjs";

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const FIXTURE_SCHEMA_VERSION = 1;
const TS = 1700000000000;
const PROF_KEYS =
  "unarmed blunt exoticBlunt edged exoticEdged explosives guided handgun hurled exoticHurled indirectFire rifle shotgun submachineGun tactical vehicleWeapon".split(
    " "
  );
const FEAT_TREES =
  "basicCombat meleeCombat rangedCombat unarmedCombat chance chase covert gear basicSkill advancedSkill style terrain tradecraft".split(
    " "
  );

/** Minimal CONFIG.SPYCRAFT matching tools/check-engine-fixtures.mjs. */
export function minimalConfig() {
  return {
    skills: Object.fromEntries(SKILLS.map(s => [s.key, s])),
    tables: TABLES,
    pointBuy: 36,
    abilityIncreaseLevels: [4, 8, 12, 16, 20],
    featTrees: Object.fromEntries(FEAT_TREES.map(k => [k, k])),
    proficiencies: Object.fromEntries(PROF_KEYS.map(k => [k, { label: k }]))
  };
}

const detId = (ns, i) => createHash("sha1").update(`${ns}:${i}`).digest("hex").slice(0, 16);
const richText = (lbl, uuid, dice = "1d6") => `<p>${lbl} [[${dice}]] @UUID[${uuid}]{Reference}</p>`;
const byName = docs => Object.fromEntries(docs.map(d => [d.name, d]));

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

function buildAgentFromSpec({
  id,
  name = "",
  codename = "",
  abilities,
  increases = {},
  talentName,
  specialtyName,
  classSchedule,
  featNames = [],
  grantedFeats = [],
  temporaryFeatNames = [],
  virtualFeatNames = [],
  weaponCount = 0,
  armorCount = 0,
  gearCount = 0,
  vehicleCount = 0,
  statuses = [],
  fortuneTeammateIds = [],
  withDrained = false,
  rich = false,
  proficiencies = {},
  ns = `agent-${id}`,
  packs,
  rawPacks,
  cfg
}) {
  const sys = blankAgentSystem();
  const items = [];
  let seq = 0;
  const addItem = (doc, patch = {}) => {
    const itemId = detId(ns, seq++);
    const system = structuredClone(doc.system);
    Object.assign(system, patch);
    if (rich && (!system.description || withDrained || gearCount > 0)) {
      system.description = richText(`Bench entry ${doc.name}`, `Compendium.spycraft2.feats.Item.${detId("ref", seq)}`);
    }
    const item = {
      id: itemId,
      _id: itemId,
      uuid: id ? `Actor.${id}.Item.${itemId}` : `Item.${itemId}`,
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

  const talentDoc = talentName ? packs.origins[talentName] : null;
  const specDoc = specialtyName ? packs.origins[specialtyName] : null;
  if (talentDoc) addItem(talentDoc);
  if (specDoc) addItem(specDoc);

  const seenCls = new Set();
  const clsCounts = {};
  for (const [i, entry] of classSchedule.entries()) {
    const clsDoc = packs.classes[entry.name];
    if (!seenCls.has(entry.name)) {
      seenCls.add(entry.name);
      addItem(clsDoc);
    }
    clsCounts[entry.name] = (clsCounts[entry.name] ?? 0) + 1;
    sys.progression.push({
      classId: clsDoc.system.identifier,
      vitality: entry.vitality ?? (i === 0 ? 0 : 6),
      skills: entry.skills ?? {},
      ...(clsDoc.system.expert ? { expertEntry: { ok: true, unmet: [] } } : {})
    });
  }

  const granted = new Set([...(specDoc?.system?.grants ?? []), ...grantedFeats]);
  for (const [cname, lvl] of Object.entries(clsCounts)) {
    for (const g of packs.classes[cname].system.featGrants ?? []) if (g.level <= lvl) granted.add(g.feat);
  }
  const addFeats = (names, patch, filter = () => true) => {
    for (const f of names) if (packs.feats[f] && filter(f)) addItem(packs.feats[f], patch);
  };
  for (const [idx, f] of featNames.entries()) {
    if (packs.feats[f]) {
      addItem(packs.feats[f], {
        granted: false,
        featKind: "permanent",
        acquiredAtLevel: Math.min(classSchedule.length, idx + 1)
      });
    }
  }
  addFeats(granted, { granted: true, featKind: "permanent", acquiredAtLevel: 1 }, f => !featNames.includes(f));
  addFeats(temporaryFeatNames, {
    granted: true,
    featKind: "temporary",
    grantSource: "Professor",
    acquiredAtLevel: 0,
    temporaryGrant: { period: "session", epoch: "initial" }
  });
  addFeats(virtualFeatNames, { granted: true, featKind: "virtual", grantSource: "Class", acquiredAtLevel: 0 });
  const vCount = items.filter(i => i.type === "feat" && i.system.featKind === "virtual").length;
  if (rich && vCount < 2) {
    const owned = new Set(items.filter(i => i.type === "feat").map(i => i.name));
    for (const d of rawPacks.feats.docs.filter(f => !owned.has(f.name)).slice(0, 2 - vCount)) {
      addItem(d, { granted: true, featKind: "virtual", grantSource: "Class", acquiredAtLevel: 0 });
    }
  }

  const addEquip = (k, cnt, fn) => {
    const docs = rawPacks[k].docs;
    for (let i = 0; i < cnt; i++)
      addItem(docs[i % docs.length], {
        possessionSource: "wealth",
        possessionApproved: true,
        ...fn(docs[i % docs.length], i)
      });
  };
  addEquip("weapons", weaponCount, (s, i) => ({
    equipped: i === 0,
    carried: i < 2,
    shotsLoaded: s.system.shotsMax || 10,
    shotsSpare: 20
  }));
  addEquip("armor", armorCount, (_s, i) => ({ equipped: i === 0, carried: i === 0 }));
  addEquip("gear", gearCount, (_s, i) => ({ carried: i < 5, quantity: 1 }));
  addEquip("vehicles", vehicleCount, () => ({ carried: false }));

  for (const [k, v] of Object.entries(proficiencies)) sys.proficiencies[k].proficient = v;
  if (!id) return { sys, items, cfg };

  for (const k of ["handgun", "rifle", "edged", "tactical"]) sys.proficiencies[k].proficient = true;
  Object.assign(sys, {
    vitality: { value: 30 },
    wounds: { value: 12 },
    actionDice: { value: 4 },
    biography: richText(`Agent dossier for ${name}`, `Actor.${id}`, "2d6")
  });

  const flags = {
    spycraft2: {
      sessionDiceReset: { session: "initial", id: "initial", actorUuid: `Actor.${id}`, value: 4 },
      creationPolicy: { version: 1, confirmed: true, effects: {} }
    }
  };
  if (withDrained) {
    const retained = drainedChoiceRows(sys, items, Math.max(1, classSchedule.length - 1))
      .filter(r => !r.later)
      .map(r => r.id);
    flags.spycraft2.drained = drainedApplicationPlan(sys, items, null, {
      id: "bench-drain-1",
      levels: 1,
      source: "Bench stress hazard",
      note: "Benchmark stress drain state",
      reviewer: "gc-bench",
      at: TS,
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
  const tpl =
    rawPacks["core-npcs"].docs.find(d => d.flags?.spycraft2?.npcTemplate === roleId) ?? rawPacks["core-npcs"].docs[0];
  const pkg = pkgData.roles?.[roleId]?.packages?.find(p => p.id === packageId);
  const items = (pkg?.items ?? tpl.embedded?.items ?? []).map((it, idx) => {
    const itemId = detId(`npc-${id}`, idx);
    return {
      ...structuredClone(it),
      id: itemId,
      _id: itemId,
      uuid: `Actor.${id}.Item.${itemId}`,
      flags: it.flags ?? {}
    };
  });
  const sys = structuredClone(tpl.system);
  Object.assign(sys, {
    defense: sys.defense ?? { bonus: 0 },
    initiative: sys.initiative ?? { bonus: 0 },
    bab: sys.bab ?? 0,
    saves: sys.saves ?? { fort: { base: 0 }, ref: { base: 0 }, will: { base: 0 } },
    vitality: sys.vitality ?? { value: 0, max: 0 },
    wounds: sys.wounds ?? { value: 0, max: 0 },
    defenseExtras: sys.defenseExtras ?? { misc: 0, dodge: 0 },
    threatLevel,
    npcType,
    followMission: false,
    ...(pkg?.profile ? { npcProfile: structuredClone(pkg.profile) } : {}),
    biography: richText(`NPC brief for ${name}`, `Actor.${id}`, "1d8")
  });
  sys.npcProfile.enabled = true;
  return {
    id,
    _id: id,
    uuid: `Actor.${id}`,
    name,
    type: "npc",
    img: "icons/svg/skull.svg",
    system: sys,
    items,
    flags: { spycraft2: { npcTemplate: roleId, ...(pkg ? { npcPackage: { id: packageId, label: pkg.label } } : {}) } },
    statuses: [],
    effects: []
  };
}

function buildChatLog200(rng, actorUuids) {
  const kinds = ["attack", "skill", "damage", "save"];
  const labels = ["Base attack", "Attribute", "Ranks", "Class", "Feat", "Misc"];
  const flavors = {
    attack: "Attack: Bench Pistol",
    damage: "Damage: Bench Pistol",
    skill: "Notice (Wis)",
    save: "Notice (Wis)"
  };
  return Array.from({ length: 200 }, (_, i) => {
    const [id, checkKind] = [`msg-${String(i).padStart(3, "0")}`, kinds[i % kinds.length]];
    const naturalDie = ((i * 7 + Math.floor(rng() * 5)) % 20) + 1;
    const parts = [
      { label: labels[i % 6], value: (i % 7) + 2 },
      { label: labels[(i + 1) % 6], value: (i % 5) + 1 }
    ];
    const bonusSum = parts[0].value + parts[1].value;
    const rawTotal = checkKind === "damage" ? bonusSum + 6 : naturalDie + bonusSum;
    const actorUuid = actorUuids[i % actorUuids.length];
    return {
      id,
      _id: id,
      uuid: `ChatMessage.${id}`,
      isAuthor: true,
      isContentVisible: true,
      visible: true,
      blind: false,
      timestamp: TS + i * 1000,
      speaker: { actor: actorUuid.split(".").at(-1), alias: `Actor ${i % 4}` },
      flavor: flavors[checkKind],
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
          // Attack and skill cards rolled in a started fight carry its Count context (combat-12, round 2), so the
          // cascade budgets count the redraws a combat update causes (#657).
          countContext:
            checkKind === "attack" || checkKind === "skill"
              ? {
                  combatUuid: "Combat.combat-bench-1",
                  combatantUuid: `Combat.combat-bench-1.Combatant.comb-${String((i % 12) + 1).padStart(2, "0")}`,
                  round: 2,
                  triggerId: `bench-trigger-${String(i).padStart(3, "0")}`
                }
              : undefined,
          breakdown: parts,
          pipelineModifiers: [{ label: "Bench situational", value: i % 2 }]
        }
      }
    };
  });
}

/** Build the complete deterministic Track A fixture bundle. */
export function buildFixtureBundle() {
  const rng = createPrng(0x20c4f1a9);
  const cfg = minimalConfig();
  const built = buildPacks();
  const rawPacks = built.packs;
  const packs = Object.fromEntries(
    "classes origins feats weapons armor gear vehicles".split(" ").map(k => [k, byName(rawPacks[k].docs)])
  );
  const pkgData = hydrateNpcPackages(JSON.parse(built.generated["module/data/npc-packages.json"]));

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
    const s = parsed.spec;
    const fx = buildAgentFromSpec({
      abilities: s.abilities,
      increases: s.increases,
      talentName: s.talent,
      specialtyName: s.specialty,
      classSchedule: s.classes.map((c, i) => ({
        name: c,
        vitality: s.vitality?.[i] ?? 0,
        skills: s.skillPoints?.[i] ?? {}
      })),
      featNames: s.feats ?? [],
      grantedFeats: s.grantedFeats ?? [],
      proficiencies: s.proficiencies ?? {},
      ns: `canon-${idx}`,
      packs,
      rawPacks,
      cfg
    });
    return { name: parsed.name, system: fx.sys, items: fx.items };
  });

  const expand = specs =>
    specs.flatMap(([name, count, f, r]) =>
      Array.from({ length: count }, (_, i) => ({ name, skills: i === 0 ? f : r }))
    );
  const ab = (str, dex, con, int, wis, cha) => ({ str, dex, con, int, wis, cha });
  const shared = { packs, rawPacks, cfg, rich: true };

  const agentL1 = buildAgentFromSpec({
    id: "agent-l1-0001",
    name: "Bench Starter L1",
    codename: "Rook",
    abilities: ab(14, 14, 12, 12, 10, 10),
    talentName: "Agile",
    specialtyName: "Contract Pro",
    classSchedule: expand([["Soldier", 1, { athletics: 4, notice: 4, tactics: 4 }, {}]]),
    featNames: ["Armor Basics"],
    weaponCount: 1,
    armorCount: 1,
    ...shared
  });

  const agentL10 = buildAgentFromSpec({
    id: "agent-l10-0001",
    name: "Bench Operative L10",
    codename: "Cipher",
    abilities: ab(12, 16, 14, 14, 12, 12),
    increases: { l4: "dex", l8: "int" },
    talentName: "Fit",
    specialtyName: "Criminal",
    classSchedule: expand([
      ["Soldier", 6, { athletics: 4, notice: 4, tactics: 4 }, { athletics: 1, notice: 1 }],
      ["Pointman", 4, { notice: 1, senseMotive: 1 }, { notice: 1, senseMotive: 1 }]
    ]),
    featNames:
      "Armor Basics|Armor Mastery|Combat Mobility|Mobile Defense|Mobile Offense|Combat Instincts|Quick Draw|Guts|Quick Healer|Combat Expertise|Expert Disarm|Battle Hardened".split(
        "|"
      ),
    weaponCount: 8,
    armorCount: 2,
    gearCount: 15,
    statuses: ["shaken-1", "crouched", "fatigued"],
    ...shared
  });

  const teammatePointman = buildAgentFromSpec({
    id: "agent-pm-0001",
    name: "Bench Pointman L12",
    codename: "Beacon",
    abilities: ab(10, 14, 12, 14, 14, 16),
    increases: { l4: "cha", l8: "cha", l12: "wis" },
    talentName: "Clever",
    specialtyName: "Authority",
    classSchedule: expand([["Pointman", 12, { impress: 4, notice: 4, tactics: 4 }, { impress: 1, notice: 1 }]]),
    featNames: ["Fire-Team Basics", "Fire-Team Mastery", "Fire-Team Supremacy"],
    weaponCount: 2,
    armorCount: 1,
    ...shared
  });

  const agentL20Stress = buildAgentFromSpec({
    id: "agent-l20-0001",
    name: "Bench Veteran L20",
    codename: "Vanguard",
    abilities: ab(14, 14, 14, 13, 12, 10),
    increases: { l4: "dex", l8: "dex", l12: "con", l16: "int", l20: "str" },
    talentName: "Fit",
    specialtyName: "Contract Pro",
    classSchedule: expand([
      ["Soldier", 6, { athletics: 4, notice: 4, sneak: 4, acrobatics: 4 }, { athletics: 1, notice: 1 }],
      [
        "Intruder",
        4,
        { sneak: 1, acrobatics: 1, security: 1, sleightOfHand: 1 },
        { sneak: 1, acrobatics: 1, security: 1, sleightOfHand: 1 }
      ],
      ["Raptor", 10, { sneak: 1, acrobatics: 1, notice: 1 }, { sneak: 1, acrobatics: 1, notice: 1 }]
    ]),
    featNames:
      "Burglar|Melee Basics|Armor Basics|Armor Mastery|Armor Supremacy|Battle Hardened|Superior Cover|Combat Expertise|Expert Disarm|Combat Mobility|Mobile Defense|Mobile Offense|Combat Instincts|Opportunist|Containment Basics|Containment Mastery|Containment Supremacy|Fire-Team Basics|Fire-Team Mastery|Fire-Team Supremacy|Guts|Quick Healer|Horde Basics|Horde Mastery|Horde Supremacy|Quick Draw|Snake Strike|Tac-Squad Basics|Tac-Squad Mastery|Tac-Squad Supremacy|Two-Weapon Basics|Two-Weapon Mastery".split(
        "|"
      ),
    temporaryFeatNames: ["Contempt", "Explosive Basics"],
    virtualFeatNames: ["Bullseye", "Dead Aim"],
    weaponCount: 20,
    armorCount: 6,
    gearCount: 30,
    vehicleCount: 4,
    statuses: "shaken-1 crouched fatigued entangled blind deaf sickened prone".split(" "),
    fortuneTeammateIds: [teammatePointman.id],
    withDrained: true,
    ...shared
  });

  const npcCfg = { rawPacks, pkgData };
  const npcSpecialStress = buildNpcActor({
    id: "npc-special-0001",
    name: "Bench Villain TL15",
    threatLevel: 15,
    npcType: "special",
    roleId: "soldier",
    packageId: "veteran",
    ...npcCfg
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
      roleId: "bodyguard",
      ...npcCfg
    }),
    ...Array.from({ length: 6 }, (_, i) =>
      buildNpcActor({
        id: `npc-std-${String(i + 1).padStart(4, "0")}`,
        name: `Bench Minion ${i + 1}`,
        threatLevel: 8 + (i % 4),
        npcType: "standard",
        roleId: i % 2 === 0 ? "security-guard" : "police-officer",
        packageId: "basic",
        ...npcCfg
      })
    )
  ];

  const combat12 = {
    id: "combat-bench-1",
    _id: "combat-bench-1",
    round: 2,
    turn: 3,
    started: true,
    _stats: { createdTime: TS },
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
    "chat-log-200": buildChatLog200(rng, [agentL20Stress.uuid, agentL10.uuid, npcSpecialStress.uuid, agentL1.uuid])
  };
}

/** Serialize a pre-built fixture bundle once to disk. */
export function writeFixtureBundle(filePath, bundle = buildFixtureBundle()) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(bundle), "utf8");
  return bundle;
}

/** Load a serialized fixture bundle from disk. */
export function loadFixtureBundle(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}
