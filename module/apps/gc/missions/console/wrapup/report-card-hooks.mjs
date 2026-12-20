/**
 * Player- and GC-facing hooks for the mission XP report card (GC Console plan v18, 19.2).
 * Loaded at startup so ordinary players always get report-card click handlers, ownership filtering,
 * button refreshes, and the `missionSettle` relay, while GC settlement itself loads lazily via `gm-bootstrap.mjs`.
 */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";
import { Refusal, refuse } from "../../../../../error-notices.mjs";
import { characterName } from "../../../../../rules/token-numbers.mjs";
import { askGC, registerRelay } from "../../../../gc-relay.mjs";
import { gcSay } from "../../../ui.mjs";
import { loadGM } from "../../../gm-loader.mjs";
import { missionRecordOf } from "../../access.mjs";
import { missionState } from "../../record.mjs";
import { rewardKey, settlementPeriod } from "../../plans/settle.mjs";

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

/** A button as the card stands now: out of date, settled, won't settle, or ready to press. */
function drawButton(button, actor, report) {
  const current = cardCurrent(report),
    settled = current && settledFor(actor, report.journalId),
    waived = current && !settled && waivedFor(actor, report.journalId);
  button.dataset.label ??= button.textContent;
  button.disabled = !current || settled || waived;
  if (!current) button.textContent = OUT_OF_DATE();
  else if (settled) button.textContent = loc`${characterName(actor)}: settled`;
  else if (waived) button.textContent = loc`${characterName(actor)}: won't settle`;
  else button.textContent = button.dataset.label;
  return current && !settled && !waived;
}

/** The buttons on a rendered report card (the `renderChatMessageHTML` hook). */
function renderReportCard(message, html) {
  const report = message.flags?.[SYSTEM]?.missionReport;
  if (!report) return;
  for (const button of html.querySelectorAll?.("[data-sc2-settle]") ?? []) {
    const actor = game.actors?.get(button.dataset.sc2Settle);
    // Only the agent's owners and the GCs see its button.
    if (!actor || !(game.user?.isGM || actor.isOwner)) {
      button.hidden = true;
      continue;
    }
    drawButton(button, actor, report);
    // Every button listens, so one drawn out of date can be pressed once the card is current again; a press
    // checks the card first.
    button.addEventListener("click", async () => {
      if (!drawButton(button, actor, report)) return;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      try {
        if (game.user.isGM) await callSettleFromCard(actor.id, report);
        else {
          await askGC("missionSettle", {
            actorId: actor.id,
            journalId: report.journalId ?? null,
            periodKey: report.periodKey ?? null
          });
          await gcSay(esc(loc`Asked the GC to settle ${characterName(actor)}'s XP.`), { whisper: true });
        }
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

// The GC's settle prompt is the question: the relay opens it without an Allow card, and does not wait for it.
registerRelay("missionSettle", {
  run: async ({ actorId, journalId, periodKey } = {}, user) => {
    const actor = game.actors?.get(actorId);
    if (!actor?.testUserPermission?.(user, "OWNER")) throw new Refusal(loc`Only an owner of that agent can ask.`);
    // Checked here too, so a player is told at once; the GC's prompt checks them again (`settleFromCard`).
    if (!cardCurrent({ journalId, periodKey })) throw new Refusal(OUT_OF_DATE());
    const record = missionRecordOf(game.journal?.get(journalId));
    if (!(record?.team ?? []).includes(actorId)) throw new Refusal(loc`That agent was not on this mission.`);
    if (record.settleWaived?.[actorId]) throw new Refusal(loc`The GC marked that agent Won't settle for this mission.`);
    if (settledFor(actor, journalId)) throw new Refusal(loc`This mission’s XP was already settled.`);
    callSettleFromCard(actorId, { journalId, periodKey }).catch(error => refuse(error?.message ?? String(error)));
    return { opened: true };
  }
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
    if (!report || button.hidden || button.getAttribute("aria-busy") === "true") continue;
    // An agent deleted since the card was posted has nothing to settle: the button goes.
    if (actor) drawButton(button, actor, report);
    else button.hidden = true;
  }
}
for (const hook of ["updateActor", "deleteActor", "updateJournalEntry", "deleteJournalEntry"])
  Hooks.on(hook, () => refreshReportCards());
Hooks.on("updateSetting", setting => {
  if (setting?.key === `${SYSTEM}.mission`) refreshReportCards();
});
