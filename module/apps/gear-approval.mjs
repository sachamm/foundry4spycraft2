import { fieldsMarkup, optionsMarkup, raw } from "./dialog-kit.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { loc } from "../i18n.mjs";
import { esc } from "../html.mjs";
import { refuse, Refusal } from "../error-notices.mjs";
import { announce } from "../announcements.mjs";
import { canApprove } from "../approvals.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { withUndo } from "./undo.mjs";
import { queueResources } from "../services/transactions.mjs";
import { deletionEntry, replacementEntry } from "../rules/record-patch.mjs";
import { deltaScopedFlags } from "../exceptions.mjs";
import { renderGCConsole } from "./gc/console-refresh.mjs";
import {
  canBecomePersonal,
  makePersonalPlan,
  pendingPossessionRequests,
  possessionState,
  possessionTerms,
  romanCaliber,
  sameTerms
} from "../rules/gear-readiness.mjs";

export const pendingPossessions = actor =>
  [...(actor?.items ?? [])].filter(item => item.system?.possessionSource && !item.system.possessionApproved);
const signature = item =>
  JSON.stringify({ name: item.name, type: item.type, system: item.toObject?.().system ?? item.system });
/** The actor's request map (`pending` and `denied` entries by item id), read from a token's own copy when unlinked. */
export const possessionRequests = actor => deltaScopedFlags(actor).gearApprovalRequests ?? {};
/** True while a request of this actor's waits for the GC. A request waits as long as it takes: it never expires. */
export const gearApprovalWaiting = actor => pendingPossessionRequests(actor, possessionRequests(actor)).length > 0;
const asking = new Map();
const REQUESTS = "flags.spycraft2.gearApprovalRequests";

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

/* ------------------------------------------------------------------ */
/* Requests: none → pending → approved or denied (player-experience.md §5.3) */
/* ------------------------------------------------------------------ */

const gmIds = () => [...(globalThis.game?.users ?? [])].filter(user => user.isGM).map(user => user.id);
const termsLine = terms =>
  [
    terms.caliber ? loc`Caliber ${romanCaliber(terms.caliber) || "—"}` : "",
    terms.pick ? loc`${terms.pick} pick` : loc`no mission pick`,
    terms.cost
  ]
    .filter(Boolean)
    .join(" · ");

/** The GC's card for a batch of requests: a record in chat that never blocks the GC's screen. */
async function postRequestCard(actor, rows) {
  const chat = globalThis.ChatMessage;
  if (!chat?.create) return null;
  const who = game.user?.name || loc`Player`;
  const list = rows
    .map(
      row => `<li data-item-id="${esc(row.itemId)}"><b>${esc(row.terms.name)}</b> · ${esc(termsLine(row.terms))}</li>`
    )
    .join("");
  const lead =
    rows.length === 1
      ? loc`${who} asks to keep 1 item as ${characterName(actor)}'s personal Possession.`
      : loc`${who} asks to keep ${rows.length} items as ${characterName(actor)}'s personal Possessions.`;
  return chat.create({
    whisper: gmIds(),
    speaker: chat.getSpeaker?.({ actor }),
    content: `<div class="spycraft2 chat-note sc2-possession-request"><p>${esc(lead)}</p><ul>${list}</ul><p class="hint">${esc(loc`Play goes on while this waits.`)}</p></div>`,
    flags: {
      spycraft2: {
        actorUuid: actor.uuid,
        checkKind: "note",
        actionDiceAllowed: false,
        possessionRequest: {
          actorUuid: actor.uuid,
          requests: rows.map(row => ({ itemId: row.itemId, requestId: row.requestId, name: row.terms.name }))
        }
      }
    }
  });
}

/**
 * Ask the GC to approve these items as personal Possessions. The request is stored on the character, so it waits
 * for a GC who is away and survives a reload; nothing here blocks play.
 * @returns {Promise<number>} how many requests went out
 */
async function sendPossessionRequests(actor, items) {
  // Under the character's lock, and read again inside it: a GC's answer on another client lands before or after
  // this, never across it.
  const rows = await queueResources([actor], async () => {
    const requests = possessionRequests(actor);
    const fresh = items
      .map(item => actor.items.get(item.id))
      .filter(item => item && possessionState(item, requests) === "none")
      .map(item => ({ itemId: item.id, requestId: foundry.utils.randomID(), terms: possessionTerms(item) }));
    if (fresh.length)
      await actor.update(
        Object.fromEntries(
          fresh.map(row => [
            `${REQUESTS}.${row.itemId}`,
            {
              status: "pending",
              requestId: row.requestId,
              terms: row.terms,
              userId: game.user.id,
              userName: game.user.name ?? "",
              at: Date.now()
            }
          ])
        )
      );
    return fresh;
  });
  // Null when the character was busy: the lock has already said so.
  if (!rows?.length) return 0;
  await postRequestCard(actor, rows);
  const online = !!globalThis.game?.users?.activeGM;
  const text =
    rows.length === 1
      ? online
        ? loc`Request sent to the GC. Keep playing; you will see the answer here.`
        : loc`Request saved. No GC is connected, so it waits for them. Keep playing.`
      : online
        ? loc`${rows.length} requests sent to the GC. Keep playing; you will see the answers here.`
        : loc`${rows.length} requests saved. No GC is connected, so they wait for them. Keep playing.`;
  ui.notifications.info(text);
  announce(text);
  return rows.length;
}

/** The GC's own review from the sheet: every Possession still unapproved, in one dialog. */
async function reviewPossessions(actor, items) {
  const proofs = Object.fromEntries(items.map(item => [item.id, signature(item)]));
  const input = await systemDialog.input(possessionDialogOptions(actor, items));
  if (!input) return 0;
  return queueResources([actor], async () => {
    const chosen = items.filter(item => input[`approve_${item.id}`]).map(item => actor.items.get(item.id));
    const now = possessionRequests(actor);
    if (
      chosen.some(
        item =>
          !item ||
          signature(item) !== proofs[item.id] ||
          item.system.possessionApproved ||
          possessionState(item, now) === "denied"
      )
    )
      throw new Refusal(loc`A selected Possession changed. Review its current source and approve it again.`);
    await withUndo(chosen, loc`Approve Possessions for ${characterName(actor)}`, () =>
      actor.updateEmbeddedDocuments(
        "Item",
        chosen.map(item => ({ _id: item.id, "system.possessionApproved": true }))
      )
    );
    await clearRequests(
      actor,
      chosen.map(item => item.id)
    );
    return chosen.length;
  });
}

/** Remove request entries that no longer say anything: the item is approved, or gone. */
async function clearRequests(actor, itemIds) {
  const requests = possessionRequests(actor);
  const stale = itemIds.filter(id => requests[id]);
  if (stale.length) await actor.update(Object.fromEntries(stale.map(id => deletionEntry(`${REQUESTS}.${id}`))));
}

/**
 * The Gear tab's one-click request. A player's unapproved Possessions go to the GC as requests; an owner the world
 * lets confirm approvals confirms them here; the GC reviews them.
 * @param {object} actor
 * @param {{ itemId?: string }} [options]  one item only: an unapproved Possession, or an issued item to keep
 */
export function requestPossessionApproval(actor, { itemId = null } = {}) {
  if (!actor?.isOwner) return Promise.resolve(refuse(loc`Only this character's owner requests Possession approval.`));
  // The same press twice is one request; a different item waits its turn and is then judged afresh.
  const wanted = itemId ?? "";
  const busy = asking.get(actor.uuid);
  if (busy)
    return busy.wanted === wanted
      ? busy.promise
      : busy.promise.catch(() => {}).then(() => requestPossessionApproval(actor, { itemId }));
  const requests = possessionRequests(actor);
  const one = itemId ? actor.items.get(itemId) : null;
  if (itemId && (!one || one.system?.possessionApproved || !(one.system?.possessionSource || canBecomePersonal(one))))
    return Promise.resolve(refuse(loc`That item cannot be requested as a Possession now.`));
  const items = one ? [one] : pendingPossessions(actor);
  if (!items.length) return Promise.resolve(null);
  const run = work => {
    const promise = Promise.resolve()
      .then(work)
      .finally(() => asking.delete(actor.uuid));
    asking.set(actor.uuid, { promise, wanted });
    return promise;
  };
  // The GC's "no" stands until the GC reopens it, whatever the world lets owners confirm; the GC's own review
  // leaves declined items out too, so a decision is only ever undone by Reopen decision.
  const open = items.filter(item => possessionState(item, requests) !== "denied");
  if (!open.length)
    return Promise.resolve(
      refuse(
        game.user?.isGM
          ? loc`These were declined. Use Reopen decision on an item to consider it again.`
          : loc`The GC declined this. Only the GC can reopen the decision.`
      )
    );
  if (game.user?.isGM) return run(() => reviewPossessions(actor, open));
  if (canApprove(actor)) return run(() => confirmPossessionApproval(actor, open));
  const fresh = open.filter(item => possessionState(item, requests) === "none");
  if (!fresh.length) return Promise.resolve(refuse(loc`These Possessions are already with the GC for approval.`));
  return run(() => sendPossessionRequests(actor, fresh));
}

/** Take back a request that still waits. */
export async function withdrawPossessionRequest(actor, itemId) {
  if (!actor?.isOwner) return refuse(loc`Only this character's owner withdraws a Possession request.`);
  const gone = () => refuse(loc`That request is no longer waiting, so there is nothing to withdraw.`);
  const asked = possessionRequests(actor)[itemId];
  if (asked?.status !== "pending") return gone();
  // The very request that was showing, checked again under the lock: a decline that got there first stands.
  const done = await queueResources([actor], async () => {
    const now = possessionRequests(actor)[itemId];
    if (now?.status !== "pending" || now.requestId !== asked.requestId) return false;
    await actor.update(Object.fromEntries([deletionEntry(`${REQUESTS}.${itemId}`)]));
    return true;
  });
  if (!done) return gone();
  ui.notifications.info(loc`Request withdrawn.`);
  return true;
}

/**
 * The GC's answer to one request. Both answers need the very request that was asked (a card for a request since
 * withdrawn and made again does nothing) and an item not yet approved; Approve also needs the item's terms to be
 * the ones asked about.
 * @param {{ actorUuid: string, itemId: string, requestId: string, decision: "approve"|"decline" }} action
 */
export async function decidePossessionRequest({ actorUuid, itemId, requestId, decision }) {
  if (!game.user?.isGM) throw new Refusal(loc`Only the GC approves or declines a Possession request.`);
  if (typeof requestId !== "string" || !requestId || !["approve", "decline"].includes(decision))
    throw new Refusal(loc`This request was withdrawn or replaced. Nothing was changed.`);
  const actor = await fromUuid(actorUuid);
  if (!actor) throw new Refusal(loc`That character is gone.`);
  return queueResources([actor], async () => {
    const item = actor.items.get(itemId),
      pending = possessionRequests(actor)[itemId];
    if (!item) {
      await clearRequests(actor, [itemId]);
      throw new Refusal(loc`That item is no longer on ${characterName(actor)}'s sheet.`);
    }
    if (item.system.possessionApproved) {
      // An Approve whose second write failed leaves a request behind: the item's own approval is what counts.
      await clearRequests(actor, [itemId]);
      throw new Refusal(loc`${item.name} is already approved.`);
    }
    if (pending?.status !== "pending" || pending.requestId !== requestId)
      throw new Refusal(loc`This request was withdrawn or replaced. Nothing was changed.`);
    if (decision === "approve") {
      if (!sameTerms(pending.terms, possessionTerms(item)))
        throw new Refusal(
          loc`${item.name} changed after it was requested. Ask the player to request it again as it is now.`
        );
      await withUndo([item], loc`Approve ${item.name} for ${characterName(actor)}`, () =>
        item.update({ "system.possessionApproved": true })
      );
      // Only the request just answered goes: one made since (the item changed and was asked about again) stays.
      if (possessionRequests(actor)[itemId]?.requestId === requestId)
        await actor.update(Object.fromEntries([deletionEntry(`${REQUESTS}.${itemId}`)]));
      announce(loc`${item.name} approved as ${characterName(actor)}'s Possession.`);
      return "approved";
    }
    await actor.update({
      [`${REQUESTS}.${itemId}.status`]: "denied",
      [`${REQUESTS}.${itemId}.decidedBy`]: game.user.id,
      [`${REQUESTS}.${itemId}.decidedAt`]: Date.now()
    });
    announce(loc`${item.name} declined as ${characterName(actor)}'s Possession.`);
    return "denied";
  });
}

/** The GC takes back a "no": the item can be requested again. */
export async function reopenPossessionDecision(actor, itemId, { confirm = systemDialog.confirm } = {}) {
  if (!game.user?.isGM) return refuse(loc`Only the GC can reopen a declined decision.`);
  const entry = possessionRequests(actor)[itemId],
    item = actor.items.get(itemId);
  if (entry?.status !== "denied") return refuse(loc`There is no declined decision to reopen.`);
  const sure = await confirm({
    window: { title: loc`Reopen decision` },
    content: `<p>${esc(loc`${item?.name ?? entry.terms?.name ?? loc`This item`} was declined. Reopening lets ${characterName(actor)}'s player request it again.`)}</p>`,
    yes: { label: loc`Reopen decision` },
    rejectClose: false
  });
  if (!sure) return null;
  return queueResources([actor], async () => {
    const now = possessionRequests(actor)[itemId];
    if (now?.status !== "denied" || now.requestId !== entry.requestId)
      return refuse(loc`There is no declined decision to reopen.`);
    await actor.update(Object.fromEntries([deletionEntry(`${REQUESTS}.${itemId}`)]));
    return true;
  });
}

/** Turn a granted issued item into a personal Possession where it sits: its pick comes back. */
export async function makePersonal(actor, itemId) {
  if (!actor?.isOwner) return refuse(loc`Only this character's owner changes its gear.`);
  const item = actor.items.get(itemId);
  const plan = item ? makePersonalPlan(actor.system, item, CONFIG.SPYCRAFT?.gearPicks ?? {}) : null;
  if (!plan) return refuse(loc`Only an issued item the GC has approved can be made personal.`);
  await withUndo([item], loc`Make ${item.name} personal`, () => item.update(plan.update));
  ui.notifications.info(
    loc`${item.name} is now a personal Possession. ${plan.refund.count} ${plan.refund.name} pick returned (${plan.refund.before} → ${plan.refund.after} left).`
  );
  return true;
}

/** Every request waiting for a GC: world characters, and tokens that carry their own copy. */
export function allPendingPossessionRequests({
  actors = globalThis.game?.actors ?? [],
  scenes = globalThis.game?.scenes ?? []
} = {}) {
  const seen = new Set(),
    out = [];
  const add = actor => {
    if (!actor || actor.type !== "agent" || seen.has(actor.uuid)) return;
    seen.add(actor.uuid);
    for (const row of pendingPossessionRequests(actor, possessionRequests(actor))) out.push({ ...row, actor });
  };
  for (const actor of actors) add(actor);
  for (const scene of scenes)
    for (const token of scene.tokens ?? []) if (!token.actorLink && token.actor) add(token.actor);
  return out.sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
}

/** The decision rows of a request card or the console's list: built from what is true now, not from the card. */
function decisionRow({ actorUuid, itemId, requestId, name: asked }, redraw) {
  let name = String(asked ?? "");
  const row = document.createElement("div");
  row.className = "spycraft2 roll-controls sc2-possession-decision";
  row.dataset.itemId = itemId;
  const actor = globalThis.fromUuidSync?.(actorUuid) ?? null,
    item = actor?.items?.get(itemId) ?? null,
    entry = actor ? possessionRequests(actor)[itemId] : null;
  const say = text => {
    const note = document.createElement("span");
    note.className = "hint";
    note.setAttribute("role", "status");
    note.textContent = `${name}: ${text}`;
    row.append(note);
    return row;
  };
  if (!actor || !item) return say(loc`no longer on the sheet.`);
  // From here the item's own name is shown, not the one the request carried: the GC answers for what is there.
  name = item.name;
  if (item.system.possessionApproved) return say(loc`approved.`);
  if (entry?.status === "denied" && entry.requestId === requestId) return say(loc`declined.`);
  if (entry?.status !== "pending" || entry.requestId !== requestId) return say(loc`withdrawn or replaced.`);
  if (!game.user?.isGM) return say(loc`waiting for the GC.`);
  const label = document.createElement("span");
  label.textContent = name;
  row.append(label);
  for (const [text, decision] of [
    [loc`Approve`, "approve"],
    [loc`Decline`, "decline"]
  ]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.setAttribute("aria-label", decision === "approve" ? loc`Approve ${name}` : loc`Decline ${name}`);
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await decidePossessionRequest({ actorUuid, itemId, requestId, decision });
      } finally {
        // Without a redraw to rebuild the row, a refused answer must not leave its button dead.
        if (redraw) redraw();
        else if (button.isConnected) button.disabled = false;
      }
    });
    row.append(button);
  }
  return row;
}

/** Approve and Decline on a request card (the `renderChatMessageHTML` hook). */
export function renderPossessionRequestCard(message, html) {
  const request = message.flags?.spycraft2?.possessionRequest;
  if (!request?.actorUuid || !Array.isArray(request.requests)) return;
  const redraw = () => globalThis.ui?.chat?.updateMessage?.(message);
  // The card's own character, whatever a row says: a row names an item and a request, nothing else.
  for (const row of request.requests)
    if (row && typeof row === "object")
      html.append(
        decisionRow(
          { itemId: row.itemId, requestId: row.requestId, name: row.name, actorUuid: request.actorUuid },
          redraw
        )
      );
}

/** The GC Console's list of waiting requests (Game clock and Reference). */
export async function openPossessionRequestsDialog() {
  if (!game.user?.isGM) return refuse(loc`Only the GC reviews Possession requests.`);
  const rows = allPendingPossessionRequests();
  if (!rows.length) {
    ui.notifications.info(loc`No Possession requests are waiting.`);
    return null;
  }
  const list = rows
    .map(
      row =>
        `<li data-actor-uuid="${esc(row.actor.uuid)}" data-item-id="${esc(row.itemId)}" data-request-id="${esc(row.requestId)}" data-name="${esc(row.item.name)}"><p><b>${esc(characterName(row.actor))}</b> · ${esc(row.item.name)} · ${esc(termsLine(possessionTerms(row.item)))}${row.userName ? ` · ${esc(loc`asked by ${row.userName}`)}` : ""}</p></li>`
    )
    .join("");
  return systemDialog.wait({
    window: { title: loc`Possession requests` },
    position: { width: 560 },
    content: `<div class="sc2-possession-requests"><p class="hint">${esc(loc`Answer in any order. A request you leave stays waiting.`)}</p><ul>${list}</ul></div>`,
    rejectClose: false,
    buttons: [{ action: "close", label: loc`Close`, default: true }],
    render: (_event, dialog) => {
      for (const line of dialog?.element?.querySelectorAll?.(".sc2-possession-requests li") ?? []) {
        const data = {
          actorUuid: line.dataset.actorUuid,
          itemId: line.dataset.itemId,
          requestId: line.dataset.requestId,
          name: line.dataset.name
        };
        const draw = () => {
          line.querySelector(".sc2-possession-decision")?.remove();
          line.append(decisionRow(data, draw));
        };
        draw();
      }
    }
  });
}

/** Redraw the request cards in view when a request or an approval changes, so their buttons are never stale. */
export function registerPossessionApprovalHooks(hooks = globalThis.Hooks) {
  if (!hooks?.on) return;
  hooks.on("renderChatMessageHTML", renderPossessionRequestCard);
  const redrawFor = actorUuid => {
    // The console's count of waiting requests follows too.
    if (globalThis.game?.user?.isGM) renderGCConsole();
    const messages = globalThis.game?.messages?.contents ?? [];
    for (const message of messages.slice(-60))
      if (message.flags?.spycraft2?.possessionRequest?.actorUuid === actorUuid)
        globalThis.ui?.chat?.updateMessage?.(message);
  };
  hooks.on("updateActor", (actor, changed) => {
    if (foundry.utils.hasProperty?.(changed, REQUESTS) || changed?.flags?.spycraft2?.gearApprovalRequests)
      redrawFor(actor.uuid);
  });
  hooks.on("updateItem", (item, changed) => {
    if (item.parent && changed?.system && "possessionApproved" in changed.system) redrawFor(item.parent.uuid);
  });
  hooks.on("deleteItem", item => item.parent && redrawFor(item.parent.uuid));
}
