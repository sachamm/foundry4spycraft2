/**
 * The XP report card of the new console (GC Console plan v18, 19.2 "Players settle"): today's earned report, with a
 * [Settle Kestrel's XP] button per team agent in place of "open each agent's sheet in Edit…". A button is live for
 * that agent's owners and the GCs; a player's press asks the GC's client (gc-relay.mjs), which opens today's settle
 * prompt for the GC to confirm, so a player settles in two clicks and only a GC ever writes XP.
 *
 *   xpReportContent(parts)   the card's HTML, pure (report-content.mjs; tests load it alone)
 *   postXPReportCard()       post it for the mission in the setting; marks the report posted once it has ended
 *   settleFromCard(actorId, { journalId })   what a press does on a GC's client
 *
 * The card's flag `flags.spycraft2.missionReport = { journalId, periodKey, agents: [{ id }] }` names the mission,
 * the period it was posted under and who it can settle.
 */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";
import { Refusal, refuse } from "../../../../../error-notices.mjs";
import { characterName } from "../../../../../rules/token-numbers.mjs";
import { characterMissionXP, missionStanding, threatLevel } from "../../../../../rules/gc/mission.mjs";
import { crossroadsMissionXPPolicy } from "../../../../../rules/crossroads-xp.mjs";
import { askGC, registerRelay } from "../../../../gc-relay.mjs";
import { crossroadsXPContext, missionSettlementDefaults } from "../../../mission-defaults.mjs";
import { getMission, missionXP, teamActors } from "../../../state.mjs";
import { missionRecordOf } from "../../access.mjs";
import { missionState } from "../../record.mjs";
import { gcSay } from "../../../ui.mjs";
import { missionsNextEnabled } from "../../gate.mjs";
import { missionOp } from "../../ops.mjs";
import { rewardKey, settlementPeriod } from "../../plans/settle.mjs";
import { recordXP } from "../../plans/end.mjs";
import { caliberLabel } from "../../plans/start.mjs";
import { runningPeriod } from "./ops.mjs";
import { settleLate } from "./settle.mjs";
import { xpReportContent } from "./report-content.mjs";

export { xpReportContent };

const SYSTEM = "spycraft2";
const number = value => Number(value).toLocaleString("en-US");

/** One agent's line, as today's report words it. */
function characterLine(actor, baseXP, tl, period) {
  try {
    // Read under the mission's own period, as settlement does: an ended mission's awards, not the running period's.
    const policy = crossroadsMissionXPPolicy(crossroadsXPContext(actor), { mission: period, actorUuid: actor.uuid });
    const result = characterMissionXP({
      baseXP,
      awards: actor.system.actionDieAwards?.[rewardKey(period)]?.count ?? 0,
      level: actor.system.level,
      // No Threat Level kept: each agent settles at their own level (the settle prompt's default).
      threatLevel: tl ?? actor.system.level,
      crossroadsPolicy: policy.needsReview ? null : policy
    });
    const bonus = policy.needsReview
      ? loc`Crossroads XP eligibility needs GC review before settlement.`
      : result.crossroadsXP
        ? loc`Crossroads +${result.crossroadsXP} XP (${policy.percent}%, rounded up).`
        : "";
    return `${esc(characterName(actor))}: (${number(baseXP)} + ${result.awardXP}) × ${result.multiplier}${result.crossroadsXP ? ` + ${result.crossroadsXP}` : ""} = <b>${number(result.total)}</b>${bonus ? `<br>${esc(bonus)}` : ""}`;
  } catch (error) {
    return esc(loc`${characterName(actor)}: review this character before settlement (${error.message})`);
  }
}

/** Post XP report (Wrap-up step 2, and End's tick): the card for the mission in the setting. */
export async function postXPReportCard() {
  const mission = getMission(),
    over = !mission.active,
    // An ended mission reads under the qualities kept at End, as its settlement figures do.
    xp = over && Array.isArray(mission.qualitiesAtEnd) ? recordXP(mission, mission.qualitiesAtEnd) : missionXP(),
    figures = missionSettlementDefaults(),
    // Ended with no Threat Level kept: null, so each agent's line uses that agent's level, as settling does.
    tl = over
      ? (figures.threatLevel ?? mission.threatLevel ?? null)
      : (mission.threatLevel ??
        threatLevel(
          mission,
          teamActors(mission).map(actor => actor.system?.level)
        ).value),
    // An ended mission reports the figures every agent settles on; an active one, what it reads now.
    baseXP = over && Number.isSafeInteger(figures.baseXP) ? figures.baseXP : xp.total,
    team = teamActors(mission);
  const journalId = game.settings.get(SYSTEM, "mission")?.missionId ?? null,
    periodKey = mission.periodKey ?? null;
  const content = xpReportContent({
    name: mission.name,
    threatLevel: tl ?? loc`each agent's level`,
    caliber: caliberLabel(mission.caliber),
    rows: xp.rows,
    total: baseXP,
    setByGC: xp.setByGC === true,
    rulesTotal: xp.rulesTotal ?? xp.total,
    warnings: xp.warnings,
    characters: team.map(actor => characterLine(actor, baseXP, tl, settlementPeriod(mission, runningPeriod()))),
    standing: missionStanding(mission),
    // Settling waits for End, as Wrap-up's own buttons do.
    // A mission from before journals has no id to settle by: its card carries no buttons.
    agents: over && journalId && periodKey ? team.map(actor => ({ id: actor.id, name: characterName(actor) })) : []
  });
  // Shown to the table: the players settle from it.
  await ChatMessage.create({
    speaker: { alias: loc`Game Control` },
    content,
    flags: { [SYSTEM]: { missionReport: { journalId, periodKey, agents: team.map(actor => ({ id: actor.id })) } } }
  });
  // Marked on the mission reported only: another GC may have filed it and started the next meanwhile.
  if (over && !mission.reportPosted) {
    const marked = await missionOp("markReportPosted", { periodKey });
    if (!marked.ok) refuse(marked.message ?? loc`The report was posted, but it could not be marked on the mission.`);
  }
  return xp;
}

/**
 * Whether a card still speaks for its mission: the journal holds the same period it was posted under and the
 * mission is ended or filed. After a Resume, or once made Planned again and started anew, the card is out of date
 * (plan v18, 19.2). A card that names no mission cannot be matched, so it never settles.
 */
function cardCurrent({ journalId = null, periodKey = null } = {}) {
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
const OUT_OF_DATE = () => loc`This report is out of date; settle from Wrap-up.`;

/** A press on a GC's client: today's settle prompt, under the mission's own period. */
export async function settleFromCard(actorId, report = {}) {
  const actor = game.actors?.get(actorId);
  if (!actor) return refuse(loc`That agent no longer exists.`);
  if (!missionsNextEnabled() || !cardCurrent(report)) return refuse(OUT_OF_DATE());
  // Only an agent on that mission's team.
  const record = missionRecordOf(game.journal?.get(report.journalId));
  if (!(record?.team ?? []).includes(actorId)) return refuse(loc`That agent was not on this mission.`);
  return settleLate(report.journalId, actorId);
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
  if (!report || !missionsNextEnabled()) return;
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
        if (game.user.isGM) await settleFromCard(actor.id, report);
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
    if (!missionsNextEnabled() || !cardCurrent({ journalId, periodKey })) throw new Refusal(OUT_OF_DATE());
    const record = missionRecordOf(game.journal?.get(journalId));
    if (!(record?.team ?? []).includes(actorId)) throw new Refusal(loc`That agent was not on this mission.`);
    if (record.settleWaived?.[actorId]) throw new Refusal(loc`The GC marked that agent Won't settle for this mission.`);
    if (settledFor(actor, journalId)) throw new Refusal(loc`This mission’s XP was already settled.`);
    settleFromCard(actorId, { journalId, periodKey }).catch(error => refuse(error?.message ?? String(error)));
    return { opened: true };
  }
});
Hooks.on("renderChatMessageHTML", renderReportCard);

/**
 * A chat card is not redrawn when an actor or the mission changes, so its buttons are brought up to date here: a
 * player's request returns before the GC settles, and the settlement then lands as an actor update.
 */
function refreshReportCards() {
  if (!missionsNextEnabled()) return;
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
