import { Refusal } from "../error-notices.mjs";
import { characterName } from "../rules/token-numbers.mjs";
/**
 * Autofire Mastery, p.180: once per round per opponent, when the character hits an opponent with a ranged attack,
 * each teammate gains +2 to ranged attack checks against that opponent for 1 full round. A resolved ranged hit offers
 * the announcement; it is refused if this character already announced it against the same opponent this round.
 *
 * W3.3: Tracks expiring 1-full-round team benefits and auto-suggests the +2 bonus to eligible teammates.
 */
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { esc } from "../html.mjs";
import { loc } from "../i18n.mjs";

export function autofireMasteryUsed(messages, actorUuid, targetUuid, rollCombat) {
  return [...(messages ?? [])].some(m => {
    const a = m.flags?.spycraft2?.autofireMastery;
    return (
      a &&
      m.flags.spycraft2.actorUuid === actorUuid &&
      a.targetUuid === targetUuid &&
      a.combatId === rollCombat?.id &&
      a.round === rollCombat?.round
    );
  });
}

/**
 * Resolve the granting shooter's current turn index in `combat.turns` when available so combatant
 * insertion, removal, or initiative reordering never skews 1-full-round expiration.
 */
function resolvedGrantTurn(benefit, combat) {
  if (Array.isArray(combat?.turns) && combat.turns.length) {
    // Anchor 1-full-round expiration to the combatant whose turn was active when the benefit was granted
    // (supporting out-of-turn readied attacks as well as own-turn attacks).
    if (benefit.anchorCombatantId) {
      const byAnchor = combat.turns.findIndex(t => t?.id === benefit.anchorCombatantId);
      if (byAnchor >= 0) return byAnchor;
    }
    if (benefit.sourceCombatantId) {
      const byId = combat.turns.findIndex(t => t?.id === benefit.sourceCombatantId);
      if (byId >= 0) return byId;
    }
    if (benefit.sourceActorUuid) {
      const byActor = combat.turns.findIndex(t => t?.actor?.uuid === benefit.sourceActorUuid);
      if (byActor >= 0) return byActor;
    }
  }
  if (Number.isInteger(benefit.expiresTurn)) return benefit.expiresTurn;
  if (Number.isInteger(benefit.turn)) return benefit.turn;
  return null;
}

/**
 * Whether an Autofire Mastery team benefit is still active in the current combat (1 full round, p.180).
 * Lasts from the shooter's turn in `round` until the start of the shooter's turn in `round + 1`.
 */
export function autofireMasteryActive(benefit, combat) {
  if (!benefit || !combat?.started || benefit.combatId !== combat.id) return false;
  const grantRound = Number(benefit.round);
  const currentRound = Number(combat.round);
  if (!Number.isSafeInteger(grantRound) || !Number.isSafeInteger(currentRound)) return false;
  if (currentRound < grantRound) return false;
  if (currentRound === grantRound) {
    // Once granted in this round, the benefit stays active for the remainder of the granting round
    // even if earlier combatants are removed or initiative shifts the current turn index.
    return true;
  }
  const expiresRound = Number.isSafeInteger(benefit.expiresRound) ? benefit.expiresRound : grantRound + 1;
  if (currentRound > expiresRound) return false;
  if (currentRound === expiresRound) {
    const shooterTurn = resolvedGrantTurn(benefit, combat);
    if (Number.isInteger(shooterTurn) && Number.isInteger(combat.turn)) {
      return combat.turn < shooterTurn;
    }
    // Without turn tracking, do not let the benefit linger indefinitely into the next round.
    return false;
  }
  return true;
}

const dispositionOf = (actor, combat = null, actorUuid = "") => {
  if (actor) {
    const tokenDisp = actor.token?.disposition ?? actor.getActiveTokens?.()?.[0]?.document?.disposition;
    if (Number.isInteger(tokenDisp)) return tokenDisp;
  }
  const uuid = actor?.uuid || actorUuid;
  if (uuid && Array.isArray(combat?.turns)) {
    const turn = combat.turns.find(t => t?.actor?.uuid === uuid);
    const combatDisp = turn?.token?.disposition ?? turn?.actor?.token?.disposition;
    if (Number.isInteger(combatDisp)) return combatDisp;
  }
  if (actor?.type === "agent") return 1;
  return null;
};

/**
 * List active (non-expired) Autofire Mastery team benefits usable by `attackerUuid` on a ranged attack.
 * Excludes the shooter themselves (teammates only, p.180), requires affirmative same-side affiliation,
 * and deduplicates by target (non-stacking +2).
 */
export function activeAutofireMasteryBenefits(
  messages,
  {
    attacker = null,
    attackerUuid = "",
    targetUuid = "",
    combat = null,
    ranged = true,
    attackerDisposition = null,
    resolveActor = null
  } = {}
) {
  if (!ranged || !combat?.started) return [];
  const resolvedAttackerUuid = attackerUuid || attacker?.uuid || "";
  const resolver = resolveActor ?? (uuid => globalThis.fromUuidSync?.(uuid));
  let resolvedAttackerDisp = Number.isInteger(attackerDisposition)
    ? attackerDisposition
    : dispositionOf(attacker, combat, resolvedAttackerUuid);
  if (resolvedAttackerDisp === null && resolvedAttackerUuid) {
    try {
      resolvedAttackerDisp = dispositionOf(resolver(resolvedAttackerUuid), combat, resolvedAttackerUuid);
    } catch {
      resolvedAttackerDisp = null;
    }
  }
  // Fail closed: require affirmative non-neutral team affiliation (Friendly 1 or Hostile -1; Neutral 0 is not a team).
  if (!Number.isInteger(resolvedAttackerDisp) || resolvedAttackerDisp === 0) return [];
  const byTarget = new Map();
  for (const m of [...(messages ?? [])]) {
    const a = m.flags?.spycraft2?.autofireMastery;
    if (!a?.targetUuid || !autofireMasteryActive(a, combat)) continue;
    const sourceActorUuid = a.sourceActorUuid || m.flags?.spycraft2?.actorUuid || "";
    if (!sourceActorUuid || (resolvedAttackerUuid && sourceActorUuid === resolvedAttackerUuid)) continue;
    if (targetUuid && a.targetUuid !== targetUuid) continue;
    let sourceDisp = Number.isInteger(a.sourceDisposition) ? a.sourceDisposition : null;
    if (sourceDisp === null) {
      try {
        sourceDisp = dispositionOf(resolver(sourceActorUuid), combat, sourceActorUuid);
      } catch {
        sourceDisp = null;
      }
    }
    if (!Number.isInteger(sourceDisp) || sourceDisp === 0 || sourceDisp !== resolvedAttackerDisp) continue;
    byTarget.set(a.targetUuid, {
      ...a,
      sourceActorUuid,
      sourceName: a.sourceName || loc`Teammate`,
      targetName: a.targetName || loc`the opponent`,
      bonus: 2
    });
  }
  return [...byTarget.values()];
}

/**
 * Compute an auto-suggestion for an eligible teammate making a ranged attack against a marked opponent.
 */
export function autofireMasterySuggestion(
  messages,
  {
    attacker = null,
    attackerUuid = "",
    targetUuid = "",
    combat = null,
    ranged = true,
    requireTarget = false,
    resolveActor = null
  } = {}
) {
  if (requireTarget && !targetUuid) return null;
  const actorUuid = attackerUuid || attacker?.uuid || "";
  const activeCombat = combat ?? attacker?.participatingCombat ?? globalThis.game?.combat ?? null;
  const attackerDisp = dispositionOf(attacker, activeCombat, actorUuid);
  const benefits = activeAutofireMasteryBenefits(messages, {
    attacker,
    attackerUuid: actorUuid,
    targetUuid,
    combat: activeCombat,
    ranged,
    attackerDisposition: attackerDisp,
    resolveActor
  });
  if (!benefits.length) return null;
  const benefit = benefits[0];
  return {
    eligible: true,
    bonus: 2,
    sourceActorUuid: benefit.sourceActorUuid,
    sourceName: benefit.sourceName,
    targetUuid: benefit.targetUuid,
    targetName: benefit.targetName,
    round: benefit.round,
    expiresRound: benefit.expiresRound ?? benefit.round + 1,
    expiresTurn: benefit.expiresTurn ?? benefit.turn ?? null,
    label: loc`Autofire Mastery: +2 ranged attack from ${benefit.sourceName}`,
    hint: loc`Active for 1 full round against ${benefit.targetName} (p.180).`
  };
}

rollPipeline.register({
  id: "autofireMasteryControl",
  dialogs: ["attack", "rangedAttack"],
  kinds: ["attack"],
  order: 9763,
  dialog({ actor, item, preview, options }) {
    let resolvedPreview = preview ?? null;
    if (!resolvedPreview && actor?.weaponAttack && item) {
      try {
        resolvedPreview = actor.weaponAttack(item);
      } catch {
        resolvedPreview = null;
      }
    }
    const ranged = resolvedPreview?.ranged === true;
    if (!ranged || !actor) return null;
    const combat = actor.participatingCombat ?? globalThis.game?.combat ?? null;
    const targetUuid = options?.targetActorUuid || "";
    const suggestion = autofireMasterySuggestion(globalThis.game?.messages, {
      attacker: actor,
      targetUuid,
      combat,
      ranged: true
    });
    if (!suggestion) return null;
    const autoChecked = Boolean(targetUuid && targetUuid === suggestion.targetUuid);
    const hintText = autoChecked
      ? suggestion.hint
      : loc`Select ${suggestion.targetName} as your target to apply +2 (1 full round, p.180).`;
    return [
      {
        at: 176,
        html: `<label class="sc2-autofire-mastery-suggestion"><input type="checkbox" name="autofireMasteryTeamBonus"${autoChecked ? " checked" : ""} data-sc2-autofire-target="${esc(suggestion.targetUuid)}" /> ${esc(suggestion.label)} <span class="hint">${esc(hintText)}</span></label>`
      }
    ];
  },
  read(context, input) {
    const source = context?.entered ?? input ?? {};
    return source.autofireMasteryTeamBonus === true
      ? {
          autofireMasteryTeamBonus: true,
          ...(context?.actor?.uuid ? { autofireMasteryAttackerUuid: context.actor.uuid } : {})
        }
      : null;
  },
  terms({ actor, system, options, firing, ranged }) {
    if (options?.autofireMasteryTeamBonus !== true || !(ranged === true || firing?.ranged === true)) return null;
    const resolvedActor = actor ?? system?.parent ?? null;
    const attackerUuid = options?.autofireMasteryAttackerUuid || resolvedActor?.uuid || "";
    const combat = resolvedActor?.participatingCombat ?? globalThis.game?.combat ?? null;
    const targetUuid = options?.characterTarget?.actorUuid || options?.targetActorUuid || "";
    const suggestion = autofireMasterySuggestion(globalThis.game?.messages, {
      attacker: resolvedActor,
      attackerUuid,
      targetUuid,
      combat,
      ranged: true,
      requireTarget: true
    });
    if (!suggestion) return null;
    return [
      {
        key: "autofireMasteryTeamBonus",
        plan: {
          bonus: suggestion.bonus,
          sourceActorUuid: suggestion.sourceActorUuid,
          sourceName: suggestion.sourceName,
          targetUuid: suggestion.targetUuid,
          expiresRound: suggestion.expiresRound,
          expiresTurn: suggestion.expiresTurn
        },
        rowAt: 256,
        rows: [[loc`Autofire Mastery (teammate)`, suggestion.bonus]],
        noteAt: 496,
        notes: [loc`Autofire Mastery (+2 from ${suggestion.sourceName} against ${suggestion.targetName}, p.180).`]
      }
    ];
  },
  chatControls({ check, actor }) {
    const target = check.attackContext?.targetActorUuid;
    if (
      check.checkKind !== "attack" ||
      check.attackContext?.ranged !== true ||
      check.successConfirmed !== true ||
      check.superseded ||
      !target ||
      !check.rollCombat ||
      !actor?.system?.activeFeatNames?.includes("Autofire Mastery") ||
      autofireMasteryUsed(game.messages, actor.uuid, target, check.rollCombat)
    )
      return null;
    return [
      {
        label: loc`Autofire Mastery: team +2`,
        hint: loc`Autofire Mastery: teammates +2 against this opponent`,
        run: () => {
          if (autofireMasteryUsed(game.messages, actor.uuid, target, check.rollCombat))
            throw new Refusal(loc`Autofire Mastery was already used against this opponent this round.`);
          const targetActor = fromUuidSync(target);
          const name = targetActor ? characterName(targetActor) : loc`the opponent`;
          const combat = actor.participatingCombat ?? game.combat;
          const turn = Number.isInteger(check.rollCombat.turn)
            ? check.rollCombat.turn
            : Number.isInteger(combat?.turn)
              ? combat.turn
              : null;
          const sourceDisposition = dispositionOf(actor, combat, actor.uuid);
          const anchorCombatantId = combat?.combatant?.id ?? "";
          const sourceCombatantId =
            combat?.combatant?.actor?.uuid === actor.uuid
              ? (combat.combatant.id ?? "")
              : (combat?.turns?.find(t => t?.actor?.uuid === actor.uuid)?.id ?? "");
          return ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor }),
            content: foundry.utils.escapeHTML(
              loc`Autofire Mastery: for 1 full round, ${characterName(actor)}’s teammates gain +2 to ranged attack checks against ${name} (p.180).`
            ),
            flags: {
              spycraft2: {
                actorUuid: actor.uuid,
                autofireMastery: {
                  sourceActorUuid: actor.uuid,
                  ...(anchorCombatantId ? { anchorCombatantId } : {}),
                  ...(sourceCombatantId ? { sourceCombatantId } : {}),
                  sourceName: characterName(actor),
                  ...(sourceDisposition !== null ? { sourceDisposition } : {}),
                  targetUuid: target,
                  targetName: name,
                  combatId: check.rollCombat.id,
                  combatUuid: check.rollCombat.uuid ?? combat?.uuid ?? "",
                  round: check.rollCombat.round,
                  turn,
                  expiresRound: (Number(check.rollCombat.round) || 0) + 1,
                  expiresTurn: turn,
                  bonus: 2
                }
              }
            }
          });
        }
      }
    ];
  }
});
