import { Refusal } from "../error-notices.mjs";
import { validateRecordedMeleeArmorPiercing } from "../rules/melee-armor-piercing.mjs";
import { validRecordedMeleeTrick } from "../rules/melee-tricks.mjs";
import { bullseyeDamageSourceFacts } from "../rules/bullseye.mjs";
import { ownedWeaponTraining, weaponSourceIdentity } from "../rules/weapon-training.mjs";
import { queueRuleState } from "./rule-resource-scope.mjs";
import { rollEvidence } from "../rules/outcomes.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { impaleDamageBonus } from "../rules/sword-basics.mjs";
import { loc } from "../i18n.mjs";
import { ruleName } from "../rules/rule-name.mjs";
import { stable } from "../rules/equal.mjs";
import { reservedDamageUse } from "./damage-reservation.mjs";
const leases = new WeakMap(),
  active = new Map(),
  values = c => (typeof c?.values === "function" ? [...c.values()] : Array.isArray(c) ? c : []);
const message = id =>
  globalThis.fromUuidSync?.(id) ?? values(globalThis.game?.messages).find(m => m.uuid === id || m.id === id);
export function attackDamageUseRows(system) {
  const rows = system.attackDamageUses ?? [],
    seen = new Set();
  if (!Array.isArray(rows)) throw new Refusal(loc`Review the attack damage bonus uses.`);
  for (const r of rows) {
    if (
      r?.version !== 1 ||
      typeof r.rootAttackUuid !== "string" ||
      !r.rootAttackUuid ||
      seen.has(r.rootAttackUuid) ||
      typeof r.attackUuid !== "string" ||
      !r.attackUuid ||
      typeof r.reservationId !== "string" ||
      !r.reservationId ||
      typeof r.targetUuid !== "string" ||
      !r.targetUuid ||
      typeof r.weaponUuid !== "string" ||
      !r.weaponUuid ||
      typeof r.sourceEvidence !== "string" ||
      !r.sourceEvidence ||
      (r.receiptUuid != null && (typeof r.receiptUuid !== "string" || !r.receiptUuid))
    )
      throw new Refusal(loc`Review the attack damage bonus uses.`);
    seen.add(r.rootAttackUuid);
  }
  return rows;
}
export const attackTradeoffProof = c =>
  c?.attackContext?.meleeTradeoff && c?.attackContext?.bullseye
    ? null
    : (c?.attackContext?.meleeTradeoff ?? c?.attackContext?.bullseye ?? null);
const damageDeclaration = c =>
  c?.attackContext?.meleeTrick
    ? { tradeoff: attackTradeoffProof(c), trick: c.attackContext.meleeTrick }
    : attackTradeoffProof(c);
/** Follow only the actually adopted replacement chain, with the same earned declaration. */
function attackRoot(actor, attack, proof) {
  const seen = new Set();
  let current = attack;
  while (current && !seen.has(current.uuid)) {
    seen.add(current.uuid);
    const c = current.flags?.spycraft2;
    if (c?.actorUuid !== actor.uuid || c.checkKind !== "attack" || stable(damageDeclaration(c)) !== stable(proof))
      throw new Refusal(loc`The original earned attack bonus changed.`);
    if (!c.rerollOf) return current.uuid;
    const previous = message(c.rerollOf);
    if (previous?.flags?.spycraft2?.superseded !== current.uuid || previous.flags.spycraft2.weaponUuid !== c.weaponUuid)
      throw new Refusal(loc`Use the actually adopted original attack replacement chain.`);
    current = previous;
  }
  throw new Error(loc`The original attack chain is missing or cyclic.`);
}
/** Historical facts authorize bookkeeping, never a new roll or a substitute Item. */
function recordedAttackDamageFacts(actor, attack, { targetUuid, impaleDefense } = {}) {
  const c = attack?.flags?.spycraft2,
    trade = attackTradeoffProof(c),
    declaredTrick = c?.attackContext?.meleeTrick,
    trick =
      declaredTrick?.damageBonus === 0 &&
      !declaredTrick?.grantedQuality &&
      !declaredTrick?.sneakDice &&
      declaredTrick?.key !== "impale"
        ? null
        : declaredTrick,
    p = trade ?? trick,
    bullseye = trade?.source === "Bullseye",
    allOut = trade?.source === "All-out Attack";
  const validTrade =
      trade &&
      (bullseye || allOut) &&
      trade.version === 1 &&
      Number.isSafeInteger(trade.penalty) &&
      trade.penalty >= 1 &&
      trade.damageBonus === (bullseye ? trade.penalty : 2 * trade.penalty),
    validTrick = trick && validRecordedMeleeTrick(trick, c?.attackContext);
  if (
    declaredTrick &&
    !trick &&
    (!validRecordedMeleeTrick(declaredTrick, c?.attackContext) ||
      (trade && declaredTrick.targetUuid !== trade.targetUuid))
  )
    throw new Refusal(loc`The original zero-bonus melee trick declaration or target changed.`);
  if (
    c?.actorUuid !== actor.uuid ||
    c.checkKind !== "attack" ||
    c.superseded ||
    c.resolved !== true ||
    c.successConfirmed !== true ||
    c.attackContext?.ranged !== (bullseye ? true : false) ||
    c.attackContext?.disarm?.active === true ||
    (!validTrade && !validTrick) ||
    (trade && !validTrade) ||
    (trick && !validTrick) ||
    (trick?.grantedQuality === "TKD" && !/\bTKD\b/.test(c.weaponQualities ?? "")) ||
    (trade && trick && (bullseye || trade.targetUuid !== trick.targetUuid || trade.weaponId !== trick.weaponId)) ||
    !p?.targetUuid ||
    typeof c.weaponUuid !== "string" ||
    !c.weaponUuid ||
    (bullseye &&
      (c.attackContext.attackAction !== "standard" ||
        p.singleShotConfirmed !== true ||
        (p.firearm && c.attackContext.fireMode !== "single") ||
        (c.attackContext.fireMode ?? null) !== p.fireMode))
  )
    throw new Refusal(
      loc`Choose a resolved successful logged attack with this exact weapon and its earned damage bonus.`
    );
  const named =
    c.attackContext.characterTarget?.source === "gcManual" ? c.attackContext.characterTarget.name : p.manualTargetName;
  if (
    p.manualTargetName &&
    (typeof named !== "string" ||
      !named.trim() ||
      named.length > 200 ||
      p.targetConfirmed !== true ||
      named !== p.manualTargetName)
  )
    throw new Refusal(loc`Review the GC-confirmed target name.`);
  if (
    trick &&
    stable({
      targetUuid: trick.targetUuid,
      manualTargetName: trick.manualTargetName,
      targetConfirmed: trick.targetConfirmed
    }) !==
      stable({ targetUuid: p.targetUuid, manualTargetName: p.manualTargetName, targetConfirmed: p.targetConfirmed })
  )
    throw new Refusal(loc`Use the same target for the melee trick and attack damage.`);
  const actualTarget =
    c.attackContext.targetActorUuid ||
    c.attackContext.characterTarget?.actorUuid ||
    c.attackContext.cheapShot?.targetUuid ||
    c.finalAttack?.opponentUuid ||
    c.finalAttack?.targetUuid ||
    (p.manualTargetName ? "manual:" + named : null);
  if (actualTarget !== p.targetUuid || (targetUuid && targetUuid !== p.targetUuid))
    throw new Refusal(loc`Use the attack’s target.`);
  const rootAttackUuid = attackRoot(actor, attack, damageDeclaration(c));
  // Impale's bonus comes from the GC-confirmed Defense, which is recorded with the damage.
  const impale =
    trick?.key === "impale" && impaleDefense !== undefined
      ? {
          defense: impaleDefense,
          attackResult: c.effectiveTotal,
          bonus: impaleDamageBonus(c.effectiveTotal, impaleDefense)
        }
      : null;
  return {
    version: 1,
    rootAttackUuid,
    attackUuid: attack.uuid,
    targetUuid: p.targetUuid,
    weaponUuid: c.weaponUuid,
    sourceEvidence: rollEvidence(c),
    source: [trade?.source, trick?.source].filter(Boolean).join(" + "),
    bonus: (trade?.damageBonus ?? 0) + (trick?.damageBonus ?? 0) + (impale?.bonus ?? 0),
    ...(impale ? { impale } : {}),
    ...(trick?.grantedQuality ? { grantedQuality: trick.grantedQuality } : {}),
    ...(trick?.sneakDice ? { sneakDice: trick.sneakDice, sneakSource: trick.source } : {}),
    ...(p.manualTargetName ? { manualTargetName: p.manualTargetName } : {}),
    ...(bullseye || trick
      ? {
          operatingProficiency: c.weaponProficiency,
          hands: (trick ?? p).grip.hands,
          ...(bullseye && /as (?:arrow|bolt)/i.test(p.damageSource.damage) && p.damageSource.ammunition
            ? { projectile: { ...p.damageSource.ammunition, label: p.projectileLabel } }
            : {})
        }
      : {})
  };
}

export function attackDamageBenefitSource(actor, attack, item, { targetUuid, historical = false, impaleDefense } = {}) {
  const facts = recordedAttackDamageFacts(actor, attack, { targetUuid, impaleDefense }),
    c = attack.flags.spycraft2,
    p = attackTradeoffProof(c) ?? c.attackContext.meleeTrick,
    profile = c.attackContext.meleeTrick ?? (p.source === "Bullseye" ? p : null);
  if (item?.uuid !== c.weaponUuid) throw new Refusal(loc`Choose the attack’s exact weapon.`);
  const owned = actor.items?.get?.(item.id) ?? values(actor.items).find(i => i.id === item.id);
  if (!owned || owned.uuid !== c.weaponUuid || owned.type !== "weapon" || p.weaponId !== owned.id)
    throw new Refusal(loc`Use the owned weapon and operating proficiency of the attack.`);
  const training = ownedWeaponTraining(actor, p, {
    checkKind: "attack",
    weaponUuid: c.weaponUuid,
    weaponProficiency: c.weaponProficiency,
    attackContext: c.attackContext
  });
  if (profile) {
    if (
      stable(profile.weaponSource) !==
      stable(
        weaponSourceIdentity({ ...owned.system, id: owned.id }, { operatingProficiency: training.operatingProficiency })
      )
    )
      throw new Refusal(loc`The attack weapon identity or operating proficiency changed.`);
    if (!historical) {
      const ammo = owned.system.loadedAmmoId
          ? (actor.items?.get?.(owned.system.loadedAmmoId) ??
            values(actor.items).find(i => i.id === owned.system.loadedAmmoId))
          : null,
        ammunition = ammo ? { ...ammo.system, name: ammo.name, ruleName: ruleName(ammo) } : null;
      if (
        stable(profile.damageSource) !==
        stable(bullseyeDamageSourceFacts({ ...owned.system, name: owned.name, ruleName: ruleName(owned) }, ammunition))
      )
        throw new Refusal(
          loc`The attack weapon or ammunition damage profile changed. Use the original shot’s configuration.`
        );
    }
  }
  return facts;
}
export function eligibleAttackDamageHits(actor, item) {
  const used = new Set(attackDamageUseRows(actor.system).map(r => r.rootAttackUuid));
  return values(game.messages)
    .filter(m => m.visible !== false && m.isContentVisible !== false && (!m.blind || game.user.isGM))
    .flatMap(m => {
      try {
        const proof = attackDamageBenefitSource(actor, m, item);
        return used.has(proof.rootAttackUuid) ? [] : [{ message: m, proof }];
      } catch {
        return [];
      }
    });
}
/** Whether a recorded hit is an Impale attack, whose damage needs the target's Defense. */
export const impaleHit = attack => attack?.flags?.spycraft2?.attackContext?.meleeTrick?.key === "impale";
export function makeAttackDamageProof(actor, item, attackUuid, { targetUuid, impaleDefense } = {}) {
  const attack = message(attackUuid);
  if (impaleHit(attack) && impaleDefense === undefined)
    throw new Refusal(loc`Enter the target’s Defense against the Impale attack to roll its damage.`);
  return {
    ...attackDamageBenefitSource(actor, attack, item, { targetUuid, impaleDefense }),
    reservationId: foundry.utils.randomID()
  };
}
export function hasAttackDamageLease(actor, proof, lease) {
  const p = lease && leases.get(lease);
  return p?.actor === actor && p.reservationId === proof?.reservationId;
}
function validateSource(actor, proof, { historical = false } = {}) {
  const attack = message(proof.attackUuid),
    item =
      actor.items?.get?.(proof.weaponUuid?.split(".").at(-1)) ??
      values(actor.items).find(i => i.uuid === proof.weaponUuid);
  const expected = attackDamageBenefitSource(actor, attack, item, {
      targetUuid: proof.targetUuid,
      historical,
      impaleDefense: proof.impale?.defense
    }),
    { reservationId, ...facts } = proof;
  if (typeof reservationId !== "string" || !reservationId || stable(expected) !== stable(facts))
    throw new Refusal(loc`The original logged attack bonus hit, target or damage source changed.`);
  return expected;
}
function originalDamage(actor, proof, rerollOf) {
  let current = message(rerollOf),
    c = current?.flags?.spycraft2;
  if (
    c?.actorUuid !== actor.uuid ||
    c.checkKind !== "damage" ||
    c.resolved ||
    c.superseded ||
    stable(c.attackDamageBenefit) !== stable(proof)
  )
    throw new Refusal(loc`Use the original damage card to replace its attack bonus die.`);
  const use = attackDamageUseRows(actor.system).find(
      r => r.rootAttackUuid === proof.rootAttackUuid && r.reservationId === proof.reservationId
    ),
    seen = new Set();
  while (current && !seen.has(current.uuid)) {
    seen.add(current.uuid);
    if (current.uuid === use?.receiptUuid) return;
    const previous = message(current.flags?.spycraft2?.rerollOf);
    if (
      !previous ||
      previous.flags?.spycraft2?.actorUuid !== actor.uuid ||
      stable(previous.flags.spycraft2.attackDamageBenefit) !== stable(proof)
    )
      break;
    current = previous;
  }
  throw new Refusal(loc`This damage card did not use that attack bonus.`);
}
/** A melee-trick sneak die exists only inside the damage of its own recorded hit. */
export function validateTrickSneakSource(proof, sneakAttack) {
  const rows = (sneakAttack?.sources ?? []).filter(s => s.source === "Between the Ribs");
  if (!rows.length) return;
  if (rows.length !== 1 || rows[0].dice !== 1 || proof?.sneakDice !== 1 || proof.sneakSource !== "Between the Ribs")
    throw new Refusal(loc`Between the Ribs sneak attack damage requires its exact logged knife hit.`);
}
export function validateAttackDamageProof(
  actor,
  proof,
  { checkKind, weaponUuid, weaponProficiency, weaponQualities, lease, rerollOf } = {}
) {
  if (!proof) return;
  if (checkKind !== "damage" || weaponUuid !== proof.weaponUuid)
    throw new Refusal(loc`The attack bonus must augment its exact weapon’s damage.`);
  if (proof.operatingProficiency && weaponProficiency !== proof.operatingProficiency)
    throw new Refusal(loc`Use the shot’s original operating proficiency for its damage.`);
  if (
    proof.grantedQuality &&
    (!/\bTKD\b/.test(weaponQualities ?? "") ||
      (rerollOf && message(rerollOf)?.flags?.spycraft2?.weaponQualities !== weaponQualities))
  )
    throw new Refusal(loc`The earned takedown quality must remain on this exact logged damage result.`);
  if (rerollOf) {
    originalDamage(actor, proof, rerollOf);
    validateSource(actor, proof, { historical: true });
    return;
  }
  validateSource(actor, proof);
  if (
    !hasAttackDamageLease(actor, proof, lease) ||
    !attackDamageUseRows(actor.system).some(
      r => r.rootAttackUuid === proof.rootAttackUuid && r.reservationId === proof.reservationId && !r.receiptUuid
    )
  )
    throw new Refusal(loc`Reserve this damage bonus through the original hit.`);
}
export const withAttackDamageBenefit = reservedDamageUse({
  field: "system.attackDamageUses",
  flag: "attackDamageBenefit",
  rows: system => attackDamageUseRows(system),
  validateSource: (actor, proof) => validateSource(actor, proof),
  leases,
  active,
  messages: () => ({
    taken: loc`This attack bonus attack already has damage, or an interrupted damage use awaiting GC review.`,
    changed: loc`The attack damage bonus reservation changed; ask the GC to review it.`,
    review: loc`The attack damage bonus needs GC review; inspect its card before retrying.`
  })
});
export async function reviewAttackDamageBenefit(actor, { reservationId, confirmed = false } = {}) {
  if (!game.user.isGM || !actor.isOwner || confirmed !== true)
    throw new Refusal(loc`The GC must confirm the interrupted attack damage bonus was reviewed.`);
  if (active.has(actor.uuid + ":" + reservationId))
    throw new Refusal(loc`This client is still executing that damage roll.`);
  return queueRuleState(actor, async () => {
    const rows = attackDamageUseRows(actor.system),
      use = rows.find(r => r.reservationId === reservationId && !r.receiptUuid);
    if (!use) return null;
    const posted = values(game.messages).filter(
      m =>
        m.flags?.spycraft2?.actorUuid === actor.uuid &&
        m.flags.spycraft2.checkKind === "damage" &&
        m.flags.spycraft2.attackDamageBenefit?.reservationId === reservationId
    );
    if (posted.length > 1) throw new Refusal(loc`Multiple damage cards require manual GC review.`);
    const receipt = posted[0];
    if (receipt) validateRecordedMeleeArmorPiercing(receipt.flags.spycraft2);
    if (
      receipt?.flags.spycraft2.attackDamageBenefit.grantedQuality &&
      !/\bTKD\b/.test(receipt.flags.spycraft2.weaponQualities ?? "")
    )
      throw new Refusal(loc`The posted damage lost its earned takedown quality.`);
    if (receipt) {
      const { reservationId: nonce, ...facts } = receipt.flags.spycraft2.attackDamageBenefit,
        expected = recordedAttackDamageFacts(actor, message(use.attackUuid), {
          targetUuid: use.targetUuid,
          impaleDefense: facts.impale?.defense
        });
      if (nonce !== use.reservationId || stable(expected) !== stable(facts))
        throw new Refusal(loc`The posted damage bonus or original logged hit changed.`);
    }
    if (
      receipt &&
      (receipt.flags.spycraft2.attackDamageBenefit.rootAttackUuid !== use.rootAttackUuid ||
        receipt.flags.spycraft2.attackDamageBenefit.sourceEvidence !== use.sourceEvidence)
    )
      throw new Refusal(loc`The posted damage does not match its interrupted logged attack bonus hit.`);
    await actor.update({
      "system.attackDamageUses": receipt
        ? rows.map(r => (r.reservationId === reservationId ? { ...r, receiptUuid: receipt.uuid } : r))
        : rows.filter(r => r.reservationId !== reservationId)
    });
    return { version: 1, reservationId, receiptUuid: receipt?.uuid ?? null, released: !receipt };
  });
}

// Roll pipeline: how this rule takes part in a roll (see module/rules/roll-pipeline.mjs).
rollPipeline.register({
  id: "trickSneakSource",
  order: 1100,
  record: ["sneakAttack"],
  validate: ({ options }) => validateTrickSneakSource(options.attackDamageBenefit, options.sneakAttack)
});
rollPipeline.register({
  id: "attackDamage",
  order: 1110,
  record: ["attackDamageBenefit"],
  validate: ({ actor, options, checkKind, weaponUuid, weaponProficiency, weaponQualities }) =>
    validateAttackDamageProof(actor, options.attackDamageBenefit, {
      checkKind,
      weaponUuid,
      lease: options.attackDamageLease,
      weaponProficiency,
      weaponQualities,
      rerollOf: options.rerollOf
    })
});
rollPipeline.register({
  order: 20,
  id: "attackDamageLease",
  acquire({ actor, options }) {
    const proof = options.attackDamageBenefit;
    if (!proof || options.rerollOf || hasAttackDamageLease(actor, proof, options.attackDamageLease)) return null;
    return next => withAttackDamageBenefit(actor, proof, lease => next({ attackDamageLease: lease }));
  }
});

// Impale: the damage dialog asks for the target's Defense when an Impale hit is on offer.
const wholeNumber = v => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isSafeInteger(n) ? n : undefined;
};
rollPipeline.register({
  id: "impaleDefenseContent:damage",
  dialogs: ["damage"],
  order: 31,
  dialog: ({ attackBonusHits = [] }) => [
    {
      at: 45,
      html: attackBonusHits.some(h => impaleHit(h.message))
        ? `<label>${loc`Target’s Defense against the Impale hit (GC confirms; +1 damage per 2 points the attack beat it)`} <input type="number" name="impaleDefense" min="0" step="1" /></label>`
        : ""
    }
  ],
  read: (context, input) => {
    const n = wholeNumber(input?.impaleDefense);
    return n === undefined ? null : { impaleDefense: n };
  }
});
