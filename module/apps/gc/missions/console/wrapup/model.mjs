/**
 * What the Wrap-up view shows (GC Console plan 6.10), as a pure function over plain objects: the header, the two
 * fact lines, the six numbered steps with their states and buttons, who has settled, and the three sections that
 * hold each row's story-scene count with its override and the mission-wide "ignored (half)" ticks.
 *
 * `wrapupModel(input)`:
 *   record    the `mission` setting's record, or null
 *   setting   none | active | ended | filed (shell-view.mjs `settingState`)
 *   team      `[{ id, name, rewards }]`: the team's agents still in the world, with their reward ledgers
 *   running   the mission usage period running now
 *   baseXP    the base XP earned as the record reads now
 *   afterAction  whether the After-action notes page exists
 *   next      `{ id, name }` of a mission whose Start waits on this File, or null
 *   primary   the shell's filled button, `{ action }` or null
 */
import { countNoun, loc } from "../../../../../i18n.mjs";
import { missionCounts, rowKey, storyScenesOf } from "../../counts.mjs";
import { missionWideRows } from "../../plans/end.mjs";
import { settlementStanding } from "../../plans/settle.mjs";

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

export function wrapupModel({
  record = null,
  setting = "none",
  team = [],
  running = "initial",
  baseXP = 0,
  afterAction = false,
  next = null,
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

  const figures = active ? null : (record.settlementFigures ?? null);
  const standing = settlementStanding(record, team, running),
    paid = team.filter(agent => record.standingPaid?.[agent.id]).length,
    infractions = (record.infractions ?? []).length;
  const agents = [
    ...standing.settled.map(agent => ({ ...agent, state: loc`settled`, buttons: [] })),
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
      state: [
        figures?.baseXPSet ? loc`${number(baseXP)} base XP (set by GC)` : loc`${number(baseXP)} base XP earned`,
        ...(figures && Number.isSafeInteger(figures.threatLevel)
          ? [
              figures.threatLevelSet
                ? loc`Threat Level ${figures.threatLevel} (set by GC)`
                : loc`Threat Level ${figures.threatLevel}`
            ]
          : []),
        ...(record.reportPosted ? [loc`posted`] : [])
      ].join("; "),
      // Once End has fixed the figures, the GC may set their own; settling uses them.
      after: figures
        ? [
            button("setFigures", loc`Set…`, { label2: loc`Set the base XP and Threat Level` }),
            ...(figures.baseXPSet || figures.threatLevelSet
              ? [button("clearFigures", loc`Clear`, { label2: loc`Use the rules' base XP and Threat Level` })]
              : [])
          ]
        : []
    },
    { id: "settle", label: loc`Settle XP (Settle… here, or the player's own sheet)`, buttons: [], agents },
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
  ].map((step, index) => ({ label: "", state: "", after: [], agents: [], ...step, number: index + 1 }));

  return {
    empty: false,
    header: filed ? loc`${name}, filed` : loc`Wrap up ${name}`,
    next: next ? { text: loc`then ${next.name}`, forget: loc`Forget` } : null,
    facts,
    steps,
    sections: sections(record),
    labels: { set: loc`Set…`, clear: loc`Clear`, none: loc`None.` }
  };
}
