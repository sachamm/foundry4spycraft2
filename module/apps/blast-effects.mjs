import { stoneColdSavePlan } from "../rules/stone-cold.mjs";
import { damageSaveDC, failedDamageSaves } from "../rules/vehicles.mjs";
import {
  animalStressMultiplier,
  bangOutcome,
  flashOutcome,
  explosiveDamageTaken,
  explosiveSavePlan,
  explosiveStunRounds,
  typedStress
} from "../rules/damage-types.mjs";
import { blastTypes } from "../rules/staged-blast.mjs";
import { stillStandingTakedownPlan } from "../rules/still-standing.mjs";
import { evasionSaveContext, reflexDamagePlan } from "../rules/save-avoidance.mjs";
import { damageResistancePlan } from "../rules/resistances.mjs";
import {
  lethalHitPlan,
  drForAttack,
  reducedDamage,
  nonLethalHitPlan,
  woundState
} from "../rules/damage-application.mjs";
import { nonLethalTotals } from "./non-lethal-damage.mjs";
import { currentInjuryEffects, currentCampaignRules } from "../rules/gc/campaign.mjs";
import { ignoresSuccessfulHalfSave } from "../rules/campaign-combat.mjs";
import { resolveDamageSave } from "../rules/gc/npc-damage.mjs";
import { npcIsSpecial } from "../rules/gc/npc-state.mjs";
import { damageSaveState, damageAfterAdjustments } from "./gc/npc-damage-save.mjs";
import { damageLedgerSnapshot, damageLedgerEventPlan } from "../rules/accumulated-damage.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";

// Plan every roll before moving. No ChatMessage, actor-linked roll or public operation identifier.
export async function blastEffects(actor, row, geometry, roll) {
  const system = actor.system,
    has = id => actor.statuses?.has(id);
  const standard = actor.type === "npc" && !npcIsSpecial(actor);
  const result = { patch: {}, conditions: {}, saves: [], move: false, events: [], secondary: [] };
  const { patch, conditions, saves } = result;
  const critical = row.critical?.critical === true;
  if (actor.type === "vehicle") {
    const base = system.damageSaveNow ?? system.damageSave;
    if (!Number.isSafeInteger(base)) throw new Refusal(loc`${actor.name} has no Damage save bonus logged.`);
    const bonus = base - Math.max(0, geometry.armorPiercing ?? 0),
      dc = damageSaveDC(row.damage);
    const die = await roll("1d20", "vehicle"),
      total = die + bonus;
    const failed = failedDamageSaves({ total, dc, blast: true, critical });
    saves.push({ key: "damage", die, bonus, dc, total, failed, critical });
    if (failed) patch["system.failedSaves"] = (system.failedSaves ?? 0) + failed;
    if (failed && critical) result.secondary.push({ key: loc`Vehicle Damage result:`, dc: failed });
    return result;
  }
  const save = async (purpose, key, dc, bonus = 0, automatic = false) => {
    const standing = stillStandingTakedownPlan(system, {
      saveKey: key,
      resistingTakedown: purpose === "takedown" || purpose === "bang-takedown"
    });
    const stoneCold = key === "will" ? stoneColdSavePlan(system, key, actor.mentalLeapCombatContext?.()) : null;
    if (stoneCold) bonus += stoneCold.bonus;
    if (standing) bonus += standing.bonus;
    const die = automatic ? null : await roll("1d20", purpose);
    const base = system.saves?.[key]?.total;
    if (!automatic && !Number.isFinite(base)) throw new Refusal(loc`Review the character's save bonus.`);
    const total = automatic ? null : die + base + bonus;
    const success = !automatic && total >= dc;
    saves.push({
      ...(stoneCold ? { stoneCold } : {}),
      purpose,
      key,
      dc,
      die,
      bonus,
      total,
      success,
      ...(standing ? { stillStandingSave: standing } : {})
    });
    return { success, total };
  };
  let npc = null,
    ledger = null;
  async function record(kind, damage, blast = false) {
    if (!damage) return;
    if (standard) {
      npc ??= damageSaveState(actor);
      if (npc.track.state !== "active") return;
      damage = damageAfterAdjustments(actor, { damage, kind });
      if (!damage) return;
      const die = await roll("1d20", `damage-${kind}`);
      const outcome = resolveDamageSave(npc.track, {
        kind,
        damage,
        roll: die,
        bonus: npc.bonus,
        tough: npc.tough,
        criticalDice: blast && critical ? row.critical.criticalDice : 0,
        blast
      });
      npc.track = outcome.track;
      patch["system.damageTrack"] = outcome.track;
      saves.push({ key: "damage", kind, die, dc: outcome.dc, total: die + npc.bonus, state: outcome.state });
      if (outcome.state !== "active") conditions[outcome.state] = 0;
      return;
    }
    if (actor.type === "npc") {
      const key = "flags.spycraft2.nonLethal";
      const hit = nonLethalHitPlan(system, patch[key] ?? nonLethalTotals(actor), { kind, damage });
      if (hit.net) patch[key] = hit.totals;
      if (hit.saveRequired) {
        const outcome = await save(`threshold-${kind}`, hit.saveKey, hit.dc);
        if (!outcome.success) result.secondary.push({ key: hit.saveKey, dc: hit.dc, outcome: hit.failureOutcome });
      }
      return;
    }
    ledger ??= damageLedgerSnapshot(actor);
    const id = foundry.utils.randomID();
    const plan = damageLedgerEventPlan(
      system,
      ledger,
      ledger,
      { source: id, kind, newDamage: damage, damageMode: kind === "stress" ? "stressBeforeResistance" : "net" },
      id,
      game.time.worldTime
    );
    ledger.ledger = patch["system.accumulatedDamage"] = plan.ledger;
    ledger.events[id] = patch[`flags.spycraft2.damageEvents.${id}`] = plan.record;
    result.events.push(id);
    if (plan.record.save) result.secondary.push(plan.record.save);
  }
  const types = blastTypes(geometry.type, { deaf: has("deaf"), blind: has("blind"), lineOfSight: row.lineOfSight });
  for (const type of types) {
    const damage = row.damage;
    const resistance = damageResistancePlan(system, type, damage);
    if (resistance.negatesEffects) continue;
    if (type === "bang" || type === "flash") {
      const dc = resistance.net;
      if (!dc) continue;
      const { total } = await save(type, "fort", dc);
      const outcome = type === "bang" ? bangOutcome(dc, total) : flashOutcome(dc, total);
      if (outcome.stunned) conditions.stunned = Math.max(conditions.stunned ?? 0, outcome.stunned);
      if (outcome.deafened) conditions.deaf = outcome.deafened;
      if (outcome.blinded) conditions.blind = outcome.blinded;
      if (outcome.stress)
        await record("stress", (await roll(outcome.stress, `stress-${type}`)) * animalStressMultiplier(actor, type));
      if (outcome.takedown && !(await save("bang-takedown", "fort", dc)).success) conditions.sprawled = 0;
      continue;
    }
    if (type !== "explosive") throw new Refusal(loc`Choose the damage type for this blast.`);
    const plan = explosiveSavePlan(damage, { moved: row.moved, cannotMove: row.cannotMove, halfCover: row.grade >= 2 });
    const ref = await save("escape", "ref", damage, plan.bonus + row.grade, plan.reflexFails);
    result.move = ref.success && !row.cannotMove;
    if (ref.success && ignoresSuccessfulHalfSave(actor, currentCampaignRules().effects)) continue;
    const evasionContext = evasionSaveContext(system, {
      flatFooted: has("flat-footed") === true,
      reflexReducesDamage: true
    });
    const adjusted = reflexDamagePlan(
      { checkKind: "save", checkId: "ref", evasionContext },
      { damage, normalSuccessDamage: explosiveDamageTaken(damage, true), succeeded: ref.success, confirmed: true }
    );
    const reduced = reducedDamage({
      damage: adjusted.total,
      dr: drForAttack(system, geometry.attackKind, geometry.weaponProficiency),
      armorPiercing: geometry.armorPiercing,
      armorPiercingAll: geometry.armorPiercingAll
    });
    const resisted = damageResistancePlan(system, type, reduced.net);
    if (resisted.negatesEffects) continue;
    const net = resisted.net;
    result.damage = net;
    if (reduced.stopped)
      await record("subdual", actor.type === "npc" ? 1 : damageResistancePlan(system, "subdual", 1).net);
    let woundLoss = 0;
    if (standard) await record("lethal", net, true);
    else if (net) {
      const hit = lethalHitPlan(
        {
          vitality: system.vitality.value,
          wounds: system.wounds.value,
          woundsMax: system.wounds.max,
          deathThreshold: system.deathThreshold
        },
        { damage: net, critical },
        currentInjuryEffects()
      );
      const storeWounds = value => (actor.type === "npc" ? Math.max(0, value) : value);
      patch["system.vitality.value"] = hit.vitality;
      patch["system.wounds.value"] = storeWounds(hit.wounds);
      woundLoss = hit.woundLoss;
      result.woundLoss = woundLoss;
      if (hit.fatigued) conditions.fatigued = 0;
      if (hit.stateChanged && ["unconscious", "dying"].includes(hit.state)) conditions.unconscious = 0;
      if (hit.stateChanged && ["dying", "dead", "destroyed"].includes(hit.state))
        conditions[hit.state === "destroyed" ? "dead" : hit.state] = 0;
      if (hit.massive && !(await save("injury", "fort", hit.massive.dc)).success) {
        result.secondary.push({ injury: true, dc: hit.massive.dc });
        if (hit.massive.toMinusNine) {
          const massiveWounds = Math.min(-9, hit.wounds);
          patch["system.wounds.value"] = storeWounds(massiveWounds);
          const massiveState = woundState(massiveWounds, system.deathThreshold);
          if (["unconscious", "dying"].includes(massiveState)) conditions.unconscious = 0;
          if (massiveState === "dying") conditions.dying = 0;
          if (["dead", "destroyed"].includes(massiveState)) {
            delete conditions.dying;
            delete conditions.unconscious;
            conditions.dead = 0;
          }
        }
      }
    }
    const stress = typedStress(type, net);
    await record("stress", stress.points + (await roll(stress.formula, "explosive-stress")));
    if (adjusted.total > 20 && !(await save("takedown", "fort", adjusted.total + (woundLoss ? 10 : 0))).success)
      conditions.sprawled = 0;
    const fort = await save("stun", "fort", damage, plan.bonus);
    const rounds = explosiveStunRounds(damage, fort.total);
    if (rounds) conditions.stunned = rounds;
  }
  return result;
}
