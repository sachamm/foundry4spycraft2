import { fieldsMarkup, optionsMarkup, raw } from "./dialog-kit.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { loc } from "../i18n.mjs";
import { esc } from "../html.mjs";
import { refuse, Refusal } from "../error-notices.mjs";
import { announce } from "../announcements.mjs";
import { canApprove } from "../approvals.mjs";
import { askGC, gcAvailable, registerRelay } from "./gc-relay.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { withUndo } from "./undo.mjs";
import { queueResources } from "../services/transactions.mjs";
import { replacementEntry } from "../rules/record-patch.mjs";

export const pendingPossessions = actor =>
  [...(actor?.items ?? [])].filter(item => item.system?.possessionSource && !item.system.possessionApproved);
const signature = item =>
  JSON.stringify({ name: item.name, type: item.type, system: item.toObject?.().system ?? item.system });
export const gearApprovalWaiting = actor =>
  actor?.flags?.spycraft2?.gearApprovalRequest?.state === "waiting" &&
  actor.flags.spycraft2.gearApprovalRequest.expiresAt > Date.now();
const asking = new Map(),
  reviewing = new Map();

const sourceLabel = source =>
  ({
    wealth: loc`Wealth allowance`,
    gcGrant: loc`GC grant`,
    favoredGear: loc`Favored Gear`,
    bugBasics: loc`Bug Basics`,
    diseaseBasics: loc`Disease Basics`,
    poisonBasics: loc`Poison Basics`,
    superiorDocumentation: loc`Superior Documentation`
  })[source] ?? loc`Possession`;

const possessionDialogOptions = (actor, items, { playerConfirm = false } = {}) => ({
  window: {
    title: playerConfirm
      ? loc`Confirm GC approval for ${characterName(actor)}'s Possessions`
      : loc`Approve ${characterName(actor)}'s Possessions`
  },
  rejectClose: false,
  ok: { label: playerConfirm ? loc`Confirm GC approval` : loc`Approve selected Possessions` },
  validate: values =>
    items.some(item => values[`approve_${item.id}`])
      ? ""
      : loc`Select at least one Possession, or cancel to leave them waiting.`,
  content: optionsMarkup({
    fields: [
      raw(possessionAllowanceContent(actor)),
      {
        note: playerConfirm
          ? loc`Confirm each Possession the GC has approved for play. The confirmation is logged for GC review.`
          : loc`Check each item's source and allowance before approving it for play.`
      },
      ...items.map(item => ({
        check: `approve_${item.id}`,
        checked: true,
        label: `${item.name} · ${sourceLabel(item.system.possessionSource)} · ${loc`Caliber ${["—", "I", "II", "III", "IV", "V"][item.system.caliber] ?? "—"}, quantity ${item.system.quantity ?? 1}`}${item.system.possessionSource === "wealth" ? ` · ${loc`Possessions picks: ${item.system.pickCount ?? 1}`}` : ""}`
      }))
    ]
  })
});

async function postPlayerConfirmationNotice(actor, chosen) {
  const chat = globalThis.ChatMessage;
  if (!chat?.create) return;
  const who = game.user?.name || game.user?.id || loc`Player`;
  const names = chosen.map(item => item.name).join(", ");
  const text =
    chosen.length === 1
      ? loc`${who} confirmed GC approval for 1 Possession on ${characterName(actor)}: ${names}.`
      : loc`${who} confirmed GC approval for ${chosen.length} Possessions on ${characterName(actor)}: ${names}.`;
  await chat.create({
    speaker: chat.getSpeaker?.({ actor }),
    content: `<p>${esc(text)}</p>`,
    flags: {
      spycraft2: {
        actorUuid: actor.uuid,
        checkKind: "note",
        actionDiceAllowed: false,
        playerConfirmedPossessions: chosen.map(item => item.id)
      }
    }
  });
}

function confirmPossessionApproval(actor, items) {
  const proofs = Object.fromEntries(items.map(item => [item.id, signature(item)]));
  const requestId = foundry.utils.randomID();
  return (async () => {
    const input = await systemDialog.input(possessionDialogOptions(actor, items, { playerConfirm: true }));
    if (!input) return 0;
    const chosen = await queueResources([actor], async () => {
      if (!canApprove(actor))
        throw new Refusal(loc`Only the GC can change these approvals unless owner approvals are enabled for your PC.`);
      const selected = items.filter(item => input[`approve_${item.id}`]).map(item => actor.items.get(item.id));
      if (selected.some(item => !item || signature(item) !== proofs[item.id] || item.system.possessionApproved))
        throw new Refusal(loc`A selected Possession changed. Review its current source and confirm approval again.`);
      await withUndo(selected, loc`Confirm GC approval for ${characterName(actor)}'s Possessions`, () =>
        actor.updateEmbeddedDocuments(
          "Item",
          selected.map(item => ({ _id: item.id, "system.possessionApproved": true }))
        )
      );
      await actor.update(
        Object.fromEntries([
          replacementEntry("flags.spycraft2.gearApprovalRequest", {
            id: requestId,
            userId: game.user.id,
            state: "complete",
            decidedBy: game.user.id,
            playerConfirmed: true,
            confirmedAt: Date.now()
          })
        ])
      );
      return selected;
    });
    await postPlayerConfirmationNotice(actor, chosen);
    const count = chosen.length;
    const text =
      count === 1 ? loc`GC approval confirmed for 1 Possession.` : loc`GC approval confirmed for ${count} Possessions.`;
    ui.notifications.info(text);
    announce(text);
    return count;
  })();
}

/** Show the whole Wealth allowance, including items approved on an earlier request. */
export function possessionAllowanceContent(actor) {
  const budget = actor.system.wealth?.possessions?.budget;
  if (!budget)
    return `<p>${loc`No Wealth Possessions allowance is available. Review other sources with the player.`}</p>`;
  const rows = Object.entries(budget.available ?? {}).filter(([, count]) => count > 0);
  return fieldsMarkup([
    raw(`<section><h3>`),
    raw(loc`Wealth Possessions allowance`),
    raw(`</h3>`),
    raw(
      rows.length
        ? `<table><thead><tr><th>${loc`Maximum Caliber`}</th><th>${loc`Picks allowed`}</th><th>${loc`Picks left`}</th></tr></thead><tbody>${rows.map(([caliber, count]) => `<tr><td>${esc(["—", "I", "II", "III", "IV", "V"][caliber])}</td><td>${esc(count)}</td><td>${esc(budget.remaining?.[caliber] ?? 0)}</td></tr>`).join("")}</tbody></table>`
        : `<p>${loc`No Wealth Possessions picks allocated.`}</p>`
    ),
    raw(
      budget.unfunded
        ? `<p class="bad">${esc(budget.unfunded === 1 ? loc`1 Possessions pick exceeds the Wealth allowance. Review its source before approving.` : loc`${budget.unfunded} Possessions picks exceed the Wealth allowance. Review their sources before approving.`)}</p>`
        : ""
    ),
    {
      note: loc`Picks left already account for all Wealth Possessions on this character. Other sources use their own limits.`
    },
    raw(`</section>`)
  ]);
}

export function requestPossessionApproval(actor) {
  if (!actor?.isOwner) return Promise.resolve(refuse(loc`Only this character's owner requests Possession approval.`));
  if (asking.has(actor.uuid)) return asking.get(actor.uuid);
  if (gearApprovalWaiting(actor))
    return Promise.resolve(refuse(loc`These Possessions are already with the GC for approval.`));
  const items = pendingPossessions(actor);
  if (!items.length) return Promise.resolve(null);
  if (!game.user?.isGM && canApprove(actor)) {
    const work = confirmPossessionApproval(actor, items).finally(() => asking.delete(actor.uuid));
    asking.set(actor.uuid, work);
    return work;
  }
  if (!gcAvailable()) return Promise.resolve(refuse(loc`No GC is connected. Request approval when the GC joins.`));
  const work = Promise.resolve()
    .then(async () => {
      const request = {
        id: foundry.utils.randomID(),
        userId: game.user.id,
        state: "waiting",
        expiresAt: Date.now() + 5 * 60 * 1000,
        proofs: Object.fromEntries(items.map(item => [item.id, signature(item)]))
      };
      await actor.update(Object.fromEntries([replacementEntry("flags.spycraft2.gearApprovalRequest", request)]));
      // The GC's answer can take a while: the player is told at once that the request went out.
      ui.notifications.info(loc`Sent to the GC for approval. You will be told when they answer.`);
      try {
        const count = await askGC("approvePossessions", { actorUuid: actor.uuid, requestId: request.id });
        const text =
          count === 1
            ? loc`1 Possession approved.`
            : count
              ? loc`${count} Possessions approved.`
              : loc`No Possessions approved. Review their sources before requesting approval again.`;
        ui.notifications.info(text);
        announce(text);
        return count;
      } catch (error) {
        if (actor.flags.spycraft2.gearApprovalRequest?.id === request.id)
          await actor.update({ "flags.spycraft2.gearApprovalRequest.state": "failed" });
        throw error;
      }
    })
    .finally(() => asking.delete(actor.uuid));
  asking.set(actor.uuid, work);
  return work;
}

registerRelay("approvePossessions", {
  async run(data, user) {
    if (!game.user?.isGM) throw new Refusal(loc`Only the GC approves Possessions for play.`);
    const actor = await fromUuid(data.actorUuid),
      request = actor?.flags?.spycraft2?.gearApprovalRequest;
    if (
      !actor?.isOwner ||
      actor.type !== "agent" ||
      (!user.isGM && !actor.testUserPermission?.(user, "OWNER")) ||
      request?.id !== data.requestId ||
      request.userId !== user.id ||
      request.state !== "waiting"
    )
      throw new Refusal(loc`This Possession approval request is no longer current.`);
    if (reviewing.has(actor.uuid)) {
      const active = reviewing.get(actor.uuid);
      if (active.id !== request.id)
        throw new Refusal(
          loc`The GC still has an earlier Possession review open. Close it before requesting a fresh review.`
        );
      return active.promise;
    }
    const work = (async () => {
      const items = Object.entries(request.proofs).map(([id, proof]) => {
        const item = actor.items.get(id);
        if (!item || signature(item) !== proof || item.system.possessionApproved)
          throw new Refusal(loc`A requested Possession changed. Review its current source and request approval again.`);
        return item;
      });
      const input = await systemDialog.input(possessionDialogOptions(actor, items));
      if (!input) {
        if (actor.flags.spycraft2.gearApprovalRequest?.id === request.id)
          await actor.update({ "flags.spycraft2.gearApprovalRequest.state": "cancelled" });
        return 0;
      }
      return queueResources([actor], async () => {
        if (
          actor.flags.spycraft2.gearApprovalRequest?.id !== request.id ||
          actor.flags.spycraft2.gearApprovalRequest.state !== "waiting"
        )
          throw new Refusal(loc`This approval request changed while the GC reviewed it.`);
        const chosen = items.filter(item => input[`approve_${item.id}`]).map(item => actor.items.get(item.id));
        if (chosen.some(item => !item || signature(item) !== request.proofs[item.id] || item.system.possessionApproved))
          throw new Refusal(loc`A selected Possession changed. Request a fresh approval before play.`);
        await withUndo(chosen, loc`Approve Possessions for ${characterName(actor)}`, () =>
          actor.updateEmbeddedDocuments(
            "Item",
            chosen.map(item => ({ _id: item.id, "system.possessionApproved": true }))
          )
        );
        await actor.update({
          "flags.spycraft2.gearApprovalRequest.state": "complete",
          "flags.spycraft2.gearApprovalRequest.decidedBy": game.user.id
        });
        return chosen.length;
      });
    })()
      .catch(async error => {
        if (actor.flags.spycraft2.gearApprovalRequest?.id === request.id)
          await actor.update({ "flags.spycraft2.gearApprovalRequest.state": "failed" });
        throw error;
      })
      .finally(() => reviewing.delete(actor.uuid));
    reviewing.set(actor.uuid, { id: request.id, promise: work });
    return work;
  }
});
