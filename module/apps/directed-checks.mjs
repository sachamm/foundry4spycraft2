import {
  directedDeclarationPlan,
  directedOutcomePlan,
  directedBenefitActive,
  directedBenefitPlan
} from "../rules/directed-checks.mjs";
import { directedContext } from "../rules/directed-skill-terms.mjs";
import { checkFocus } from "../rules/check-identity.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { rollEvidence } from "../rules/outcomes.mjs";
import { stable } from "../rules/equal.mjs";
import { queueResources } from "../services/transactions.mjs";
import { gcDiceStatus, spendGCDice } from "../services/gc-dice.mjs";
import { formDialog, fieldMarkup, raw } from "./dialog-kit.mjs";
import { queueRuleState } from "./rule-resource-scope.mjs";
import { withUndo } from "./undo.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { esc } from "../html.mjs";
import { loc } from "../i18n.mjs";
import { isLeadGM } from "../writers.mjs";

const gm = () => {
  if (!game.user?.isGM) throw Error(loc`The GC runs directed teaching checks.`);
};
const people = () => [...game.actors].filter(a => a.type === "agent" && a.isOwner);
const benefits = actor => actor.flags?.spycraft2?.directedBenefits ?? {};
const marks = actor => actor.flags?.spycraft2?.directedReceipts ?? {};
const randomID = () => foundry.utils.randomID();
const same = (a, b) => stable(a) === stable(b);
const messages = () => [...(game.messages ?? [])];
const resolveMessage = uuid => globalThis.fromUuidSync?.(uuid) ?? messages().find(m => m.uuid === uuid);
const leases = new WeakMap();
const activeAttempts = new Map();

function expertise(actor) {
  const cls = actor.items.find(i => i.type === "class" && i.system.identifier === "virtuoso");
  if (!cls) return [];
  return [
    {
      skillKey: cls.system.keySkill,
      focus: CONFIG.SPYCRAFT.skills[cls.system.keySkill]?.focus ? cls.system.keyFocus : null
    },
    { skillKey: "profession", focus: cls.system.professionFocus }
  ];
}

export async function startDirectedCheck(input = {}) {
  gm();
  let tutor = input.tutorUuid ? await fromUuid(input.tutorUuid) : null;
  if (!tutor) {
    const choice = await formDialog({
      title: loc`Directed checks`,
      ok: loc`Continue`,
      fields: [
        {
          select: "mode",
          label: loc`Action`,
          options: [
            ["teach", loc`Teach a task`],
            ["review", loc`Review interrupted benefit`]
          ]
        },
        {
          select: "tutorUuid",
          label: loc`Character`,
          blank: loc`Choose a character`,
          options: people().map(a => [a.uuid, characterName(a)])
        }
      ]
    });
    if (!choice) return null;
    tutor = await fromUuid(choice.tutorUuid);
    input = { ...input, mode: choice.mode };
  }
  if (!tutor?.isOwner || tutor.type !== "agent") throw Error(loc`Choose an owned agent as the tutor.`);
  if (input.mode === "review") return reviewDirectedBenefit(tutor, input);
  const lessonId = randomID(),
    prepare = values => {
      const [skillKey, checkId] = String(values.skillCheck).split(":"),
        skill = CONFIG.SPYCRAFT.skills[skillKey],
        check = skill?.checks.find(row => row.id === checkId);
      if (!check) throw Error(loc`Choose a listed teaching check.`);
      if (skill.focus && !values.focus?.trim()) throw Error(loc`Name the focus being taught.`);
      return directedDeclarationPlan(
        tutor.system,
        {
          ...values,
          id: lessonId,
          tutorUuid: tutor.uuid,
          skillKey,
          checkId,
          focus: skill.focus ? values.focus.trim() : checkFocus(skillKey, check)
        },
        { fieldOfExpertise: expertise(tutor) }
      );
    };
  if (!input.skillCheck) {
    const choices = Object.entries(CONFIG.SPYCRAFT.skills).flatMap(([key, skill]) =>
      tutor.system.skillTotals?.[key]?.ranks >= 4
        ? skill.checks.map(check => [`${key}:${check.id}`, `${skill.name} / ${check.name}`])
        : []
    );
    if (!choices.length) throw Error(loc`This character has no skill with at least 4 ranks.`);
    input = await formDialog({
      title: loc`Prepare a directed check`,
      ok: loc`Choose roll options`,
      validate: values => {
        try {
          prepare(values);
          return null;
        } catch (error) {
          return error.message;
        }
      },
      fields: [
        { select: "skillCheck", label: loc`Teaching check`, blank: loc`Choose a check`, options: choices },
        { text: "task", label: loc`Exact task being taught`, required: true, maxlength: 300 },
        { text: "focus", label: loc`Focus, when required`, maxlength: 100 },
        { check: "confirmed", label: loc`Teaching takes ten times the ordinary check time` },
        {
          note: loc`The GC rolls in secret. After resolving the check, confirm who watched throughout without taking other actions.`
        }
      ]
    });
    if (!input) return null;
  }
  const declaration = prepare(input);
  return tutor.rollSkill(declaration.skillKey, null, {
    directedTeaching: declaration,
    initialCheck: declaration.checkId
  });
}

async function saveEvent(source, event) {
  try {
    await source.update({ "flags.spycraft2.directedSettlement": event });
  } catch (error) {
    if (!same(source.flags?.spycraft2?.directedSettlement, event)) throw error;
  }
  if (!same(source.flags?.spycraft2?.directedSettlement, event))
    throw Error(loc`Review the original teaching history before resuming.`);
}

async function refreshMessage(source) {
  if (source.constructor.database?.get) {
    const fresh = await source.constructor.database.get(source.constructor, { query: { _id: source.id } });
    if (fresh.length !== 1) throw Error(loc`The original teaching check is unavailable.`);
    source.updateSource(fresh[0].toObject());
  }
}

export async function applyDirectedCheck(source, input = {}) {
  gm();
  const check = source.flags?.spycraft2,
    declaration = check?.directedTeaching;
  if (!source.author?.isGM || !declaration) throw Error(loc`Use an original teaching check posted by a GC.`);
  // An error lets the GC pay action dice for a penalty instead (p.92); a plain failure gives nothing.
  const penalty = !check.successConfirmed && check.errorConfirmed === true;
  if (!check.resolved || check.superseded || (!check.successConfirmed && !penalty))
    throw Error(loc`Resolve the original teaching check as a success first.`);
  const prior = check.directedSettlement;
  if (prior?.state === "completed") return prior;
  const tutor = await fromUuid(declaration.tutorUuid);
  const eligible = people().filter(
    a =>
      a.uuid !== tutor?.uuid &&
      Number.isSafeInteger(a.system.skillTotals?.[declaration.skillKey]?.ranks) &&
      declaration.tutorRanks - a.system.skillTotals[declaration.skillKey].ranks >= 4
  );
  if (!prior && !input.observers) {
    const available = penalty ? gcDiceStatus().value : 0;
    input = await formDialog({
      title: penalty ? loc`Teaching error: penalize the observers` : loc`Record directed-check observers`,
      ok: penalty ? loc`Pay and apply penalty` : loc`Apply teaching benefit`,
      fields: [
        { note: declaration.task },
        ...(penalty
          ? [
              {
                number: "errorDice",
                label: loc`GC action dice to spend (−1 each)`,
                min: 1,
                max: Math.max(1, available),
                value: 1,
                required: true
              },
              { note: loc`Each die spent is a −1 penalty on every identical check until the scene ends.` }
            ]
          : []),
        ...eligible.map((actor, i) => ({ check: `observer${i}`, label: characterName(actor) })),
        { check: "watched", label: loc`Every chosen observer watched the entire check without taking other actions` }
      ]
    });
    if (!input) return null;
    input.observers = eligible.filter((_actor, i) => input[`observer${i}`]).map(a => a.uuid);
  }
  const errorDice = penalty ? Number(prior?.errorDice ?? input.errorDice) : 0;
  if (penalty && (!Number.isSafeInteger(errorDice) || errorDice < 1))
    throw Error(loc`Choose how many GC action dice to spend on the penalty.`);
  const targetUuids = prior?.benefits.map(r => r.recipientUuid) ?? input.observers;
  if (!Array.isArray(targetUuids) || !targetUuids.length) throw Error(loc`Choose at least one eligible observer.`);
  const targets = await Promise.all(targetUuids.map(uuid => fromUuid(uuid)));
  if (targets.some(a => !a?.isOwner || a.type !== "agent")) throw Error(loc`The GC must own each observer.`);
  const basis = rollEvidence(check);
  const prepare = async current => {
    const granted = directedOutcomePlan(
      declaration,
      current,
      targets.map(a => ({
        uuid: a.uuid,
        ranks: a.system.skillTotals[declaration.skillKey]?.ranks,
        watched: input.watched === true
      })),
      { ...current.directedCompleted, sourceUuid: source.uuid },
      { errorDice }
    );
    const event = {
      version: 1,
      id: declaration.id,
      basis,
      state: "applying",
      benefits: granted,
      cards: [],
      ...(penalty ? { errorDice } : {})
    };
    await saveEvent(source, event);
    return event;
  };
  // The dice are paid once, together with the saved plan: a resumed penalty finds the plan and pays nothing again.
  // A second submission that started before the first saved its plan finds that plan here and is refunded.
  const alreadyPaid = Symbol("already paid");
  if (penalty && !prior)
    try {
      await spendGCDice(
        errorDice,
        () =>
          queueResources([tutor, ...targets], async () => {
            gm();
            await refreshMessage(source);
            const current = source.flags.spycraft2;
            if (rollEvidence(current) !== basis || !same(current.directedTeaching, declaration))
              throw Error(loc`The teaching result changed. Review its original card.`);
            if (current.directedSettlement)
              throw Object.assign(Error(loc`This penalty is already paid.`), { alreadyPaid });
            await prepare(current);
          }),
        { purpose: loc`Directed check error penalty`, messageUuid: source.uuid }
      );
    } catch (error) {
      if (error.alreadyPaid !== alreadyPaid) throw error;
    }
  return queueResources([tutor, ...targets], async () => {
    gm();
    await refreshMessage(source);
    const current = source.flags.spycraft2;
    if (rollEvidence(current) !== basis || !same(current.directedTeaching, declaration))
      throw Error(loc`The teaching result changed. Review its original card.`);
    let event = current.directedSettlement;
    if (event?.state === "completed") return event;
    if (!event) event = await prepare(current);
    if (event.basis !== basis) throw Error(loc`The teaching result changed after its benefits were prepared.`);
    for (const target of targets) {
      const record = event.benefits.find(r => r.recipientUuid === target.uuid),
        marker = marks(target)[event.id];
      if (marker) {
        if (marker.sourceUuid !== source.uuid) throw Error(loc`This teaching identifier belongs to another source.`);
        continue;
      }
      const savedCard = event.cards.find(row => row.recipientUuid === target.uuid),
        receiptId = savedCard?.messageId ?? randomID();
      if (!savedCard) {
        event = { ...event, cards: [...event.cards, { recipientUuid: target.uuid, messageId: receiptId }] };
        await saveEvent(source, event);
      }
      let receipt = resolveMessage(`ChatMessage.${receiptId}`);
      const grant = { ...record, sourceUuid: `ChatMessage.${receiptId}` };
      if (!receipt) {
        // The GC's paid penalty is secret: only GCs see its card.
        const viewers = [...game.users]
          .filter(user => user.isGM || (grant.kind !== "penalty" && target.testUserPermission(user, "OWNER")))
          .map(u => u.id);
        receipt = await ChatMessage.create(
          {
            _id: receiptId,
            whisper: viewers,
            content: `<p>${esc(
              grant.kind === "penalty"
                ? loc`Directed-check penalty ${grant.value} for ${characterName(target)}: ${grant.task}.`
                : loc`Directed-check benefit for ${characterName(target)}: ${grant.task}.`
            )}</p>`,
            flags: { spycraft2: { directedGrant: { originalSourceUuid: source.uuid, benefit: grant } } }
          },
          { keepId: true }
        );
      }
      if (!receipt.author?.isGM || !same(receipt.flags.spycraft2.directedGrant?.benefit, grant))
        throw Error(loc`Review the observer's original teaching card.`);
      await withUndo([target], loc`Directed teaching: ${characterName(target)}`, async () => {
        try {
          await target.update({
            [`flags.spycraft2.directedBenefits.${event.id}`]: grant,
            [`flags.spycraft2.directedReceipts.${event.id}`]: { sourceUuid: source.uuid, receiptUuid: receipt.uuid }
          });
        } catch (error) {
          if (marks(target)[event.id]?.sourceUuid !== source.uuid) throw error;
        }
        if (!same(benefits(target)[event.id], grant))
          throw Error(loc`Review whether this observer received the teaching benefit.`);
      });
    }
    event = { ...event, state: "completed" };
    await saveEvent(source, event);
    return event;
  });
}

export function directedBenefitContent(actor, key, user = game.user) {
  const rows = Object.values(benefits(actor)).filter(
    // A paid penalty is secret: only a GC rolling the check secretly can match its task and choose it.
    r =>
      r.skillKey === key &&
      (r.kind !== "penalty" || user?.isGM === true) &&
      directedBenefitActive(r, directedContext(actor.system))
  );
  if (!rows.length) return "";
  const fields = [
    {
      select: "directedBenefitId",
      label: loc`Teaching result`,
      blank: loc`None for this task`,
      optionsHtml: raw(
        rows
          .map(
            r =>
              `<option value="${esc(r.id)}" data-detail="${esc(r.task)}">${esc(r.task.length > 48 ? r.task.slice(0, 47) + "…" : r.task)}</option>`
          )
          .join("")
      )
    },
    ...(rows.some(r => r.kind === "replacement")
      ? [
          { check: "directedUseTutorBonus", label: loc`Use the tutor’s skill bonus (Brain Trust)` },
          { note: loc`Leave clear for the ordinary +2 synergy.` }
        ]
      : []),
    { check: "directedTaskConfirmed", label: loc`This is the identical task, check and focus that was taught` }
  ];
  return `<details><summary>${esc(loc`Directed-check benefit`)}</summary>${fields.map(fieldMarkup).join("")}</details>`;
}

rollPipeline.register({
  id: "directedSkillDialog",
  dialogs: ["skill"],
  order: 9706,
  dialog: ({ actor, key }) => [{ at: 960, html: directedBenefitContent(actor, key) }],
  read: (_ctx, input) => (input.directedBenefitId ? { directedAttemptId: input.directedAttemptId ?? randomID() } : null)
});

rollPipeline.register({
  id: "directedTeachingControl",
  kinds: ["skill"],
  order: 9251,
  flags: ({ options }) => ({
    ...(options.directedBenefit ? { directedBenefit: options.directedBenefit } : {}),
    ...(options.directedTeaching
      ? {
          directedTeaching: options.directedTeaching,
          directedTutorBonus: options.directedTutorBonus,
          rollMode: "blindroll",
          directedCompleted: {
            ...directedContext({
              worldTime: game.time.worldTime,
              usagePeriods: game.settings.get("spycraft2", "usagePeriods")
            })
          }
        }
      : {})
  }),
  chatControls: ({ message, check, user }) =>
    user?.isGM &&
    check.directedTeaching &&
    check.resolved &&
    (check.successConfirmed || check.errorConfirmed === true) &&
    !check.superseded &&
    check.directedSettlement?.state !== "completed"
      ? [
          {
            label: check.successConfirmed
              ? check.directedSettlement
                ? loc`Resume teaching benefits`
                : loc`Apply teaching benefits`
              : check.directedSettlement
                ? loc`Resume teaching penalty`
                : loc`Pay for a teaching penalty`,
            run: () => applyDirectedCheck(message)
          }
        ]
      : null
});

function validateGrant(actor, proof) {
  const record = benefits(actor)[proof.id],
    receipt = resolveMessage(record?.sourceUuid);
  if (!record || record.recipientUuid !== actor.uuid || !receipt?.author?.isGM)
    throw Error(loc`Use an original teaching card issued to this character by a GC.`);
  const { usedBy, ...basis } = record,
    { attemptId, useTutorBonus, ...expected } = proof;
  if (record.kind === "replacement" && typeof useTutorBonus !== "boolean")
    throw Error(loc`Choose the tutor's bonus or the ordinary teaching synergy.`);
  const original = receipt.flags?.spycraft2?.directedGrant?.benefit;
  if (!same(basis, expected) || !same({ ...basis, usedBy: null }, original))
    throw Error(loc`The directed-check benefit or its original card changed.`);
  return record;
}

function originalReplacement(actor, proof, rerollOf) {
  const record = validateGrant(actor, proof),
    seen = new Set();
  let source = resolveMessage(rerollOf);
  while (source && !seen.has(source.uuid)) {
    const c = source.flags?.spycraft2;
    if (
      c?.actorUuid !== actor.uuid ||
      c.checkKind !== "skill" ||
      !same(c.directedBenefit, proof) ||
      (source.uuid === rerollOf && (c.resolved || c.superseded))
    )
      throw Error(loc`Replace only the original skill check that used this teaching benefit.`);
    if (record.usedBy === source.uuid) return true;
    seen.add(source.uuid);
    source = resolveMessage(c.rerollOf);
  }
  throw Error(loc`The replacement check does not own this spent teaching benefit.`);
}

/**
 * The GC's note for a paid teaching penalty (p.92) that might fit a posted check: an observer's check with the same
 * skill, check and focus while the penalty lasts. Whether it is the identical task is the GC's call, so the note gives
 * the taught task and the total with the penalty, and nothing is applied. null when no penalty could fit.
 */
export function teachingPenaltyNotice(message, resolve = uuid => fromUuidSync(uuid)) {
  const check = message?.flags?.spycraft2;
  if (check?.checkKind !== "skill" || check.directedTeaching || check.directedBenefit?.kind === "penalty") return null;
  const actor = check.actorUuid ? resolve(check.actorUuid) : null;
  if (!actor) return null;
  const rows = Object.values(benefits(actor)).filter(r => {
    if (r?.kind !== "penalty" || r.skillKey !== check.skillKey || r.checkId !== check.checkId) return false;
    if ((r.focus ?? "") !== (check.focus ?? "")) return false;
    try {
      return directedBenefitActive(r, directedContext(actor.system));
    } catch {
      return false;
    }
  });
  if (!rows.length) return null;
  const total = Number(check.effectiveTotal);
  return rows
    .map(
      r =>
        `<p>${esc(
          Number.isFinite(total)
            ? loc`Teaching penalty to match by hand: ${characterName(actor)} was taught "${r.task}". If this check is that task, it takes ${r.value} (total ${total + r.value}, not ${total}).`
            : loc`Teaching penalty to match by hand: ${characterName(actor)} was taught "${r.task}". If this check is that task, it takes ${r.value}.`
        )}</p>`
    )
    .join("");
}

/** Whisper the GCs a note when a check might take a paid teaching penalty. Only the lead GC's client posts it. */
export function registerTeachingPenaltyNotices() {
  Hooks.on("createChatMessage", async message => {
    if (!isLeadGM()) return;
    const content = teachingPenaltyNotice(message);
    if (!content) return;
    await ChatMessage.create({
      speaker: { alias: loc`Directed check` },
      whisper: [...game.users].filter(user => user.isGM).map(user => user.id),
      content
    });
  });
}

export function validateDirectedRoll({ actor, options = {}, checkKind, skillKey, checkId, checkMethod }) {
  const teaching = options.directedTeaching;
  if (teaching) {
    gm();
    const current = directedDeclarationPlan(
      actor.system,
      { ...teaching, confirmed: true },
      { fieldOfExpertise: expertise(actor) }
    );
    if (
      !same(current, teaching) ||
      checkKind !== "skill" ||
      skillKey !== teaching.skillKey ||
      checkId !== teaching.checkId ||
      checkMethod !== "roll" ||
      String(options.focus ?? "") !== teaching.focus ||
      options.rollMode !== "blindroll"
    )
      throw Error(loc`The tutor, teaching task, focus or secret roll changed. Prepare the directed check again.`);
  }
  const proof = options.directedBenefit;
  if (!proof) return;
  const record = validateGrant(actor, proof);
  // A paid teaching penalty is secret: only a GC may choose it, and only on a roll players cannot see.
  if (record.kind === "penalty") {
    gm();
    if (options.rollMode !== "blindroll")
      throw Error(loc`A teaching penalty is secret: roll this check blind, so only GCs see it.`);
  }
  if (
    checkKind !== "skill" ||
    skillKey !== record.skillKey ||
    checkId !== record.checkId ||
    String(options.focus ?? "") !== record.focus
  )
    throw Error(loc`This teaching benefit belongs to a different skill check or focus.`);
  if (options.rerollOf && record.kind !== "penalty") {
    originalReplacement(actor, proof, options.rerollOf);
    return;
  }
  directedBenefitPlan({ ...record, usedBy: null }, directedContext(actor.system), {
    skillKey,
    checkId,
    focus: options.focus ?? "",
    identicalTask: true
  });
  if (record.kind !== "penalty") {
    const lease = leases.get(options.directedBenefitLease);
    if (lease?.actor !== actor || lease.attemptId !== proof.attemptId || record.usedBy !== proof.attemptId)
      throw Error(loc`Reserve this teaching benefit through its original skill-check workflow.`);
  }
}

export async function withDirectedBenefit(actor, proof, perform) {
  const lease = {};
  await queueRuleState(actor, async () => {
    const record = validateGrant(actor, proof);
    directedBenefitPlan(record, directedContext(actor.system), {
      skillKey: record.skillKey,
      checkId: record.checkId,
      focus: record.focus,
      identicalTask: true
    });
    try {
      await actor.update({ [`flags.spycraft2.directedBenefits.${proof.id}.usedBy`]: proof.attemptId });
    } catch (error) {
      if (benefits(actor)[proof.id]?.usedBy !== proof.attemptId) throw error;
    }
  });
  leases.set(lease, { actor, attemptId: proof.attemptId });
  activeAttempts.set(actor.uuid + ":" + proof.attemptId, lease);
  const posted = () =>
    messages().find(
      m =>
        m.flags?.spycraft2?.actorUuid === actor.uuid &&
        m.flags.spycraft2.checkKind === "skill" &&
        same(m.flags.spycraft2.directedBenefit, proof)
    );
  const settle = async receipt =>
    queueRuleState(actor, async () => {
      if (benefits(actor)[proof.id]?.usedBy !== proof.attemptId)
        throw Error(loc`The reserved teaching benefit changed. The GC must review the original skill check.`);
      const usedBy = receipt?.uuid ?? null;
      try {
        await actor.update({ [`flags.spycraft2.directedBenefits.${proof.id}.usedBy`]: usedBy });
      } catch (error) {
        if (benefits(actor)[proof.id]?.usedBy !== usedBy) throw error;
      }
    });
  try {
    const result = await perform(lease),
      receipt = posted();
    await settle(receipt);
    return receipt ?? result;
  } catch (error) {
    const receipt = posted();
    try {
      await settle(receipt);
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], loc`Review the interrupted teaching benefit before another check.`);
    }
    if (receipt) return receipt;
    throw error;
  } finally {
    leases.delete(lease);
    activeAttempts.delete(actor.uuid + ":" + proof.attemptId);
  }
}

export async function reviewDirectedBenefit(actor, input = {}) {
  gm();
  if (!actor?.isOwner) throw Error(loc`The GC must own the observer.`);
  const pending = Object.values(benefits(actor)).filter(
    r => typeof r.usedBy === "string" && !r.usedBy.startsWith("ChatMessage.")
  );
  if (!input.benefitId) {
    if (!pending.length) throw Error(loc`No interrupted teaching benefit needs review for this character.`);
    input = await formDialog({
      title: loc`Review interrupted teaching check`,
      ok: loc`Review benefit`,
      fields: [
        { select: "benefitId", label: loc`Teaching task`, options: pending.map(r => [r.id, r.task]) },
        {
          check: "confirmed",
          label: loc`Nobody is still rolling this check, and the original cards have been reviewed`
        }
      ]
    });
    if (!input) return null;
  }
  if (input.confirmed !== true) throw Error(loc`Confirm the interrupted check is no longer running.`);
  const original = benefits(actor)[input.benefitId];
  if (!original?.usedBy || original.usedBy.startsWith("ChatMessage."))
    throw Error(loc`This teaching benefit has no interrupted reservation.`);
  return queueRuleState(actor, async () => {
    if (!same(benefits(actor)[input.benefitId], original))
      throw Error(loc`The teaching benefit changed during review.`);
    if (activeAttempts.has(actor.uuid + ":" + original.usedBy)) throw Error(loc`This skill check is still running.`);
    const { usedBy, ...basis } = original,
      proof = { ...basis, attemptId: usedBy, ...(original.kind === "replacement" ? { useTutorBonus: false } : {}) };
    validateGrant(actor, proof);
    const posted = messages().find(
      m =>
        m.flags?.spycraft2?.actorUuid === actor.uuid &&
        m.flags.spycraft2.checkKind === "skill" &&
        m.flags.spycraft2.directedBenefit?.id === original.id &&
        m.flags.spycraft2.directedBenefit?.attemptId === usedBy
    );
    if (posted) validateGrant(actor, posted.flags.spycraft2.directedBenefit);
    return withUndo([actor], loc`Review directed-check benefit: ${characterName(actor)}`, async () => {
      await actor.update({ [`flags.spycraft2.directedBenefits.${original.id}.usedBy`]: posted?.uuid ?? null });
      return { posted: posted?.uuid ?? null, released: !posted };
    });
  });
}

rollPipeline.register({ id: "directedRollValidation", order: 9252, validate: validateDirectedRoll });
rollPipeline.register({
  id: "directedBenefitLease",
  order: 12,
  acquire({ actor, options }) {
    const proof = options.directedBenefit;
    if (!proof || proof.kind === "penalty" || options.rerollOf || leases.has(options.directedBenefitLease)) return null;
    return next => withDirectedBenefit(actor, proof, lease => next({ directedBenefitLease: lease }));
  }
});
