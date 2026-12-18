/**
 * Start mission in a running world (GC Console plan v17, 4.2, 6.5): the host `start-op.mjs` asks for, read from and
 * written to this world, and the registration of the `start` operation. Everything here is reached only through
 * `missionOp("start", …)`, which answers "off" while the missions switch is off.
 *
 *  - `startWorld(record)`: what `startPlan` reads from the world beyond the settings.
 *  - `startPreview(journalId, choices)`: the plan and its digest for the Start dialog.
 *  - `setOwedSettlementsSource(fn, handlers)`: who lists filed missions still to settle (`fn() => [{ id, name,
 *    agents }]`) and what settles them.
 */
import { esc } from "../../../../html.mjs";
import { countNoun, loc } from "../../../../i18n.mjs";
import { injuryHealingDice, validateCriticalInjuryRecord } from "../../../../rules/critical-injuries.mjs";
import { missionStanding, sessionDiceApplied } from "../../../../rules/gc/mission.mjs";
import { standingStatus } from "../../../../rules/standing.mjs";
import { gcDiceStatus, withGCDicePool } from "../../../../services/gc-dice.mjs";
import { startUsagePeriod } from "../../../../services/periods.mjs";
import { readSetting } from "../../../../settings.mjs";
import { clockEpoch, sharedTimers } from "../../../game-clock.mjs";
import { postUndo } from "../../../undo.mjs";
import { applySessionDiceAdjustments } from "../../mission.mjs";
import { gmRecipients } from "../../ui.mjs";
import { missionJournals, missionRecordOf } from "../access.mjs";
import { clockDate, dateLabel } from "../dates.mjs";
import { registerMissionEffect, registerMissionOp } from "../ops.mjs";
import { showToPlayers } from "../ownership.mjs";
import { startOperation } from "./start-op.mjs";
import { caliberLabel, startPlan } from "./start.mjs";

const SYSTEM = "spycraft2";
const FLAGS = `flags.${SYSTEM}`;
const periods = () => readSetting("usagePeriods", {}) ?? {};
const whole = value => Math.max(0, Math.trunc(Number(value) || 0));
const money = value => `$${Math.abs(value).toLocaleString("en-US")}`;

let owedSource = () => [],
  owedHandlers = null;
/**
 * Register who lists the filed missions still to settle, most recently played first (the same list Campaign marks),
 * and, with `handlers = { settleLate(journalId, actorId), wontSettle(journalId, actorId) }`, what the Start dialog's
 * Settle… and Won't settle buttons call.
 */
export function setOwedSettlementsSource(source, handlers = null) {
  owedSource = typeof source === "function" ? source : () => [];
  owedHandlers = handlers?.settleLate && handlers?.wontSettle ? handlers : null;
}
export const owedSettlementHandlers = () => owedHandlers;

/** An agent's open injuries that heal in missions, as `healingPlan` reads them. */
function openInjuries(actor) {
  const care = actor.flags?.[SYSTEM]?.criticalInjuryCare ?? {};
  return Object.entries(actor.flags?.[SYSTEM]?.criticalInjuryRolls ?? {}).flatMap(([id, record]) => {
    let result;
    try {
      ({ result } = validateCriticalInjuryRecord(record));
    } catch {
      return [];
    }
    const dice = result?.listed ? injuryHealingDice(result) : null;
    if (!dice || care[id]?.healed === true) return [];
    return [{ id, name: result.name, dice, care: { ...(care[id] ?? {}) } }];
  });
}

const plainAgent = actor => ({
  id: actor.id,
  name: actor.name,
  level: actor.system?.level,
  targeted: Boolean(standingStatus(actor.system).liquidation),
  liquidationMissions: whole(actor.flags?.[SYSTEM]?.liquidationMissions),
  downtimeFrom: actor.flags?.[SYSTEM]?.downtimeFrom ?? null,
  injuries: openInjuries(actor),
  // For the session's action dice line: what Start's adjustment would change (see `applySessionDiceAdjustments`).
  startingDice: actor.system?.actionDice?.max ?? 0,
  diceMultiplier: actor.system?.actionDice?.gainMultiplier ?? 1,
  sessionDice: sessionDiceApplied(actor.flags?.[SYSTEM]?.sessionDiceAdjusted, String(periods().session ?? "initial"))
});

/** The Intel Phase's Briefing page, and whether it has any words (read as the Mission summary reads it). */
function briefingOf(record, journalId) {
  const intel = Object.values(record?.storyScenes ?? {}).find(scene => scene?.kind === "intel"),
    page = intel?.notesPageId ? game.journal?.get(journalId)?.pages?.get(intel.notesPageId) : null;
  if (!page) return null;
  const words = String(page.text?.content ?? "").replace(/<[^>]*>|&nbsp;/g, " ");
  return { pageId: page.id, hasText: Boolean(words.trim()) };
}

/**
 * The order Start lists agents in: the team's own order, then the others by name and id. `game.actors` is not in
 * the same order on every client (after an adventure import, for one), and the Start preview's digest follows the
 * order of its lines, so a second GC's Start must list them as the lead does.
 */
export const byTeamThenName = team => (a, b) => {
  const place = agent => {
    const at = team.indexOf(agent.id);
    return at === -1 ? team.length : at;
  };
  const text = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
  return place(a) - place(b) || text(String(a.name ?? ""), String(b.name ?? "")) || text(a.id, b.id);
};

/** What `startPlan` reads from this world beyond the mission settings (see `start.mjs`). */
export function startWorld(record, journalId = null) {
  const team = record?.team ?? [],
    agents = [...(game.actors ?? [])]
      .filter(actor => actor.type === "agent" && !actor.system?.companionOf?.ownerUuid)
      .map(plainAgent)
      .filter(agent => team.includes(agent.id) || agent.injuries.length)
      .sort(byTeamThenName(team));
  const pool = gcDiceStatus(),
    clock = clockDate();
  return {
    clock,
    agents,
    session: { running: Boolean(periods().session) },
    gcDice: {
      current: pool.current === true,
      value: pool.value,
      caliber: pool.caliber ?? null,
      caliberShortfall: whole(pool.caliberShortfall)
    },
    maps: Object.fromEntries([...(game.scenes ?? [])].map(scene => [scene.id, scene.name])),
    viewedMap: game.scenes?.active?.name ?? null,
    timers: sharedTimers().length,
    owed: owedSource() ?? [],
    briefing: briefingOf(record, journalId),
    readiness: {
      clock,
      mapIds: [...(game.scenes ?? [])].map(scene => scene.id),
      actorUuids: [...(game.actors ?? [])].map(actor => actor.uuid),
      team: agents.filter(agent => team.includes(agent.id)).map(agent => ({ id: agent.id, name: agent.name }))
    }
  };
}

/* -------------------------------------------- */
/*  Chat                                         */
/* -------------------------------------------- */

const note = lines => `<div class="spycraft2 chat-note"><p>${lines.map(line => esc(line)).join("<br>")}</p></div>`;
const rollOf = stored => (stored?.json ? [Roll.fromData(stored.json)] : []);
const pairs = object => Object.entries(object ?? {});

/** An Undo entry holding only the fields Start wrote: restore = before, expect = what Start left. */
function undoEntryFor(agent, paths) {
  const actor = game.actors.get(agent.id);
  if (!actor) return null;
  const wrote = (agent.wrote ?? []).filter(([path]) => paths.some(prefix => path.startsWith(prefix)));
  if (!wrote.length) return null;
  const restore = [],
    unset = [];
  for (const [path] of wrote) {
    const before = foundry.utils.getProperty(agent.beforeData ?? {}, path);
    if (before === undefined) unset.push(path);
    else restore.push([path, before]);
  }
  return {
    uuid: actor.uuid,
    name: actor.name,
    restore,
    unset,
    expect: wrote,
    whole: [],
    created: [],
    removed: [],
    combatants: []
  };
}
/** The agent's before-values as a document-shaped object, so a path reads from it as it reads from the actor. */
const beforeData = before => ({
  flags: {
    [SYSTEM]: {
      ...(before?.liquidationMissions !== undefined ? { liquidationMissions: before.liquidationMissions } : {}),
      ...(before?.downtimeFrom ? { downtimeFrom: before.downtimeFrom } : {}),
      criticalInjuryCare: before?.care ?? {}
    }
  }
});

/** A note from Game Control to the GCs, as message data: `post` creates it with its stamp in the same write. */
const gcWhisper = lines => ({ speaker: { alias: loc`Game Control` }, content: note(lines), whisper: gmRecipients() });

/**
 * Run `post`, which creates an Undo note with this label, so that the note is created already carrying `stamp`:
 * a start interrupted right after the note is made then finds it again instead of posting a second one.
 */
async function withStampedUndo(stamp, label, post) {
  const hook = Hooks.on("preCreateChatMessage", message => {
    const flags = message.flags?.[SYSTEM];
    if (flags?.undo?.label === label && !flags.missionStart) message.updateSource({ [`${FLAGS}.missionStart`]: stamp });
  });
  try {
    return await post();
  } finally {
    Hooks.off("preCreateChatMessage", hook);
  }
}
// A module's hook can stop a chat message without an error: Foundry then answers nothing. The step stops so
// that it can be run again, since a lost Undo note could not be made later.
const UNDO_PATHS = {
  undoLiquidation: [`${FLAGS}.liquidationMissions`],
  undoHealing: [`${FLAGS}.criticalInjuryCare.`, `${FLAGS}.downtimeFrom`]
};
/** The Undo note's entries: an agent deleted since their write has none (`undoEntryFor` gives null). */
const undoEntries = (kind, agents) => agents.map(agent => undoEntryFor(agent, UNDO_PATHS[kind])).filter(Boolean);

const notPosted = () => {
  throw new RangeError(loc`A module on this world stopped a chat message of the mission's start.`);
};
const UNDO_LABELS = {
  undoLiquidation: () => loc`Liquidation counts at the mission's start`,
  undoHealing: () => loc`Injury healing and downtime at the mission's start`
};

const POSTS = {
  agentSkipped: ({ name, mission }) =>
    gcWhisper([loc`${name} could not be found or written, so ${mission}'s start left them as they were.`]),
  liquidation: ({ name, roll, target, marked }) => ({
    speaker: { alias: loc`Game Control` },
    content: esc(
      marked
        ? loc`Liquidation check for ${name}: ${roll.total} on 1d20, needing ${target} or less. Marked for Death: ${name} is the target, and their former network the aggressors (pp.399, 440).`
        : loc`Liquidation check for ${name}: ${roll.total} on 1d20, needing ${target} or less. No Marked for Death event this mission (p.440).`
    ),
    rolls: rollOf(roll),
    whisper: gmRecipients()
  }),
  healingTime: ({ actorId, injury, roll }) => ({
    speaker: ChatMessage.getSpeaker({ actor: game.actors.get(actorId) }),
    flavor: loc`Healing time in missions: ${esc(injury)} (p.332)`,
    rolls: rollOf(roll),
    content: String(roll.total)
  }),
  card({ name, caliber, threat, team, clock, record }) {
    const standing = missionStanding(record),
      shift = threat.override
        ? loc` (fixed)`
        : threat.adjust
          ? ` (${threat.base} ${threat.adjust > 0 ? "+" : ""}${threat.adjust})`
          : "";
    return {
      speaker: { alias: loc`Game Control` },
      whisper: gmRecipients(),
      content: note([
        loc`Mission ${name} begins.`,
        loc`Threat Level ${threat.value}${shift}, Caliber ${caliberLabel(caliber)}.`,
        loc`Base standing reward: Reputation ${standing.reputation} or Net Worth ${money(standing.netWorth)}.`,
        loc`GC action dice: ${team.length + 2 * caliber} at each Begin session (${team.length} ${countNoun(team.length, loc`agent`, loc`agents`)} + 2 × Caliber, p.396).`,
        ...(clock ? [loc`Clock: ${clock.from ? dateLabel(clock.from) : loc`no date`} → ${dateLabel(clock.to)}`] : [])
      ])
    };
  },
  undoLiquidation: ({ agents }) => postUndo(UNDO_LABELS.undoLiquidation(), undoEntries("undoLiquidation", agents)),
  undoHealing: ({ agents }) => postUndo(UNDO_LABELS.undoHealing(), undoEntries("undoHealing", agents)),
  gcNote({ name, agents, undoLiquidation, undoHealing }) {
    const lines = [loc`${name}'s start, for the GC:`];
    for (const agent of agents) {
      if (agent.skipped) {
        lines.push(loc`${agent.name}: left as they were.`);
        continue;
      }
      if (agent.unfinished) {
        lines.push(
          loc`${agent.name}: Start stopped before finishing this agent and is on no Undo note. Check their liquidation count, injuries and downtime day, and set them by hand.`
        );
        continue;
      }
      if (agent.liquidation && agent.applied && !("liquidationMissions" in agent.applied))
        lines.push(loc`${agent.name}: liquidation count changed since the preview and left as it is.`);
      else if (agent.liquidation)
        lines.push(
          agent.liquidation.roll
            ? loc`${agent.name}: liquidation count ${agent.liquidation.before} → ${agent.liquidation.missions}; rolled ${agent.liquidation.roll.total}, needing ${agent.liquidation.target} or less.`
            : loc`${agent.name}: liquidation count ${agent.liquidation.before} → 0.`
        );
      // From what went on the agent, not from what was planned: a healing time, a count or a downtime day that
      // someone recorded since the preview is kept, and the note says so.
      const applied = agent.applied ?? {};
      for (const [injuryId, care] of Object.entries(agent.care ?? {})) {
        const done = applied.care?.[injuryId];
        if (!done) lines.push(loc`${agent.name}: ${care.name}, changed since the preview and left as it is.`);
        else if (care.roll && done.healingTotal === care.healingTotal)
          lines.push(
            loc`${agent.name}: ${care.name}, healing time rolled ${done.healingTotal}; missions counted ${done.missions - care.steps} → ${done.missions}.`
          );
        else
          lines.push(
            loc`${agent.name}: ${care.name}, missions counted ${done.missions - care.steps} → ${done.missions} of ${done.healingTotal}.`
          );
      }
      if (agent.unposted)
        lines.push(loc`${agent.name}: a roll's chat message could not be posted; its result is above.`);
      if (agent.lostEvent)
        lines.push(loc`${agent.name}: the Marked for Death event could not be saved on the mission; add it by hand.`);
      if (agent.anchor && !applied.downtimeFrom)
        lines.push(loc`${agent.name}: downtime day changed since the preview and left as it is.`);
      else if (agent.anchor)
        lines.push(
          loc`${agent.name}: downtime counted from ${agent.before?.downtimeFrom ? dateLabel(agent.before.downtimeFrom, { weekday: false }) : loc`no date`} → ${dateLabel(agent.anchor, { weekday: false })}.`
        );
    }
    if (undoLiquidation) lines.push(loc`The liquidation counts have their own Undo note.`);
    if (undoHealing) lines.push(loc`Healing and downtime have their own Undo note; a rolled healing time stands.`);
    return gcWhisper(lines);
  }
};

/* -------------------------------------------- */
/*  The host                                     */
/* -------------------------------------------- */

const daysBefore = (calendar, year, month) => {
  const leap = calendar.isLeapYear?.(year) === true;
  return calendar.months.values
    .slice(0, month)
    .reduce((sum, entry) => sum + (leap ? (entry.leapDays ?? entry.days) : entry.days), 0);
};

const host = {
  world: current => startWorld(current.record, current.journalId),
  period: () => String(periods().mission ?? "initial"),
  startPeriod: () => startUsagePeriod("mission"),
  // The plain mission usage period: rewards, their guard and the award ledger are keyed by it.
  periodKey: () => String(periods().mission ?? "initial"),
  sessionKey: () => String(periods().session ?? "initial"),
  sceneKey: () => String(periods().scene ?? "initial"),
  now: () => Date.now(),
  randomID: () => foundry.utils.randomID(),
  async roll(formula) {
    const roll = await new Roll(formula).evaluate();
    return { total: roll.total, json: roll.toJSON() };
  },
  agent(id) {
    const flags = game.actors.get(id)?.flags?.[SYSTEM];
    if (!game.actors.get(id)) return null;
    return {
      ...(flags?.liquidationMissions !== undefined ? { liquidationMissions: flags.liquidationMissions } : {}),
      downtimeFrom: flags?.downtimeFrom ?? null,
      care: foundry.utils.deepClone(flags?.criticalInjuryCare ?? {}),
      // The injuries the agent still has: one removed while Start was stopped gets no healing (see `agentWrite`).
      injuries: Object.keys(flags?.criticalInjuryRolls ?? {})
    };
  },
  /** Applies what `agentWrite` decided. Returns the pairs `[path, value]` it wrote, or null when the agent is gone. */
  async writeAgent(id, write) {
    const actor = game.actors.get(id);
    if (!actor) return null;
    const update = {},
      wrote = [];
    const set = (path, value) => {
      update[path] = value;
      wrote.push([path, value]);
    };
    if ("liquidationMissions" in write) set(`${FLAGS}.liquidationMissions`, write.liquidationMissions);
    if (write.downtimeFrom)
      for (const [part, value] of pairs(write.downtimeFrom)) set(`${FLAGS}.downtimeFrom.${part}`, value);
    for (const [injuryId, care] of pairs(write.care)) {
      const at = `${FLAGS}.criticalInjuryCare.${injuryId}`;
      update[`${at}.healingTotal`] = care.healingTotal;
      set(`${at}.missions`, care.missions);
      if (care.healed) set(`${at}.healed`, true);
    }
    // A module's hook can stop an update without an error: Foundry then answers nothing. That is a failed write,
    // so the step stops and the GC can try again or skip this agent.
    // Only what differs is sent: Foundry answers nothing for an update that changes nothing, which a write made
    // again after a failed checkpoint would be, and that must not read as a stopped write.
    const changed = Object.fromEntries(
      Object.entries(update).filter(([path, value]) => foundry.utils.getProperty(actor, path) !== value)
    );
    if (Object.keys(changed).length && !(await actor.update(changed)))
      throw new RangeError(loc`A module on this world stopped ${actor.name} from being saved.`);
    return wrote;
  },
  /** One message per key and start: a repair finds the one already posted. */
  async post(key, kind, data, start) {
    const stamp = `${start}:${key}`,
      found = [...(game.messages ?? [])].some(message => message.flags?.[SYSTEM]?.missionStart === stamp);
    if (found) return;
    const prepared =
      kind === "undoLiquidation" || kind === "undoHealing"
        ? { ...data, agents: data.agents.map(agent => ({ ...agent, beforeData: beforeData(agent.before) })) }
        : data;
    // Every message is created with its stamp, never stamped afterwards. An Undo note is posted by its own helper,
    // so its stamp is added as it is created; the rest are plain data created here.
    if (UNDO_LABELS[kind]) {
      // Every agent on the note deleted since their write: there is nothing to undo, so there is no note. Posting
      // none is not a failed post, which would stop Start for good (the agents stay deleted).
      if (!undoEntries(kind, prepared.agents).length) return;
      const made = await withStampedUndo(stamp, UNDO_LABELS[kind](), () => POSTS[kind](prepared));
      if (!made) notPosted();
      if (made.flags?.[SYSTEM]?.missionStart !== stamp) await made.setFlag(SYSTEM, "missionStart", stamp);
      return;
    }
    const made = POSTS[kind](prepared);
    if (made && !(await ChatMessage.create({ ...made, flags: { [SYSTEM]: { missionStart: stamp } } }))) notPosted();
  },
  adjustSessionDice: () => applySessionDiceAdjustments({ quiet: true }),
  /**
   * Change the GC's dice under the pool's lock: `change(pool)` reads the pool as it is then, so a die spent or
   * awarded while Start ran is kept, and returns the fields to write or null for none.
   */
  changeGCDice: change =>
    withGCDicePool(stored => {
      const patch = change(stored);
      return patch
        ? game.settings.set(SYSTEM, "gcActionDice", {
            ...stored,
            ...patch,
            lastReason: loc`Sized for Caliber ${caliberLabel(patch.caliber)}`
          })
        : null;
    }),
  /** Move the date the clock shows; world time is untouched, so timers keep their remaining time. */
  async setClock(date) {
    const calendar = game.time.calendar,
      time = Math.max(0, Math.floor(Number(game.time.worldTime) || 0)),
      epoch = clockEpoch(),
      shown = epoch === null ? { hour: 8, minute: 0, second: 0 } : calendar.timeToComponents(time + epoch);
    // A date with an hour starts on that hour; one without keeps the time of day shown. A missing month or day is
    // the first.
    const month = Number.isSafeInteger(date.month) ? date.month : 1,
      day = Number.isSafeInteger(date.day) ? date.day : 1,
      onTheHour = Number.isSafeInteger(date.hour);
    const target = calendar.componentsToTime({
      year: date.year,
      day: daysBefore(calendar, date.year, month - 1) + day - 1,
      hour: onTheHour ? date.hour : (shown.hour ?? 0),
      minute: onTheHour ? 0 : (shown.minute ?? 0),
      second: onTheHour ? 0 : (shown.second ?? 0)
    });
    if (target - time !== epoch) await game.settings.set(SYSTEM, "clock", { epoch: target - time });
  },
  async activateMap(sceneId) {
    const scene = game.scenes?.get(sceneId);
    if (scene && !scene.active) await scene.activate();
  },
  /** The mission's Briefing page as it is now (the Intel Phase's notes page), or null. */
  briefingPageId: journalId => {
    const journal = game.journal?.get(journalId);
    return journal ? (briefingOf(missionRecordOf(journal), journalId)?.pageId ?? null) : null;
  },
  /** G's Show to players: readable for every player, kept in their Journal, opened on their screens. */
  async showBriefing(journalId, pageId) {
    const page = game.journal?.get(journalId)?.pages?.get(pageId);
    if (page) await showToPlayers(page);
  }
};

const operation = startOperation(host);
registerMissionOp("start", operation.def);
for (const [name, effect] of Object.entries(operation.effects)) registerMissionEffect(name, effect);

/**
 * The Start preview of a mission for its dialog: `{ plan, digest }`, where `digest` goes back with the confirm as
 * `missionOp("start", { journalId, choices }, { digest })`.
 */
export function startPreview(journalId, choices = {}) {
  const journal = game.journal?.get(journalId),
    record = journal ? missionRecordOf(journal) : null,
    held = readSetting("mission", {}) ?? {},
    // Without the deleted missions, as the operation compares: the two digests must agree.
    journals = missionJournals().flatMap(entry => {
      const found = missionRecordOf(entry);
      return found ? [{ id: entry.id, name: entry.name, record: found }] : [];
    });
  const current = {
    journalId,
    name: journal?.name ?? "",
    record,
    inPlayRecord: held,
    setting: { missionId: held.missionId ?? null },
    seasons: readSetting("seasons", {}) ?? {},
    campaign: readSetting("campaign", {}) ?? {},
    journals
  };
  return {
    plan: startPlan(record, operation.worldOf(current, choices)),
    digest: operation.startShownDigest(current, choices)
  };
}
