import { characterName } from "../rules/token-numbers.mjs";
/**
 * What the player whose agent is attacked can do from the attack's own chat cards.
 *
 * An attack card and its damage card belong to the attacker, so the usual buttons under them are the attacker's.
 * The target's player sees a second row instead: work out Defense against this attack or boost it with an action
 * die while the attack is open, and take the damage once it has been rolled. Each button opens the same step the
 * agent's sheet offers; nothing is settled here.
 */
import { noteAnnouncedCard, noteDefenseChecked } from "./keybindings-core.mjs";
import { playAudioCue } from "./audio-cues.mjs";
import { refuse, Refusal } from "../error-notices.mjs";
import { announce } from "../announcements.mjs";
import { opponentCriticalControls } from "./gc/npc-card-dice.mjs";
import { coverFireResponseControls } from "./combat-actions.mjs";
import { checkIncomingDefense, openDefenseInputPrompt, quickDefensePlan } from "./incoming-defense.mjs";
import {
  applyDamage,
  usesStagedBlast,
  closedDamageTarget,
  damageCardTarget,
  ouchInjuryControls,
  quickApplyInput,
  targetLabel
} from "./damage-application.mjs";
export { closedDamageTarget };
import { loc } from "../i18n.mjs";
import { numberedName } from "./token-labels.mjs";
import { tokenName } from "./damage-application.mjs";
import { coverBetween, coverCheck, adjacentBetween } from "./map.mjs";
import { askGC, gcAvailable } from "./gc-relay.mjs";
import { appliedDamageEntries, applyDamageLabel, attackResolutionNote } from "../rules/damage-application.mjs";
import { rollEvidence } from "../rules/outcomes.mjs";
import { OPERATION_STATES, getOperationJournal, selectCardOperationId } from "../services/operation-journal.mjs";

/** Whether a player who owns this agent is connected: the GC then leaves the response to that player. */
const playerPresent = actor =>
  [...(globalThis.game?.users ?? [])].some(
    user => user.active && !user.isGM && actor.testUserPermission?.(user, "OWNER")
  );
const defenseChecks = new Map();
function oneDefenseCheck(message, work) {
  const key = message.uuid ?? message.id;
  if (defenseChecks.has(key)) return defenseChecks.get(key);
  const pending = Promise.resolve()
    .then(work)
    .then(result => {
      // Checked here, whether or not it could reach the card yet (no GC online): the key leaves it.
      // Only a dialog closed without checking (null) leaves it for the key; a check that could not be sent still was.
      if (result !== null && result !== undefined) noteDefenseChecked(message.id);
      return result;
    })
    .finally(() => defenseChecks.delete(key));
  defenseChecks.set(key, pending);
  return pending;
}

/**
 * Put the Defense a target's player worked out on the attack card, where the attacker's Resolve button uses it. A
 * player cannot change a card someone else posted, so the GC's client writes it.
 */
export async function reportIncomingDefense(
  message,
  target,
  plan,
  { evidence = rollEvidence(message.flags?.spycraft2), assumptions = null } = {}
) {
  if (!plan || !Number.isSafeInteger(plan.total)) return plan;
  const priorSeq = Number.isSafeInteger(message.flags?.spycraft2?.incomingDefense?.submissionSeq)
    ? message.flags.spycraft2.incomingDefense.submissionSeq
    : 0;
  const submissionSeq = priorSeq + 1;
  const value = {
    evidence,
    submissionSeq,
    targetUuid: target.uuid,
    total: plan.total,
    cover: Number.isSafeInteger(plan.cover?.grade) ? plan.cover.grade : 0,
    // The cover bonus the check counted, which a human shield's Safe Attack can make smaller than the grade's.
    ...(Number.isSafeInteger(plan.cover?.defenseBonus) ? { coverBonus: plan.cover.defenseBonus } : {}),
    ...(Number.isSafeInteger(plan.cover?.personalCover) ? { personalCover: plan.cover.personalCover } : {}),
    ...(Number.isSafeInteger(plan.cover?.sceneryCover) ? { sceneryCover: plan.cover.sceneryCover } : {}),
    ...(Number.isSafeInteger(plan.cover?.humanShieldDefense) && plan.cover.humanShieldDefense > 0
      ? { humanShieldDefense: plan.cover.humanShieldDefense }
      : {}),
    ...(plan.cover?.terrainCover?.context
      ? {
          ...(plan.cover.terrainCover.context.homeTurfCover === true
            ? {
                homeTurfCover: true,
                homeTurfCoverSource: plan.cover.terrainCover.context.homeTurfCoverSource ?? "scenery"
              }
            : {}),
          ...(plan.cover.terrainCover.context.partialSubmersionCover === true ? { partialSubmersionCover: true } : {}),
          ...(Number.isSafeInteger(plan.cover.terrainCover.context.personalCover)
            ? { rawPersonalCover: plan.cover.terrainCover.context.personalCover }
            : {}),
          ...(Number.isSafeInteger(plan.cover.terrainCover.context.sceneryCover)
            ? { rawSceneryCover: plan.cover.terrainCover.context.sceneryCover }
            : {})
        }
      : {}),
    ...(Number.isSafeInteger(plan.sharpshooter?.sizeReduction) && plan.sharpshooter.sizeReduction > 0
      ? { sharpshooterSizeReduction: plan.sharpshooter.sizeReduction }
      : {}),
    ...(Number.isSafeInteger(plan.sensoryDefenseBonus) && plan.sensoryDefenseBonus !== 0
      ? { sensoryDefenseBonus: plan.sensoryDefenseBonus }
      : {}),
    ...(Array.isArray(plan.includedModifierIds) ? { includedModifierIds: [...plan.includedModifierIds] } : {}),
    ...(Array.isArray(plan.breakdown)
      ? { breakdown: plan.breakdown.map(part => ({ label: part.label, value: part.value })) }
      : {}),
    ...(assumptions && typeof assumptions === "object" ? { assumptions } : {})
  };
  // With no GC connected the figure is announced and posted for the GC to read later.
  if (!globalThis.game?.user?.isGM && !gcAvailable()) {
    plan.cardStatus = loc`Not sent: no GC is connected. Tell the GC: Defense ${plan.total}.`;
    const text = loc`${characterName(target)}: Defense ${plan.total}. No GC is connected; the attack card has not been updated.`;
    announce(text);
    // Checked again with the same answer (a reconnect, a second press): the report already in chat stands for it.
    // Only the newest report counts: an answer corrected and then put back is said again.
    const newest = [...(globalThis.game?.messages ?? [])].reverse().find(entry => {
      const report = entry?.flags?.spycraft2?.defenseReport;
      return report?.attackUuid === message.uuid && entry.flags.spycraft2.actorUuid === target.uuid;
    });
    if (newest?.flags.spycraft2.defenseReport.total === plan.total) return plan;
    await globalThis.ChatMessage?.create?.({
      speaker: globalThis.ChatMessage.getSpeaker({ actor: target }),
      content: `<p>${foundry.utils.escapeHTML(text)}</p>`,
      flags: { spycraft2: { actorUuid: target.uuid, defenseReport: { total: plan.total, attackUuid: message.uuid } } }
    });
    return plan;
  }
  // The card's line beside the button says what came of the request.
  try {
    if (globalThis.game?.user?.isGM) {
      const journal = getOperationJournal();
      const baseOpId = `${message.flags?.spycraft2?.attackContext?.operationId || message.id || message.uuid || "msg"}:defense:seq${submissionSeq}`;
      const liveMsg = () => globalThis.game?.messages?.get?.(message.id) ?? message;
      const isRecordedOnCard = () =>
        Number(liveMsg()?.flags?.spycraft2?.incomingDefense?.submissionSeq) >= submissionSeq;
      const defenseStepCompleted = entry => {
        let latest = null;
        for (const r of entry?.receipts ?? []) {
          if (String(r?.stepId ?? "") === "send-defense") latest = String(r?.status ?? "complete");
        }
        return latest === "complete";
      };
      const entries = (await journal.readAll())?.entries ?? {};
      const evtId = selectCardOperationId(entries, baseOpId, { isRecordedOnCard: isRecordedOnCard() });
      const existing = entries[evtId];
      let handledByRecovery = false;
      if (
        existing &&
        (existing.state === OPERATION_STATES.CLAIMED ||
          existing.state === OPERATION_STATES.APPLYING ||
          ((existing.state === OPERATION_STATES.INTERRUPTED || existing.state === OPERATION_STATES.DECLINED) &&
            (Boolean(existing.workCompleted) || defenseStepCompleted(existing))))
      ) {
        const outcomes = await journal.reconcileInterrupted({
          operationIds: [existing.operationId],
          allowVerifiedRetry: true,
          verify: async entry => {
            if (isRecordedOnCard()) return { status: "complete" };
            if (defenseStepCompleted(entry)) {
              return {
                status: "needsReview",
                reason: loc`This Defense report is out of sync with the card. Review the card before trying again.`
              };
            }
            return { status: "retry", unfinishedSteps: ["send-defense"] };
          },
          retryStep: async (_entry, _stepId, { recordReceipt, runStep }) => {
            if (!isRecordedOnCard()) {
              const doStep = fn => (typeof runStep === "function" ? runStep(fn) : fn());
              await doStep(() => askGC("markCard", { messageId: message.id, key: "incomingDefense", value }));
            }
            await recordReceipt({ stepId: "send-defense", summary: loc`Defense sent` });
            return true;
          }
        });
        if (!outcomes.length) {
          throw new Refusal(loc`Another user is already running this operation.`);
        }
        const rec = outcomes[0];
        if (rec.status === "reconciled-complete" || rec.status === "retried-complete") {
          handledByRecovery = true;
        } else {
          throw new Refusal(rec.reason || loc`Could not send Defense to this card.`);
        }
      }
      if (!handledByRecovery) {
        const exec = await journal.execute({
          operationId: evtId,
          eventId: evtId,
          parentId: message.flags?.spycraft2?.attackContext?.operationId || null,
          kind: "defense",
          requireLeadGC: true,
          work: async ({ recordReceipt, runStep }) => {
            const doStep = fn => (typeof runStep === "function" ? runStep(fn) : fn());
            await doStep(() => askGC("markCard", { messageId: message.id, key: "incomingDefense", value }));
            await recordReceipt({ stepId: "send-defense", summary: loc`Defense sent` });
            return true;
          }
        });
        if (exec.status !== "complete" && exec.status !== "deduplicated") {
          throw exec.error ?? new Refusal(exec.reason || loc`Could not send Defense to this card.`);
        }
      }
    } else {
      // Non-GM players relay the authoritative card update directly to the GC via askGC("markCard", ...).
      await askGC("markCard", { messageId: message.id, key: "incomingDefense", value });
    }
    plan.cardStatus = loc`Defense ${plan.total} sent to this card${plan.verdict ?? ""}.`;
    // There is no result window: a notice says it too, for a player whose chat is out of sight.
    globalThis.ui?.notifications?.info?.(loc`Defense ${plan.total} sent to the attack card${plan.verdict ?? ""}.`);
  } catch (error) {
    plan.cardStatus = loc`Not sent (${error.message}). Tell the GC: Defense ${plan.total}.`;
    plan.cardStatusBad = true;
    globalThis.ui?.notifications?.warn(
      loc`Tell the GC: ${characterName(target)}'s Defense is ${plan.total} (${error.message})`
    );
  }
  return plan;
}

/** Outside a fight, how far back an unanswered attack still counts as waiting. */
const WAITING_DEFENSE_WINDOW_MS = 60 * 60 * 1000;

/**
 * Attacks on this character still waiting for its player's Defense check, newest first, for the sheet's standing line
 * (council NP2-06): the chat notice fades, the line stays until the Defense is sent or the attack is settled.
 * @returns {{messageId: string, attacker: string, run: Function}[]}
 */
export function waitingDefenseChecks(
  actor,
  { user = globalThis.game?.user, messages = globalThis.game?.messages } = {}
) {
  if (!actor?.uuid || actor.type !== "agent" || !actor.isOwner || user?.isGM) return [];
  const waiting = [];
  // Every open attack counts, however much chat came after it: in a running fight, that fight's attacks; outside one,
  // the last hour's, so an attack the GC settled at the table does not linger across sessions.
  const combat = globalThis.game?.combat;
  const fightStart = combat?.started ? Number(combat._stats?.createdTime) || 0 : Date.now() - WAITING_DEFENSE_WINDOW_MS;
  for (const message of [...(messages ?? [])].reverse()) {
    const check = message?.flags?.spycraft2;
    if (check?.checkKind !== "attack" || check.attackContext?.targetActorUuid !== actor.uuid) continue;
    if (fightStart && (message.timestamp ?? 0) < fightStart) break;
    // A blind or whispered attack this player cannot see stays secret, as the incoming-attack notice does.
    const whisper = [...(message.whisper ?? [])];
    if (message.blind || message.visible === false || (whisper.length && !whisper.includes(user?.id))) continue;
    if (check.resolved || check.superseded || check.attackResolution) continue;
    if (check.incomingDefense?.targetUuid === actor.uuid) continue;
    let control;
    try {
      const controls = targetResponseControls({ message, check, user });
      control =
        controls.find(c => c.id === "targetSendDefense" && !c.disabled) ??
        controls.find(c => c.id === "targetCheckDefense");
    } catch {
      control = null;
    }
    if (!control || control.disabled) continue;
    waiting.push({
      messageId: message.id,
      attacker: message.speaker?.alias || loc`An attacker`,
      run: control.run
    });
  }
  return waiting;
}

/**
 * Damage rolled against this character that its player has still to apply, newest first, for the sheet's standing
 * line: a player who dropped out before pressing Apply damage on the card finds the step again on Play.
 * @returns {{messageId: string, line: string, label: string, run: Function}[]}
 */
export function waitingDamageHandoffs(
  actor,
  { user = globalThis.game?.user, messages = globalThis.game?.messages } = {}
) {
  if (!actor?.uuid || actor.type !== "agent" || !actor.isOwner || user?.isGM) return [];
  const waiting = [];
  const combat = globalThis.game?.combat;
  const fightStart = combat?.started ? Number(combat._stats?.createdTime) || 0 : Date.now() - WAITING_DEFENSE_WINDOW_MS;
  for (const message of [...(messages ?? [])].reverse()) {
    const check = message?.flags?.spycraft2;
    if (fightStart && (message?.timestamp ?? 0) < fightStart) break;
    if (check?.checkKind !== "damage" || check.superseded) continue;
    const whisper = [...(message.whisper ?? [])];
    if (message.blind || message.visible === false || (whisper.length && !whisper.includes(user?.id))) continue;
    let control;
    try {
      if (damageCardTarget(check)?.uuid !== actor.uuid) continue;
      control = targetResponseControls({ message, check, user }).find(c => c.id === "targetTakeDamage");
    } catch {
      control = null;
    }
    if (!control || control.disabled) continue;
    waiting.push({
      messageId: message.id,
      line: loc`Pending: damage from ${message.speaker?.alias || loc`an attacker`} is waiting for you.`,
      label: control.label,
      run: control.run
    });
  }
  return waiting;
}

/** What an attack card already records about the attack, to start the target's Defense check from. */
export function incomingFacts(check = {}) {
  const context = check.attackContext ?? {};
  const distance = Number(context.distanceFeet);
  return {
    ...(check.weaponProficiency ? { weaponProficiency: check.weaponProficiency } : {}),
    ...(context.damageType ? { damageType: context.damageType } : {}),
    ranged: context.ranged === true,
    ...(typeof context.targetDefense?.flatFooted === "boolean"
      ? { flatFootedAtAttack: context.targetDefense.flatFooted, flatFooted: context.targetDefense.flatFooted }
      : {}),
    ...(context.laser === true ? { laser: true } : {}),
    ...(check.weaponProficiency ? { attackerProficiency: String(check.weaponProficiency) } : {}),
    adjacent: context.reachAdjacent === true,
    distanceFeet: context.distanceFeet !== null && Number.isFinite(distance) && distance >= 0 ? distance : null
  };
}

/** The agent this viewer answers for on a card, or null. */
function respondent(uuid, check, user) {
  const target = uuid && uuid !== check.actorUuid ? fromUuidSync(uuid) : null;
  if (target?.type !== "agent" || !target.isOwner) return null;
  return user?.isGM && playerPresent(target) ? null : target;
}

/**
 * Buttons for the owner of an attack's target.
 * @returns {{id: string, label: string, run: Function, emphasis?: string}[]}
 */
export function targetResponseControls({ message, check, user }) {
  if (!check || check.superseded || closedDamageTarget(check)) return [];
  if (check.coverFire) {
    if (globalThis.fromUuidSync?.(check.actorUuid)?.isOwner) return [];
    return coverFireResponseControls({ message, check, user });
  }
  if (check.checkKind === "attack") {
    const critical = opponentCriticalControls({ actor: fromUuidSync(check.actorUuid), message, check, user });
    if (critical.length) return critical;
    // A settled attack answers to whoever it was settled against (the GC can resolve it on another target); one
    // still open, to the target it was declared on.
    const settledOn = check.attackResolution?.targetUuid || "";
    const target = respondent(settledOn || check.attackContext?.targetActorUuid, check, user);
    if (!target) return [];
    // The name the target goes by on the map, as the card heading names it.
    const shown = tokenName(target);
    // Once settled, the target's row stays and says how it went, rather than vanishing from the card.
    if (check.resolved || check.attackResolution)
      return [
        {
          id: "targetResolved",
          // The label itself says how it went, since a disabled button's help is easy to miss.
          label: !check.attackResolution
            ? loc`Attack on ${shown}: resolved`
            : check.attackResolution.hit
              ? check.attackResolution.hits > 1
                ? loc`Attack on ${shown}: hit (${check.attackResolution.hits} shots)`
                : loc`Attack on ${shown}: hit`
              : check.attackResolution.hitsCover
                ? loc`Attack on ${shown}: the cover took it`
                : loc`Attack on ${shown}: missed`,
          disabled:
            attackResolutionNote(check, { forViewer: true, user }) || loc`The attacker has settled this attack.`,
          run: () => null
        }
      ];
    // Whoever also owns the attacker has Resolve as the card's main step; Check Defense then stays a plain button,
    // so the card keeps one filled button.
    const ownsAttacker = !!(check.actorUuid && fromUuidSync(check.actorUuid)?.isOwner);
    // Once this target's Defense is on the card, the row says so and checking again is no longer the main step.
    const sent =
      check.incomingDefense?.targetUuid === target.uuid && Number.isSafeInteger(check.incomingDefense.total)
        ? check.incomingDefense
        : null;
    // Build fresh known facts for this attack, including tri-state map cover when a map is available.
    const measureDefenseKnown = () => {
      const liveCheck = message.flags?.spycraft2 ?? check;
      const attacker = liveCheck.actorUuid ? fromUuidSync(liveCheck.actorUuid) : null;
      const attackerName =
        attacker?.visible || attacker?.isOwner ? tokenName(attacker) : message.speaker?.alias || loc`Unknown attacker`;
      let sceneryCover,
        coverStatus,
        adjacent = null;
      const regionCover = Number.isSafeInteger(liveCheck.attackContext?.environment?.regionCover)
        ? Math.max(0, Math.min(4, liveCheck.attackContext.environment.regionCover))
        : 0;
      try {
        const measuredCover = coverCheck(attacker, target, {
          tokenId: message.speaker?.token,
          attackerTokenUuid: liveCheck.attackContext?.attacker?.tokenUuid ?? "",
          targetTokenUuid: liveCheck.attackContext?.target?.tokenUuid ?? ""
        });
        if (measuredCover.status === "known") {
          sceneryCover = Math.max(measuredCover.grade, regionCover);
          coverStatus = "known";
        } else if (measuredCover.reason === "map-unavailable" && !globalThis.canvas?.scene) {
          // No active map scene: fall back to coverBetween if present, otherwise 0 (no map cover to measure).
          const fallback = coverBetween(attacker, target, { tokenId: message.speaker?.token });
          sceneryCover = Math.max(Number.isSafeInteger(fallback) ? fallback : 0, regionCover);
          coverStatus =
            liveCheck.attackContext?.geometry?.cover?.status === "unknown" && sceneryCover < 4 ? "unknown" : "known";
        } else {
          sceneryCover = regionCover >= 4 ? 4 : null;
          coverStatus = regionCover >= 4 ? "known" : "unknown";
        }
        adjacent = adjacentBetween(attacker, target, { tokenId: message.speaker?.token });
      } catch {
        sceneryCover = regionCover >= 4 ? 4 : null;
        coverStatus = regionCover >= 4 ? "known" : "unknown";
      }
      if (liveCheck.attackContext?.geometry?.cover?.status === "unknown" && regionCover < 4) {
        sceneryCover = null;
        coverStatus = "unknown";
      }
      return {
        ...incomingFacts(liveCheck),
        ...(typeof adjacent === "boolean" ? { adjacent } : {}),
        attackerUuid: liveCheck.actorUuid,
        attackerName,
        coverStatus,
        ...(Number.isSafeInteger(sceneryCover) ? { sceneryCover } : {}),
        ...(Number.isFinite(liveCheck.effectiveTotal) ? { attackTotal: liveCheck.effectiveTotal } : {}),
        reportsToCard: true
      };
    };

    const initialKnown = measureDefenseKnown();
    const quick = !sent ? quickDefensePlan(target, initialKnown, { user }) : null;
    const openPrompt = quick?.openInputs?.length ? openDefenseInputPrompt(quick.openInputs) : "";
    const openDialog = () =>
      oneDefenseCheck(message, () => {
        if (message.flags.spycraft2.attackResolution || message.flags.spycraft2.resolved)
          return refuse(
            loc`This attack is already settled. Its checked Defense cannot be changed from an older button.`
          );
        const evidence = rollEvidence(message.flags.spycraft2);
        const known = measureDefenseKnown();
        return checkIncomingDefense(target, known).then(plan =>
          reportIncomingDefense(message, target, plan, { evidence })
        );
      });

    if (sent) {
      return [
        {
          id: "targetDefenseSent",
          label: loc`✓ Defense ${sent.total} sent — waiting for attack resolution`,
          disabled: loc`${shown}'s Defense ${sent.total} is on this card for the attacker to resolve.`,
          run: () => null
        },
        {
          id: "targetCheckDefense",
          label: loc`Adjust…`,
          hint: loc`Work out ${shown}'s Defense again: the new figure replaces the one on this card until the attack is resolved.`,
          run: openDialog
        }
      ];
    }

    if (quick?.eligible) {
      const expectedTotal = quick.plan.total;
      const attackerLabel = initialKnown.attackerName;
      return [
        {
          id: "targetSendDefense",
          label: loc`Send Defense ${expectedTotal} (${attackerLabel})`,
          hint: loc`Send ${shown}'s Defense ${expectedTotal} against ${attackerLabel} straight to this attack card`,
          ...(ownsAttacker ? {} : { emphasis: "primary" }),
          run: () =>
            oneDefenseCheck(message, async () => {
              if (message.flags.spycraft2.attackResolution || message.flags.spycraft2.resolved)
                return refuse(
                  loc`This attack is already settled. Its checked Defense cannot be changed from an older button.`
                );
              const evidence = rollEvidence(message.flags.spycraft2);
              const freshKnown = measureDefenseKnown();
              const fresh = quickDefensePlan(target, freshKnown, { user });
              if (!fresh.eligible) {
                const why = fresh.refusal || openDefenseInputPrompt(fresh.openInputs) || loc`Circumstances changed.`;
                return refuse(loc`Defense changed before sending (${why}). Use Adjust… to review.`);
              }
              if (fresh.plan.total !== expectedTotal) {
                return refuse(
                  loc`Defense changed from ${expectedTotal} to ${fresh.plan.total} before sending. Review and send the updated value.`
                );
              }
              return reportIncomingDefense(message, target, fresh.plan, {
                evidence,
                assumptions: fresh.assumptions
              });
            })
        },
        {
          id: "targetCheckDefense",
          label: loc`Adjust…`,
          hint: loc`Review or change ${shown}'s Defense circumstances before sending`,
          run: openDialog
        }
      ];
    }

    // Open defender-side conditional input(s) or refusal: Adjust… is primary and names what needs checking.
    return [
      {
        id: "targetCheckDefense",
        label: openPrompt ? loc`Adjust Defense… (${openPrompt})` : loc`Adjust Defense for ${shown}…`,
        hint: openPrompt
          ? loc`${shown} is the target (${openPrompt}): review and send Defense against ${initialKnown.attackerName}`
          : loc`${shown} is the target: review and send Defense against ${initialKnown.attackerName}`,
        ...(ownsAttacker ? {} : { emphasis: "primary" }),
        run: openDialog
      }
    ];
  }
  if (check.checkKind === "damage") {
    // The attacker's own row already offers this to someone who owns both characters.
    if (usesStagedBlast(message, check)) return [];
    const attacker = check.actorUuid ? fromUuidSync(check.actorUuid) : null;
    if (attacker?.isOwner) return [];
    // Once the damage is applied, a Table of Ouch injury is rolled from here by the injured agent's player.
    const ouch = ouchInjuryControls(message, check);
    const target = respondent(damageCardTarget(check)?.uuid, check, user);
    const applied = appliedDamageEntries(check);
    if (!target || applied.some(entry => entry.targetUuid === target.uuid)) return ouch;
    // A card its roller Finished without applying is settled: the defender is not offered it as a next step.
    if (check.resolved && !applied.length) return ouch;
    // The press applies what reaches this target (after any cover review), so its label names that amount.
    let input;
    try {
      input = quickApplyInput(message, target.uuid);
    } catch {
      return ouch;
    }
    const amount = Math.max(0, Math.trunc(Number(input.damage) || 0));
    return [
      {
        id: "targetTakeDamage",
        label: applyDamageLabel(amount, targetLabel(target)),
        emphasis: "primary",
        run: () => applyDamage(message, input)
      },
      ...ouch
    ];
  }
  return [];
}

/**
 * Tell a player at once when an attack names their agent, so they look at the card (the createChatMessage hook).
 * The GM is not told: the GM sees every card anyway.
 */
export function notifyAttackTarget(message, user = globalThis.game?.user) {
  const check = message?.flags?.spycraft2;
  if (!check || check.checkKind !== "attack" || user?.isGM) return null;
  // A blind or whispered attack the player cannot see stays secret: the notice would name the attacker.
  const whisper = [...(message.whisper ?? [])];
  if (message.blind || message.visible === false || (whisper.length && !whisper.includes(user?.id))) return null;
  const target = respondent(check.attackContext?.targetActorUuid, check, user);
  if (!target) return null;
  const attacker = check.actorUuid ? fromUuidSync(check.actorUuid) : null;
  const text = attacker?.name
    ? loc`${numberedName(characterName(attacker), attacker)} is attacking ${numberedName(characterName(target), target)}: Check Defense on the card.`
    : loc`${numberedName(characterName(target), target)} is under attack: Check Defense on the card.`;
  // The card shortcut then presses this card, whoever's turn it is (a mob member is not the acting combatant).
  noteAnnouncedCard(message.id);
  globalThis.ui?.notifications?.info(text);
  announce(text, { key: `incoming:${message.id}` });
  playAudioCue("incomingAttack");
  return text;
}

/** The open sheet of a damage card's target, so its standing "damage is waiting" line follows the card. */
export function damageTargetSheet(message, target = damageCardTarget) {
  const check = message?.flags?.spycraft2;
  if (check?.checkKind !== "damage") return null;
  try {
    const sheet = target(check)?.sheet;
    return sheet?.rendered ? sheet : null;
  } catch {
    // A target that is gone has no sheet to redraw.
    return null;
  }
}

export function installTargetNotices() {
  Hooks.on("createChatMessage", message => notifyAttackTarget(message));
  // Damage rolled, applied, superseded or deleted: the target's Play tab says so without waiting for another redraw.
  for (const hook of ["createChatMessage", "updateChatMessage", "deleteChatMessage"])
    Hooks.on(hook, message => damageTargetSheet(message)?.render());
}
