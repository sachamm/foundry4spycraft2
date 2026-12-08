import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { queueResources } from "../services/transactions.mjs";
import { combatStanceState } from "../rules/combat-stance.mjs";
import {
  strikingTriggerPlan,
  strikingTriggerFacts,
  strikingActorStats,
  strikingTimingMatches,
  stableStriking as stable
} from "../rules/striking-stance.mjs";
import { validOwnCountClock } from "../rules/own-count-duration.mjs";
import { fendTiming } from "../rules/fend.mjs";
import { queueRuleState } from "./rule-resource-scope.mjs";
import { attackCharacterTargetChoices, completeCharacterTarget } from "./character-target.mjs";
import { standardAttackContextContent } from "./standard-attack-context.mjs";
import { finalAttackOptions, finalWeaponReady, limitedFinalAttack } from "./final-attack.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
const leases = new WeakMap(),
  active = new Set(),
  messages = () => [...(game.messages ?? [])],
  message = uuid => globalThis.fromUuidSync?.(uuid) ?? messages().find(m => m.uuid === uuid),
  readable = m =>
    m && messages().includes(m) && m.visible !== false && m.isContentVisible !== false && (!m.blind || game.user.isGM),
  identity = a => ({ uuid: a.uuid, type: a.type, createdTime: a._stats?.createdTime ?? null }),
  textId = v => typeof v === "string" && !!v && v.length <= 500;
function actualOwner(actor) {
  if (actor?.type !== "agent" || !actor.isOwner || !attackCharacterTargetChoices().includes(actor))
    throw Error(loc`Use this owned combat character for its Striking reaction.`);
}
export function strikingRows(actor) {
  const rows = actor.flags?.spycraft2?.strikingReactions ?? [],
    ids = new Set();
  if (!Array.isArray(rows)) throw Error(loc`Review the Striking reaction history.`);
  for (const r of rows) {
    const p = r?.proof,
      t = p?.trigger,
      s = t?.stance;
    if (
      r?.version !== 1 ||
      !textId(r.id) ||
      ids.has(r.id) ||
      p?.version !== 1 ||
      p.id !== r.id ||
      p.source !== "striking" ||
      p.actorUuid !== actor.uuid ||
      p.attackAction !== "standard" ||
      !["reserved", "posted", "closed"].includes(r.state) ||
      !textId(p.weaponId) ||
      !textId(p.weaponUuid) ||
      (p.weaponCreatedTime !== null && !Number.isFinite(p.weaponCreatedTime)) ||
      !textId(p.opponentUuid) ||
      p.opponentIdentity?.uuid !== p.opponentUuid ||
      !["agent", "npc"].includes(p.opponentIdentity.type) ||
      (p.opponentIdentity.createdTime !== null && !Number.isFinite(p.opponentIdentity.createdTime)) ||
      !textId(p.strikingUse?.epoch) ||
      !Number.isSafeInteger(p.strikingUse.used) ||
      p.strikingUse.used !== 1 ||
      !Number.isFinite(p.attackSnapshot?.total) ||
      !Number.isSafeInteger(p.attackSnapshot.threat) ||
      p.attackSnapshot.threat < 0 ||
      p.attackSnapshot.threat > 20 ||
      !Number.isSafeInteger(p.attackSnapshot.error) ||
      p.attackSnapshot.error < 0 ||
      t?.version !== 1 ||
      !validOwnCountClock(t.combat) ||
      !textId(t.activeCombatantId) ||
      s?.version !== 1 ||
      s.key !== "striking" ||
      s.feat !== "Polearm Basics" ||
      s.name !== "Striking Stance" ||
      !textId(s.id) ||
      !Number.isFinite(t.stanceEnteredAt) ||
      [
        t.entryConfirmed,
        t.alreadyInStanceConfirmed,
        t.immediateConfirmed,
        t.roundMovementConfirmed,
        t.attackLegalConfirmed
      ].some(v => v !== true) ||
      typeof t.entryDescription !== "string" ||
      t.entryDescription.length > 300 ||
      t.movementAtTrigger?.key !== t.combat.id + ":" + t.combat.round ||
      !Number.isFinite(t.movementAtTrigger.feet) ||
      t.movementAtTrigger.feet < 0 ||
      t.movementAtTrigger.feet > 5 ||
      (r.messageUuid != null && !textId(r.messageUuid)) ||
      (r.state === "posted" && !textId(r.messageUuid))
    )
      throw Error(loc`Review the saved Striking stance, movement entry, participants and original final attack.`);
    ids.add(r.id);
  }
  return rows;
}
function source(actor, proof) {
  if (!actor.isOwner) throw Error(loc`Only the owner may use this Striking source.`);
  const r = strikingRows(actor).find(r => r.id === proof?.id);
  if (!r || !["reserved", "posted"].includes(r.state) || stable(r.proof) !== stable(proof))
    throw Error(loc`The original Striking reaction source changed or is closed.`);
  return r;
}
function opponent(proof) {
  const a = attackCharacterTargetChoices().find(a => a.uuid === proof.opponentUuid);
  if (!a || stable(identity(a)) !== stable(proof.opponentIdentity))
    throw Error(loc`The original Striking opponent changed or is no longer observed.`);
  return a;
}
function validateLive(actor, proof, held) {
  actualOwner(actor);
  opponent(proof);
  const timing = fendTiming(actor),
    t = proof.trigger,
    current = strikingTriggerPlan(actor.system, timing.combat, { ...t, activeCombatantId: timing.activeCombatantId });
  if (
    !strikingTimingMatches(t.combat, timing.combat) ||
    stable(strikingTriggerFacts(t)) !== stable(strikingTriggerFacts(current)) ||
    stable(strikingActorStats(actor.system)) !== held.stats
  )
    throw Error(
      loc`The Striking stance, immediate entry, active participant, round movement or acting character changed.`
    );
  const use = actor.system.resourceUses?.strikingStance,
    w = actor.items.get(proof.weaponId);
  if (
    stable(use) !== stable(proof.strikingUse) ||
    !finalWeaponReady(w) ||
    w.uuid !== proof.weaponUuid ||
    (w._stats?.createdTime ?? null) !== proof.weaponCreatedTime
  )
    throw Error(loc`The readied melee weapon or reserved Striking round use changed.`);
  const preview = actor.weaponAttack(w, held.options);
  if (preview.blocked || preview.ranged)
    throw Error(preview.reason || loc`Striking Stance requires a legal melee final Standard Attack.`);
}
function originals(actor, row) {
  return messages().filter(
    m =>
      m.flags?.spycraft2?.actorUuid === actor.uuid &&
      m.flags.spycraft2.checkKind === "attack" &&
      m.flags.spycraft2.finalAttack?.source === "striking" &&
      m.flags.spycraft2.finalAttack.id === row.id &&
      !m.flags.spycraft2.rerollOf
  );
}
export function currentStrikingAttack(actor, row) {
  const roots = originals(actor, row);
  if (!roots.length) return null;
  if (roots.length !== 1 || (row.messageUuid && row.messageUuid !== roots[0].uuid))
    throw Error(loc`Review the unique original Striking final attack.`);
  let m = roots[0];
  const seen = new Set();
  while (m && !seen.has(m.uuid)) {
    seen.add(m.uuid);
    const c = m.flags?.spycraft2;
    if (
      !readable(m) ||
      c?.actorUuid !== actor.uuid ||
      c.checkKind !== "attack" ||
      stable(c.finalAttack) !== stable(row.proof) ||
      c.weaponUuid !== row.proof.weaponUuid ||
      c.attackContext?.attackAction !== "standard" ||
      c.attackContext?.ranged !== false ||
      (c.attackContext?.targetActorUuid || c.attackContext?.characterTarget?.actorUuid) !== row.proof.opponentUuid ||
      c.formula !== "1d20 + @total" ||
      c.rollData?.total !== row.proof.attackSnapshot.total
    )
      throw Error(loc`The posted Striking attack or its weapon, opponent or original modifiers changed.`);
    if (!c.superseded) return { root: roots[0], current: m };
    const next = message(c.superseded);
    if (next?.flags?.spycraft2?.rerollOf !== m.uuid)
      throw Error(loc`Use the actually adopted original Striking replacement chain.`);
    m = next;
  }
  throw Error(loc`The original Striking final attack chain is missing or cyclic.`);
}
export function validateStrikingAttackProof(
  actor,
  proof,
  { checkKind, weaponUuid, attackContext = {}, lease, rerollOf, formula, data } = {}
) {
  if (proof?.source !== "striking") return;
  const row = source(actor, proof);
  if (
    checkKind !== "attack" ||
    weaponUuid !== proof.weaponUuid ||
    attackContext.attackAction !== "standard" ||
    attackContext.ranged === true ||
    attackContext.disarm?.active ||
    (attackContext.targetActorUuid || attackContext.characterTarget?.actorUuid) !== proof.opponentUuid ||
    formula !== "1d20 + @total" ||
    data?.total !== proof.attackSnapshot.total
  )
    throw Error(
      loc`Use the reserved Striking melee Standard Attack, its weapon, opponent and original prepared modifiers.`
    );
  if (rerollOf) {
    const old = message(rerollOf),
      posted = currentStrikingAttack(actor, row);
    if (!posted || posted.current !== old || old.flags.spycraft2.resolved || old.flags.spycraft2.superseded)
      throw Error(loc`Replace the owned unresolved adopted Striking attack.`);
    actualOwner(actor);
    opponent(proof);
    const w = actor.items.get(proof.weaponId);
    if (!w || w.uuid !== proof.weaponUuid)
      throw Error(loc`A new original replacement still requires its owned weapon.`);
    return;
  }
  const held = lease && leases.get(lease);
  if (!held || held.actor !== actor || held.id !== proof.id || row.state !== "reserved")
    throw Error(loc`Use the Striking reaction control; copied final metadata cannot create a new roll.`);
  validateLive(actor, proof, held);
}
function prepared(actor, input, options) {
  actualOwner(actor);
  const timing = fendTiming(actor),
    target = attackCharacterTargetChoices().find(a => a.uuid === input.opponentUuid && a.uuid !== actor.uuid);
  if (!target) throw Error(loc`Choose the observed opponent who just entered adjacency.`);
  if (
    (input.targetActorUuid && input.targetActorUuid !== target.uuid) ||
    options.characterTarget?.characterType === "object"
  )
    throw Error(loc`Striking must target that same character opponent.`);
  const trigger = strikingTriggerPlan(actor.system, timing.combat, {
      ...input,
      activeCombatantId: timing.activeCombatantId
    }),
    w = actor.items.get(input.weaponId);
  if (!finalWeaponReady(w)) throw Error(loc`Choose an owned readied melee weapon.`);
  const preview = actor.weaponAttack(w, options);
  if (preview.blocked || preview.ranged)
    throw Error(
      preview.reason || loc`Striking Stance grants a melee final Standard Attack, using any legal melee weapon.`
    );
  return {
    trigger,
    opponentUuid: target.uuid,
    opponentIdentity: identity(target),
    weaponId: w.id,
    weaponUuid: w.uuid,
    weaponCreatedTime: w._stats?.createdTime ?? null,
    attackSnapshot: { total: preview.total, threat: preview.threat, error: preview.error },
    stats: stable(strikingActorStats(actor.system))
  };
}
async function writeState(actor, id, change) {
  return queueRuleState(actor, async () => {
    const rows = strikingRows(actor),
      row = rows.find(r => r.id === id);
    if (!row) throw Error(loc`The original Striking reaction record is missing.`);
    const next = await change(row);
    await actor.update({ "flags.spycraft2.strikingReactions": rows.map(r => (r.id === id ? next : r)) });
    return next;
  });
}
export async function takeStrikingAttack(actor, input = {}) {
  actualOwner(actor);
  if (input.reactionId) {
    const row = strikingRows(actor).find(r => r.id === input.reactionId);
    if (!row) throw Error(loc`Choose the original logged Striking reaction.`);
    const posted = currentStrikingAttack(actor, row);
    if (posted) return posted.current;
    throw Error(loc`This Striking reaction is already reserved or needs GC review; do not attack again.`);
  }
  if (!Object.hasOwn(input, "entryConfirmed")) {
    const esc = foundry.utils.escapeHTML,
      history = strikingRows(actor);
    if (!history.length && combatStanceState(actor.system)?.key !== "striking") {
      ui.notifications.info?.(loc`Enter Striking Stance before an opponent enters adjacency.`);
      return null;
    }
    input = await foundry.applications.api.DialogV2.input({
      window: { title: loc`Striking Stance — adjacent entry` },
      rejectClose: false,
      content:
        `<div class="spycraft2-roll-options"><label>${loc`New entry or logged reaction`} <select name="reactionId"><option value="">${loc`New adjacent entry`}</option>` +
        history
          .map(
            r =>
              '<option value="' +
              esc(r.id) +
              '">' +
              esc(
                loc`Logged — review only · round ` +
                  r.proof.trigger.combat.round +
                  " · " +
                  (attackCharacterTargetChoices().find(a => a.uuid === r.proof.opponentUuid)?.name ??
                    "Original opponent")
              ) +
              "</option>"
          )
          .join("") +
        fieldsMarkup([
          raw(`</select></label>`),
          { note: loc`A Logged selection only returns its original attack; it does not grant another entry or roll.` },
          {
            note: loc`In Striking Stance, once a round, when an opponent moves next to you, make a melee final Standard Attack with any melee weapon. The GC confirms the move.`
          },
          {
            note: loc`First record all earlier completed round movement. Striking Stance permits no more than 5 ft. during any round. This attack also uses the shared final-attack allowance, including Nauseated.`
          },
          raw(`<label>`),
          raw(loc`Opponent who just entered adjacency`),
          raw(` <select name="opponentUuid">`)
        ]) +
        attackCharacterTargetChoices()
          .filter(a => a.uuid !== actor.uuid)
          .map(a => '<option value="' + esc(a.uuid) + '">' + esc(a.name) + "</option>")
          .join("") +
        `</select></label><label>${loc`Entry description (optional)`} <input name="entryDescription" maxlength="300" /></label><label>${loc`Your readied melee weapon`} <select name="weaponId">` +
        actor.items
          .filter(w => w.type === "weapon" && finalWeaponReady(w))
          .map(w => '<option value="' + esc(w.id) + '">' + esc(w.name) + "</option>")
          .join("") +
        "</select></label>" +
        standardAttackContextContent(actor, { includeCharacterTarget: false }) +
        fieldsMarkup([
          {
            check: "entryConfirmed",
            label: loc`The GC confirms this opponent just moved from nonadjacent into an adjacent square`,
            agreed: true
          },
          {
            check: "alreadyInStanceConfirmed",
            label: loc`I was already in this same Striking Stance when that entry occurred`
          },
          {
            check: "roundMovementConfirmed",
            label: loc`My logged total includes all movement this round and is no greater than 5 ft.`
          },
          {
            check: "immediateConfirmed",
            label: loc`This immediately follows that entry, with no intervening action`,
            required: true
          },
          {
            check: "attackLegalConfirmed",
            label: loc`The GC confirms this melee final Standard Attack is legal against that opponent now`,
            agreed: true
          },
          raw(`</div>`)
        ])
    });
    if (!input) return null;
  }
  if (input.reactionId) return takeStrikingAttack(actor, { reactionId: input.reactionId });
  let options = finalAttackOptions(input);
  const target = attackCharacterTargetChoices().find(a => a.uuid === input.opponentUuid);
  if (!target) throw Error(loc`Choose the observed opponent who entered adjacency.`);
  options = await completeCharacterTarget(
    actor,
    actor.items.get(input.weaponId)?.system,
    { ...options, targetActorUuid: target.uuid },
    { fixedTargetUuid: target.uuid }
  );
  if (!options) return null;
  const plan = prepared(actor, input, options);
  return limitedFinalAttack(actor, "strikingStance", {
    weaponId: plan.weaponId,
    options: held => ({ ...options, strikingLease: held.lease }),
    receipt: status => ({
      version: 1,
      source: "striking",
      id: foundry.utils.randomID(),
      actorUuid: actor.uuid,
      attackAction: "standard",
      trigger: plan.trigger,
      opponentUuid: plan.opponentUuid,
      opponentIdentity: plan.opponentIdentity,
      weaponId: plan.weaponId,
      weaponUuid: plan.weaponUuid,
      weaponCreatedTime: plan.weaponCreatedTime,
      attackSnapshot: plan.attackSnapshot,
      strikingUse: { epoch: status.epoch, used: status.used + 1 }
    }),
    changed: () => false,
    changedMessage: loc`The Striking entry or its reserved final attack changed. Review it again.`,
    // A reaction row is recorded, under a lease the attack roll checks, before the attack posts.
    reserve: (status, proof) => {
      if (stable(prepared(actor, input, options)) !== stable(plan))
        throw Error(loc`The Striking entry, stance, character or prepared melee attack changed before reservation.`);
      const id = proof.id,
        lease = {};
      const posted = () => {
        const row = strikingRows(actor).find(r => r.id === id);
        return (row && currentStrikingAttack(actor, row))?.current ?? null;
      };
      return {
        lease,
        posted,
        acquire: async () => {
          await queueRuleState(actor, async () => {
            if (stable(prepared(actor, input, options)) !== stable(plan))
              throw Error(loc`The Striking source changed under its rule lock.`);
            const rows = strikingRows(actor);
            await actor.update({
              "flags.spycraft2.strikingReactions": [
                ...rows,
                { version: 1, id, state: "reserved", proof, messageUuid: null }
              ]
            });
          });
          leases.set(lease, { actor, id, options, stats: plan.stats });
          active.add(id);
        },
        done: () => {
          leases.delete(lease);
          active.delete(id);
        },
        validate: () =>
          validateStrikingAttackProof(actor, proof, {
            checkKind: "attack",
            weaponUuid: proof.weaponUuid,
            attackContext: { attackAction: "standard", targetActorUuid: proof.opponentUuid },
            lease,
            formula: "1d20 + @total",
            data: { total: proof.attackSnapshot.total }
          }),
        // The reaction answers with its own record of the attack, not the chat card alone.
        settle: async () => {
          const recorded = currentStrikingAttack(actor, source(actor, proof));
          if (!recorded) throw Error(loc`The Striking final attack did not post its result.`);
          try {
            await writeState(actor, id, row => ({ ...row, state: "posted", messageUuid: recorded.root.uuid }));
          } catch {
            ui.notifications.warn(loc`Striking final attack posted; its source stamp needs GC review.`);
          }
          return recorded.current;
        },
        release: async () => {
          if (strikingRows(actor).some(r => r.id === id))
            await writeState(actor, id, row => ({ ...row, state: "closed", unpublished: true }));
        },
        releaseFailed: loc`The unposted Striking reaction needs owning-GC review.`
      };
    }
  });
}
export async function reviewStrikingAttack(actor, input = {}) {
  actualOwner(actor);
  if (game.user.isGM !== true) throw Error(loc`The owning GC reviews an interrupted Striking reaction.`);
  if (!Object.hasOwn(input, "reactionId")) {
    const esc = foundry.utils.escapeHTML,
      rows = strikingRows(actor);
    input = await foundry.applications.api.DialogV2.input({
      window: { title: loc`Review Striking final attack` },
      rejectClose: false,
      content:
        `<div class="spycraft2-roll-options"><p>${loc`Recover any interrupted resource lock first. Reattach the exact posted Striking attack without another roll. Missing-result closure preserves its current round-use history and grants no new attack.`}</p><label>${loc`Original reaction`} <select name="reactionId">` +
        rows
          .map(
            r =>
              '<option value="' +
              esc(r.id) +
              '">' +
              esc(
                "Round " +
                  r.proof.trigger.combat.round +
                  " · " +
                  (attackCharacterTargetChoices().find(a => a.uuid === r.proof.opponentUuid)?.name ??
                    "Original opponent")
              ) +
              "</option>"
          )
          .join("") +
        `</select></label><label><input name="confirmed" type="checkbox" /> ${loc`No client is executing this attempt; I reviewed its cards and resource history`}</label><label><input name="closeUnused" type="checkbox" /> ${loc`If no result exists, close the unused source without granting a new roll`}</label></div>`
    });
    if (!input) return null;
  }
  if (input.confirmed !== true)
    throw Error(loc`The owning GC must confirm this inactive Striking attempt was reviewed.`);
  if (active.has(input.reactionId)) throw Error(loc`A client is still executing this Striking reaction.`);
  return queueResources([actor], () =>
    writeState(actor, input.reactionId, row => {
      if (active.has(row.id)) throw Error(loc`A client is still executing this Striking reaction.`);
      const posted = currentStrikingAttack(actor, row);
      if (posted) return { ...row, state: "posted", messageUuid: posted.root.uuid, gcReviewed: true };
      if (input.closeUnused !== true)
        throw Error(
          loc`No unique posted Striking attack is proven; review its resource history and explicitly close the missing-result source.`
        );
      return { ...row, state: "closed", gcReviewed: true, newRollAuthorized: false };
    })
  );
}

// Roll pipeline: how this rule takes part in a roll (see module/rules/roll-pipeline.mjs).
rollPipeline.register({
  id: "strikingAttack",
  order: 1070,
  validate: ({ actor, options, checkKind, formula, data, weaponUuid }) =>
    validateStrikingAttackProof(actor, options.finalAttack, {
      checkKind,
      weaponUuid,
      attackContext: options.attackContext,
      lease: options.strikingLease,
      rerollOf: options.rerollOf,
      formula,
      data
    })
});
