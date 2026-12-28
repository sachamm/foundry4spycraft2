import { deletionEntry } from "../rules/record-patch.mjs";
import {
  coverInterceptionBasis,
  coverInterceptionPlan,
  coveredAttackOutcome,
  validateCoverAttackBasis
} from "../rules/cover-interception.mjs";
import { characterTargetPlan } from "../rules/character-target.mjs";
import { targetRoleCriticalRules, threatAgainstRole } from "../rules/npc-qualities.mjs";
import { finesseCriticalEligible } from "../rules/finesse.mjs";
import { damageSaveDC } from "../rules/vehicles.mjs";
import { sameValues } from "../rules/equal.mjs";
import { queueResources } from "../services/transactions.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { holdUntilValid, optionsMarkup, raw } from "./dialog-kit.mjs";
import { esc } from "../html.mjs";
import { loc } from "../i18n.mjs";
import { refuse, Refusal } from "../error-notices.mjs";
import { numberedName } from "./token-labels.mjs";
import { npcIsSpecial } from "../rules/gc/npc-state.mjs";
import { followUpAudience } from "../rolls/message-mode.mjs";

const checkOf = message => message?.flags?.spycraft2;
const requireGC = () => {
  if (!game.user?.isGM) throw new Refusal(loc`The GC reviews cover and its Damage saves.`);
};

/**
 * What a ruling was made on. How far the player's request has come is left out: one that ran out and was asked again
 * the same way is the same question. One for another target, Defense or cover is not.
 */
const ruledOn = ({ coverRequest, ...check }) => ({
  ...check,
  asked: { kind: coverRequest?.kind ?? "", input: coverRequest?.input ?? null }
});

/** The GC's one-press ruling on a shot only its cover stopped: no contact record, damage roll or save. */
export const COVER_STOPS = Symbol("coverStops");

/** Concise summary of pre-computed potential, direct, and cover-intercepted hits before damage batching. */
export function coverInterceptionSummary(basis) {
  if (!basis || !Number.isSafeInteger(basis.potentialHits) || basis.potentialHits < 1) return "";
  return loc`${basis.potentialHits} potential (${basis.directHits} direct, ${basis.interceptedHits} intercepted by cover; critical on first hit only, p.355).`;
}

export function interceptedBasis(message, attacker, resolution) {
  const check = checkOf(message);
  // Resolved with no cover (grade None): nothing stands in the way, so no cover can be struck.
  if (!resolution.cover || !resolution.targetUuid || !(Number(resolution.cover.grade) > 0)) return null;
  // The GC already ruled that the cover stopped it (Sacha's ruling, 2026-12-10): nothing is left to review.
  if (resolution.coverStopped) return null;
  const basis = coverInterceptionBasis(check, {
    attackUuid: message.uuid,
    targetUuid: resolution.targetUuid,
    baseDefense: resolution.defense - resolution.cover.bonus,
    grade: resolution.cover.grade,
    coverBonus: resolution.cover.bonus,
    feats: resolution.gcDefenseBoost?.feats ?? check.npcDefenseReroll?.feats ?? attacker.system.activeFeatNames ?? []
  });
  return basis.interceptedHits ? basis : null;
}

/**
 * Identify the actual first contact before critical activation or any damage roll.
 * `stillAsked`, for a player's request (gc-relay.mjs), throws when the GC's ruling comes after it ran out of time.
 */
export async function prepareCoverAttack(
  message,
  attacker,
  resolution,
  { npcDefenseReviewId = "", input, stillAsked } = {}
) {
  requireGC();
  let check = checkOf(message);
  if (check.coverAwaiting) return confirmPreparedCover(message, attacker);
  const original = structuredClone(check),
    initial = interceptedBasis(message, attacker, resolution);
  if (!initial) return null;
  if (check.criticalSuccess || check.criticalFailure)
    throw new Refusal(loc`Review the already activated critical before changing this attack to cover.`);
  if (initial.directHits === 0 && !input) {
    // The characters on this scene can be the cover, never the attacker or the protected target; the world's whole
    // cast is not listed.
    // Each is listed by its token's name and number, as the map and the tracker show it.
    const onScene = [...(globalThis.canvas?.scene?.tokens ?? [])]
      .filter(token => token.actor)
      .map(token => ({ actor: token.actor, label: numberedName(token.name || token.actor.name, token) }));
    const actors = [...new Map(onScene.map(row => [row.actor.uuid, row])).values()]
      .filter(
        ({ actor: a }) =>
          ["agent", "npc", "vehicle"].includes(a.type) && a.uuid !== attacker.uuid && a.uuid !== resolution.targetUuid
      )
      // Whether it is an animal is kept: the sheet says nothing of an animal's type, so the GC is asked.
      .map(({ actor, label }) => ({ uuid: actor.uuid, name: label, animal: actor.system?.npcType === "animal" }));
    const attackerName = onScene.find(row => row.actor.uuid === attacker.uuid)?.label ?? attacker.name;
    const targetName =
      onScene.find(row => row.actor.uuid === resolution.targetUuid)?.label ??
      resolution.targetName ??
      loc`Protected target`;
    input = await systemDialog.input({
      window: { title: loc`Review cover — protecting ${targetName}` },
      rejectClose: false,
      // A refused entry keeps the dialog and what was chosen: the reason shows beside the button.
      render: (event, dialog) => {
        const root = dialog?.element ?? event?.target;
        // The one-press ruling asks for none of the fields, so it is never held for them.
        const stop = root?.querySelector?.('button[data-action="coverStops"]');
        if (stop) stop.formNoValidate = true;
        holdUntilValid(root, values =>
          !values.actorUuid && !String(values.name ?? "").trim() ? loc`Name the cover, or choose a character.` : null
        );
      },
      ok: { label: loc`Work out penetration…` },
      // Beside it: the cover simply stops the shot, with no contact record, damage roll or save. Not offered while
      // an NPC Defense decision is being finalized, which fixes the outcome it settles.
      // DialogV2.input keeps buttons given beside `ok` and answers with the pressed one's action (Foundry's API
      // documentation for DialogV2.input and .prompt: "if additional buttons were provided, the identifier of the
      // one that was pressed"); every Cancel button in this system is added the same way (withCancel).
      buttons: [
        ...(npcDefenseReviewId ? [] : [{ action: "coverStops", label: loc`Cover stops it` }]),
        { action: "cancel", label: loc`Cancel` }
      ],
      content: optionsMarkup({
        fields: [
          raw(`<p>${esc(loc`${attackerName} → cover protecting ${targetName}`)}</p>`),
          {
            note: loc`The cover stops this attack unless the shot gets through it. "Cover stops it" ends it here as a miss.`
          },
          {
            note: loc`"Work out penetration…" names the cover, rolls damage and reviews the cover's save. Total cover must be pierced (p.345).`
          },
          raw(
            `<label>${loc`First cover struck`} <select name="actorUuid"><option value="">${loc`Scenery or an unrecorded character`}</option>${actors.map(a => `<option value="${esc(a.uuid)}">${esc(a.name)}</option>`).join("")}</select></label>`
          ),
          raw(
            `<label>${loc`Cover name, if unrecorded`} <input name="name" maxlength="200" value="${esc(loc`Scenery`)}" /></label>`
          ),
          raw(
            // Asked only where the sheet does not say: unrecorded cover, or a recorded animal.
            `<label data-when="actorUuid=${["", ...actors.filter(a => a.animal).map(a => a.uuid)].map(esc).join("|")}">${loc`What kind of cover is it?`} <select name="characterType"><option value="object">${loc`Object or scenery`}</option><option value="standard">${loc`Standard character`}</option><option value="special">${loc`Special character`}</option></select></label>`
          ),
          raw(`<p class="hint">`),
          raw(
            loc`For combined cover, roll whether personal cover, scenery or both is hit, then go in order with the best grades (total cover at most).`
          ),
          raw(`</p>`)
        ]
      })
    });
    if (!input || input === "cancel") return null;
    // Either ruling, with nothing yet written: too late, the player has been told that nobody ruled.
    stillAsked?.();
    if (input === "coverStops") {
      // Only ever offered here, where no shot reached the target directly (initial.directHits === 0): an attack
      // with direct hits never opens this dialog, so the ruling cannot take those hits away.
      // The ruling is for the attack as it stood when the dialog opened: a boost or reroll since then is not
      // settled as a miss on the old total.
      check = checkOf(message);
      if (!sameValues(ruledOn(check), ruledOn(original)) || check.resolved || check.superseded)
        throw new Refusal(loc`The attack changed while the cover was being ruled on. Resolve it again.`);
      return COVER_STOPS;
    }
  }
  const coverActor = initial.directHits === 0 && input?.actorUuid ? await fromUuid(input.actorUuid) : null;
  if (
    input?.actorUuid &&
    (!coverActor ||
      !coverActor.isOwner ||
      coverActor.uuid === resolution.targetUuid ||
      coverActor.uuid === attacker.uuid)
  )
    throw new Refusal(loc`Choose the cover, separate from attacker and protected target.`);
  let criticalTarget = null,
    criticalName = resolution.targetName,
    criticalRole = null;
  if (initial.directHits === 0) {
    criticalName = coverActor?.name ?? input?.name;
    criticalTarget =
      coverActor && ["agent", "npc"].includes(coverActor.type)
        ? characterTargetPlan(
            {
              uuid: coverActor.uuid,
              type: coverActor.type,
              npcType: coverActor.system.npcType,
              createdTime: coverActor._stats?.createdTime
            },
            { targetCharacterType: coverActor.system.npcType === "animal" ? input.characterType : "" }
          )
        : characterTargetPlan(null, {
            targetCharacterType: coverActor ? "object" : input?.characterType,
            targetName: criticalName
          });
    criticalRole = criticalTarget.characterType === "object" ? null : targetRoleCriticalRules(coverActor?.system);
  }
  const coverCleave =
    attacker.system.activeFeatNames?.includes("Cleave Mastery") &&
    finesseCriticalEligible(check) &&
    criticalTarget?.standard
      ? 1
      : 0;
  // The declared target's role is taken off by what it changed (it stops at 20, p.447), then the cover's own role
  // is applied the same way.
  const declaredRole = check.attackContext?.targetRole ?? null,
    recordedBase = check.attackContext?.baseThreat,
    declaredShift = Number.isSafeInteger(recordedBase)
      ? threatAgainstRole(recordedBase, declaredRole) - recordedBase
      : (declaredRole?.threatRangeReduction ?? 0);
  const threat =
    initial.directHits === 0 && check.threat > 0
      ? threatAgainstRole(check.threat - declaredShift, criticalRole) +
        (check.attackContext?.cleaveThreatIncrease ?? 0) -
        coverCleave
      : check.threat;
  const next = { ...check, ...(threat === undefined ? {} : { threat }) };
  const basis = coverInterceptionBasis(next, initial);
  const pending = {
    version: 1,
    id: foundry.utils.randomID(),
    basis,
    criticalTarget,
    criticalName,
    criticalActorUuid: coverActor?.uuid ?? null,
    criticalRole,
    npcDefenseReviewId
  };
  await queueResources(
    [attacker],
    async () => {
      check = checkOf(message);
      if (!sameValues(ruledOn(check), ruledOn(original)) || check.resolved || check.superseded)
        throw new Refusal(loc`The attack changed while its cover contact was being confirmed.`);
      if ((attacker.flags?.spycraft2?.attackDamageHits?.[message.id]?.slots ?? []).some(r => r.state !== "cancelled"))
        throw new Refusal(loc`Keep this attack's original damage; the GC must review its existing history.`);
      await message.update({
        "flags.spycraft2.coverAwaiting": pending,
        "flags.spycraft2.successConfirmed": null,
        "flags.spycraft2.threatConfirmed": false,
        "flags.spycraft2.errorConfirmed": false,
        ...(threat === undefined ? {} : { "flags.spycraft2.threat": threat }),
        "flags.spycraft2.attackResolution": {
          ...resolution,
          hit: basis.directHits > 0,
          hits: basis.directHits,
          hitsCover: true
        }
      });
    },
    { messages: [message] }
  );
  return confirmPreparedCover(message, attacker);
}

export async function confirmPreparedCover(message, attacker) {
  requireGC();
  const check = checkOf(message),
    pending = check.coverAwaiting;
  validateCoverAttackBasis(check, pending?.basis);
  if (check.coverContactConfirmed !== pending.id) {
    const confirmed = await attacker.confirmCheckOutcome(message, {
      succeeded: true,
      coverReviewId: pending.id,
      ...(pending.npcDefenseReviewId ? { npcDefenseReviewId: pending.npcDefenseReviewId } : {})
    });
    if (!confirmed && checkOf(message).successConfirmed !== true) return null;
    await message.update({ "flags.spycraft2.coverContactConfirmed": pending.id });
  }
  if (pending.npcDefenseReviewId && checkOf(message).npcDefensePending)
    await message.update({
      "flags.spycraft2.gcPostHitDefense": checkOf(message).npcDefensePending.final.gcDefenseBoost,
      ...Object.fromEntries([deletionEntry("flags.spycraft2.npcDefensePending")])
    });
  return pending;
}

/** Freeze the actual once-per-hit cards before the GC uses them for cover saves. */
export async function originalCoverDamage(message, attacker) {
  requireGC();
  return queueResources(
    [attacker],
    async () => {
      const check = checkOf(message),
        pending = check.coverAwaiting;
      validateCoverAttackBasis(check, pending?.basis);
      const ledger = attacker.flags?.spycraft2?.attackDamageHits?.[message.id];
      const rows = [];
      for (let index = 1; index <= pending.basis.potentialHits; index++) {
        const slot = ledger?.slots?.find(r => r.index === index && r.state !== "cancelled");
        const card = slot?.messageUuid ? await fromUuid(slot.messageUuid) : null;
        const c = checkOf(card);
        if (
          slot?.state !== "posted" ||
          !c ||
          c.sourceAttack?.claimId !== slot.claimId ||
          c.sourceAttack?.uuid !== message.uuid ||
          c.actorUuid !== attacker.uuid ||
          !Number.isSafeInteger(c.effectiveTotal) ||
          c.damageApplicationStarted
        )
          throw new Refusal(
            loc`Finish or recover each original damage card before reviewing cover saves. Do not roll replacement damage.`
          );
        rows.push({
          index,
          damageUuid: card.uuid,
          originalDamage: c.effectiveTotal,
          sourceEvidence: JSON.stringify(c)
        });
      }
      for (const row of rows) {
        const card = await fromUuid(row.damageUuid);
        if (JSON.stringify(checkOf(card)) !== row.sourceEvidence)
          throw new Refusal(loc`A damage card changed before its cover-save review.`);
        await card.update({ "flags.spycraft2.coverDamageFrozen": pending.id });
      }
      return rows;
    },
    { messages: [message] }
  );
}

/** GC records actual saves and remaining damage; the saved original dice are never evaluated again. */
/** The note a cover row records: the GC's own words, or, left empty, what the GC chose. */
function coverRowNote(values, index) {
  const typed = String(values[`note${index}`] ?? "").trim();
  if (typed) return typed;
  const result = values[`result${index}`];
  if (result === "held") return loc`Cover stopped the shot (no further record).`;
  if (result === "penetrated")
    return loc`Shot penetrated the cover, ${Number(values[`remaining${index}`]) || 0} damage left (no further record).`;
  return "";
}

/** The outcome a cover save points the review to: a save that holds stops the shot, one that fails lets it through. */
export const coverSaveOutcome = passed => (passed ? "held" : "penetrated");

/**
 * What the cover review still needs before it can be recorded, all named at once with the first control owed (for
 * the keyboard on a refused press, XG9-01), or null when nothing is owed. A shot through the cover needs the damage
 * left typed in: 0 is never assumed for it. Direct hits are not reviewed.
 */
export function coverReviewOwed(rows, directHits, values) {
  const owed = [];
  let field = "";
  const owe = (name, reason) => {
    field ||= name;
    owed.push(reason);
  };
  for (const row of rows) {
    if (row.index <= directHits) continue;
    if (!values[`result${row.index}`])
      owe(`result${row.index}`, loc`Shot ${row.index}: choose whether the cover stopped it or it penetrated.`);
    else if (
      values[`result${row.index}`] === "penetrated" &&
      String(values[`remaining${row.index}`] ?? "").trim() === ""
    )
      owe(`remaining${row.index}`, loc`Shot ${row.index} penetrated: enter the damage remaining after cover.`);
  }
  if (values.confirmed !== true) owe("confirmed", loc`Tick the box to confirm the saves were reviewed.`);
  return owed.length ? { reason: owed.join(" "), field } : null;
}

/** Roll a declared contact's save against the frozen original damage, leaving penetration to the GC. */
export async function rollCoverSaveInReview(message, pending, row, { bonus, dc }, report = {}) {
  requireGC();
  if (!Number.isSafeInteger(bonus) || !Number.isSafeInteger(dc) || dc < 1)
    throw new Refusal(loc`Enter a whole cover save bonus and a positive whole DC, including the agreed adjustments.`);
  const valid = async () => {
    const damage = checkOf(await fromUuid(row.damageUuid));
    if (
      !sameValues(checkOf(message).coverAwaiting, pending) ||
      checkOf(message).coverInterception?.state === "complete" ||
      row.index <= pending.basis.directHits ||
      damage?.effectiveTotal !== row.originalDamage ||
      damage.coverDamageFrozen !== pending.id ||
      damage.damageApplicationStarted
    )
      throw new Refusal(loc`The original damage or cover review changed. Reopen the review before rolling a save.`);
  };
  await valid();
  const roll = await new Roll("1d20 + @bonus", { bonus }).evaluate();
  await valid();
  // For the review dialog, which sets the outcome the save points to.
  report.passed = roll.total >= dc;
  const summary = loc`Cover save ${roll.total} vs DC ${dc}: ${roll.total >= dc ? loc`passed` : loc`failed`}.`;
  // To the attack's own recipients; a secret attack with none listed goes to the GCs.
  const audience = followUpAudience(message);
  await roll.toMessage(
    {
      speaker: { alias: pending.criticalName || loc`Cover` },
      flavor: esc(loc`Shot ${row.index}: ${summary}`),
      ...audience.data,
      flags: {
        spycraft2: {
          coverSaveFor: {
            attackUuid: message.uuid,
            damageUuid: row.damageUuid,
            reviewId: pending.id,
            shot: row.index,
            bonus,
            dc,
            total: roll.total
          }
        }
      }
    },
    audience.options
  );
  return summary;
}

export async function reviewCoverSaves(message, attacker, { input } = {}) {
  requireGC();
  const pending = structuredClone(checkOf(message).coverAwaiting),
    originals = await originalCoverDamage(message, attacker);
  const previous = checkOf(message).coverInterception?.record;
  if (!input) {
    // The same rows the record is built from: an entry the record would refuse keeps the dialog open with the reason.
    const rowsFrom = values =>
      originals.map(row => ({
        damageUuid: row.damageUuid,
        originalDamage: row.originalDamage,
        result: row.index <= pending.basis.directHits ? "direct" : values[`result${row.index}`],
        remainingDamage:
          row.index <= pending.basis.directHits
            ? Math.max(0, row.originalDamage)
            : Number(values[`remaining${row.index}`]),
        note: row.index <= pending.basis.directHits ? "" : coverRowNote(values, row.index)
      }));
    // A character recorded as the cover saves as a character: its row leads with that, not the scenery DC.
    let coverCharacter = null;
    try {
      const actor = pending.criticalActorUuid ? fromUuidSync(pending.criticalActorUuid) : null;
      coverCharacter = actor?.actor ?? actor;
    } catch {
      coverCharacter = null;
    }
    const specialCover =
      !!coverCharacter &&
      (coverCharacter.type === "agent" || (coverCharacter.type === "npc" && npcIsSpecial(coverCharacter)));
    const saveLine = row =>
      specialCover
        ? loc`${coverCharacter.name} is the cover: a special character, so it makes its Damage save with Constitution (p.345).`
        : loc`Item or scenery cover: Damage save DC ${damageSaveDC(row.originalDamage)} before DR, adjusted for AP, Strength, blast and criticals (p.224). A special character uses Constitution (p.345).`;
    input = await systemDialog.input({
      window: { title: loc`Review cover` },
      position: { width: 560 },
      rejectClose: false,
      render: (event, dialog) => {
        const root = dialog?.element ?? event?.target;
        for (const button of root?.querySelectorAll?.("button[data-cover-save]") ?? []) {
          button.addEventListener("click", async () => {
            if (button.disabled) return;
            const index = Number(button.dataset.coverSave),
              row = originals.find(row => row.index === index);
            const bonus = root.querySelector(`[name="coverBonus${index}"]`),
              dc = root.querySelector(`[name="coverDC${index}"]`);
            const status = root.querySelector(`[data-cover-save-status="${index}"]`);
            button.disabled = true;
            let next = null;
            try {
              if (!bonus?.value?.trim() || !dc?.value?.trim())
                throw new Refusal(loc`Enter the cover save bonus and DC first.`);
              const report = {};
              const summary = await rollCoverSaveInReview(
                message,
                pending,
                row,
                { bonus: Number(bonus.value), dc: Number(dc.value) },
                report
              );
              if (status) status.textContent = summary;
              // A save that holds stops the shot and one that fails lets it through (p.345): the outcome follows the
              // first save, and stays the GC's to change (a second contact, a ruling).
              const outcome = root.querySelector(`select[name="result${index}"]`),
                amount = root.querySelector(`input[name="remaining${index}"]`);
              if (outcome && !outcome.value) {
                outcome.value = coverSaveOutcome(report.passed);
                outcome.dispatchEvent(new Event("change", { bubbles: true }));
              }
              // The keyboard goes to what is still owed: the damage left, else the outcome.
              const tick = root.querySelector('input[name="confirmed"]');
              next =
                outcome?.value === "penetrated" && amount && !amount.value
                  ? amount
                  : tick && !tick.checked
                    ? tick
                    : outcome;
              const note = root.querySelector(`[name="note${index}"]`);
              if (note) {
                note.value = [note.value.trim(), summary].filter(Boolean).join("\n");
                note.dispatchEvent(new Event("input", { bubbles: true }));
              }
              button.textContent = loc`Roll another contact save`;
            } catch (error) {
              if (status) status.textContent = error.message;
              refuse(error.message);
            } finally {
              button.disabled = false;
              // The press never leaves the focus on the page: the next field, else the button itself.
              (next ?? button).focus?.({ preventScroll: false });
            }
          });
        }
        // A shot the cover stopped has nothing left: its amount is 0 and locked, and an amount typed for a
        // penetrating shot comes back if the outcome is switched back.
        for (const select of root?.querySelectorAll?.('select[name^="result"]') ?? []) {
          const amount = root.querySelector(`input[name="remaining${select.name.slice(6)}"]`);
          if (!amount) continue;
          let draft = amount.value;
          const follow = () => {
            if (select.value === "held") {
              if (!amount.readOnly) draft = amount.value;
              amount.value = "0";
              amount.readOnly = true;
            } else if (amount.readOnly) {
              amount.readOnly = false;
              amount.value = draft === "0" ? "" : draft;
            }
          };
          select.addEventListener("change", follow);
          follow();
        }
        return holdUntilValid(root, values => {
          const owed = coverReviewOwed(originals, pending.basis.directHits, values);
          if (owed) return owed;
          try {
            const record = coverInterceptionPlan(pending.basis, rowsFrom(values), { id: pending.id, confirmed: true });
            if (coveredAttackOutcome(record).needsCoverReview.length)
              return loc`Choose an outcome and the damage remaining for every shot.`;
            return null;
          } catch (error) {
            return error.message;
          }
        });
      },
      ok: { label: loc`Record cover results` },
      content: optionsMarkup({
        fields: [
          {
            note: loc`Per shot, list the cover hit in order, each Damage save and the damage through. A special character as cover saves with Con (p.345); scenery and items: p.224.`
          },
          ...originals.map(row => {
            const direct = row.index <= pending.basis.directHits,
              saved = previous?.rows?.[row.index - 1];
            return {
              fieldset: loc`Shot ${row.index}: original damage ${row.originalDamage}`,
              fields: direct
                ? [{ note: loc`Direct hit: full original damage reaches the protected target.` }]
                : [
                    ...(row.originalDamage > 0
                      ? [
                          { note: saveLine(row) },
                          {
                            number: `coverBonus${row.index}`,
                            label: loc`Cover save bonus`,
                            step: 1,
                            value:
                              specialCover && Number.isSafeInteger(coverCharacter.system?.abilities?.con?.value)
                                ? coverCharacter.system.abilities.con.value
                                : ""
                          },
                          {
                            number: `coverDC${row.index}`,
                            label: loc`Damage save DC`,
                            min: 1,
                            step: 1,
                            value: damageSaveDC(row.originalDamage)
                          },
                          {
                            note: loc`Enter both after adjustments: the bonus with the cover's own modifiers, the DC after DR. Save bonuses for scenery and items: p.224.`,
                            className: "hint"
                          },
                          raw(`<button type="button" data-cover-save="${row.index}">${loc`Roll cover save`}</button>`),
                          raw(`<p role="status" data-cover-save-status="${row.index}"></p>`),
                          {
                            note: loc`Roll each contact in order, then choose the cover outcome and damage remaining. This save does not apply damage to the cover.`,
                            className: "hint"
                          }
                        ]
                      : []),
                    {
                      select: `result${row.index}`,
                      label: loc`Cover outcome`,
                      blank: loc`Choose outcome…`,
                      selected: saved?.result,
                      options: [
                        ["held", loc`Cover stopped the shot`],
                        ["penetrated", loc`Shot penetrated all intervening cover`]
                      ]
                    },
                    {
                      number: `remaining${row.index}`,
                      label: loc`Damage remaining after cover`,
                      min: 0,
                      max: Math.max(0, row.originalDamage),
                      step: 1,
                      value: saved?.remainingDamage ?? ""
                    },
                    // Folded away unless it already holds something: the dialog's last tick stays in view.
                    raw(
                      `<details${saved?.note ? " open" : ""}><summary>${loc`Contacts, save results and cover damage record (optional)`}</summary><textarea name="note${row.index}" maxlength="2048" aria-label="${esc(loc`Contacts, save results and cover damage record (optional)`)}">${esc(saved?.note ?? "")}</textarea></details>`
                    )
                  ]
            };
          }),
          { check: "confirmed", label: loc`Saves and original damage reviewed; no replacement damage rolled.` }
        ]
      })
    });
    if (!input) return null;
  }
  const rows = originals.map(row => ({
    damageUuid: row.damageUuid,
    originalDamage: row.originalDamage,
    result: row.index <= pending.basis.directHits ? "direct" : input[`result${row.index}`],
    remainingDamage:
      row.index <= pending.basis.directHits ? Math.max(0, row.originalDamage) : Number(input[`remaining${row.index}`]),
    // The record is optional for the GC: left empty, it says what the GC chose.
    note: row.index <= pending.basis.directHits ? "" : coverRowNote(input, row.index)
  }));
  const record = coverInterceptionPlan(pending.basis, rows, { id: pending.id, confirmed: input.confirmed === true });
  if (coveredAttackOutcome(record).needsCoverReview.length)
    throw new Refusal(loc`Finish every intercepted shot's cover-save review.`);
  await queueResources(
    [attacker],
    async () => {
      if (
        !sameValues(checkOf(message).coverAwaiting, pending) ||
        checkOf(message).coverInterception?.state === "complete"
      )
        throw new Refusal(loc`This cover review changed or already finished.`);
      for (const row of originals) {
        const c = checkOf(await fromUuid(row.damageUuid));
        if (
          c?.effectiveTotal !== row.originalDamage ||
          c.coverDamageFrozen !== pending.id ||
          c.damageApplicationStarted
        )
          throw new Refusal(loc`Keep the original frozen damage cards for this cover review.`);
      }
      await message.update({
        "flags.spycraft2.coverInterception": { state: "reviewed", record, reviewerId: game.user.id }
      });
    },
    { messages: [message] }
  );
  return record;
}
