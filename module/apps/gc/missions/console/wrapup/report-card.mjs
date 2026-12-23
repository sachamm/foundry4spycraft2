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
import { refuse } from "../../../../../error-notices.mjs";
import { characterName } from "../../../../../rules/token-numbers.mjs";
import { characterMissionXP, missionStanding, threatLevel } from "../../../../../rules/gc/mission.mjs";
import { crossroadsMissionXPPolicy } from "../../../../../rules/crossroads-xp.mjs";
import { crossroadsXPContext, missionSettlementDefaults } from "../../../mission-defaults.mjs";
import { getMission, missionTeam, missionXP } from "../../../state.mjs";
import { missionRecordOf } from "../../access.mjs";
import { missionOp } from "../../ops.mjs";
import { rewardKey, settlementPeriod } from "../../plans/settle.mjs";
import { recordXP } from "../../plans/end.mjs";
import { caliberLabel } from "../../plans/start.mjs";
import { runningPeriod } from "./ops.mjs";
import { settleLate } from "./settle.mjs";
import { xpReportContent } from "./report-content.mjs";
import { OUT_OF_DATE, cardCurrent, registerReportCardSettler } from "./report-card-hooks.mjs";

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
          missionTeam(mission).map(actor => actor.system?.level)
        ).value),
    // An ended mission reports the figures every agent settles on; an active one, what it reads now.
    baseXP = over && Number.isSafeInteger(figures.baseXP) ? figures.baseXP : xp.total,
    team = missionTeam(mission);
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

/** A press on a GC's client: today's settle prompt, under the mission's own period. */
export async function settleFromCard(actorId, report = {}) {
  const actor = game.actors?.get(actorId);
  if (!actor) return refuse(loc`That agent no longer exists.`);
  if (!cardCurrent(report)) return refuse(OUT_OF_DATE());
  // Only an agent on that mission's team.
  const record = missionRecordOf(game.journal?.get(report.journalId));
  if (!(record?.team ?? []).includes(actorId)) return refuse(loc`That agent was not on this mission.`);
  return settleLate(report.journalId, actorId);
}

registerReportCardSettler(settleFromCard);
