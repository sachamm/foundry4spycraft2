/**
 * What the agent sheet shows about settling XP, gaining a level and time between missions
 * (docs/design/player-experience.md 8.1 to 8.3). Each function returns plain template context.
 *
 *   advancementCues(actor, { editable, fighting })   the rail's Level up button or its quiet "why not yet", the
 *                                                    pending XP chip, and the Resume advancement banner
 *   downtimeSummary(actor)                           the Dossier's season and downtime lines
 *   afterLevelGained(sheet)                          the one handoff every way of gaining a level ends with
 */
import { loc, countNoun } from "../i18n.mjs";
import { refuse } from "../error-notices.mjs";
import { actorPrompt } from "../documents/actor/prompts.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { injuryHealingLeft } from "../rules/critical-injuries.mjs";
import { clockDate, currentYearInForce, dateLabel, fullMonthsBetween } from "../apps/gc/missions/dates.mjs";
import { currentSeasonInForce } from "../apps/gc/missions/seasons.mjs";
import {
  pendingMissionReports,
  requestMissionSettle,
  settleRequestState,
  settleStateLabel
} from "../apps/gc/missions/console/wrapup/settle-request.mjs";

/** A few words for the rail on why a level the XP has reached is not offered yet; the full reason is its tooltip. */
function waitLabel(code) {
  if (code === "missionActive") return loc`Level up after this mission`;
  if (code === "combat") return loc`Level up after the fight`;
  if (code === "limit") return loc`Level up after the next mission`;
  if (code === "deferred") return loc`Spend deferred skill points to level up`;
  return loc`Level up needs GC review`;
}

/**
 * The rail's advancement cues. `levelUpReady` follows the same plan adding the level uses, so the button is never
 * offered for a level the sheet would then refuse; while the timing waits, `levelUpWait` says why in its place.
 */
export function advancementCues(actor, { editable = false, fighting = false } = {}) {
  const sys = actor.system,
    earned = Number.isFinite(sys.xpNext) && Number(sys.xp) >= sys.xpNext && sys.level >= 1 && sys.level < 20;
  // One chip, for the earliest mission still to settle: the next one shows once that is settled.
  const [report, ...more] = editable ? pendingMissionReports(actor) : [];
  // Whether the level may be gained is asked only when the rail can show the answer, since asking can be costly
  // (a Drained agent's whole career). A fight's own controls come first: the cue returns when the fight is over.
  // One slot on the rail (2.1): XP is settled first, and the level cue takes the slot once it is.
  const status = earned && !fighting && !report ? actor.advancementStatus : null;
  const out = {
    levelUpReady: editable && status?.allowed === true,
    levelUpWait:
      status && !status.allowed && status.code !== "cap"
        ? { label: waitLabel(status.code), tip: status.reason ?? "" }
        : null,
    pendingXP: null,
    resumeVitality: null
  };
  if (!editable) return out;

  if (report) {
    const state = settleRequestState(actor, report),
      waiting = settleStateLabel(state),
      mission = report.missionName || loc`the mission`;
    out.pendingXP = {
      journalId: report.journalId,
      periodKey: report.periodKey,
      label: waiting ?? loc`Settle XP`,
      disabled: !!waiting,
      tip: more.length
        ? loc`Settle ${characterName(actor)}'s XP for ${mission}. ${more.length} more ${countNoun(more.length, loc`mission`, loc`missions`)} to settle after it.`
        : loc`Settle ${characterName(actor)}'s XP for ${mission}. The GC confirms it.`
    };
  }

  const [index] = actor.pendingVitality ?? [];
  if (index !== undefined)
    out.resumeVitality = {
      index,
      text: loc`Career Level ${sys.level} saved · vitality still needed for level ${index + 1}`,
      button: loc`Resume advancement`
    };
  return out;
}

/** The Dossier's season and downtime lines (8.1): what is in force now and what this agent's injuries wait for. */
export function downtimeSummary(actor) {
  const rows = [];
  const season = currentSeasonInForce(),
    year = currentYearInForce();
  if (season?.name) rows.push({ label: loc`Season`, value: season.name });
  if (year != null) rows.push({ label: loc`Year in force`, value: String(year) });
  const flags = actor.flags?.spycraft2 ?? {},
    anchor = flags.downtimeFrom ?? null,
    today = clockDate();
  if (anchor) {
    const since = dateLabel(anchor, { weekday: false });
    const months = today ? fullMonthsBetween(anchor, today) : null;
    rows.push({
      label: loc`Downtime counted from`,
      value:
        Number.isSafeInteger(months) && months > 0
          ? loc`${since} (${months} full ${countNoun(months, loc`month`, loc`months`)} so far)`
          : since
    });
  }
  const healing = Object.values(flags.criticalInjuryCare ?? {}).filter(
    care => care && care.healed !== true && injuryHealingLeft(care) !== null
  );
  if (healing.length) {
    const left = Math.max(...healing.map(care => injuryHealingLeft(care)));
    rows.push({
      label: loc`Injuries healing`,
      value: loc`${healing.length}, the longest with ${left} ${countNoun(left, loc`mission`, loc`missions`)} left`
    });
  }
  return {
    heading: loc`Season and downtime`,
    rows,
    empty: rows.length ? "" : loc`No season, date or downtime is set yet.`,
    note: loc`Injuries heal by one step at each mission start, and by one more for each full month of downtime.`
  };
}

/**
 * After a level is gained from the rail, a class block or a dropped class: the sheet turns to Edit with what is
 * left open in view, and the keyboard lands on the first thing to do (vitality still to roll, else the next step).
 */
export async function afterLevelGained(sheet) {
  if (!sheet?.rendered || !sheet.isEditable) return;
  sheet._editMode = true;
  if (sheet._open) sheet._open.todo = true;
  await sheet.render();
  const root = sheet.element;
  const target =
    root?.querySelector?.(".sc2-resume-advancement button") ??
    [...(root?.querySelectorAll?.('[data-action="setupTask"].sc2-primary-action') ?? [])].find(
      button => button.offsetParent !== null
    );
  target?.focus?.();
}

/**
 * The rail's Level up: an agent with a career is offered its latest class first, one press, beside the class
 * browser. A class at the end of its table is not offered, so the browser opens at once.
 * @param {object} actor
 * @param {() => *} browse  opens the class browser
 */
export async function levelUp(actor, browse) {
  const last = actor.system.progression.at(-1),
    cls =
      last && actor.items.find(item => item.type === "class" && (item.system.identifier || item.name) === last.classId);
  if (!cls) return browse();
  const most = cls.system.table?.length || (cls.system.expert ? 10 : 20);
  if ((actor.system.classLevels?.[last.classId] ?? 0) >= most) return browse();
  const choice = await actorPrompt("progression.levelUpChoice", actor, {
    cls,
    careerLevel: actor.system.progression.length + 1
  });
  if (choice === "continue") return actor.addClassLevel(cls, { askOverride: true });
  return choice === "browse" ? browse() : null;
}

/** Settle the agent's earliest pending mission report: the sheet chip's press, the same request as the card's. */
export async function settlePendingXP(actor, { journalId, periodKey } = {}) {
  const report = pendingMissionReports(actor).find(
    entry => entry.journalId === journalId && entry.periodKey === periodKey
  );
  // Settled, waived or reopened since the chip was drawn: there is nothing to ask for.
  if (!report) return null;
  try {
    return await requestMissionSettle(actor, report);
  } catch (error) {
    return refuse(error?.message ?? String(error));
  }
}

/** Resume advancement: roll the vitality a saved level still waits for, unless it has been rolled meanwhile. */
export async function resumeAdvancement(sheet, index) {
  const actor = sheet.actor,
    outcome = await actor.resumeVitality(index);
  if (outcome === "done")
    globalThis.ui?.notifications?.info?.(loc`Vitality for Career Level ${index + 1} is already rolled.`);
  if (outcome === "changed")
    globalThis.ui?.notifications?.warn?.(loc`Career Level ${index + 1} changed. Check it, then resume again.`);
  await sheet.render();
  // Closed without rolling: the banner stays, and the keyboard is back on its button.
  if (outcome === "kept") sheet.element?.querySelector?.(".sc2-resume-advancement button")?.focus?.();
  return outcome;
}

// Every way of gaining a level calls this hook on the client that added it (documents/actor/progression.mjs).
globalThis.Hooks?.on?.("spycraft2.levelGained", actor => {
  const sheet = actor?.type === "agent" ? actor.sheet : null;
  if (sheet && "_editMode" in sheet) afterLevelGained(sheet).catch(error => console.warn("spycraft2 |", error));
});
