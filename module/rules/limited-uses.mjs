import { deletionEntry } from "./record-patch.mjs";
import { classFeatureLevels } from "./class-features.mjs";
import { classAbilityUseSpecs } from "./class-ability-uses.mjs";
import { jinxUseSpec } from "./jinx.mjs";
import { markSource } from "./mark.mjs";
import { oneHandManeuverSource } from "./maneuver-actions.mjs";
import { safeHouseSource } from "./safe-house.mjs";
import { taskPressureUseSpec } from "./task-pressure.mjs";
import { toolShedSource } from "./tool-shed.mjs";
import { finalAttackRoundSpec } from "./final-round.mjs";
import { DROP_FOLLOW_UPS } from "./drop-follow-up.mjs";
import { fortunateSpec } from "./fortunate.mjs";
import { allOrNothingSpec } from "./all-or-nothing.mjs";
import { blackCatSpec } from "./black-cat.mjs";
import { berserkerSpec } from "./berserker.mjs";
import { gunslingerSpec } from "./gunslinger.mjs";
import { chanceReactionSpecs } from "./chance-reactions.mjs";
import { fireTeamSupremacySpec } from "./team-feats.mjs";
import { brawlingSupremacySpec } from "./brawling-supremacy.mjs";
import { handOfGodSpec } from "./hand-of-god.mjs";
import { roundActionSpecs } from "./feat-free-actions.mjs";
import { openStanceSpec } from "./wrestling.mjs";
import { dartingStyleState } from "./darting-state.mjs";
import { twoWeaponStyleState } from "./two-weapon-state.mjs";
import { adrenalineSource } from "./adrenaline.mjs";
import { mentalLeapSource } from "./mental-leap.mjs";
import { ASSISTANT_SOURCES, assistantSource } from "./summoned-assistants.mjs";
import {
  INTEL_FEAT_ABILITIES,
  intelTemporaryFeatSource,
  anyTimeAnyPlaceSource,
  knowItAllSource,
  everydayGeniusSource
} from "./temporary-feats.mjs";
import { hasFinalDeduction } from "./final-deduction.mjs";
import { globalSearchSource } from "./global-search.mjs";
import { littleDetailsSource } from "./little-details.mjs";
import { brightIdeaSources } from "./bright-idea.mjs";
import { requestSources } from "./requests.mjs";
import { hintSources } from "./hints.mjs";
import { hasMasterThief, manualAdjustmentSource } from "./class-checks.mjs";
import { hasImprovisation } from "./class-gear.mjs";
import { resolveFeatChoices } from "./feats.mjs";
import { ruleName } from "./rule-name.mjs";
import { loc } from "../i18n.mjs";
import { manualUseSpecs } from "./manual-uses.mjs";
import { Refusal } from "../error-notices.mjs";
const norm = value =>
  String(value ?? "")
    .trim()
    .toLowerCase();
const key = value => encodeURIComponent(value).replaceAll(".", "%2E");
/** Source-scoped benefits, including virtual Field of Expertise focus restrictions. */
export function skillFeatRules(system, items, cfg) {
  const active = new Set(items.filter(i => i.type === "feat" && system.featStatus?.[i.id]?.ok).map(i => i.id));
  const virtuoso = items.find(
    i => i.type === "class" && i.system.identifier === "virtuoso" && classFeatureLevels(system)?.virtuoso
  );
  const rules = [];
  for (const feat of items.filter(i => active.has(i.id))) {
    const resolved = resolveFeatChoices(feat, system, items, cfg, active);
    if (resolved.pending.length || resolved.warnings.length) continue;
    const basic = Object.keys(cfg.tables.basicSkillFeats ?? {}).find(name => norm(name) === norm(feat.system.choice));
    let skills = cfg.tables.basicSkillFeats?.[basic] ?? [];
    const fieldOfExpertise = norm(feat.system.choice) === "field of expertise" && !!virtuoso;
    if (fieldOfExpertise) skills = [...new Set([virtuoso.system.keySkill, "profession"])];
    for (const skill of skills) {
      const focuses = [];
      if (fieldOfExpertise) {
        if (skill === virtuoso?.system.keySkill && cfg.skills[skill]?.focus)
          focuses.push(virtuoso.system.keyFocus || "__unselected__");
        if (skill === "profession") focuses.push(virtuoso?.system.professionFocus || "__unselected__");
      }
      rules.push({
        name: feat.name,
        ruleName: ruleName(feat),
        choice: fieldOfExpertise ? "Field of Expertise" : (basic ?? feat.system.choice),
        skill,
        focuses
      });
    }
  }
  return rules;
}
export function appliesToSkill(rule, skill, focus = "") {
  return rule.skill === skill && (!rule.focuses?.length || rule.focuses.some(value => norm(value) === norm(focus)));
}
/** Only reviewed limits are registered here; descriptive actions still require their stated circumstances. */
export function limitedUseAbilities(system, items, cfg) {
  const out = [...hintSources(system, items), ...requestSources(system, items), ...manualUseSpecs(system, items)],
    add = entry => out.push({ cost: 0, period: "session", ...entry });
  for (const t of Object.values(system.analysisTasks ?? {})) {
    try {
      const spec = taskPressureUseSpec(t);
      if (spec) add(spec);
    } catch (error) {
      // A malformed task loses only its limited use, but say so rather than dropping it without a trace.
      console.warn(`Field Agent's Handbook | Analysis task "${t?.name ?? "?"}" has no limited-use entry:`, error);
    }
  }
  if (system.activeFeatNames?.includes("Well-Funded"))
    add({
      id: "wellFunded",
      name: loc`Well-Funded (cash at home)`,
      period: "mission",
      limit: 1,
      workflow: "wellFundedCash",
      manualReviewable: true
    });
  const jinx = jinxUseSpec(system);
  if (jinx) add(jinx);
  const mark = markSource(system);
  if (mark)
    add({
      id: "mark",
      name: loc`Mark (three target skill bonuses)`,
      limit: mark.limit,
      workflow: "markObservation",
      manualReviewable: true,
      hidden: true
    });
  const wheel = oneHandManeuverSource(system);
  if (wheel)
    add({
      id: "oneHandManeuver",
      name: loc`One Hand on the Wheel (free Maneuver)`,
      period: "scene",
      limit: wheel.limit,
      workflow: "freeManeuver",
      manualReviewable: true
    });
  const house = safeHouseSource(system);
  if (house) {
    add({
      id: "safeHouseMission",
      name: loc`Safe House declarations`,
      period: "mission",
      limit: house.limit,
      workflow: "safeHouseDeclaration",
      manualReviewable: true,
      hidden: true
    });
    add({
      id: "safeHouseScene",
      name: loc`Safe House scene-opening declaration`,
      period: "scene",
      limit: 1,
      workflow: "safeHouseScene",
      manualReviewable: true,
      hidden: true
    });
  }
  const shed = toolShedSource(system);
  if (shed)
    add({
      id: "toolShed",
      name: loc`Tool Shed (one Grade III kit after one hour at home)`,
      period: "mission",
      limit: shed.limit,
      workflow: "toolShedKit",
      manualReviewable: true
    });
  if (system.activeFeatNames?.includes("Personal Stash"))
    add({
      id: "personalStash",
      name: loc`Personal Stash (Gear check without a Reserve Common Item)`,
      limit: 1,
      workflow: "personalStashGear",
      manualReviewable: true,
      hidden: true
    });
  if (system.activeFeatNames?.includes("Quick Draw"))
    add({
      id: "quickDraw",
      name: loc`Quick Draw (free weapon action)`,
      period: "round",
      limit: 2,
      workflow: "featFreeAction",
      combatScoped: true,
      manualReviewable: true,
      hidden: true
    });
  if (system.activeFeatNames?.includes("Surge of Speed")) {
    add({
      id: "surgeOfSpeed",
      name: loc`Surge of Speed (free non-attack half action)`,
      limit: (system.actionDice?.max ?? 0) + (classFeatureLevels(system)?.tactician ?? 0),
      workflow: "featFreeAction",
      hidden: true
    });
    add({
      id: "surgeOfSpeedRound",
      name: loc`Surge of Speed round allowance`,
      period: "round",
      limit: 1,
      workflow: "featFreeActionRound",
      combatScoped: true,
      manualReviewable: true,
      hidden: true
    });
  }
  for (const spec of roundActionSpecs(system)) add(spec);
  const openStance = openStanceSpec(system);
  if (openStance) add(openStance);
  if (system.activeFeatNames?.includes("Polearm Basics"))
    add({
      id: "strikingStance",
      name: loc`Striking Stance (adjacent entry reaction)`,
      period: "round",
      limit: 1,
      workflow: "strikingStance",
      combatScoped: true,
      manualReviewable: true,
      hidden: true
    });
  if (system.activeFeatNames?.includes("Mobile Offense"))
    add({
      id: "mobileOffense",
      name: loc`Mobile Offense during Standard Move`,
      period: "round",
      limit: 1,
      workflow: "mobileOffense",
      combatScoped: true,
      manualReviewable: true,
      hidden: true
    });
  if (system.activeFeatNames?.includes("Contempt")) {
    add({
      id: "contempt",
      name: loc`Contempt combat allowance`,
      period: "combat",
      limit: system.actionDice?.max,
      workflow: "contempt",
      combatScoped: true,
      manualReviewable: true,
      hidden: true
    });
    add({
      id: "contemptRound",
      name: loc`Contempt round allowance`,
      period: "round",
      limit: 1,
      workflow: "contemptRound",
      combatScoped: true,
      manualReviewable: true,
      hidden: true
    });
  }
  if (system.activeFeatNames?.some(n => ["Flail Basics", "Fencing Basics"].includes(n)))
    add({
      id: "missTrick",
      name: loc`Immediate miss tricks (one per resolved trigger)`,
      period: "round",
      limit: Number.MAX_SAFE_INTEGER,
      workflow: "missTrick",
      combatScoped: true,
      hidden: true
    });
  for (const [key, d] of Object.entries(DROP_FOLLOW_UPS))
    if (system.activeFeatNames?.includes(d.feat))
      add({
        id: key,
        name: loc`${d.name} (extra attack after a drop)`,
        period: "round",
        // Cleave Mastery (p.177): any number of cleave attacks per round, one for each opponent dropped.
        limit: key === "cleaveBasics" && system.activeFeatNames?.includes("Cleave Mastery") ? 20 : 1,
        workflow: key,
        combatScoped: true,
        manualReviewable: true,
        hidden: true
      });
  for (const spec of chanceReactionSpecs(system)) add(spec);
  const brawling = brawlingSupremacySpec(system);
  const handOfGod = handOfGodSpec(system);
  if (system.activeFeatNames?.includes("Spirit Moves"))
    add({
      id: "shatterWeapon",
      name: loc`Shatter Weapon (Smash an attacker’s weapon in Total Defense)`,
      period: "round",
      limit: 1,
      workflow: "shatterWeapon",
      combatScoped: true,
      manualReviewable: true,
      hidden: true
    });
  if (handOfGod) add(handOfGod);
  if (brawling) add(brawling);
  const fireTeam = fireTeamSupremacySpec(system);
  if (fireTeam) add(fireTeam);
  const gunslinger = gunslingerSpec(system);
  if (gunslinger) add(gunslinger);
  const rage = berserkerSpec(system);
  if (rage) add(rage);
  const blackCat = blackCatSpec(system);
  if (blackCat) add(blackCat);
  const allOrNothing = allOrNothingSpec(system);
  if (allOrNothing) add(allOrNothing);
  const fortunate = fortunateSpec(system);
  if (fortunate) add(fortunate);
  // Scene-limited feat uses settled at the table; the sheet's Use button spends them and posts the use.
  for (const [id, feat, name] of [
    ["babyIt", "Baby It", loc`Baby It (a vehicle you operate ignores a critical hit until the scene ends, p.191)`],
    [
      "crewDog",
      "Crew Dog",
      loc`Crew Dog (an extra d6 action die in a crewed vehicle, for vehicle-related results only, p.191)`
    ],
    [
      "venomousDialogue",
      "Venomous Dialogue",
      loc`Venomous Dialogue (after a successful Taunt, the target makes no attacks until attacked or the scene ends, p.205)`
    ]
  ])
    if (system.activeFeatNames?.includes(feat)) add({ id, name, period: "scene", limit: 1, workflow: "manual" });
  if (system.activeFeatNames?.includes("Opportunist"))
    add({
      id: "opportunist",
      name: loc`Opportunist (final attack after another opponent drops)`,
      period: "round",
      limit: 1,
      workflow: "opportunist",
      combatScoped: true,
      manualReviewable: true,
      hidden: true
    });
  if (system.activeFeatNames?.includes("Combat Instincts"))
    add({
      id: "combatInstincts",
      name: loc`Combat Instincts (immediate final attack)`,
      period: "round",
      limit: 1,
      workflow: "combatInstincts",
      combatScoped: true,
      manualReviewable: true,
      hidden: true
    });
  const darting = dartingStyleState(system);
  if (darting.active)
    add({
      id: "dartingFinalAttack",
      name: loc`Darting Weapon final attacks (logged declaration)`,
      period: "darting declaration",
      limit: darting.suspended ? 0 : darting.extraAttacks,
      workflow: "dartingFinalAttack",
      hidden: true,
      requiresEpochReceipt: true,
      manualReviewable: true
    });
  const twoWeapon = twoWeaponStyleState(system);
  if (twoWeapon.active)
    add({
      id: "twoWeaponFinalAttack",
      name: loc`Two-weapon final attacks (logged declaration)`,
      period: "two-weapon declaration",
      limit: twoWeapon.allowedAttacks,
      workflow: "twoWeaponFinalAttack",
      hidden: true,
      requiresEpochReceipt: true,
      manualReviewable: true
    });
  const adrenaline = adrenalineSource(system);
  if (adrenaline) add(adrenaline);
  if (hasFinalDeduction(system))
    add({
      id: "finalDeduction",
      name: loc`Final Deduction (one special character; study rounds)`,
      limit: 1,
      workflow: "finalDeduction"
    });
  const search = globalSearchSource(system);
  if (search)
    add({
      id: "globalSearch",
      name: loc`Global Search (completed dedicated search)`,
      period: "mission",
      limit: search.limit,
      workflow: "globalSearch"
    });
  const details = littleDetailsSource(system);
  if (details) {
    add({
      id: "littleDetails",
      name: loc`Little Details (free action; once per round)`,
      limit: details.limit,
      workflow: "littleDetails"
    });
    add({
      id: "littleDetailsRound",
      name: loc`Little Details round allowance`,
      period: "round",
      limit: 1,
      workflow: "littleDetailsRound",
      hidden: true
    });
  }
  if ((classFeatureLevels(system)?.schemer ?? 0) >= 8)
    add({
      id: "masterPlan",
      name: loc`Master Plan (free action; scene bonus d4s)`,
      period: "mission",
      limit: 1,
      workflow: "masterPlan"
    });
  if ((classFeatureLevels(system)?.schemer ?? 0) >= 2)
    add({
      id: "cunningPlan",
      name: loc`Cunning Plan (free action, reduce error range)`,
      period: "scene",
      limit: classFeatureLevels(system).schemer >= 7 ? 2 : 1,
      workflow: "cunningPlan"
    });
  const genius = everydayGeniusSource(system);
  if (genius)
    add({
      id: "everydayGenius",
      name: loc`Everyday Genius (temporary Basic Skill feat; full action)`,
      period: "mission",
      limit: genius.limit,
      workflow: "sessionBasicFeat"
    });
  for (const id of Object.keys(ASSISTANT_SOURCES)) {
    const source = assistantSource(system, id);
    if (source)
      add({
        id,
        name: loc`${source.name} (city; non-combat assistants)`,
        period: "mission",
        limit: 1,
        workflow: "summonAssistants"
      });
  }
  const mental = mentalLeapSource(system);
  if (mental)
    add({
      id: "mentalLeap",
      name: loc`Mental Leap (temporary DEX/INT/WIS; exhaustion follows)`,
      limit: mental.limit,
      workflow: "mentalLeap"
    });
  const knowAll = knowItAllSource(system);
  if (knowAll)
    add({
      id: "knowItAll",
      name: loc`Know It All (two temporary Advanced Skill feats; free action)`,
      period: "mission",
      limit: knowAll.limit,
      workflow: "selfAdvancedFeats"
    });
  const anyTime = anyTimeAnyPlaceSource(system);
  if (anyTime)
    add({
      id: "anyTimeAnyPlace",
      name: loc`Any Time, Any Place (temporary Terrain feat; free action)`,
      period: "mission",
      limit: anyTime.limit,
      workflow: "selfTerrainFeat"
    });
  if ((classFeatureLevels(system)?.schemer ?? 0) >= 3)
    add({
      id: "renaissanceMan",
      name: loc`Renaissance Man (temporary Basic Skill feat; free action)`,
      period: "mission",
      limit: classFeatureLevels(system).schemer >= 7 ? 2 : 1,
      workflow: "selfTemporaryFeat"
    });
  if ((classFeatureLevels(system)?.schemer ?? 0) >= 4)
    add({
      id: "allAccordingToPlan",
      name: loc`All According to Plan (substitute INT)`,
      limit: system.actionDice?.max ?? 0,
      workflow: "attributeSubstitution"
    });
  if ((classFeatureLevels(system)?.sniper ?? 0) >= 10)
    add({
      id: "millionDollarSkill",
      name: loc`Million Dollar Skill (vulnerable opponent; eligible weapon)`,
      period: "round",
      limit: 1,
      workflow: "millionDollarSkill"
    });
  if (system.coreClassIds?.includes("sniper"))
    add({
      id: "eagleEye",
      name: loc`Eagle Eye (range increment for this scene)`,
      period: "scene",
      limit: 1,
      cost: 1,
      workflow: "eagleEye"
    });
  const adjustment = manualAdjustmentSource(system);
  if (adjustment) out.push(adjustment);
  out.push(...classAbilityUseSpecs(system));
  if ((classFeatureLevels(system)?.stuntman ?? 0) >= 8)
    add({
      id: "iKnowWhatDoing",
      name: loc`…I Know What I’m Doing. (STR/DEX skill, DC > Career Level +20)`,
      period: "scene",
      limit: 1,
      workflow: "difficultSkillBonus"
    });
  if (hasMasterThief(system))
    add({
      id: "masterThief",
      name: loc`Master Thief (opposed Intruder skill, 4+ ranks)`,
      limit: 1,
      workflow: "masterThief"
    });
  if (hasImprovisation(system))
    add({
      id: "improvisation",
      name: loc`Improvisation (full action, one Common Item)`,
      period: "mission",
      limit: system.actionDice?.max ?? 0,
      workflow: "improvisation"
    });
  if ((classFeatureLevels(system)?.virtuoso ?? 0) >= 10)
    add({
      id: "breakthrough",
      name: loc`Breakthrough (INT/WIS skill or Knowledge)`,
      period: "scene",
      limit: 1,
      workflow: "breakthrough"
    });
  if ((classFeatureLevels(system)?.scientist ?? 0) >= 14)
    add({
      id: "tenSecondSolution",
      name: loc`10-Second Solution (standalone INT skill or Knowledge)`,
      limit: 1,
      workflow: "tenSecondSolution"
    });
  if ((classFeatureLevels(system)?.soldier ?? 0) >= 14)
    add({ id: "oneInAMillion", name: loc`One in a Million`, limit: 1, workflow: "oneInAMillion" });
  out.push(...brightIdeaSources(system));
  if (system.coreClassIds?.includes("virtuoso")) {
    const v = items.find(i => i.type === "class" && i.system.identifier === "virtuoso");
    if (cfg.skills[v?.system.keySkill])
      add({
        id: "meticulous",
        name: loc`Meticulous`,
        period: "scene",
        limit: 1,
        cost: 1,
        workflow: "reroll",
        skill: v.system.keySkill,
        focuses: cfg.skills[v.system.keySkill].focus ? [v.system.keyFocus || "__unselected__"] : []
      });
  }
  for (const [classId, name] of [
    ["raptor", "Nimble"],
    ["tactician", "Wily"],
    ["triggerman", "Trigger-Happy"]
  ])
    if (system.coreClassIds?.includes(classId))
      add({ id: classId + "Core", name, period: "round", limit: 1, cost: 1, workflow: "manual" });
  if (system.weaponSpecialist?.proficiencies?.length) {
    if (system.weaponSpecialist.abilities.includes("Mow Down"))
      add({
        id: "mowDown",
        name: loc`Mow Down (selected proficiencies; final attack vs standard character)`,
        period: "round",
        limit: 1,
        workflow: "manual"
      });
    if (system.weaponSpecialist.abilities.includes("Showdown"))
      add({
        id: "showdown",
        name: loc`Showdown (selected proficiencies; Stand Off without action-die cost)`,
        limit: system.actionDice?.max ?? 0,
        workflow: "manual"
      });
  }
  for (const id of Object.keys(INTEL_FEAT_ABILITIES)) {
    const source = intelTemporaryFeatSource(system, id);
    if (source)
      add({
        id,
        name: loc`${source.name} (${source.count} temporary ${source.tree} feat${source.count === 1 ? "" : "s"} during Intel)`,
        period: "mission",
        limit: 1,
        workflow: "intelTemporaryFeat"
      });
  }
  if ((classFeatureLevels(system)?.stuntman ?? 0) >= 7)
    add({ id: "noFear", name: loc`No Fear II (temporary stress resistance)`, limit: 1, workflow: "noFear" });
  if (system.legacyAbilities?.fortunesOfWar?.grade > 0)
    add({
      id: "fortunesOfWar",
      name: loc`Fortunes of War (double its DR for one full round)`,
      limit: system.actionDice?.max ?? 0,
      workflow: "fortunesOfWar"
    });
  const seen = new Set();
  for (const rule of system.skillFeatRules ?? []) {
    const mastery = ruleName(rule);
    if (!["Advanced Skill Mastery", "Perfect Skill Mastery"].includes(mastery)) continue;
    const id = key(mastery + ":" + norm(rule.choice));
    if (seen.has(id)) continue;
    seen.add(id);
    const scoped = (system.skillFeatRules ?? []).filter(
      r => ruleName(r) === mastery && norm(r.choice) === norm(rule.choice)
    );
    add({
      id,
      name: `${rule.name} (${rule.choice})`,
      limit: mastery === "Perfect Skill Mastery" ? 3 : 1,
      workflow: "reroll",
      mastery,
      skills: scoped
    });
  }
  add({
    id: "tripFinalAttack",
    name: loc`Critical Trip final attack (one per earned trigger)`,
    period: "round",
    limit: Number.MAX_SAFE_INTEGER,
    workflow: "tripFinalAttack",
    combatScoped: true,
    hidden: true
  });
  add(finalAttackRoundSpec(system));
  return out.map(spec => ({ ...spec, manualReviewable: true }));
}
export function resourceStatus(spec, uses = {}, periods = {}) {
  const epoch = String(periods[spec.period] ?? "initial"),
    stored = uses[spec.id];
  const hasRecord = stored !== undefined && stored !== null;
  const unknownEpoch =
    hasRecord &&
    (typeof stored !== "object" || Array.isArray(stored) || typeof stored.epoch !== "string" || !stored.epoch);
  const history = spec.period === "day" ? (stored?.history ?? []) : [];
  const invalidHistory =
    !Array.isArray(history) ||
    history.some(
      row => !row || typeof row.epoch !== "string" || !row.epoch || !Number.isSafeInteger(row.used) || row.used < 0
    ) ||
    new Set(history.map(row => row?.epoch)).size !== history.length;
  const record =
    !unknownEpoch && stored?.epoch === epoch
      ? stored
      : !invalidHistory
        ? history.find(row => row.epoch === epoch)
        : null;
  const current = !!record;
  const invalidCount = current && (!Number.isSafeInteger(record.used) || record.used < 0);
  const counterReview =
    (spec.period === "day" && !periods.day) ||
    (spec.requiresEpochReceipt === true && !current) ||
    unknownEpoch ||
    invalidHistory ||
    invalidCount ||
    !Number.isSafeInteger(spec.limit) ||
    spec.limit < 0;
  const used = current && !invalidCount ? record.used : 0;
  return {
    ...spec,
    epoch,
    used,
    remaining: counterReview ? 0 : Math.max(0, spec.limit - used),
    ...(counterReview ? { counterReview: true } : {})
  };
}
function useRecord(spec, previous, status, used) {
  const record = { epoch: status.epoch, used };
  if (spec.period === "day") {
    const history = new Map(
      (Array.isArray(previous?.history) ? previous.history : [])
        .filter(row => row && typeof row.epoch === "string" && Number.isSafeInteger(row.used) && row.used >= 0)
        .map(row => [row.epoch, row])
    );
    if (typeof previous?.epoch === "string" && Number.isSafeInteger(previous.used) && previous.used >= 0)
      history.set(previous.epoch, { epoch: previous.epoch, used: previous.used });
    history.delete(status.epoch);
    if (history.size) record.history = [...history.values()];
  }
  return record;
}
export function resourceUsePlan(spec, uses, periods, actionDice = 0) {
  if (!spec) return { blocked: true, reason: loc`This ability is not currently available.` };
  if (spec.manualScope && !spec.scopeKey)
    return { blocked: true, reason: loc`Choose the target, task or conflict for this use.` };
  const status = resourceStatus(spec, uses, periods);
  if (status.counterReview)
    return { blocked: true, reason: loc`${spec.name}: review its saved use count or limit before spending.` };
  if (!Number.isSafeInteger(spec.cost) || spec.cost < 0 || !Number.isSafeInteger(actionDice) || actionDice < 0)
    return { blocked: true, reason: loc`Review the ability cost and current action-die balance before spending.` };
  if (!status.remaining) return { blocked: true, reason: loc`${spec.name}: no uses remain this ${spec.period}.` };
  if (actionDice < spec.cost) return { blocked: true, reason: loc`${spec.name} requires ${spec.cost} action die.` };
  return { blocked: false, status, record: useRecord(spec, uses?.[spec.id], status, status.used + 1) };
}
export function rerollEligibility(spec, check, { failed = false, criticalFailure = false, forced = false } = {}) {
  if (forced && check?.noForcedReroll) return false;
  if (
    !spec ||
    typeof check?.formula !== "string" ||
    !check.rollData ||
    spec.workflow !== "reroll" ||
    check.checkMethod !== "roll" ||
    check.naturalDie == null ||
    check.checkKind === "damage" ||
    check.resolved ||
    check.npcDefensePending ||
    check.superseded
  )
    return false;
  if (spec.mastery && check.successConfirmed === true) return false;
  failed = failed || check.successConfirmed === false;
  if (spec.mastery === "Perfect Skill Mastery")
    return failed && !criticalFailure && !check.criticalFailure && !check.rerollResources?.length;
  if (spec.mastery === "Advanced Skill Mastery")
    return (
      failed &&
      !criticalFailure &&
      !check.criticalFailure &&
      ["skill", "knowledge"].includes(check.checkKind) &&
      spec.skills.some(rule => appliesToSkill(rule, check.skillKey, check.focus))
    );
  return check.checkKind === "skill" && appliesToSkill(spec, check.skillKey, check.focus);
}

/** An explicit GC correction of malformed history, never an automatic refill. */
export function resourceCounterReviewPlan(spec, uses, periods, { used, reason = "" } = {}) {
  if (!spec || !Number.isSafeInteger(spec.limit) || spec.limit < 0)
    throw new Refusal(loc`Correct this ability’s source/limit before reviewing its use count.`);
  const status = resourceStatus(spec, uses, periods);
  if (spec.manualScope && !spec.scopeKey && spec.scopeLimit === undefined)
    throw new Refusal(loc`Choose a saved target or task counter before correcting its count.`);
  if (!status.counterReview && !spec.manualReviewable)
    throw new Refusal(loc`This saved counter no longer needs review.`);
  if (!Number.isSafeInteger(used) || used < 0 || !String(reason).trim())
    throw new Refusal(loc`Enter the current-period use count and a reason.`);
  return {
    record: useRecord(spec, uses?.[spec.id], status, used),
    previous: structuredClone(uses?.[spec.id]),
    reason: String(reason).trim(),
    period: spec.period
  };
}

/** Foundry merges ObjectField children: remove keys introduced by the correction when restoring missing history. */
export function resourceCounterRestorePatch(id, previous) {
  if (previous === undefined) return { ...Object.fromEntries([deletionEntry(`system.resourceUses.${id}`)]) };
  const patch = { [`system.resourceUses.${id}`]: previous };
  if (previous && typeof previous === "object" && !Array.isArray(previous))
    for (const key of ["epoch", "used", "history"])
      if (previous[key] === undefined)
        Object.assign(patch, Object.fromEntries([deletionEntry(`system.resourceUses.${id}.${key}`)]));
  return patch;
}
