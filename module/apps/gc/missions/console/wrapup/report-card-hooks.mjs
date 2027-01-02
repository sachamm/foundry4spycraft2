/**
 * Player- and GC-facing hooks for the mission XP report card (GC Console plan v18, 19.2).
 * Loaded at startup so ordinary players always get report-card click handlers, ownership filtering,
 * button refreshes, and the `missionSettle` relay, while GC settlement itself loads lazily via `gm-bootstrap.mjs`.
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal, refuse } from "../../../../../error-notices.mjs";
import { deletionEntry } from "../../../../../rules/record-patch.mjs";
import { characterName } from "../../../../../rules/token-numbers.mjs";
import { esc } from "../../../../../html.mjs";
import { registerRelay } from "../../../../gc-relay.mjs";
import { loadGM } from "../../../gm-loader.mjs";
import { missionRecordOf } from "../../access.mjs";
import { missionState } from "../../record.mjs";
import { rewardKey, settlementPeriod } from "../../plans/settlement-key.mjs";
import { reportKey } from "../../plans/pending-reports.mjs";
import {
  closeSettlePrompt,
  onSettleControls,
  openSettlePrompt,
  promptKey,
  refreshSettleControls,
  reportMap,
  requestMissionSettle,
  setSettleAdopter,
  setSettlePrompt,
  settlePromptOpen,
  settleRequestState,
  settleStateLabel
} from "./settle-request.mjs";

const SYSTEM = "spycraft2";

let directSettler = null;

/** Called by `report-card.mjs` when loaded so direct imports in tests settle without a bootstrap loader. */
export function registerReportCardSettler(fn) {
  directSettler = fn;
}

async function callSettleFromCard(actorId, report) {
  if (directSettler) return directSettler(actorId, report);
  const gm = await loadGM();
  return gm.settleFromCard(actorId, report);
}
setSettlePrompt(callSettleFromCard);

/** The mission usage period running now, which a record without its own `periodKey` settles under. */
const runningPeriod = () => {
  try {
    return String(game.settings.get(SYSTEM, "usagePeriods")?.mission ?? "initial");
  } catch {
    return "initial";
  }
};

export const OUT_OF_DATE = () => loc`This report is out of date; settle from Wrap-up.`;

/**
 * Whether a report card still names its mission at the period it was posted under, and that mission is still ended
 * (plan v18, 19.2). A card that names no mission cannot be matched, so it never settles.
 */
export function cardCurrent({ journalId = null, periodKey = null } = {}) {
  // Both are needed: a card with no period would settle under whatever period is running.
  if (!journalId || !periodKey) return false;
  const journal = game.journal?.get(journalId),
    record = journal ? missionRecordOf(journal) : null;
  return (
    !!record &&
    ["ended", "filed"].includes(missionState(record)) &&
    String(record.periodKey ?? "") === String(periodKey ?? "")
  );
}

/** Whether an agent's settlement for the card's mission (read from its journal, filed or not) is booked and not reopened. */
function settledFor(actor, journalId) {
  const record = journalId ? missionRecordOf(game.journal?.get(journalId)) : null;
  if (!record) return false;
  const reward = actor?.system?.missionXPRewards?.[rewardKey(settlementPeriod(record, runningPeriod()))];
  return !!reward && !reward.reopened;
}

/** Whether the GC marked the agent Won't settle for the card's mission (it stands until its Undo). */
function waivedFor(actor, journalId) {
  const record = journalId ? missionRecordOf(game.journal?.get(journalId)) : null;
  return !!record?.settleWaived?.[actor?.id];
}

/** A button as the card stands now: out of date, settled, won't settle, asked for, or ready to press. */
function drawButton(button, actor, report) {
  // A player's client reads the GC-written entry for this mission run when the agent has one.
  const entry = game.user?.isGM ? null : (reportMap(actor)[reportKey(report?.journalId, report?.periodKey)] ?? null),
    current = entry ? true : cardCurrent(report),
    settled = entry ? entry.status === "settled" : current && settledFor(actor, report.journalId),
    waived = entry ? entry.status === "waived" : current && !settled && waivedFor(actor, report.journalId),
    waiting = current && !settled && !waived ? settleStateLabel(settleRequestState(actor, report)) : null;
  button.dataset.label ??= button.textContent;
  button.disabled = !current || settled || waived || !!waiting;
  if (!current) button.textContent = OUT_OF_DATE();
  else if (settled) button.textContent = loc`${characterName(actor)}: settled`;
  else if (waived) button.textContent = loc`${characterName(actor)}: won't settle`;
  else button.textContent = waiting ?? button.dataset.label;
  return current && !settled && !waived && !waiting;
}

/** Only an agent's owners and the GCs are offered its button. */
const settles = actor => !!actor && (game.user?.isGM === true || actor.isOwner === true);
/** A button this user is not offered: out of sight, and not pressable by any other route either. */
function withhold(button) {
  button.hidden = true;
  button.disabled = true;
}

/** The buttons on a rendered report card (the `renderChatMessageHTML` hook). */
export function renderReportCard(message, html) {
  const report = message.flags?.[SYSTEM]?.missionReport;
  if (!report) return;
  for (const button of html.querySelectorAll?.("[data-sc2-settle]") ?? []) {
    const agent = () => game.actors?.get(button.dataset.sc2Settle);
    if (settles(agent())) drawButton(button, agent(), report);
    else withhold(button);
    // Every button listens, so one drawn out of date, or one for an agent this user comes to own later, can be
    // pressed once it is offered; a press checks the owner and the card first.
    button.addEventListener("click", async () => {
      const actor = agent();
      if (!settles(actor)) return void withhold(button);
      if (!drawButton(button, actor, report)) return;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      try {
        await requestMissionSettle(actor, report);
      } catch (error) {
        refuse(error?.message ?? String(error));
      } finally {
        button.removeAttribute("aria-busy");
        // A chat card is not redrawn when the actor changes: it is brought up to date here.
        drawButton(button, actor, report);
      }
    });
  }
}

/**
 * Open the GC's settle prompt for a player's request, on this GC's console: the relay's answer, and what the GC who
 * leads next does with a request whose GC left before answering. Returns once the prompt is opening.
 */
async function openSettleRequest({ actorId, journalId, periodKey } = {}, user) {
  const actor = game.actors?.get(actorId);
  if (!actor?.testUserPermission?.(user, "OWNER")) throw new Refusal(loc`Only an owner of that agent can ask.`);
  // Checked here too, so a player is told at once; the GC's prompt checks them again (`settleFromCard`).
  if (!cardCurrent({ journalId, periodKey })) throw new Refusal(OUT_OF_DATE());
  const record = missionRecordOf(game.journal?.get(journalId));
  if (!(record?.team ?? []).includes(actorId)) throw new Refusal(loc`That agent was not on this mission.`);
  if (record.settleWaived?.[actorId]) throw new Refusal(loc`The GC marked that agent Won't settle for this mission.`);
  if (settledFor(actor, journalId)) throw new Refusal(loc`This mission’s XP was already settled.`);
  // One prompt per agent and mission: a second press, or a player back after a reload, joins the one that is open.
  const open = promptKey(actorId, { journalId, periodKey });
  const mark = `flags.${SYSTEM}.pendingMissionReports.${reportKey(journalId, periodKey)}`;
  // Who asked, and whose console holds the prompt: the GC who leads after this one takes it over from the mark.
  const stamp = () => ({
    [`${mark}.requestedAt`]: Date.now(),
    [`${mark}.requestedBy`]: String(user?.id ?? ""),
    [`${mark}.requestedOf`]: String(game.user?.id ?? "")
  });
  if (!openSettlePrompt(open)) {
    // The prompt is still open, so the mark is renewed: the controls keep waiting and no second request is sent.
    if (reportMap(actor)[reportKey(journalId, periodKey)]?.status === "pending")
      await actor.update(stamp()).catch(() => {});
    return { opened: true, already: true };
  }
  // The mark is what the asking player's controls read, here and after a reload.
  await actor
    .update({
      [`${mark}.journalId`]: journalId,
      [`${mark}.periodKey`]: String(periodKey),
      [`${mark}.missionName`]: String(game.journal?.get(journalId)?.name ?? record.name ?? ""),
      [`${mark}.status`]: "pending",
      [`${mark}.order`]: Number.isFinite(record.playedOrder) ? record.playedOrder : 0,
      ...stamp()
    })
    .catch(() => {});
  callSettleFromCard(actorId, { journalId, periodKey })
    .catch(error => refuse(error?.message ?? String(error)))
    .finally(async () => {
      // Cancelled or refused: the request is over, so the player's controls offer themselves again. A settlement
      // made is written by the reports' own upkeep (wrapup/pending-reports.mjs).
      const entry = reportMap(actor)[reportKey(journalId, periodKey)];
      // Noted as closed here, so the upkeep does not take the mark for one whose GC left and open it again.
      closeSettlePrompt(open, entry?.requestedAt ?? null);
      if (entry?.status === "pending" && entry.requestedAt != null)
        await actor
          .update(
            Object.fromEntries(
              ["requestedAt", "requestedBy", "requestedOf"].map(field => deletionEntry(`${mark}.${field}`))
            )
          )
          .catch(() => {});
      Hooks.callAll("spycraft2.settlePromptClosed", actor);
    });
  return { opened: true };
}

// The GC's settle prompt is the question: the relay opens it without an Allow card, and does not wait for it.
registerRelay("missionSettle", { run: openSettleRequest });

// A request whose GC left (or reloaded) before answering, found by the GC who leads now (wrapup/pending-reports.mjs):
// the prompt opens here, for the player who asked. One that can no longer be asked ends with a line to that player,
// so a control never goes back to "Settle XP" without a word (#613).
const endedMarks = new Set();
setSettleAdopter((actor, key, entry) => {
  const user = game.users?.get(entry?.requestedBy);
  if (!user || user.isGM) return false;
  // One line per request: a mark still stored on a later pass is not answered twice.
  const ended = `${actor.id}|${key}|${entry.requestedAt}`;
  if (endedMarks.has(ended)) return false;
  const report = { journalId: entry.journalId, periodKey: entry.periodKey };
  openSettleRequest({ actorId: actor.id, ...report }, user).catch(error => {
    endedMarks.add(ended);
    Promise.resolve(
      ChatMessage.create({
        speaker: { alias: loc`Game Control` },
        whisper: [user.id],
        content: `<div class="spycraft2 chat-note"><p>${esc(
          loc`Your request to settle ${characterName(actor)}'s XP ended when the GC changed: ${error?.message ?? String(error)}`
        )}</p></div>`
      })
    ).catch(() => {});
  });
  // Open at once when nothing refused it: the checks and the prompt's own mark run before the first wait.
  return settlePromptOpen(actor.id, key);
});
Hooks.on("renderChatMessageHTML", renderReportCard);

/**
 * A chat card is not redrawn when an actor or the mission changes, so its buttons are brought up to date here: a
 * player's request returns before the GC settles, and the settlement then lands as an actor update.
 */
function refreshReportCards() {
  for (const button of document.querySelectorAll?.("[data-sc2-settle]") ?? []) {
    const id = button.closest("[data-message-id]")?.dataset?.messageId,
      report = game.messages?.get(id)?.flags?.[SYSTEM]?.missionReport,
      actor = game.actors?.get(button.dataset.sc2Settle);
    if (!report || button.getAttribute("aria-busy") === "true") continue;
    // An agent deleted since the card was posted has nothing to settle, and one this user no longer owns is not
    // theirs to settle: the button goes. One they have come to own is offered.
    if (!settles(actor)) {
      withhold(button);
      continue;
    }
    button.hidden = false;
    drawButton(button, actor, report);
  }
}
onSettleControls(refreshReportCards);
for (const hook of ["updateActor", "deleteActor", "updateJournalEntry", "deleteJournalEntry"])
  Hooks.on(hook, () => refreshReportCards());
Hooks.on("updateSetting", setting => {
  if (setting?.key === `${SYSTEM}.mission`) refreshReportCards();
});
// A GC arriving or leaving changes whether a request can be sent, and ends one that was waiting.
Hooks.on("userConnected", user => {
  if (user?.isGM) refreshSettleControls();
});
