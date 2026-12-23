import { Refusal } from "../error-notices.mjs";
import { optionsMarkup, raw } from "./dialog-kit.mjs";
import { characterName } from "../rules/token-numbers.mjs";
/**
 * Dueling Mastery and Supremacy on attack cards (p.178).
 *
 * - Dueling Supremacy: each melee-weapon hit raises the attacker's Initiative Count by 1. The attacker's resolved hit
 *   offers the change once.
 * - Dueling Mastery: an adjacent opponent who misses the character loses 2 from their Initiative Count. The GC
 *   confirms adjacency by using the control on the opponent's resolved miss against that character, once.
 *
 * Their Defense bonuses are prepared with the character (module/rules/engine.mjs).
 */
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
import {
  recordCountShift,
  reserveCountReview,
  countContextFor,
  countClaims,
  undoCountShift,
  reviewCountShift,
  COUNT_FLAGS
} from "../documents/actor/count-shifts.mjs";
import { handleRelay, registerRelay } from "./gc-relay.mjs";
import { queueResources } from "../services/transactions.mjs";
import { isLeadGM } from "../writers.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { esc } from "../html.mjs";
import { deletionEntry } from "../rules/record-patch.mjs";
import { redrawDrawnCard } from "../chat-redraw.mjs";

const MELEE = ["blunt", "exoticBlunt", "edged", "exoticEdged"];
const pendingKey = (message, flag) => `${message?.flags?.spycraft2?.countContext?.triggerId}-${flag}`;
const queuedRequests = actor => actor?.flags?.spycraft2?.pendingCountShifts ?? {};
const delivering = new Map();
export function expiredCountTrigger(message) {
  const context = message?.flags?.spycraft2?.countContext;
  if (!context?.triggerId) return "";
  const combat = [...(globalThis.game?.combats ?? [])].find(row => row.uuid === context.combatUuid);
  if (!combat?.started)
    return loc`The original combat has ended. Review this Count change with its original round and later actions.`;
  if (combat.round !== context.round)
    return loc`Count change from round ${context.round}: review its original round and later actions.`;
  const own = [...combat.combatants].find(row => row.uuid === context.combatantUuid);
  if (
    own?.flags?.spycraft2?.fluidSettlement?.round === context.round &&
    own.flags.spycraft2.fluidSettlement.state === "complete"
  )
    return loc`Round ${context.round} has already settled. Review this Count change with its later actions.`;
  return "";
}
export function countRequestReason(message, actor, flag) {
  const expired = expiredCountTrigger(message);
  if (expired) return expired;
  const pending = queuedRequests(actor)[pendingKey(message, flag)];
  if (pending?.state === "waiting")
    return globalThis.game?.users?.activeGM
      ? loc`Waiting on the GC's review. The request is kept on the character, so a reload does not lose it.`
      : loc`Queued for the GC. This request survives a reload and will be reviewed when a GC is connected.`;
  return pending?.state === "expired" ? pending.reason : "";
}
export const countRequest = (message, actor, flag) => queuedRequests(actor)[pendingKey(message, flag)];
/** A player's request lives on their character, independently of their browser or GC connection. */
async function queueCountRequest(message, actor, amount, flag, label) {
  if (
    !actor?.isOwner ||
    message.flags?.spycraft2?.actorUuid !== actor.uuid ||
    !COUNT_FLAGS.includes(flag) ||
    flag === "duelingMastery" ||
    !Number.isSafeInteger(amount) ||
    !amount ||
    !message.flags?.spycraft2?.countContext?.triggerId
  )
    throw new Refusal(loc`Use the original owned character’s Count-changing card.`);
  const expired = expiredCountTrigger(message);
  if (expired) throw Error(expired);
  const key = pendingKey(message, flag);
  const result = await queueResources([actor], async () => {
    const existing = queuedRequests(actor)[key];
    if (existing?.state === "waiting") return existing;
    const request = {
      state: "waiting",
      userId: game.user.id,
      context: { ...message.flags.spycraft2.countContext },
      data: { messageId: message.id, actorUuid: actor.uuid, amount, flag, label }
    };
    await actor.update({ [`flags.spycraft2.pendingCountShifts.${key}`]: request });
    return request;
  });
  if (result)
    globalThis.ui?.notifications?.info?.(
      globalThis.game?.users?.activeGM
        ? loc`Count change sent to the GC for review.`
        : loc`Count change queued for the GC; it will be reviewed when a GC is connected.`
    );
  return result;
}
/**
 * A settled request stays on the character only while its card reads it. A recorded request, and one sent to the GC's
 * review, live on as the character's Count claim. A declined request lets its card offer the change again, and an
 * expired one gives its card the reason, for as long as the trigger's round lasts; after that the card states the
 * round itself. A request whose card is gone has nowhere to be read.
 */
const settledAndUnread = request =>
  request?.state !== "waiting" &&
  (!["declined", "expired"].includes(request?.state) ||
    !globalThis.game?.messages?.get?.(request.data?.messageId) ||
    !!expiredCountTrigger(game.messages.get(request.data.messageId)));
const withoutRequests = keys =>
  Object.fromEntries(keys.map(key => deletionEntry(`flags.spycraft2.pendingCountShifts.${key}`)));
/** The lead GC clears the settled requests nothing reads: those just delivered, and those left by earlier versions. */
function clearSettledRequests(actor) {
  if (!Object.values(queuedRequests(actor)).some(settledAndUnread)) return Promise.resolve();
  return queueResources(
    [actor],
    async () => {
      const keys = Object.entries(queuedRequests(actor))
        .filter(([, request]) => settledAndUnread(request))
        .map(([key]) => key);
      if (keys.length) await actor.update(withoutRequests(keys));
    },
    { background: true }
  );
}
/** Reconnect delivery never moves a trigger into a different combat or round. */
export function flushPendingCountShifts(actor) {
  if (!isLeadGM()) return Promise.resolve([]);
  const work = Object.entries(queuedRequests(actor))
    .filter(([, request]) => request.state === "waiting")
    .map(([key, request]) => {
      const id = `${actor.uuid}:${key}`;
      if (delivering.has(id)) return delivering.get(id);
      const promise = (async () => {
        const source = game.messages?.get?.(request.data?.messageId);
        let reason =
          !source ||
          request.data?.actorUuid !== actor.uuid ||
          source.flags?.spycraft2?.actorUuid !== actor.uuid ||
          ["triggerId", "combatUuid", "combatantUuid", "round"].some(
            field => source.flags?.spycraft2?.countContext?.[field] !== request.context?.[field]
          )
            ? loc`The original Count trigger changed or is unavailable. Ask the GC to review it.`
            : expiredCountTrigger(source);
        let state = "expired";
        if (
          source &&
          reason &&
          reason === expiredCountTrigger(source) &&
          request.data?.actorUuid === actor.uuid &&
          source.flags?.spycraft2?.actorUuid === actor.uuid &&
          ["triggerId", "combatUuid", "combatantUuid", "round"].every(
            field => source.flags.spycraft2.countContext?.[field] === request.context?.[field]
          )
        ) {
          await reserveCountReview(source, actor, request.data.amount, request.data.flag, request.data.label);
          state = "review";
          reason = loc`Undelivered Count change from round ${request.context.round}. Use Review Count modifier on the original card to review history or correct the current Count.`;
        }
        if (!reason) {
          // This is the lead GC replaying a stored request, not a network query. The handler still checks the
          // requester's ownership of this original character/card before offering review or applying its Aim.
          const answer = await handleRelay(
            { action: "recordCountShift", data: request.data, userId: request.userId },
            { user: game.users.get(request.userId) }
          );
          reason = answer.error ?? "";
          state = reason ? "declined" : "recorded";
        }
        await queueResources(
          [actor],
          async () => {
            const current = queuedRequests(actor)[key];
            if (current?.state !== "waiting") return;
            const settled = { ...current, state, reason };
            await actor.update(
              settledAndUnread(settled)
                ? withoutRequests([key])
                : { [`flags.spycraft2.pendingCountShifts.${key}`]: settled }
            );
          },
          { background: true }
        );
        if (source) redrawDrawnCard(source);
        if (reason)
          await ChatMessage.create({
            whisper: [...new Set([request.userId, game.user.id])],
            speaker: { alias: loc`Count request` },
            content: `<p role="status">${esc(request.data.label)}: ${esc(reason)}</p>`,
            flags: { spycraft2: { countRequestStatus: { messageId: request.data.messageId, state, reason } } }
          });
        return { state, reason };
      })().finally(() => delivering.delete(id));
      delivering.set(id, promise);
      return promise;
    });
  return Promise.all(work).then(async results => {
    await clearSettledRequests(actor);
    return results;
  });
}
function deliverCountRequests(actor) {
  flushPendingCountShifts(actor).catch(error => globalThis.ui?.notifications?.warn?.(error.message));
}
const resumeCountRequests = () => {
  if (!isLeadGM()) return;
  const actors = new Map(
    [...(game.actors ?? []), ...[...(globalThis.canvas?.scene?.tokens ?? [])].map(token => token.actor)]
      .filter(Boolean)
      .map(actor => [actor.uuid, actor])
  );
  for (const actor of actors.values()) deliverCountRequests(actor);
};
for (const hook of ["ready", "userConnected", "canvasReady"]) globalThis.Hooks?.on?.(hook, resumeCountRequests);
globalThis.Hooks?.on?.("updateCombat", (combat, changed) => {
  // A fight's Count cards read its round, and from the round whether it has started. A turn or a flag write changes
  // neither.
  if (Object.hasOwn(changed ?? {}, "round"))
    for (const message of game.messages ?? [])
      if (message.flags?.spycraft2?.countContext?.combatUuid === combat.uuid) redrawDrawnCard(message);
  resumeCountRequests();
});
/** The keys of a changed record of the character's flags. A removed key comes under its own name or the "-=" mark. */
const changedKeys = (changed, record) =>
  Object.keys(changed?.flags?.spycraft2?.[record] ?? {}).map(key => key.replace(/^(-=|==)/, ""));
globalThis.Hooks?.on?.("updateActor", (actor, changed) => {
  deliverCountRequests(actor);
  // A Count card reads its own request and its own Count claim on the character, and nothing else of theirs.
  const keys = new Set([...changedKeys(changed, "pendingCountShifts"), ...changedKeys(changed, "countShifts")]);
  if (!keys.size) return;
  for (const message of game.messages ?? []) {
    const triggerId = message.flags?.spycraft2?.countContext?.triggerId;
    if (triggerId && COUNT_FLAGS.some(flag => keys.has(`${triggerId}-${flag}`))) redrawDrawnCard(message);
  }
});
const countStateLabel = state =>
  ({
    reserved: loc`delivery needs review`,
    recorded: loc`queued`,
    settled: loc`applied at round end`,
    undone: loc`withdrawn; trigger consumed`,
    reviewPending: loc`GC correction pending`,
    reviewRequired: loc`undelivered; GC history review needed`,
    reviewed: loc`GC review complete`
  })[state] ?? loc`history needs review`;
const meleeWeaponHit = check =>
  check.checkKind === "attack" &&
  check.attackContext?.ranged === false &&
  check.attackContext?.disarm?.active !== true &&
  MELEE.includes(check.weaponProficiency) &&
  check.resolved === true &&
  !check.superseded;

export async function shiftCount(message, actor, amount, flag, label) {
  const check = message.flags?.spycraft2;
  const ownCost =
    actor?.isOwner &&
    check?.actorUuid === actor.uuid &&
    check.countContext?.triggerId &&
    (message.isAuthor === true || message.author?.id === game.user?.id) &&
    ((flag === "calledShotCount" &&
      Number.isSafeInteger(check.attackContext?.calledShot?.countCost) &&
      check.attackContext.calledShot.countCost > 0 &&
      amount === -check.attackContext.calledShot.countCost) ||
      (flag === "untrainedCount" && check.attackContext?.trained === false && amount === -4));
  if (!game.user?.isGM && !ownCost) return queueCountRequest(message, actor, amount, flag, label);
  if (!message.flags?.spycraft2?.countContext?.triggerId) {
    const context = countContextFor(actor);
    if (
      !context ||
      !(await systemDialog.confirm({
        window: { title: loc`Review older Count trigger` },
        content: `<p>${loc`Verify that this trigger belongs to the current combat and round, and that its Count change has not already been applied or logged.`}</p>`,
        yes: { label: loc`Record in this round` },
        no: { label: loc`Cancel` },
        rejectClose: false
      }))
    )
      return null;
    await message.update({ "flags.spycraft2.countContext": context });
  }
  const { row, key } = await recordCountShift(message, actor, amount, flag, label);
  // Aim's own +1 is said on the Aim card itself: one card for one press.
  if (flag === "aimCount" && message.flags?.spycraft2?.aimReceipt && row.state === "recorded")
    return message.update({
      content: foundry.utils.escapeHTML(
        message.flags.spycraft2.aimTargetName
          ? loc`${characterName(actor)} aims at ${message.flags.spycraft2.aimTargetName}: Initiative Count +1 (p.356), queued for the end of round ${row.round}.`
          : loc`${characterName(actor)} aims: Initiative Count +1 (p.356), queued for the end of round ${row.round}.`
      ),
      "flags.spycraft2.aimCountPending": false
    });
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    ...(message.whisper?.length
      ? { whisper: [...message.whisper] }
      : message.blind
        ? { whisper: ChatMessage.getWhisperRecipients("GM").map(user => user.id) }
        : {}),
    content: foundry.utils.escapeHTML(
      loc`${label}: ${characterName(actor)}’s Count modifier ${amount > 0 ? "+" : ""}${amount} is ${countStateLabel(row.state)}. Queued modifiers apply at the end of round ${row.round}, with the shared ±10 limit.`
    ),
    flags: { spycraft2: { countShiftReceipt: { actorUuid: actor.uuid, key, id: row.id } } }
  });
}

// Only a +1 for the very character the Aim card is about, which describe() has checked the requester owns.
const aimsOwnCount = data => {
  const card = globalThis.game?.messages?.get?.(data.messageId)?.flags?.spycraft2;
  return (
    data.flag === "aimCount" &&
    data.amount === 1 &&
    card?.aimReceipt === true &&
    typeof card.actorUuid === "string" &&
    data.actorUuid === card.actorUuid
  );
};

registerRelay("recordCountShift", {
  // Aim's own +1 from its receipt card is recorded without an Allow card; the GC can still review it there.
  concerns: data =>
    aimsOwnCount(data)
      ? []
      : [loc`Verify the rule, trigger, amount and original combat round before recording this modifier.`],
  async describe(data, user) {
    const message = game.messages.get(data.messageId),
      source = message?.flags?.spycraft2;
    const actor = source?.actorUuid ? await fromUuid(source.actorUuid) : null;
    if (
      !actor?.testUserPermission(user, "OWNER") ||
      // The character changed is the one the card is about, never another named in the request.
      data.actorUuid !== source.actorUuid ||
      !COUNT_FLAGS.includes(data.flag) ||
      data.flag === "duelingMastery" ||
      !Number.isSafeInteger(data.amount) ||
      !data.amount
    )
      throw new Refusal(loc`Only the triggering character's player may request this reviewed Count modifier.`);
    // The player's own Aim card: posted by the requester, about their character.
    if (aimsOwnCount(data) && (message.author?.id ?? message.user?.id) === user.id) return null;
    return loc`${esc(user.name)} requests ${esc(data.label)}: Count ${Number(data.amount)}. Verify this trigger and record it for the end of its round?`;
  },
  async run(data) {
    const source = game.messages.get(data.messageId),
      actor = await fromUuid(data.actorUuid);
    if (!source || !actor) throw new Refusal(loc`The original Count trigger or target is unavailable.`);
    await shiftCount(source, actor, data.amount, data.flag, data.label);
    return true;
  }
});

rollPipeline.register({
  id: "duelingControls",
  kinds: ["attack", "skill", "note"],
  order: 9760,
  chatControls({ message, check, actor, user }) {
    const controls = [];
    const expired = expiredCountTrigger(message);
    const countRows = user?.isGM ? countRowsFor(message) : [];
    // An Aim card whose +1 went through as recorded needs no review; one that went wrong keeps the control.
    // An Aim card whose +1 went through keeps the control quiet: the GC can still withdraw it before round end.
    const quietAim = check.aimReceipt && countRows.every(({ row }) => row.state === "recorded");
    if (countRows.length)
      controls.push({
        label: loc`GC: review Count modifier`,
        ...(quietAim ? { emphasis: "quiet" } : {}),
        run: () => reviewCountDialog(message)
      });
    // Aim's Count +1 (p.356) that could not be set when Aim was taken (no GC connected): the card offers it again.
    const aimKey = `${check.countContext?.triggerId}-aimCount`;
    if (
      check.aimReceipt === true &&
      check.aimCountPending === true &&
      !check.aimCount &&
      actor?.isOwner &&
      (!countClaims(actor)[aimKey] || countClaims(actor)[aimKey].state === "reserved")
    ) {
      const reason = countRequestReason(message, actor, "aimCount");
      controls.push({
        label: reason || loc`Aim: Initiative Count +1`,
        disabled: reason,
        run: () => shiftCount(message, actor, 1, "aimCount", loc`Aim`)
      });
    }
    if (check.checkKind !== "attack" || check.resolved !== true || check.superseded)
      return controls.length ? controls : null;
    if (
      meleeWeaponHit(check) &&
      check.successConfirmed === true &&
      !check.duelingSupremacy &&
      actor?.system?.activeFeatNames?.includes("Dueling Supremacy")
    )
      controls.push({
        label: expired || loc`Dueling Supremacy: Count +1`,
        disabled: countRequestReason(message, actor, "duelingSupremacy"),
        hint: loc`Dueling Supremacy: Initiative Count +1`,
        run: () => shiftCount(message, actor, 1, "duelingSupremacy", "Dueling Supremacy")
      });
    // Forward Stance (Rolling Basics, p.187): each hit raises the attacker's Initiative Count by 1.
    if (
      check.successConfirmed === true &&
      !check.forwardStance &&
      actor?.system?.combatStance?.key === "forward" &&
      actor.system.activeFeatNames?.includes("Rolling Basics")
    )
      controls.push({
        label: expired || loc`Forward Stance: Initiative Count +1`,
        disabled: countRequestReason(message, actor, "forwardStance"),
        run: () => shiftCount(message, actor, 1, "forwardStance", "Forward Stance")
      });
    const target = check.attackContext?.targetActorUuid ? fromUuidSync(check.attackContext.targetActorUuid) : null;
    if (
      user?.isGM &&
      check.successConfirmed === false &&
      check.attackContext?.disarm?.active !== true &&
      !check.duelingMastery &&
      target?.system?.activeFeatNames?.includes("Dueling Mastery")
    )
      controls.push({
        label: expired || loc`Dueling Mastery: Count −2`,
        disabled: countRequestReason(message, actor, "duelingMastery"),
        hint: loc`Dueling Mastery: adjacent attacker’s Initiative Count −2`,
        run: () => shiftCount(message, actor, -2, "duelingMastery", "Dueling Mastery")
      });
    return controls.length ? controls : null;
  }
});

const countRowsFor = message => {
  const rows = [];
  const seen = new Set();
  const triggerId = message.flags?.spycraft2?.countContext?.triggerId;
  const receipt = message.flags?.spycraft2?.countShiftReceipt;
  const checkActor = actor => {
    if (!actor || seen.has(actor.uuid)) return;
    seen.add(actor.uuid);
    const claims = countClaims(actor);
    if (!claims) return;
    for (const key in claims) {
      const row = claims[key];
      if (
        row?.actorUuid === actor.uuid &&
        (row.sourceUuid === message.uuid ||
          (typeof row.triggerId === "string" && row.triggerId === triggerId) ||
          (receipt?.actorUuid === actor.uuid && receipt.key === key))
      )
        rows.push({ actor, key, row });
    }
  };
  for (const actor of globalThis.game?.actors ?? []) checkActor(actor);
  for (const token of globalThis.canvas?.scene?.tokens ?? []) checkActor(token.actor);
  return rows;
};

export async function reviewCountDialog(message) {
  if (!game.user?.isGM) throw new Refusal(loc`The GC reviews Count history.`);
  const rows = countRowsFor(message);
  if (!rows.length) throw new Refusal(loc`This source has no logged Count modifier to review.`);
  const reviewOnly = rows.every(({ row }) => row.state === "reviewRequired");
  const input = await systemDialog.input({
    window: { title: loc`Review Count modifier` },
    position: { width: 560 },
    rejectClose: false,
    content: optionsMarkup({
      fields: [
        {
          note: loc`Review the original round, current Count and later actions. Withdrawing a pending modifier keeps its trigger used; a correction never rerolls.`
        },
        {
          select: "event",
          label: loc`Logged modifier`,
          optionsHtml: raw(
            rows
              .map(
                ({ actor, row }, i) =>
                  `<option value="${i}">${esc(actor.name)}: ${esc(row.label)} ${row.amount}, ${loc`round ${row.round}`}, ${esc(countStateLabel(row.state))}</option>`
              )
              .join("")
          )
        },
        raw(
          `<label>${loc`Decision`} <select name="decision">${reviewOnly ? "" : `<option value="withdraw">${loc`Withdraw this pending modifier`}</option>`}<option value="review">${loc`Review history and consume the trigger`}</option><option value="finish">${loc`Finish the already logged GC correction`}</option></select></label>`
        ),
        { check: "correct", label: loc`Set the GC-reviewed current Count` },
        { number: "currentCount", label: loc`Reviewed current Count`, step: 1 },
        raw(`<label>${loc`History and later actions`} <textarea name="note"></textarea></label>`),
        raw(
          rows
            .filter(({ row }) => row.state === "reviewPending" && row.reviewIntent)
            .map(
              ({ actor, row }) =>
                `<p>${loc`Saved correction for ${esc(characterName(actor))}: ${esc(row.reviewIntent.decision.note)}. Reviewed Count: ${row.reviewIntent.decision.currentCount ?? loc`unchanged`}.`}</p>`
            )
            .join("")
        )
      ]
    }),
    ok: { label: loc`Record Count review` }
  });
  if (!input) return null;
  const selected = rows[Number(input.event)];
  if (!selected) throw new Refusal(loc`Choose the original modifier and record its history.`);
  if (input.decision === "finish") {
    if (!selected.row.reviewIntent) throw new Refusal(loc`This modifier has no logged GC correction to finish.`);
    return reviewCountShift(selected.actor, selected.key, selected.row.reviewIntent.decision);
  }
  if (!input.note?.trim()) throw new Refusal(loc`Choose the original modifier and record its history.`);
  if (input.decision === "withdraw") {
    if (input.correct) throw new Refusal(loc`Choose history review when correcting the current Count.`);
    return undoCountShift(selected.actor, selected.key);
  }
  return reviewCountShift(selected.actor, selected.key, {
    note: input.note,
    correct: input.correct === true,
    currentCount: input.correct === true && input.currentCount !== "" ? Number(input.currentCount) : null
  });
}
