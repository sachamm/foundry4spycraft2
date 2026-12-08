import { optionsMarkup, raw } from "./dialog-kit.mjs";
import { standardAttackContextInput } from "./standard-attack-context.mjs";
import { loc } from "../i18n.mjs";
import { postedReceipt } from "../services/message-lookup.mjs";
import { withAttackTriggerClaim } from "../services/triggered-attacks.mjs";
import { queueResources } from "../services/transactions.mjs";
import { sameValues as same } from "../rules/equal.mjs";
import { triggerClaimKey } from "../rules/triggered-attacks.mjs";
import { systemDialog } from "./dialog-theme.mjs";
export function finalAttackOptions(input) {
  for (const key of [
    "disarm",
    "oneInAMillion",
    "millionDollarSkill",
    "cunningPlan",
    "tenSecondSolution",
    "brightIdea",
    "additionalUses",
    "additionalCost"
  ])
    if (input[key])
      throw new Error(
        loc`This control resolves one final Standard Attack. Resolve combined class declarations through their normal controls and GC use-count review; other actions cannot be combined.`
      );
  return { ...standardAttackContextInput(input), attackAction: "standard", freeFinalAttack: true };
}
export const finalWeaponReady = w =>
  w?.type === "weapon" && w.system.equipped === true && w.system.carried !== false && !w.system.reserve;

export async function reviewTriggeredAttacks(actor, input = {}) {
  if (!actor?.isOwner || !game.user?.isGM) throw new Error(loc`The owning GC reviews extra-attack claims.`);
  const records = actor.flags?.spycraft2?.triggeredAttacks ?? {};
  if (!Object.keys(records).length) return null;
  if (!Object.hasOwn(input, "key")) {
    const esc = foundry.utils.escapeHTML;
    const sourceName = r =>
      r.name ||
      ({
        cleaveBasics: loc`Cleave`,
        snapShot: loc`Snap Shot`,
        combatInstincts: loc`Combat Instincts`,
        trip: loc`Trip`,
        missTrick: loc`Miss trick`
      }[r.source] ??
        loc`Extra attack`);
    const stateName = state =>
      ({ reserved: loc`Needs review`, committed: loc`Consumed`, void: loc`Unused` })[state] ?? loc`Needs review`;
    input = await systemDialog.input({
      window: { title: loc`Review extra-attack claims` },
      rejectClose: false,
      ok: { label: loc`Record review` },
      content: optionsMarkup({
        fields: [
          {
            note: loc`A claim prevents the same event from granting another extra attack, even if a chat result was deleted. Keep it consumed if the attack rolled. Release it only after confirming no attack rolled. Saved round uses and other conditions have their own review controls.`
          },
          {
            select: "key",
            label: loc`Extra attack`,
            optionsHtml: raw(
              Object.entries(records)
                .map(
                  ([key, record]) =>
                    `<option value="${esc(key)}">${esc(sourceName(record ?? {}))} — ${loc`round ${Number.isSafeInteger(record?.round) ? record.round : "?"}`} (${stateName(record?.state)})</option>`
                )
                .join("")
            )
          },
          raw(
            `<label>${loc`Resolution`} <select name="resolution"><option value="consumed">${loc`Keep consumed: the attack rolled`}</option><option value="unused">${loc`Release unused: no attack rolled`}</option></select></label>`
          ),
          { text: "note", label: loc`Review note`, required: true },
          { check: "confirmed", label: loc`The GC checked the results and confirms this resolution`, agreed: true }
        ]
      })
    });
    if (!input) return null;
  }
  if (!Object.hasOwn(records, input.key)) throw new Error(loc`Choose an existing extra-attack claim.`);
  const expected = structuredClone(records[input.key]);
  return queueResources([actor], async () => {
    if (!actor.isOwner || !game.user?.isGM || !same(actor.flags?.spycraft2?.triggeredAttacks?.[input.key], expected))
      throw new Error(loc`The extra-attack claim or permissions changed. Review it again.`);
    if (
      input.confirmed !== true ||
      typeof input.note !== "string" ||
      !input.note.trim() ||
      !["consumed", "unused"].includes(input.resolution)
    )
      throw new Error(loc`Confirm the attack outcome and add a review note.`);
    if (
      !expected?.id ||
      !expected.source ||
      !expected.triggerMessageUuid ||
      input.key !== triggerClaimKey(expected.source, expected.triggerMessageUuid)
    )
      throw new Error(loc`The extra-attack claim is malformed. Repair its original source before reviewing it.`);
    const posted = postedReceipt(actor, "finalAttack", expected.id);
    if (input.resolution === "unused" && posted)
      throw new Error(loc`The extra attack has a posted result and cannot be released as unused.`);
    const record = {
      ...expected,
      version: 1,
      state: input.resolution === "unused" ? "void" : "committed",
      review: {
        note: input.note.trim(),
        confirmed: true,
        reviewedBy: game.user.id,
        at: Date.now(),
        previous: expected.state
      }
    };
    if (posted) record.messageUuid = posted.uuid;
    try {
      await actor.update({ [`flags.spycraft2.triggeredAttacks.${input.key}`]: record });
    } catch (error) {
      if (!same(actor.flags?.spycraft2?.triggeredAttacks?.[input.key], record)) throw error;
    }
    return record;
  });
}
/** Inside the caller’s reserved resource transaction. A committed chat result must not refund a use. */
export async function postFinalAttack(actor, weaponId, options, receipt, validate) {
  return withAttackTriggerClaim(
    actor,
    receipt,
    check => postClaimedFinalAttack(actor, weaponId, options, receipt, check),
    validate
  );
}

async function postClaimedFinalAttack(actor, weaponId, options, receipt, validate) {
  await validate();
  const posted = () => postedReceipt(actor, "finalAttack", receipt.id);
  try {
    const message = await actor.rollAttack(actor.items.get(weaponId), {
      ...options,
      finalAttack: receipt,
      validateFinalAttack: validate
    });
    if (!message) throw new Error(loc`The final attack was cancelled before posting.`);
    const recorded = posted();
    if (!message.uuid || !recorded || recorded.uuid !== message.uuid)
      throw new Error(loc`The final attack did not post a logged result.`);
    return recorded;
  } catch (error) {
    const message = posted();
    if (message) return message;
    throw error;
  }
}

/**
 * The shared shape of a limited-use final attack: reserve one use of `key`, post the attack, and hand the use back
 * if anything the declaration rested on changed in between. Each ability supplies what is its own.
 *
 * @param {Actor} actor
 * @param {string} key                      The limited-use id, which is also its workflow name
 * @param {object} spec
 * @param {string} spec.weaponId
 * @param {object|((held) => object)} spec.options  Attack options, as finalAttackOptions() returns them; a function
 *                                          receives what `reserve` returned (a lease the roll carries)
 * @param {object|((status) => object)} spec.receipt  Recorded on the attack card; a function receives the reserved
 *                                          use (for a per-combat sequence number)
 * @param {() => boolean|Promise<boolean>} spec.changed  Whether the plan, weapon or trigger differs from what was
 *                                          declared; it may look up a target asynchronously
 * @param {string} spec.changedMessage      The refusal shown when it does, or when the reserved use moved
 * @param {() => void} [spec.check]         Runs first and throws its own refusal; an ability that must act on its
 *                                          own Initiative Count checks the count and ownership here. Abilities
 *                                          differ on this by rule, so there is no default.
 * @param {{id: string, workflow: string}[]} [spec.additionalUses]  Further limited uses taken with this one (a
 *                                          once-per-round allowance beside a per-combat one); each must still be
 *                                          its single reserved use when the attack posts
 * @param {(status) => string} [spec.additionalEpoch]  The period each additional use was reserved in
 * @param {(status, card) => Promise<object|void>} [spec.reserve]  Marks something outside the use as taken by this
 *                                          attack before it posts (the miss card a miss trick answers, a reaction
 *                                          row). It may return: `acquire()` to persist that reservation inside the
 *                                          cleanup block (so a lost-response write is still released); `settle(result)`
 *                                          to record the posted attack there (its return value, if any, replaces the
 *                                          result); `release(error)` to hand it back when the attack did not post, with
 *                                          `releaseFailed` as the refusal if that fails too; `posted()` to find an
 *                                          attack that posted all the same; `validate()` for its own check before the
 *                                          attack posts; `done()` to run once the attack is settled either way (a lease
 *                                          to drop).
 * @param {(post: () => Promise) => Promise} [spec.around]  Wraps the post, for a cost paid with it (an NPC's GC die)
 * @param {object} [spec.useOptions]        Further options for the use itself (messages to queue, an added cost)
 * @param {string} [spec.workflow]          The use's workflow, when it is not `key`
 * @param {(status) => string} [spec.reservedEpoch]  The period the reserved use must still be in (default: the period
 *                                          it was taken in; two-weapon fighting counts per declaration)
 * @param {(card, validate) => Promise} [spec.post]  Posts the attack, when it is not an ordinary final attack (the
 *                                          two-weapon attack carries its own receipt and has no trigger to claim)
 */
export function limitedFinalAttack(
  actor,
  key,
  {
    weaponId,
    options,
    receipt,
    changed,
    changedMessage,
    check,
    additionalUses = [],
    additionalEpoch = null,
    reserve = null,
    around = post => post(),
    useOptions = {},
    workflow = key,
    reservedEpoch = status => status.epoch,
    post = (card, validate, held) =>
      postFinalAttack(actor, weaponId, typeof options === "function" ? options(held) : options, card, validate)
  }
) {
  return actor.useLimitedAbility(
    key,
    async status => {
      const validate = async () => {
        check?.();
        const different = await changed(),
          uses = actor.system.resourceUses ?? {},
          counter = uses[key];
        // The use reserved for this attack must still be the one just taken: same period, one more than before.
        if (different || counter?.epoch !== reservedEpoch(status) || counter.used !== status.used + 1)
          throw new Error(changedMessage);
        for (const extra of additionalUses)
          if (uses[extra.id]?.epoch !== additionalEpoch?.(status) || uses[extra.id].used !== 1)
            throw new Error(changedMessage);
      };
      const card = typeof receipt === "function" ? receipt(status) : receipt;
      const held = (await reserve?.(status, card)) ?? {};
      const checked = async () => {
        await validate();
        await held.validate?.();
      };
      try {
        await held.acquire?.();
        const result = await around(() => post(card, checked, held));
        const settled = await held.settle?.(result);
        return settled ?? result;
      } catch (error) {
        if (!held.release) throw error;
        // Something outside the actor was marked for this attack: keep it if the attack posted after all.
        const posted = held.posted ? held.posted() : postedReceipt(actor, "finalAttack", card.id);
        if (posted) return posted;
        try {
          await held.release(error);
        } catch (cleanup) {
          throw new AggregateError([error, cleanup], held.releaseFailed ?? changedMessage, { cause: cleanup });
        }
        throw error;
      } finally {
        held.done?.();
      }
    },
    { ...useOptions, workflow, ...(additionalUses.length ? { additionalUses } : {}) }
  );
}
