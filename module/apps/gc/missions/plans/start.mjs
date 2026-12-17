/**
 * Start mission as a complete preview (GC Console plan v17, 4.2 "Start effects", 4.8 "The date rule at Start", 6.5).
 * Pure: plain objects in, plain objects out; the Start dialog draws what `startPlan` returns and the Start operation
 * carries it out, so the two cannot disagree. Tested by tools/test-missions-start.mjs.
 *
 * `startPlan(record, world)` takes the Planned mission's record and what the world holds now:
 *
 *   world = {
 *     journalId, name,                          the mission's journal (its name is the mission's)
 *     seasons, campaign,                        the two settings as stored
 *     clock,                                    the game clock's date ({ year, month, day, hour }) or null
 *     missions: [{ id, name, state, order }],   every mission, for "not the next planned mission"
 *     inPlay: { id, name } | null,              the mission in the setting while it is Active or Ended
 *     agents: [{ id, name, level, targeted, liquidationMissions, downtimeFrom, injuries, startingDice,
 *                diceMultiplier, sessionDice: { change } | null }],
 *                                               the team, and every other agent with an open injury
 *                                               (injuries: [{ id, name, dice: { formula, fixed } | null, care }])
 *     session: { running },                     a session has begun and its dice are out
 *     gcDice: { current, value, caliber, caliberShortfall },
 *     maps: { [sceneId]: name }, viewedMap,     maps that exist; the name of the map the players see now
 *     timers,                                   how many timers are running
 *     owed: [{ id, name, agents: [{ id, name }] }],   filed missions still to settle, most recently played first
 *     readiness,                                the `world` argument of `missionReadiness`
 *     briefing: { pageId, hasText } | null,     the Intel Phase's Briefing page, when it exists
 *     choices: { season, setClock, behind, map, dramatic, briefing, briefingPageId, fromClock: { [agentId]: true },
 *                skip: { liquidation: [agentId], healing: [agentId], sessionDice, gcDice }, gcDice: number | null }
 *   }
 *
 * `choices` are the dialog's ticks; a key left out takes the row's default. Every "Start will" line but the usage
 * period can be unticked (owner's principle of 2026-12-16, plan v18 19.1): `skip` names what Start leaves alone,
 * and `gcDice` is a pool the GC typed over the rule's figure. The plan it returns:
 *
 *   { status: "ready" | "hold" | "refused", message, ... }
 *
 *  - "refused": the record is not Planned; `message` says so.
 *  - "hold": another mission is in play; `message`, `inPlay`.
 *  - "ready": `identity` (the first lines), `threat`, `owed`, `seasonRow`, `clockRow`, `prices`, `mapRow`,
 *    `dramaticRow`, `readiness`, `will` (the "Start will" lines, each `{ id, text, tick? }`), `next` (the first
 *    Planned mission when it is another one), and what the operation writes: `record` (the patch that does not depend
 *    on the moment of the start), `campaign`, `clockTo`, `sceneState`, `mapId`, `liquidation`, `healing`,
 *    `sessionDice`, `gcDice`, `briefingPageId`. `lines` holds every line shown, for the digest. A "Start will" line
 *    the GC can untick carries `apply: { name, ticked }`, and the lines that go with it `under` (that name); the GC
 *    dice line carries `value: { name, shown, rule, set }`.
 *
 * `startChecks(plan)` gives the Check lines (warnings first, then notes); they inform and never refuse.
 * `startConfirmedLines(record, world)` are the lines the dialog shows with the GC's ticks: their digest is what the
 * dialog sends and the lead GC compares (`startShownDigest` in start-op.mjs). `startDigestLines` gives the same
 * lines with every tick at its default.
 * `startRecord(plan, record, stamp)` is the whole record patch once the start's own moment is known.
 */
import { countNoun, loc } from "../../../../i18n.mjs";
import { activeQualities, campaignEffects } from "../../../../rules/gc/campaign.mjs";
import { threatBonusActionDice, threatLevel } from "../../../../rules/gc/mission.mjs";
import { storyScenesOf } from "../counts.mjs";
import {
  calendarDate,
  dateLabel,
  durationLabel,
  missionYear,
  startClockRow,
  startDate,
  startDateChanges,
  startsAsFlashback,
  storedDate
} from "../dates.mjs";
import { missionReadiness } from "../readiness.mjs";
import { missionState, stateFields } from "../record.mjs";
import { normalSeason, seasonFixedYear, seasonInForce, seasonSwitchPreview, setSeason } from "../seasons.mjs";
import { sizeGCDice } from "./start-dice.mjs";
import { dayOf, healingPlan } from "./start-healing.mjs";

const ROMAN = ["I", "II", "III", "IV", "V"];
/** A Caliber as it prints: a Roman numeral (style guide 4.4). */
export const caliberLabel = caliber => ROMAN[caliber - 1] ?? String(caliber ?? "");
const SHOWN = 3;

const listed = names =>
  names.length < 2 ? (names[0] ?? "") : loc`${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
const titled = (name, code) => (code ? loc`${name} (${code})` : name);
const clockDayOf = date => {
  const stored = storedDate(date);
  return stored ? { ...stored, month: stored.month ?? 1, day: stored.day ?? 1 } : date;
};
const missions = count => `${count} ${countNoun(count, loc`mission`, loc`missions`)}`;
const fullMonths = count => `${count} ${countNoun(count, loc`full month`, loc`full months`)}`;
const tidyAverage = value => String(Math.round(value * 10) / 10);
const signedDice = value => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : "0");

/** The campaign qualities' change to starting action dice once Start has run: the season's and this mission's. */
function startingDiceQuality(campaign, record) {
  const { effects, conflicts } = campaignEffects(
    activeQualities(Array.isArray(campaign?.qualities) ? campaign.qualities : [], record.qualities ?? [])
  );
  return conflicts.some(conflict => conflict.key === "startingActionDice") ? 0 : (effects.startingActionDice ?? 0);
}

/**
 * Each team agent's change to this session's action dice when Start redoes the adjustment (the same arithmetic as
 * `applySessionDiceAdjustments`): the new adjustment less the one already given this session. `agent.sessionDice` is
 * `{ change }` once this session adjusted the agent (`change` null: adjusted by an older build, left alone).
 */
function sessionDiceChanges(team, bonus, quality) {
  return team.flatMap(agent => {
    const per = Number.isSafeInteger(agent.diceMultiplier) && agent.diceMultiplier > 0 ? agent.diceMultiplier : 1,
      starting = Number.isSafeInteger(agent.startingDice) ? agent.startingDice : null,
      wanted =
        per === 1 && starting !== null ? Math.max(0, starting + quality + bonus) - starting : (bonus + quality) * per,
      given = agent.sessionDice;
    if (given && given.change === null) return [];
    const change = wanted - (given?.change ?? 0);
    return change ? [{ id: agent.id, name: agent.name, change }] : [];
  });
}

/** The GC dice line: its text whole (for the digest), and the parts around the figure the GC can type over. */
function gcDiceLine(dice, { resize, name, apply }) {
  const lead = resize
      ? loc`GC dice ${dice.before}, sized for Caliber ${caliberLabel(dice.from)}; ${name} is ${caliberLabel(dice.caliber)}: ${dice.before} →`
      : loc`GC dice ${dice.before}, already sized for Caliber ${caliberLabel(dice.caliber)}: ${dice.before} →`,
    shortfall = dice.caliberShortfall
      ? ` ${dice.caliberShortfall === 1 ? loc`1 that could not be taken comes off the next rise.` : loc`${dice.caliberShortfall} that could not be taken come off the next rise.`}`
      : "",
    // The dialog's value button shows "(set by GC)" and the rule's figure itself; the line's text (the digest, the
    // chat) says both in words.
    after = (dice.set ? "" : loc`(p.397).`) + shortfall;
  return {
    id: "gcDice",
    text: `${lead} ${dice.value} ${dice.set ? loc`(set by GC; by the rules ${dice.rule}).` : loc`(p.397).`}${shortfall}`,
    lead,
    after,
    value: { name: "gcDice", shown: dice.value, rule: dice.rule, set: dice.set },
    apply
  };
}

function sessionDiceLine(changes, team, threat, levels, bonus) {
  const average = tidyAverage(levels.reduce((sum, level) => sum + level, 0) / Math.max(1, levels.length)),
    same = changes.length === team.length && changes.every(entry => entry.change === changes[0].change);
  if (same && changes[0].change === bonus && bonus > 0)
    return loc`Threat Level ${threat.value}, team average ${average}: ${bonus} more action ${countNoun(bonus, loc`die`, loc`dice`)} each (p.61);`;
  return loc`this session's action dice: ${changes.map(entry => `${entry.name} ${signedDice(entry.change)}`).join(", ")} (Threat Level ${threat.value}, team average ${average}, bonus ${bonus}; campaign qualities included; p.61);`;
}

/** The story scene Start puts in play: the first in plan order, with its short name. */
function firstStoryScene(record) {
  const scene = storyScenesOf(record).find(entry => !entry.extra) ?? null;
  if (!scene) return null;
  const title = scene.kind === "intel" ? loc`Intel Phase` : scene.title || loc`Untitled`;
  return { id: scene.id, kind: scene.kind, title, mapId: scene.maps?.[0] ?? null };
}

function identityLines({ record, name, season, clock, row, threat, team }) {
  const caliber = loc`Caliber ${caliberLabel(record.caliber)}`,
    title = titled(name, record.code),
    own = storedDate(record.date),
    now = calendarDate(clock);
  let first;
  if (row.kind === "flashback")
    first =
      now.precision === "none"
        ? loc`${title}: ${row.year}, a flashback; the clock stays unset, ${caliber}`
        : loc`${title}: ${row.year}, a flashback; the clock stays at ${dateLabel(now)}, ${caliber}`;
  else if (own) first = loc`${title}: ${dateLabel(own)}, ${caliber}`;
  else if (row.kind === "noDate") first = loc`${title}: no date, ${caliber}`;
  else if (row.kind === "fromClock")
    first = loc`${title}: undated, takes the clock's date, ${dateLabel(now, { precision: "month" })}, ${caliber}`;
  else first = loc`${title}: undated, takes ${season?.name ?? ""}'s year, ${seasonFixedYear(season)}, ${caliber}`;
  const seasonLine = season
    ? loc`Season ${season.name}. Threat Level ${threat.value}, fixed now.`
    : loc`Threat Level ${threat.value}, fixed now.`;
  const teamLine = team.length
    ? loc`Team: ${team.map(agent => agent.name).join(", ")}`
    : loc`Team: none ticked: Threat Level ${threat.value}, GC dice for 0 agents`;
  return { first, season: seasonLine, team: teamLine, aria: `${first}; ${seasonLine} ${teamLine}` };
}

function seasonRowOf(record, seasons, campaign, choice) {
  const to = record.seasonId && seasons?.[record.seasonId] ? record.seasonId : null;
  if (!to || campaign?.seasonId === to) return null;
  const from = seasonInForce(seasons, campaign),
    target = { id: to, ...normalSeason(seasons[to]) },
    preview = seasonSwitchPreview(from, target),
    earlier = Boolean(from) && target.sort < from.sort,
    fixed = seasonFixedYear(target);
  const parts = [
    ...(fixed !== null ? [loc`Historical ${fixed}`] : []),
    ...(preview.added.length ? [loc`adds ${preview.added.map(row => row.name).join(", ")}`] : []),
    ...(preview.removed.length ? [loc`removes ${preview.removed.map(row => row.name).join(", ")}`] : []),
    ...(earlier ? [loc`goes back to an earlier season`] : [])
  ];
  return {
    toId: to,
    fromName: from?.name ?? null,
    toName: target.name,
    earlier,
    ticked: choice ?? !earlier,
    text: parts.length
      ? loc`Season: switch to ${target.name} (${parts.join("; ")})`
      : loc`Season: switch to ${target.name}`
  };
}

function clockRowOf(row, choices, timers) {
  if (row.kind === "same") return null;
  const running =
    timers > 0 ? ` ${timers} ${countNoun(timers, loc`timer still running`, loc`timers still running`)}.` : "";
  if (row.kind === "set" || row.kind === "forward")
    return { ...row, text: `${row.text}.${running}`, ticked: choices.setClock !== false };
  if (row.kind === "behind") {
    const chosen = choices.behind === "back" ? "back" : "redate";
    return { ...row, chosen, options: row.options.map(option => ({ ...option, chosen: option.value === chosen })) };
  }
  return { ...row };
}

function pricesLine(record, season, date) {
  const dated = { ...record, date: date ?? record.date },
    year = missionYear(dated, season);
  if (year === null) return null;
  const reason = Number.isSafeInteger(record.ownYear)
    ? loc`its own year`
    : seasonFixedYear(season) !== null
      ? loc`the season's year`
      : loc`the mission's date`;
  return { year, text: loc`Prices and gear: ${year}, ${reason} (p.407)` };
}

function liquidationOf(team) {
  return team.flatMap(agent => {
    const before = Math.max(0, Math.trunc(Number(agent.liquidationMissions) || 0));
    if (agent.targeted) return [{ id: agent.id, name: agent.name, before, missions: before + 1, target: 5 + before }];
    return before > 0 ? [{ id: agent.id, name: agent.name, before, missions: 0, target: null }] : [];
  });
}

function healingLines(entry, clock) {
  const lines = [],
    since = entry.anchor ? dateLabel(entry.anchor, { weekday: false }) : "";
  if (entry.anchorState === "ahead" || entry.anchorState === "fromClock")
    lines.push({
      id: `anchor:${entry.id}`,
      text: loc`${entry.name}: downtime counted to ${since}, after the clock (${dateLabel(clock, { precision: "month" })}).`,
      tick: {
        key: entry.id,
        label: loc`Count from the clock instead`,
        ticked: entry.anchorState === "fromClock"
      }
    });
  else if (entry.anchorState === "none" && (entry.injuries.length || !entry.onTeam))
    lines.push({ id: `anchor:${entry.id}`, text: loc`${entry.name}: downtime not counted, no earlier mission end.` });
  for (const injury of entry.injuries) {
    const what = entry.onTeam
        ? loc`${entry.name}'s ${injury.name}`
        : loc`${entry.name}'s ${injury.name} (off the team)`,
      counted = [
        ...(entry.onTeam ? [loc`1 for the mission`] : []),
        ...(entry.months ? [loc`${fullMonths(entry.months)} of downtime since ${since}`] : [])
      ].join(", ");
    const text =
      injury.total === null
        ? loc`roll the healing time of ${what} (${injury.formula} missions), then count ${missions(injury.steps)} toward it (${counted}, p.332);`
        : injury.healed
          ? loc`heal ${what}: ${missions(injury.leftBefore)} left → healed (${counted}, p.332);`
          : loc`heal ${what}: ${missions(injury.leftBefore)} left → ${injury.leftAfter} (${counted}, p.332);`;
    lines.push({ id: `injury:${entry.id}:${injury.id}`, text });
  }
  return lines;
}

/**
 * A GC dice figure typed by the GC: a whole number from 0, or a string of decimal digits; anything else (true, [7],
 * blanks, "1e2", "0x10") is null.
 */
export function typedDice(value) {
  const typed =
    typeof value === "number" ? value : typeof value === "string" && /^\s*\d+\s*$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(typed) && typed >= 0 ? typed : null;
}

/** The effects the GC unticked and the GC dice they typed, from `choices` (anything malformed reads as "do it"). */
export function startSkips(choices = {}) {
  const skip = choices.skip ?? {},
    ids = list => (Array.isArray(list) ? list.filter(id => typeof id === "string") : []);
  return {
    liquidation: ids(skip.liquidation),
    healing: ids(skip.healing),
    sessionDice: skip.sessionDice === true,
    gcDice: skip.gcDice === true,
    gcDiceValue: typedDice(choices.gcDice)
  };
}

/** See the header. */
export function startPlan(record, world = {}) {
  const name = world.name ?? record?.name ?? "",
    choices = world.choices ?? {},
    skips = startSkips(choices);
  if (!record || missionState(record) !== "planned")
    return { status: "refused", message: loc`${name} is not a planned mission, so it cannot be started.` };
  if (world.inPlay && world.inPlay.id !== world.journalId)
    return {
      status: "hold",
      inPlay: world.inPlay,
      message: loc`${world.inPlay.name} is still in play. Wrap it up first, then Start ${name}.`
    };

  const seasons = world.seasons ?? {},
    campaign = world.campaign ?? {},
    clock = storedDate(world.clock),
    season = record.seasonId && seasons[record.seasonId] ? { id: record.seasonId, ...seasons[record.seasonId] } : null,
    agents = world.agents ?? [],
    team = (record.team ?? []).map(id => agents.find(agent => agent.id === id)).filter(Boolean),
    levels = team.map(agent => agent.level).filter(level => Number.isSafeInteger(level) && level > 0),
    threat = threatLevel(record, levels);

  // The clock and the date (4.8).
  const rawRow = startClockRow({ ...record, name }, season, clock),
    clockRow = clockRowOf(rawRow, choices, Number(world.timers) || 0),
    dates = startDateChanges(record, season, clock, { setClock: choices.setClock, behind: choices.behind }),
    flashback = startsAsFlashback(record, season),
    date = dates.record.date ?? storedDate(record.date) ?? (flashback ? null : startDate(record, season, clock)),
    // The day the clock shows once Start has moved it: a year-only or month-only date is set on its first day
    // (`setClock`), and downtime and anchors count from that day, not from "no day".
    clockAfter = dates.clockTo ? clockDayOf(dates.clockTo) : clock;

  // The season in force.
  const seasonRow = seasonRowOf(record, seasons, campaign, choices.season),
    campaignPatch = seasonRow?.ticked
      ? (setSeason({ seasons, campaign }, { id: seasonRow.toId }).campaign ?? null)
      : null;

  // The first story scene and its map.
  const first = firstStoryScene(record),
    mapName = first?.mapId ? (world.maps?.[first.mapId] ?? null) : null;
  let mapRow = null;
  if (first && mapName)
    mapRow = {
      kind: "activate",
      mapId: first.mapId,
      ticked: choices.map !== false,
      text: loc`Activate the first map: ${mapName} (${first.title})`
    };
  else if (first)
    mapRow = {
      kind: "none",
      mapId: null,
      ticked: false,
      text: world.viewedMap
        ? loc`${first.title} has no map; players keep seeing ${world.viewedMap}.`
        : loc`${first.title} has no map.`
    };
  const dramaticRow =
    first?.kind === "dramatic"
      ? { ticked: choices.dramatic !== false, text: loc`Run it dramatic, as planned (p.435)` }
      : null;
  // The Intel Phase's Briefing, shown to the players as the mission starts: ticked when it has text (19.2).
  const briefing = world.briefing?.pageId ? world.briefing : null,
    briefingRow = briefing
      ? {
          ticked: typeof choices.briefing === "boolean" ? choices.briefing : briefing.hasText === true,
          text: briefing.hasText ? loc`Show the Briefing to players` : loc`Show the Briefing to players (it is empty)`
        }
      : null;

  // Readiness and owed settlements.
  const ready = missionReadiness(record, season, world.readiness ?? {}),
    notes = ready.notes ?? [],
    readiness = {
      count: notes.length,
      title: notes.length ? loc`Readiness: ${notes.length} ${countNoun(notes.length, loc`note`, loc`notes`)}` : "",
      lines: notes.slice(0, SHOWN).map(note => note.text),
      more: notes.length > SHOWN ? loc`+${notes.length - SHOWN} more` : ""
    };
  const owedAll = (world.owed ?? []).filter(entry => entry?.agents?.length),
    owed = {
      missions: owedAll.slice(0, SHOWN).map(entry => ({
        id: entry.id,
        name: entry.name,
        agents: entry.agents,
        text:
          entry.agents.length === 1
            ? loc`${entry.name} (filed): ${entry.agents[0].name} has not settled; they can settle late with its figures.`
            : loc`${entry.name} (filed): ${listed(entry.agents.map(agent => agent.name))} have not settled; they can settle late with its figures.`
      })),
      more: owedAll.length > SHOWN ? loc`+${owedAll.length - SHOWN} more in Campaign` : ""
    };

  // What Start does, in the order it does it (4.2).
  const liquidationAll = liquidationOf(team),
    healingAll = healingPlan(agents, {
      team: team.map(agent => agent.id),
      clock: clockAfter,
      fromClock: choices.fromClock ?? {}
    }),
    // What the GC unticked is left alone: the lines stay, unticked, and the operation leaves those effects out.
    liquidation = liquidationAll.filter(entry => !skips.liquidation.includes(entry.id)),
    healing = healingAll.filter(entry => !skips.healing.includes(entry.id)),
    bonus = world.session?.running ? threatBonusActionDice(threat.value, levels) : 0,
    // No team, no adjustment: the older adjustment would fall back to every player's agent.
    sessionDiceAll = world.session?.running && team.length ? { bonus, levels } : null,
    sessionDice = skips.sessionDice ? null : sessionDiceAll,
    // What each agent's dice actually move by: the session's adjustment is redone to this mission's Threat Level and
    // the qualities in force after Start, less what this session already gave, so a smaller bonus shows as a loss.
    diceChanges = sessionDiceAll
      ? sessionDiceChanges(team, bonus, startingDiceQuality(campaignPatch ?? campaign, record))
      : [],
    pool = world.gcDice?.current ? sizeGCDice(world.gcDice, record.caliber) : null,
    resize = pool && pool.from !== null && pool.from !== pool.caliber,
    // The GC's own figure wins over the rule's (19.1). The line shows when Start resizes the pool (the pool keeps its
    // own controls otherwise), and stays once the GC has typed a figure.
    gcDiceShown =
      pool && (resize || skips.gcDiceValue !== null)
        ? {
            ...pool,
            before: world.gcDice.value,
            rule: pool.value,
            set: skips.gcDiceValue !== null,
            ...(skips.gcDiceValue !== null ? { value: skips.gcDiceValue, caliberShortfall: 0 } : {})
          }
        : null;
  // The day Start leaves on each team agent's downtime anchor, for End to compare with (contract decision 8).
  const startAnchors = Object.fromEntries(
    team.flatMap(agent => {
      const day = healing.find(entry => entry.id === agent.id)?.anchorTo ?? dayOf(agent.downtimeFrom);
      return day ? [[agent.id, day]] : [];
    })
  );
  const will = [
    {
      id: "period",
      text: loc`begin a new mission usage period (once-per-mission uses come back);`
    },
    ...liquidationAll.map(entry => ({
      id: `liquidation:${entry.id}`,
      apply: { name: `do.liquidation.${entry.id}`, ticked: !skips.liquidation.includes(entry.id) },
      text:
        entry.target === null
          ? loc`reset ${entry.name}'s liquidation count: no longer targeted (p.440);`
          : loc`roll for ${entry.name}, targeted: 1d20, ${entry.target} or less (mission ${entry.missions} in a row, p.440);`
    })),
    ...healingAll.flatMap(entry => {
      const shown = healingLines(entry, clockAfter),
        writes = entry.anchorTo || entry.injuries.length;
      // A healthy agent whose downtime day moves has no line of its own: it gets one, so the GC can leave it out too.
      const lines =
        writes && !shown.length && entry.anchorTo
          ? [
              {
                id: `anchor:${entry.id}`,
                text: loc`count ${entry.name}'s downtime from ${dateLabel(entry.anchorTo, { weekday: false })};`
              }
            ]
          : shown;
      // One tick per agent, on their first line: the agent's healing and downtime day go together.
      // The lines after the first are under its tick (`under`).
      return writes && lines.length
        ? [
            { ...lines[0], apply: { name: `do.healing.${entry.id}`, ticked: !skips.healing.includes(entry.id) } },
            ...lines.slice(1).map(line => ({ ...line, under: `do.healing.${entry.id}` }))
          ]
        : lines;
    }),
    ...(diceChanges.length
      ? [
          {
            id: "sessionDice",
            text: sessionDiceLine(diceChanges, team, threat, levels, bonus),
            apply: { name: "do.sessionDice", ticked: !skips.sessionDice }
          }
        ]
      : []),
    ...(gcDiceShown
      ? [gcDiceLine(gcDiceShown, { resize, name, apply: { name: "do.gcDice", ticked: !skips.gcDice } })]
      : [])
  ];

  const ordered = [...(world.missions ?? [])].filter(mission => mission.state === "planned").sort(byPlannedOrder),
    next = ordered.length && ordered[0].id !== world.journalId ? { id: ordered[0].id, name: ordered[0].name } : null;

  const identity = identityLines({ record, name, season, clock, row: rawRow, threat, team }),
    prices = pricesLine(record, season, date);
  const plan = {
    status: "ready",
    journalId: world.journalId ?? null,
    name,
    title: loc`Start mission: ${name}`,
    confirm: loc`Start ${name}`,
    identity,
    threat: { ...threat, levels },
    team: team.map(agent => ({ id: agent.id, name: agent.name })),
    next,
    owed,
    seasonRow,
    clockRow,
    prices,
    mapRow,
    dramaticRow,
    briefingRow,
    readiness,
    will,
    // What the operation writes.
    record: {
      ...stateFields("active"),
      threatLevel: threat.value,
      threatBase: threat.base,
      teamLevels: levels,
      threatAdjustApplied: threat.override ? 0 : threat.adjust,
      ...(dates.record.date ? { date: dates.record.date } : {}),
      ...(dates.record.plannedDate ? { plannedDate: dates.record.plannedDate } : {}),
      playedAt: flashback ? (clock ?? null) : null,
      startAnchors
    },
    startAnchors,
    campaign: campaignPatch ? { seasonId: campaignPatch.seasonId, qualities: campaignPatch.qualities } : null,
    clockTo: dates.clockTo,
    clockAfter,
    sceneState: { storySceneId: first?.id ?? null, dramatic: dramaticRow?.ticked === true },
    firstStoryScene: first,
    mapId: mapRow?.kind === "activate" && mapRow.ticked ? mapRow.mapId : null,
    // Shown only if it is still the page the GC confirmed (`choices.briefingPageId`, kept from the first write), so
    // a repair never shares a page that has since replaced the Briefing.
    briefingPageId:
      briefingRow?.ticked && (choices.briefingPageId == null || choices.briefingPageId === briefing.pageId)
        ? briefing.pageId
        : null,
    liquidation,
    healing,
    sessionDice,
    gcDice: pool,
    // What the dice step does with the GC's pool: "keep" (unticked), a number the GC typed, or null (size it).
    gcDiceSet: skips.gcDice ? "keep" : skips.gcDiceValue
  };
  const checks = startChecks(plan);
  plan.lines = [
    plan.title,
    identity.first,
    identity.season,
    identity.team,
    ...checks.map(check => check.text),
    ...owed.missions.map(entry => entry.text),
    owed.more,
    seasonRow?.text,
    clockRow?.text,
    ...(clockRow?.options ?? []).map(option => option.text),
    clockRow?.hint,
    prices?.text,
    mapRow?.text,
    dramaticRow?.text,
    briefingRow?.text,
    readiness.title,
    ...readiness.lines,
    readiness.more,
    ...will.flatMap(line => [line.text, line.tick?.label])
  ].filter(Boolean);
  return plan;
}

/**
 * The Check lines of a plan, warnings first: `[{ id, weight: "warning" | "note", text, action? }]`. They follow the
 * ticks the plan was made with, inform only and never refuse.
 */
export function startChecks(plan) {
  if (plan?.status !== "ready") return [];
  const checks = [],
    clock = plan.clockRow;
  if (plan.next)
    checks.push({
      id: "notNext",
      weight: "warning",
      text: loc`Check: not the next planned mission; ${plan.next.name} is next.`,
      action: { startInstead: plan.next.id, label: loc`Start ${plan.next.name} instead` }
    });
  if (clock?.kind === "behind" && clock.chosen === "back")
    checks.push({
      id: "clockBack",
      weight: "warning",
      text: loc`Check: the clock goes back ${durationLabel(clock.difference)}.`
    });
  if (plan.seasonRow?.ticked)
    checks.push({
      id: "season",
      weight: "note",
      text: plan.seasonRow.fromName
        ? loc`Note: the season changes, ${plan.seasonRow.fromName} → ${plan.seasonRow.toName}.`
        : loc`Note: the season changes to ${plan.seasonRow.toName}.`
    });
  if (clock?.kind === "forward" && clock.ticked && clock.difference?.years >= 1)
    checks.push({
      id: "clockJump",
      weight: "note",
      text: loc`Note: the clock jumps ${durationLabel(clock.difference)}.`
    });
  return checks;
}

/** Planned missions in the order the campaign lists them: by `order`, ties by id, wherever "the next" is read. */
export const byPlannedOrder = (a, b) =>
  (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.id).localeCompare(String(b.id));

/** The lines of the preview with every tick at its default (the digest is of `startConfirmedLines`). */
export function startDigestLines(record, world = {}) {
  return confirmLines(record, { ...world, choices: {} });
}

/**
 * The lines of the preview with the ticks the GC confirmed. Start stores their digest as it begins and compares
 * it when it adopts the mission, so a start that was interrupted never goes on to apply a plan nobody confirmed.
 */
export const startConfirmedLines = (record, world = {}) => confirmLines(record, world);

function confirmLines(record, world) {
  const plan = startPlan(record, world);
  if (plan.status !== "ready") return [plan.status, plan.message];
  // The day each agent's downtime is counted from goes in as it is stored: two anchors can give the same lines
  // at the default ticks and different ones once a tick is set, and a tick must never write over a changed day.
  const anchors = (world.agents ?? []).map(agent => `anchor ${agent.id} ${JSON.stringify(agent.downtimeFrom ?? null)}`);
  return [...plan.lines, ...anchors];
}

/**
 * The whole record patch of a start, once its moment is known: `stamp = { startedAt, periodKey, playedOrder,
 * session }`. The first story scene is played from now (`played.order` 1; the Intel Phase is never counted), and a
 * Marked for Death event an earlier start's roll left is dropped (this start's roll adds its own).
 */
export function startRecord(plan, record, { startedAt, periodKey, playedOrder, session = null } = {}) {
  const first = plan.firstStoryScene,
    scene = first ? record.storyScenes?.[first.id] : null;
  return {
    ...plan.record,
    startedAt,
    periodKey,
    playedOrder,
    settlementFigures: null,
    triumphMessageId: null,
    standingPaid: {},
    reportPosted: false,
    scriptedEvents: (record.scriptedEvents ?? []).filter(entry => entry?.source !== "liquidation"),
    ...(scene
      ? {
          storyScenes: {
            ...record.storyScenes,
            [first.id]: {
              ...scene,
              played: {
                session,
                at: startedAt,
                order: 1,
                counted: scene.kind !== "intel",
                ranDramatic: plan.sceneState.dramatic,
                rows: {}
              }
            }
          }
        }
      : {})
  };
}
