/**
 * What the Wrap-up view shows (GC Console plan 6.10), as a pure function over plain objects: the header, the two
 * fact lines, the six numbered steps with their states and buttons, who has settled, and the three sections that
 * hold each row's story-scene count with its override and the mission-wide "ignored (half)" ticks.
 *
 * `wrapupModel(input)`:
 *   record    the `mission` setting's record, or null
 *   journalId the mission's journal, for the button that opens Mission details at the team; null without one
 *   setting   none | active | ended | filed (shell-view.mjs `settingState`)
 *   team      `[{ id, name, rewards, level }]`: the team's agents still in the world, with their reward ledgers
 *             and Career Level now
 *   running   the mission usage period running now
 *   baseXP    the base XP earned as the record reads now (the GC's own figure when set)
 *   rulesXP   the rules' base XP, for the value button's tooltip (defaults to `baseXP`)
 *   scope     whose base XP the value button shows (the mission in the setting: journal id and period), so a save
 *             that lands after the view moved on to another mission never touches its button
 *   afterAction  whether the After-action notes page exists
 *   next      `{ id, name }` of a mission whose Start waits on this File, or null
 *   primary   the shell's filled button, `{ action }` or null
 */
import { countNoun, loc } from "../../../../../i18n.mjs";
import { missionCounts, rowKey, storyScenesOf } from "../../counts.mjs";
import { figuresDiffer, missionWideRows, resettleDelta } from "../../plans/end.mjs";
import { signed } from "../../../../../handlebars-helpers.mjs";
import { storySceneShort } from "../shell-view.mjs";
import { rewardKey, settlementStanding } from "../../plans/settle.mjs";
import { valueButtonModel } from "../value-button.mjs";

const number = value => Number(value).toLocaleString("en-US");
const scenes = count => `${count} ${countNoun(count, loc`story scene`, loc`story scenes`)}`;

/** A row's count as Wrap-up words it, from counts.mjs. */
function countText(row, entry) {
  if (!row) return scenes(Number.isSafeInteger(entry.scenes) && entry.scenes > 0 ? entry.scenes : 1);
  if (row.source === "override") return loc`${scenes(row.count)} (set by GC)`;
  if (row.source === "once") return loc`pays once`;
  if (row.source === "typed") return loc`${scenes(row.count)} (typed)`;
  return row.planned !== row.count ? loc`${scenes(row.count)} (${row.planned} planned)` : scenes(row.count);
}

function sections(record) {
  const counts = missionCounts(record);
  const rows = (list, group, done) =>
    (record[list] ?? []).map(entry => {
      const key = rowKey(entry),
        row = group[key];
      return {
        list,
        key,
        name: entry.name || String(entry.id ?? key),
        count: countText(row, entry),
        mark: done(entry).text,
        // Every row's mark and count are the GC's to change, on the rules or off them (Sacha, 2026-12-16).
        done: done(entry).on,
        toggle: done(entry).toggle,
        toggleLabel: loc`${done(entry).toggle}: ${entry.name || String(entry.id ?? key)}`,
        canSet: row?.source !== "once",
        overridden: row?.source === "override"
      };
    });
  const placed = ["security", "otherComplications"].flatMap(list =>
    (record[list] ?? []).map(entry => {
      const row = counts.complications[rowKey(entry)];
      return {
        name: entry.name || String(entry.id ?? ""),
        count: row?.half
          ? loc`${scenes(row.full)}, ${row.half} bypassed (half)`
          : scenes(row ? row.full : Math.max(1, Number(entry.count) || 1))
      };
    })
  );
  const wide = missionWideRows(record).map(row => ({
    id: row.id,
    name: row.label,
    // The op checks this is still the row at `id` (ids are list positions).
    rowLabel: row.label,
    ignored: row.ignored,
    state: row.ignored ? loc`ignored (half)` : loc`counted`,
    toggle: row.ignored ? loc`Count in full` : loc`Ignore (half)`,
    label: row.ignored ? loc`Count ${row.label} in full` : loc`Ignore ${row.label} (half, p.435)`
  }));
  const mark = (on, yes, no, setYes, setNo) => ({ on, text: on ? yes : no, toggle: on ? setNo : setYes });
  const objectives = rows("objectives", counts.objectives, entry =>
      mark(entry.complete === true, loc`done`, loc`not done`, loc`Mark done`, loc`Mark not done`)
    ),
    antagonists = rows("antagonists", counts.antagonists, entry =>
      mark(entry.encountered === true, loc`faced`, loc`not faced`, loc`Mark faced`, loc`Mark not faced`)
    );
  const timeLimit = wide.find(row => row.id === "timeLimit");
  return [
    { id: "objectives", title: loc`Objectives (${objectives.length})`, rows: objectives, wide: [], placed: [] },
    { id: "antagonists", title: loc`Antagonists (${antagonists.length})`, rows: antagonists, wide: [], placed: [] },
    {
      id: "complications",
      title: loc`Complications (${placed.length + wide.length})`,
      fact: timeLimit ? loc`Time limit: ${timeLimit.state}` : "",
      rows: [],
      placed,
      wide
    }
  ].map(section => ({ ...section, none: !(section.rows.length + section.placed.length + section.wide.length) }));
}

/** "Played story scenes…" (plan v18, 19.1): each opens M's All at stake on it, to change its row states by hand. */
function playedScenes(record) {
  return storyScenesOf(record)
    .filter(scene => scene.played)
    .sort((a, b) => (Number(a.played.order) || 0) - (Number(b.played.order) || 0))
    .map(scene => {
      const short = storySceneShort(record, scene.id);
      const name = short ? `${short.title}${short.suffix}` : scene.id;
      return { id: scene.id, name, label: loc`Open what was at stake in ${name}` };
    });
}

export function wrapupModel({
  record = null,
  journalId = null,
  setting = "none",
  team = [],
  running = "initial",
  baseXP = 0,
  rulesXP = baseXP,
  scope = "",
  afterAction = false,
  next = null,
  interrupted = false,
  requests = 0,
  possessions = 0,
  primary = null
} = {}) {
  if (!record || setting === "none")
    return { empty: true, text: loc`Nothing to wrap up.`, campaign: loc`Go to Campaign` };
  const name = record.name || loc`The mission`,
    active = setting === "active",
    filed = setting === "filed",
    filled = action => (primary?.action === action ? "gc-primary" : "");
  const button = (action, label, more = {}) => ({ action, label, cls: filled(action), ...more });

  const all = storyScenesOf(record),
    planned = all.filter(scene => scene.kind !== "intel" && !scene.extra),
    counted = scene => !!scene.played && scene.played.counted !== false,
    extra = all.filter(scene => scene.extra && counted(scene)).length,
    objectives = record.objectives ?? [],
    critical = objectives.filter(entry => entry.critical && !entry.complete).length;
  const playedCount = planned.filter(counted).length,
    done = objectives.filter(entry => entry.complete).length;
  const facts = [
    !planned.length
      ? loc`Story scenes played: ${record.scenesPlayed ?? 0}`
      : extra
        ? loc`Story scenes: ${playedCount} of ${planned.length} played, +${extra} extra`
        : loc`Story scenes: ${playedCount} of ${planned.length} played`,
    critical
      ? loc`Objectives: ${done} of ${objectives.length} done; ${critical} critical not done`
      : loc`Objectives: ${done} of ${objectives.length} done`
  ];

  const figures = active ? null : (record.settlementFigures ?? null),
    own = Number.isSafeInteger(record.baseXpOverride) && record.baseXpOverride >= 0;
  const standing = settlementStanding(record, team, running),
    paid = team.filter(agent => record.standingPaid?.[agent.id]).length,
    infractions = (record.infractions ?? []).length;
  const rewardOf = id => team.find(agent => agent.id === id)?.rewards?.[rewardKey(standing.period)];
  const settledRow = agent => {
    // While the mission is in play again the figures kept at End are stale: nothing to settle again yet.
    const differ = active ? null : figuresDiffer(record, agent.id, rewardOf(agent.id));
    if (!differ) return { ...agent, state: loc`settled`, buttons: [] };
    const tl = differ.now.threatLevel !== null && differ.then.threatLevel !== differ.now.threatLevel;
    // What settling again would add or take off, where that is sure (`resettleDelta`).
    const delta = resettleDelta(rewardOf(agent.id), differ.now, { level: agent.level });
    return {
      ...agent,
      state: tl
        ? loc`settled at ${number(differ.then.baseXP)}, Threat Level ${differ.then.threatLevel ?? "—"}; the mission now reads ${number(differ.now.baseXP)}, Threat Level ${differ.now.threatLevel}`
        : loc`settled at ${number(differ.then.baseXP)}; the mission now reads ${number(differ.now.baseXP)}`,
      owed: true,
      buttons: [
        button("settleAgain", delta === null ? loc`Settle again…` : loc`Settle again (${signed(delta)} XP)…`, {
          label2: loc`Settle ${agent.name} again`
        }),
        // Leave it sends back the figures shown, so a change since refuses instead of being left unseen.
        button("leaveFigures", loc`Leave it`, {
          label2: loc`Leave ${agent.name}'s settlement as it is`,
          expect: JSON.stringify(differ.shown)
        })
      ]
    };
  };
  const agents = [
    ...standing.settled.map(settledRow),
    ...standing.owed.map(agent => ({
      ...agent,
      state: loc`not yet`,
      owed: true,
      // Settling asks the GC to confirm the mission has ended, so the buttons wait for End.
      buttons: active
        ? []
        : [
            button("settleAgent", loc`Settle…`, { label2: loc`Settle ${agent.name}` }),
            button("wontSettle", loc`Won't settle`, { label2: loc`${agent.name} won't settle` })
          ]
    })),
    ...standing.waived.map(agent => ({
      ...agent,
      state: loc`won't settle`,
      buttons: [button("undoWontSettle", loc`Undo`, { label2: loc`Undo: ${agent.name} won't settle` })]
    }))
  ];

  const recovery = [
    ...(interrupted ? [button("repairWrapup", loc`Review interrupted write`)] : []),
    ...(requests ? [button("answerWrapup", loc`Answer requests (${requests})`)] : []),
    ...(possessions ? [button("possessionsWrapup", loc`Review possession requests (${possessions})`)] : [])
  ];
  const outstanding = recovery.map(({ action }) => ({ action }));
  if (active) outstanding.push({ action: "endMission" });
  else {
    if (!record.reportPosted) outstanding.push({ action: "postXPReport" });
    for (const agent of agents.filter(agent => agent.owed)) {
      outstanding.push({ action: agent.buttons[0].action, key: agent.id });
      agent.buttons[0].cls = primary?.key === agent.id ? filled(agent.buttons[0].action) : "";
    }
    if (paid < team.length) outstanding.push({ action: "awardStanding" });
  }

  // None ticked is nobody (state.mjs `missionTeam`), so the step says what fills its list and offers it.
  const noTeam = (record.team ?? []).length
    ? null
    : {
        text: loc`No team ticked: nobody settles XP or is paid standing until you tick one.`,
        buttons: journalId
          ? [
              button("editDetails", loc`Edit details…`, {
                label2: loc`Edit details: team`,
                key: journalId,
                field: "team"
              })
            ]
          : []
      };

  const steps = [
    {
      id: "end",
      buttons: active ? [button("endMission", loc`End mission…`)] : [],
      label: active ? "" : loc`End mission`,
      state: active ? "" : loc`done`,
      after: setting === "ended" ? [button("resumeMission", loc`Resume mission`)] : []
    },
    {
      id: "report",
      buttons: [button("postXPReport", loc`Post XP report`)],
      // The base XP is the shared value button (plan v18, 19.1; value-button.mjs): click, type, Enter; its own Clear
      // goes back to the rules' figure, which is in its tooltip.
      value: valueButtonModel({ name: "baseXp", value: baseXP, rule: rulesXP, set: own, label: loc`Base XP`, scope }),
      state: [
        own ? loc`base XP` : loc`base XP earned`,
        ...(figures && Number.isSafeInteger(figures.threatLevel) ? [loc`Threat Level ${figures.threatLevel}`] : []),
        ...(record.reportPosted ? [loc`posted`] : [])
      ].join("; ")
    },
    {
      id: "settle",
      label: loc`Settle XP (Settle… here, or the player's own sheet)`,
      buttons: [],
      agents,
      note: noTeam
    },
    {
      id: "exposure",
      buttons: [button("recordExposure", loc`Record exposure…`)],
      state: infractions === 1 ? loc`1 infraction so far` : loc`${infractions} infractions so far`
    },
    {
      id: "standing",
      buttons: [button("awardStanding", loc`Award standing…`)],
      state: team.length ? loc`paid to ${paid} of ${team.length}` : loc`no agents on the team`
    },
    filed
      ? {
          id: "file",
          label: loc`Filed`,
          buttons: [],
          after: [
            button("undoFile", loc`Undo file`),
            ...(afterAction ? [button("afterActionNotes", loc`After-action notes`)] : [])
          ]
        }
      : {
          id: "file",
          buttons: active ? [] : [button("fileMission", next ? loc`File and start ${next.name}` : loc`File mission…`)],
          label: active ? loc`File mission` : "",
          state: active ? loc`after End mission` : loc`keeps the record`
        }
  ].map((step, index) => ({
    label: "",
    state: "",
    value: null,
    after: [],
    agents: [],
    note: null,
    ...step,
    number: index + 1
  }));

  return {
    empty: false,
    recovery,
    outstanding,
    header: filed ? loc`${name}, filed` : loc`Wrap up ${name}`,
    next: next ? { text: loc`then ${next.name}`, forget: loc`Forget` } : null,
    facts,
    firstFact: facts[0],
    restFacts: facts.slice(1),
    // The first fact opens to the played story scenes, so the list costs no height until it is wanted.
    played: playedScenes(record),
    steps,
    sections: sections(record),
    labels: { set: loc`Set…`, clear: loc`Clear`, none: loc`None.` }
  };
}
