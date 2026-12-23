import { countNoun, loc } from "../i18n.mjs";
import { appliedDamageEntries, byHandText } from "../rules/damage-application.mjs";
import { outcomeLabel } from "../rules/outcome-labels.mjs";
import { coverRequestPending, coveredAttackOutcome } from "../rules/cover-interception.mjs";
import { heldTimeLeft } from "../rules/held-clock.mjs";

/** Only recorded outcomes count: a high die alone never implies a hit or success. */
export function checkGuidance(check, { afterCover, closedTarget } = {}) {
  if (closedTarget) {
    const explanation = closedTarget.paidCritical
      ? loc`No damage step remains. The paid critical stays on its attack card; the GC can review its Undo note. No dice have been returned.`
      : loc`No further damage is waiting for this target.`;
    return {
      title: loc`${closedTarget.name} is already dead or destroyed`,
      tone: "neutral",
      note: explanation,
      byHand: explanation
    };
  }
  if (check?.coverFire)
    return {
      title: check.coverFire.saveResolved
        ? loc`Will save applied`
        : check.coverFire.saveUuid
          ? loc`Will save to apply`
          : loc`Will save pending`,
      tone: "neutral",
      note: loc`The target's owner rolls and applies the Will save. Any earned final attack follows on this card.`
    };
  if (!["attack", "skill", "ability", "save", "knowledge", "damage"].includes(check.checkKind)) return null;
  if (check.superseded)
    return { title: loc`Replaced result`, note: loc`Use the newer roll to continue.`, tone: "neutral" };
  if (!Number.isFinite(check.rawTotal)) return null;
  if (
    !check.criticalSuccess &&
    !check.criticalFailure &&
    check.criticalRequest?.state === "waiting" &&
    heldTimeLeft(check.criticalRequest.expiresAt)
  )
    return {
      tone: "pending",
      title: loc`Critical with the GC`,
      note: loc`The GC chooses and approves the effect before any action dice are spent.`
    };
  if (coverRequestPending(check))
    return {
      tone: "pending",
      title: loc`Waiting for the GC`,
      note: loc`The GC is ruling on this shot's cover. The request survives a reload; wait for the card to update.`
    };
  if (check.npcDefensePending)
    return {
      tone: "pending",
      title: loc`GC Defense decision`,
      note: loc`The NPC was hit. The GC may raise its Defense before final settlement. Damage and on-hit effects wait; this attack result is fixed.`
    };
  if (!check.attackResolution && check.defenseResponsePending?.state === "waiting")
    return {
      tone: "pending",
      title: loc`Waiting for checked Defense`,
      note: loc`The target's player checks Defense from this attack card before cover or damage is settled.`
    };
  if (check.npcDefenseReroll && !check.attackResolution)
    return {
      tone: "pending",
      title: loc`Replacement attack rolled`,
      note: loc`Resolve against the NPC Defense. The original target and previously paid GC dice still apply.`
    };
  if (check.checkKind === "damage") {
    const applied = appliedDamageEntries(check).length;
    if (!applied && Number.isFinite(afterCover))
      return {
        tone: afterCover === 0 ? "neutral" : "pending",
        title: afterCover === 0 ? loc`Cover held` : loc`${afterCover} damage after cover`,
        note:
          afterCover === 0
            ? loc`The cover stopped this shot. No damage reaches the protected target.`
            : loc`Apply only the damage remaining after the cover's save.`
      };
    return applied
      ? {
          tone: "neutral",
          title: loc`Damage applied`,
          note: loc`Check who has already taken this damage before applying it to anyone else.`
        }
      : {
          tone: check.resolved ? "neutral" : "pending",
          title: check.resolved ? loc`Finished` : loc`Damage rolled`,
          note: check.resolved
            ? loc`Review the total and the target actions below.`
            : check.coverDamageFrozen
              ? loc`The shot struck cover first: the GC settles the cover's save, then what gets through is applied from here.`
              : loc`Spend any action die first, then press Apply to take the damage off the target.`
        };
  }
  const hit = check.attackResolution ? check.attackResolution.hit : undefined;
  const [title, tone] = check.criticalFailure
    ? [outcomeLabel(check, "criticalFailure"), "bad"]
    : check.criticalSuccess
      ? [outcomeLabel(check, "criticalSuccess"), "good"]
      : check.attackResolution?.hitsCover && !check.attackResolution.hit
        ? // A miss on the target that the cover took: the attack succeeds against the cover, not the person.
          [loc`Hit the cover`, "neutral"]
        : check.successConfirmed === true
          ? [outcomeLabel(check, "success"), "good"]
          : check.successConfirmed === false
            ? [outcomeLabel(check, "failure"), "bad"]
            : hit !== undefined
              ? [hit ? loc`Hit` : loc`Miss`, hit ? "good" : "bad"]
              : check.resolved
                ? [loc`Finished`, "neutral"]
                : [loc`Pending`, "pending"];
  const plainNote = check.resolved
    ? loc`Finished. Complete any follow-up actions shown below.`
    : check.checkKind === "attack" && check.attackResolution?.hit && check.successConfirmed === true
      ? loc`Press Roll damage, then apply it to the target from the damage card.`
      : typeof check.successConfirmed === "boolean" ||
          check.criticalFailure ||
          check.criticalSuccess ||
          check.attackResolution
        ? loc`Review any remaining options below. Press Finish when you are done.`
        : check.checkKind === "attack"
          ? loc`Spend any action dice first, then press Resolve to compare this attack with the target's Defense.`
          : loc`Apply any optional boosts, then compare with the difficulty or opposing result. Press Finish when you are done.`;
  // A Defense or cover a player set by hand is said on the card's face, not only in its details.
  const byHand = byHandText(check);
  const note = byHand ? `${byHand} ${plainNote}` : plainNote;
  // "16 → 25" when action dice or a cap changed the total after the roll.
  const change =
    Number.isFinite(check.effectiveTotal) && check.effectiveTotal !== check.rawTotal
      ? `${check.rawTotal} → ${check.effectiveTotal}`
      : "";
  // A cap is named, so the change it made is not taken for an action die's (p.88).
  const cap = Object.hasOwn(check, "boostCap") ? check.boostCap : check.cap,
    capped = check.capped && Number.isFinite(cap) ? loc`Result capped at ${cap} (p.88).` : "";
  const conditionFollowUp =
    check.flatFootedEnd?.state === "waiting"
      ? loc`The GC's game will clear the target's flat-footed condition: nothing for you to do.`
      : check.flatFootedEnd?.state === "review"
        ? loc`Flat-footed removal needs GC review: ${check.flatFootedEnd.reason}`
        : "";
  return { title, note, tone, change, capped, conditionFollowUp, byHand };
}

const TONE_ICONS = { good: "fa-check", bad: "fa-xmark", pending: "fa-hourglass-half", neutral: "fa-flag-checkered" };

/**
 * The attack card's comparison line, as its parts: the attack modifier and the Defense. A shot into cover names both
 * figures, the same way before and after the cover review.
 */
export function attackComparison(check) {
  const natural = check.rawNaturalDie ?? check.naturalDie;
  const modifier = Number.isFinite(natural) && Number.isFinite(check.rawTotal) ? check.rawTotal - natural : null;
  // A shot into cover names both figures, the same way before and after the cover review: the review records the
  // Defense without the cover, the first resolution with it.
  const resolved = check.attackResolution,
    during = Number(resolved?.cover?.bonus) || 0,
    after = resolved && !resolved.cover && resolved.hitsCover ? Number(check.coverAwaiting?.basis?.coverBonus) || 0 : 0,
    base = Number.isFinite(resolved?.defense) ? resolved.defense - during : null,
    bonus = during || after;
  return [
    Number.isFinite(modifier) ? loc`Attack modifier ${modifier >= 0 ? "+" : ""}${modifier}` : "",
    Number.isFinite(base) && !resolved.defenseHidden
      ? bonus > 0
        ? loc`Defense ${base}, ${base + bonus} with cover`
        : loc`Defense ${base}`
      : ""
  ].filter(Boolean);
}

export function renderCheckGuidance(message, check, html, user, { closedTarget } = {}) {
  if (message.isContentVisible === false || (message.blind && !user.isGM)) return;
  const manages = message.isAuthor || user.isGM;
  if (
    !manages &&
    !check.criticalActivation &&
    !check.attackResolution &&
    typeof check.successConfirmed !== "boolean" &&
    check.checkKind !== "damage"
  )
    return;
  let afterCover;
  if (check.checkKind === "damage" && check.sourceAttack?.uuid)
    try {
      const attack = globalThis.fromUuidSync?.(check.sourceAttack.uuid)?.flags?.spycraft2;
      if (attack?.coverInterception?.state === "complete")
        afterCover =
          coveredAttackOutcome(attack.coverInterception.record, {
            defense: attack.attackResolution.defense
          }).damage.find(row => row.damageUuid === message.uuid)?.amount ?? 0;
    } catch {
      /* An incomplete review keeps its existing waiting guidance. */
    }
  // Onlookers see the chosen public effect, without the roller's private comparisons or modifiers.
  const recorded = checkGuidance(check, { afterCover, closedTarget });
  const guidance = manages
    ? recorded
    : recorded
      ? {
          title: recorded.title,
          tone: recorded.tone,
          byHand: recorded.byHand,
          note: check.criticalActivation
            ? loc`The activated effect and its payer are shown below.`
            : loc`The final outcome is shown on this card.`
        }
      : check.criticalActivation
        ? {
            title: outcomeLabel(check, check.criticalFailure ? "criticalFailure" : "criticalSuccess"),
            tone: check.criticalFailure ? "bad" : "good",
            note: loc`The activated effect and its payer are shown below.`
          }
        : null;
  const content = html.querySelector(".message-content");
  if (!guidance || !content?.prepend || content.querySelector(".sc2-result-guide")) return;
  const box = document.createElement("section");
  box.className = `spycraft2 sc2-result-guide sc2-outcome-${guidance.tone ?? "neutral"}`;
  // A styled paragraph, not a heading: a card has no heading above it for an h4 to sit under.
  const title = document.createElement("p");
  title.className = "sc2-guide-title";
  const icon = document.createElement("i");
  icon.className = `fa-solid ${TONE_ICONS[guidance.tone] ?? TONE_ICONS.neutral}`;
  icon.setAttribute("aria-hidden", "true");
  title.append(icon, document.createTextNode(` ${guidance.title}`));
  if (guidance.change) {
    // The big number on the card is the total that counts now; the dice's own total stays in its tooltip.
    const total = content.querySelector(".dice-total");
    if (total && Number.isFinite(check.effectiveTotal) && total.dataset.sc2Rolled === undefined) {
      total.dataset.sc2Rolled = total.textContent.trim();
      total.textContent = String(check.effectiveTotal);
      total.dataset.tooltip = loc`Rolled ${check.rawTotal}; now ${check.effectiveTotal}`;
    }
    const change = document.createElement("span");
    change.className = "sc2-guide-change";
    change.textContent = guidance.change;
    title.append(" ", change);
  }
  // The next-step sentence is a hint on the title, not a paragraph: the buttons already say what to do.
  const hint = document.createElement("i");
  hint.className = "fa-solid fa-circle-info sc2-guide-hint";
  hint.tabIndex = 0;
  hint.setAttribute("role", "img");
  hint.setAttribute("aria-label", guidance.note);
  hint.dataset.tooltip = guidance.note;
  title.append(" ", hint);
  box.append(title);
  if (check.checkKind === "attack") {
    const parts = attackComparison(check);
    if (parts.length) {
      const comparison = document.createElement("p");
      comparison.className = "hint sc2-attack-comparison";
      comparison.textContent = parts.join(" · ");
      box.append(comparison);
    }
  }
  if (guidance.byHand) {
    const hand = document.createElement("p");
    hand.className = "hint sc2-by-hand-note";
    hand.textContent = guidance.byHand;
    box.append(hand);
  }
  if (guidance.conditionFollowUp) {
    const followUp = document.createElement("p");
    followUp.className = "hint sc2-condition-follow-up";
    followUp.setAttribute("role", "status");
    followUp.textContent = guidance.conditionFollowUp;
    box.append(followUp);
  }
  if (check.criticalActivation?.effect) {
    const effect = document.createElement("p");
    effect.className = "sc2-critical-effect";
    effect.textContent = check.criticalActivation.effect;
    box.append(effect);
    if (check.criticalActivation.payerName) {
      const payment = document.createElement("p");
      payment.className = "hint";
      payment.textContent =
        check.criticalActivation.cost === 1
          ? loc`${check.criticalActivation.payerName} paid 1 action die.`
          : loc`${check.criticalActivation.payerName} paid ${check.criticalActivation.cost} ${countNoun(check.criticalActivation.cost, loc`action die`, loc`action dice`)}.`;
      box.append(payment);
    }
  }
  if (guidance.capped) {
    const cap = document.createElement("p");
    cap.className = "hint sc2-guide-cap";
    cap.textContent = guidance.capped;
    box.append(cap);
  }
  content.prepend(box);
}
