import { settleLeasedAttempt } from "../services/message-lookup.mjs";
import { Refusal } from "../error-notices.mjs";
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

const gm = () => {
  if (!game.user?.isGM) throw new Refusal(loc`The GC runs directed teaching checks.`);
};
const people = () => [...(globalThis.game?.actors ?? [])].filter(a => a.type === "agent" && a.isOwner);
const benefits = actor => actor.flags?.spycraft2?.directedBenefits ?? {};
const marks = actor => actor.flags?.spycraft2?.directedReceipts ?? {};
const randomID = () => foundry.utils.randomID();
const same = (a, b) => stable(a) === stable(b);
const messages = () => [...(game.messages ?? [])];
const resolveMessage = uuid => globalThis.fromUuidSync?.(uuid) ?? messages().find(m => m.uuid === uuid);
const leases = new WeakMap();
const activeAttempts = new Map();

/** Teaching checks an actor is eligible to teach (skills with at least 4 ranks, p.92). */
export function eligibleDirectedChecks(actor) {
  if (!actor?.system) return [];
  return Object.entries(globalThis.CONFIG?.SPYCRAFT?.skills ?? {}).flatMap(([key, skill]) =>
    actor.system.skillTotals?.[key]?.ranks >= 4
      ? (skill.checks ?? []).map(check => [`${key}:${check.id}`, `${skill.name} / ${check.name}`])
      : []
  );
}

/**
 * Select eligible owned agent tutors and preselect a uniquely eligible controlled tutor (or sole eligible tutor).
 */
export function selectDirectedTutor({ actors = null, controlledTokens = null, tutorUuid = "" } = {}) {
  const controlled = [...(controlledTokens ?? globalThis.canvas?.tokens?.controlled ?? [])]
    .map(token => token?.actor)
    .filter(a => a?.type === "agent" && a.isOwner);
  // Merge world actors and controlled synthetic token actors by UUID so any preselected token is resolvable.
  const pool = [
    ...new Map(
      [...(actors ?? people()), ...controlled]
        .filter(a => a?.type === "agent" && a.isOwner && a.uuid)
        .map(a => [a.uuid, a])
    ).values()
  ];
  const eligible = pool.filter(a => eligibleDirectedChecks(a).length > 0);
  if (tutorUuid) {
    const match = eligible.find(a => a.uuid === tutorUuid) ?? pool.find(a => a.uuid === tutorUuid) ?? null;
    if (match)
      return {
        eligible: eligible.includes(match) ? eligible : [match, ...eligible],
        preselected: match,
        reason: "explicit"
      };
  }
  const controlledEligible = [
    ...new Map(controlled.filter(a => eligibleDirectedChecks(a).length > 0).map(a => [a.uuid, a])).values()
  ];
  if (controlledEligible.length === 1) {
    return { eligible, preselected: controlledEligible[0], reason: "controlled" };
  }
  if (eligible.length === 1) {
    return { eligible, preselected: eligible[0], reason: "sole-eligible" };
  }
  return { eligible, preselected: null, reason: eligible.length ? "ambiguous" : "none" };
}

/** Interrupted directed-check benefit reservations awaiting GC review across owned agents. */
export function pendingDirectedReviews(actors = people()) {
  const rows = [];
  for (const actor of actors) {
    for (const benefit of Object.values(benefits(actor))) {
      if (typeof benefit?.usedBy === "string" && !benefit.usedBy.startsWith("ChatMessage.")) {
        rows.push({ actor, benefit });
      }
    }
  }
  return rows;
}

function expertise(actor) {
  const cls = actor.items?.find?.(i => i.type === "class" && i.system.identifier === "virtuoso");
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
  if (input.mode === "review") {
    if (!tutor) {
      const pending = pendingDirectedReviews();
      if (!pending.length) throw new Refusal(loc`No interrupted teaching benefit needs review.`);
      if (pending.length === 1) {
        return reviewDirectedBenefit(pending[0].actor, { ...input, benefitId: pending[0].benefit.id });
      }
      const pick = await formDialog({
        title: loc`Review interrupted teaching check`,
        ok: loc`Continue`,
        fields: [
          {
            select: "tutorUuid",
            label: loc`Character`,
            options: [...new Map(pending.map(p => [p.actor.uuid, [p.actor.uuid, characterName(p.actor)]])).values()]
          }
        ]
      });
      if (!pick) return null;
      tutor = await fromUuid(pick.tutorUuid);
    }
    if (!tutor?.isOwner || tutor.type !== "agent") throw new Refusal(loc`Choose an owned agent to review.`);
    return reviewDirectedBenefit(tutor, input);
  }

  const selection = selectDirectedTutor({
    actors: tutor ? [tutor, ...people().filter(a => a.uuid !== tutor.uuid)] : people(),
    tutorUuid: tutor?.uuid ?? ""
  });
  if (tutor && (!tutor.isOwner || tutor.type !== "agent")) {
    throw new Refusal(loc`Choose an owned agent as the tutor.`);
  }
  const lessonId = randomID();
  const resolveTutor = values => {
    const uuid = values?.tutorUuid || tutor?.uuid || selection.preselected?.uuid || "";
    return (
      (tutor && tutor.uuid === uuid ? tutor : null) ??
      selection.eligible.find(a => a.uuid === uuid) ??
      people().find(a => a.uuid === uuid) ??
      null
    );
  };
  const prepare = values => {
    const activeTutor = resolveTutor(values);
    if (!activeTutor?.isOwner || activeTutor.type !== "agent") {
      throw new Refusal(loc`Choose an owned agent as the tutor.`);
    }
    const [skillKey, checkId] = String(values.skillCheck ?? "").split(":"),
      skill = CONFIG.SPYCRAFT.skills[skillKey],
      check = skill?.checks.find(row => row.id === checkId);
    if (!check) throw new Refusal(loc`Choose a listed teaching check.`);
    if (skill.focus && !values.focus?.trim()) throw new Refusal(loc`Name the focus being taught.`);
    return {
      tutor: activeTutor,
      declaration: directedDeclarationPlan(
        activeTutor.system,
        {
          ...values,
          id: lessonId,
          tutorUuid: activeTutor.uuid,
          skillKey,
          checkId,
          focus: skill.focus ? values.focus.trim() : checkFocus(skillKey, check)
        },
        { fieldOfExpertise: expertise(activeTutor) }
      )
    };
  };

  if (!input.skillCheck) {
    const initialTutor = tutor ?? selection.preselected ?? selection.eligible[0] ?? null;
    if (!selection.eligible.length) {
      const pending = pendingDirectedReviews();
      if (pending.length) return startDirectedCheck({ mode: "review" });
      throw new Refusal(loc`This character has no skill with at least 4 ranks.`);
    }
    const choices = initialTutor ? eligibleDirectedChecks(initialTutor) : [];
    if (tutor && !choices.length) throw new Refusal(loc`This character has no skill with at least 4 ranks.`);
    const pending = !tutor ? pendingDirectedReviews() : [];
    const showTutorSelect = !tutor;
    const dialogResult = await formDialog({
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
        ...(showTutorSelect
          ? [
              {
                select: "tutorUuid",
                label: loc`Tutor`,
                blank: loc`Choose a tutor`,
                ...(selection.preselected ? { selected: selection.preselected.uuid } : {}),
                options: selection.eligible.map(a => [a.uuid, characterName(a)])
              }
            ]
          : []),
        {
          select: "skillCheck",
          label: loc`Teaching check`,
          blank: loc`Choose a check`,
          ...(choices.length === 1 ? { selected: choices[0][0] } : {}),
          options: choices
        },
        { text: "task", label: loc`Exact task being taught`, required: true, maxlength: 300 },
        { text: "focus", label: loc`Focus, when required`, maxlength: 100 },
        { check: "confirmed", label: loc`Teaching takes ten times the ordinary check time`, required: true },
        {
          note: loc`The GC rolls in secret. After resolving the check, confirm who watched throughout without taking other actions.`
        }
      ],
      dialog: {
        ...(pending.length
          ? {
              buttons: [
                { action: "cancel", label: loc`Cancel` },
                { action: "review", label: loc`Review interrupted benefit`, callback: () => ({ review: true }) }
              ]
            }
          : {}),
        render: (event, app) => {
          const root = app?.element ?? event?.target;
          const tutorSelect = root?.querySelector?.('select[name="tutorUuid"]');
          const checkSelect = root?.querySelector?.('select[name="skillCheck"]');
          const focusInput = root?.querySelector?.('input[name="focus"]');
          const focusRow = focusInput?.closest?.("label");
          const reviewButton = root?.querySelector?.('button[data-action="review"]');
          if (reviewButton) reviewButton.formNoValidate = true;

          const syncFocus = () => {
            const [sk] = String(checkSelect?.value ?? "").split(":");
            const needsFocus = !!globalThis.CONFIG?.SPYCRAFT?.skills?.[sk]?.focus;
            if (focusRow) focusRow.hidden = !needsFocus;
            if (focusInput) focusInput.required = needsFocus;
          };
          tutorSelect?.addEventListener?.("change", () => {
            const picked = selection.eligible.find(a => a.uuid === tutorSelect.value) ?? null;
            const nextChoices = picked ? eligibleDirectedChecks(picked) : [];
            if (checkSelect) {
              const doc = checkSelect.ownerDocument ?? document;
              const blank = doc.createElement("option");
              blank.value = "";
              blank.textContent = loc`Choose a check`;
              checkSelect.replaceChildren(
                blank,
                ...nextChoices.map(([val, lbl]) => {
                  const option = doc.createElement("option");
                  option.value = val;
                  option.textContent = lbl;
                  return option;
                })
              );
              if (nextChoices.length === 1) checkSelect.value = nextChoices[0][0];
            }
            syncFocus();
          });
          checkSelect?.addEventListener?.("change", syncFocus);
          syncFocus();
        }
      }
    });
    if (!dialogResult) return null;
    if (dialogResult.review) return startDirectedCheck({ mode: "review" });
    input = { ...input, ...dialogResult };
  }
  const { tutor: chosenTutor, declaration } = prepare(input);
  return chosenTutor.rollSkill(declaration.skillKey, null, {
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
    throw new Error(loc`Review the original teaching history before resuming.`);
}

async function refreshMessage(source) {
  if (source.constructor.database?.get) {
    const fresh = await source.constructor.database.get(source.constructor, { query: { _id: source.id } });
    if (fresh.length !== 1) throw new Refusal(loc`The original teaching check is unavailable.`);
    source.updateSource(fresh[0].toObject());
  }
}

export async function applyDirectedCheck(source, input = {}) {
  gm();
  const check = source.flags?.spycraft2,
    declaration = check?.directedTeaching;
  if (!source.author?.isGM || !declaration) throw new Refusal(loc`Use an original teaching check posted by a GC.`);
  // An error lets the GC pay action dice for a penalty instead (p.92); a plain failure gives nothing.
  const penalty = !check.successConfirmed && check.errorConfirmed === true;
  if (!check.resolved || check.superseded || (!check.successConfirmed && !penalty))
    throw new Refusal(loc`Resolve the original teaching check as a success first.`);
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
    throw new Refusal(loc`Choose how many GC action dice to spend on the penalty.`);
  const targetUuids = prior?.benefits.map(r => r.recipientUuid) ?? input.observers;
  if (!Array.isArray(targetUuids) || !targetUuids.length)
    throw new Refusal(loc`Choose at least one eligible observer.`);
  const targets = await Promise.all(targetUuids.map(uuid => fromUuid(uuid)));
  if (targets.some(a => !a?.isOwner || a.type !== "agent")) throw new Refusal(loc`The GC must own each observer.`);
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
              throw new Refusal(loc`The teaching result changed. Review its original card.`);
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
      throw new Refusal(loc`The teaching result changed. Review its original card.`);
    let event = current.directedSettlement;
    if (event?.state === "completed") return event;
    if (!event) event = await prepare(current);
    if (event.basis !== basis) throw new Refusal(loc`The teaching result changed after its benefits were prepared.`);
    for (const target of targets) {
      const record = event.benefits.find(r => r.recipientUuid === target.uuid),
        marker = marks(target)[event.id];
      if (marker) {
        if (marker.sourceUuid !== source.uuid)
          throw new Refusal(loc`This teaching identifier belongs to another source.`);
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
        throw new Refusal(loc`Review the observer's original teaching card.`);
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
          throw new Error(loc`Review whether this observer received the teaching benefit.`);
      });
    }
    event = { ...event, state: "completed" };
    await saveEvent(source, event);
    return event;
  });
}

export function directedBenefitContent(actor, key) {
  const rows = Object.values(benefits(actor)).filter(
    // A paid penalty is applied by itself, and is not the player's to choose.
    r => r.skillKey === key && r.kind !== "penalty" && directedBenefitActive(r, directedContext(actor.system))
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
    {
      check: "directedTaskConfirmed",
      label: loc`This is the identical task, check and focus that was taught`,
      required: "directedBenefitId!="
    }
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
    throw new Refusal(loc`Use an original teaching card issued to this character by a GC.`);
  const { usedBy, ...basis } = record,
    { attemptId, useTutorBonus, ...expected } = proof;
  if (record.kind === "replacement" && typeof useTutorBonus !== "boolean")
    throw new Refusal(loc`Choose the tutor's bonus or the ordinary teaching synergy.`);
  const original = receipt.flags?.spycraft2?.directedGrant?.benefit;
  if (!same(basis, expected) || !same({ ...basis, usedBy: null }, original))
    throw new Refusal(loc`The directed-check benefit or its original card changed.`);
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
      throw new Refusal(loc`Replace only the original skill check that used this teaching benefit.`);
    if (record.usedBy === source.uuid) return true;
    seen.add(source.uuid);
    source = resolveMessage(c.rerollOf);
  }
  throw new Refusal(loc`The replacement check does not own this spent teaching benefit.`);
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
      throw new Refusal(loc`The tutor, teaching task, focus or secret roll changed. Prepare the directed check again.`);
  }
  const proof = options.directedBenefit;
  if (!proof) return;
  const record = validateGrant(actor, proof);
  if (
    checkKind !== "skill" ||
    skillKey !== record.skillKey ||
    checkId !== record.checkId ||
    String(options.focus ?? "") !== record.focus
  )
    throw new Refusal(loc`This teaching benefit belongs to a different skill check or focus.`);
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
      throw new Refusal(loc`Reserve this teaching benefit through its original skill-check workflow.`);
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
        throw new Refusal(loc`The reserved teaching benefit changed. The GC must review the original skill check.`);
      const usedBy = receipt?.uuid ?? null;
      try {
        await actor.update({ [`flags.spycraft2.directedBenefits.${proof.id}.usedBy`]: usedBy });
      } catch (error) {
        if (benefits(actor)[proof.id]?.usedBy !== usedBy) throw error;
      }
    });
  return settleLeasedAttempt({
    perform,
    lease,
    posted,
    settle,
    reviewMessage: loc`Review the interrupted teaching benefit before another check.`,
    onFinally: () => {
      leases.delete(lease);
      activeAttempts.delete(actor.uuid + ":" + proof.attemptId);
    }
  });
}

export async function reviewDirectedBenefit(actor, input = {}) {
  gm();
  if (!actor?.isOwner) throw new Refusal(loc`The GC must own the observer.`);
  const pending = Object.values(benefits(actor)).filter(
    r => typeof r.usedBy === "string" && !r.usedBy.startsWith("ChatMessage.")
  );
  if (!input.benefitId) {
    if (!pending.length) throw new Refusal(loc`No interrupted teaching benefit needs review for this character.`);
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
  if (input.confirmed !== true) throw new Refusal(loc`Confirm the interrupted check is no longer running.`);
  const original = benefits(actor)[input.benefitId];
  if (!original?.usedBy || original.usedBy.startsWith("ChatMessage."))
    throw new Refusal(loc`This teaching benefit has no interrupted reservation.`);
  return queueRuleState(actor, async () => {
    if (!same(benefits(actor)[input.benefitId], original))
      throw new Refusal(loc`The teaching benefit changed during review.`);
    if (activeAttempts.has(actor.uuid + ":" + original.usedBy))
      throw new Refusal(loc`This skill check is still running.`);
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
