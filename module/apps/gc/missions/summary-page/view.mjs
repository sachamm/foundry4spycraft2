/**
 * What the Mission summary says (design: docs/design/gc-console.md, 4.9 and 6.12), as a plain object the sheet's
 * template and the embed card draw. Pure: a record and the few world facts it names go in, text comes out, so every
 * state has a Node test and the sheet holds no rules.
 *
 * A line is a list of parts. A part is a string, or one of:
 *   { label }            a run-in label, drawn bold ("Map:")
 *   { uuid, text }       a document that exists: the sheet draws a core content link
 *   { muted }            plain, muted text (a deleted document's stored name, a side note)
 *   { tag }              a small word tag ("dramatic", "played", "now")
 *   { help, text }       a glossary term, drawn with its "?" mark
 * `lineText(line)` gives the same line as plain text.
 *
 * The world facts (`world`), all optional:
 *   isGM                 false gives the one line a player may read
 *   journal              { id, name, ownership, inCompendium, deleted, pages: [{ id, uuid, name, type, ownership,
 *                        afterAction, empty }] } in contents order; a page key that inherits reads the journal's
 *   users                [{ id, name, isGM }], for "shown to Mara"
 *   resolve(uuid)        { name } for a document in the world, else null
 *   label(kind, id)      the catalog name of a quality, security device, gear restriction or exposure objective
 *   storySceneId         the story scene being played
 *   season               { name }
 *   planned              { position, of }: its place among the Planned missions
 *   threatLevel          the level for now, while none is fixed
 *   figures              { baseXP, perStoryScene, record, objectives: { count, xp }, antagonists, complications }
 *   readinessNotes       how many notes Readiness has
 *   settled              ids of team agents who hold a reward for this mission's period; left out when the
 *                        rewards cannot be read (a compendium copy), and then no settlement group is shown
 *   copy, source         { uuid, name } of the Planned copy and of the mission this one was copied from
 *   legacyPage           { uuid, name }: an older record's written page
 */
import { loc } from "../../../../i18n.mjs";
import { MISSION_PAGE_TYPE, OWNERSHIP } from "./constants.mjs";
import { rowState as effectiveRowState } from "../counts.mjs";

const ROMAN = [null, "I", "II", "III", "IV", "V"];
const number = value => (Number.isFinite(Number(value)) ? Number(value).toLocaleString("en-US") : "");
const list = value => (Array.isArray(value) ? value : []);

/** A line as plain text. */
export function lineText(line) {
  return list(line)
    .map(part =>
      typeof part === "string" ? part : (part.label ?? part.text ?? part.muted ?? (part.tag ? `[${part.tag}]` : ""))
    )
    .join("");
}

/** Lists of parts, joined by a separator. */
function join(items, separator = ", ") {
  const out = [];
  items.forEach((item, index) => {
    if (index) out.push(separator);
    out.push(...(Array.isArray(item) ? item : [item]));
  });
  return out;
}

const ordinal = n => {
  const tens = n % 100,
    ones = n % 10;
  if (tens >= 11 && tens <= 13) return loc`${n}th`;
  return ones === 1 ? loc`${n}st` : ones === 2 ? loc`${n}nd` : ones === 3 ? loc`${n}rd` : loc`${n}th`;
};

const months = () => [
  loc`Jan`,
  loc`Feb`,
  loc`Mar`,
  loc`Apr`,
  loc`May`,
  loc`Jun`,
  loc`Jul`,
  loc`Aug`,
  loc`Sep`,
  loc`Oct`,
  loc`Nov`,
  loc`Dec`
];
const weekdays = () => [loc`Sun`, loc`Mon`, loc`Tue`, loc`Wed`, loc`Thu`, loc`Fri`, loc`Sat`];
const whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
const dated = date => whole(date?.year, 1, 9999);
const monthOf = date => (whole(date?.month, 1, 12) ? months()[date.month - 1] : null);

/** "Oct 1962", "1983", or null for no date. */
function monthYear(date) {
  if (!dated(date)) return null;
  const month = monthOf(date);
  return month ? `${month} ${date.year}` : String(date.year);
}

/** "Oct 1962", "Oct-Nov 1962", "Dec 1962-Jan 1963" or "undated". */
export function missionSpan(date, endDate) {
  const start = monthYear(date),
    end = monthYear(endDate);
  if (!start) return end ?? loc`undated`;
  if (!end || end === start) return start;
  if (date.year === endDate.year && monthOf(date) && monthOf(endDate)) return `${monthOf(date)}-${end}`;
  return `${start}-${end}`;
}

/** "Thu 15 Mar 1962" for a full date (Gregorian), else the month and year. */
export function missionDay(date) {
  if (!dated(date) || !monthOf(date) || !whole(date.day, 1, 31)) return monthYear(date);
  const day = new Date(0);
  day.setUTCFullYear(date.year, date.month - 1, date.day);
  // A day the month does not have (31 Feb) rolls over: print the month rather than another day's weekday.
  if (day.getUTCMonth() !== date.month - 1 || day.getUTCDate() !== date.day) return monthYear(date);
  return `${weekdays()[day.getUTCDay()]} ${date.day} ${monthOf(date)} ${date.year}`;
}

/** planned | active | ended | filed, from the state or, in an older record, its two booleans. */
export function missionStateOf(record) {
  if (["planned", "active", "ended", "filed"].includes(record?.state)) return record.state;
  return record?.active ? "active" : record?.ended ? "ended" : "planned";
}

const STATE_CHIPS = () => ({
  planned: loc`PLANNED`,
  active: loc`ACTIVE`,
  ended: loc`ENDED`,
  filed: loc`FILED`
});

/** "Paper Moon (PM)". */
export function missionTitle(record, journal) {
  const name = journal?.name || record?.name || loc`Unnamed mission`;
  return record?.code ? `${name} (${record.code})` : name;
}

/** Story scenes in plan order, each with its id, its plan number and its two names (design 2). */
export function storyScenesOf(record) {
  const scenes = Object.entries(record?.storyScenes ?? {})
    .filter(([, scene]) => scene && typeof scene === "object")
    .map(([id, scene]) => ({ ...scene, id }))
    .sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0));
  let position = 0;
  return scenes.map(scene => {
    const intel = scene.kind === "intel",
      extra = !!scene.extra,
      n = intel || extra ? null : ++position,
      title = String(scene.title ?? "").trim();
    return {
      ...scene,
      intel,
      extra,
      number: n,
      long: intel
        ? loc`Intel Phase`
        : extra
          ? loc`Extra: ${title || loc`untitled`}`
          : title
            ? loc`Story scene ${n}: ${title}`
            : loc`Story scene ${n}`,
      short: intel
        ? loc`Intel Phase`
        : extra
          ? loc`Extra: ${title || loc`untitled`}`
          : title
            ? `${title} (${n})`
            : loc`Story scene ${n}`
    };
  });
}

/** "4 of 4 played, +1 extra". */
function playedText(scenes) {
  const plan = scenes.filter(scene => scene.number),
    played = plan.filter(scene => scene.played).length,
    extra = scenes.filter(scene => scene.extra && scene.played).length,
    text = loc`${played} of ${plan.length} played`;
  return extra ? loc`${text}, +${extra} extra` : text;
}

/**
 * A name File stored for a document. The record keys `names` by the UUID with "|" for each dot (record.mjs,
 * `uuidKey`), since a document update would expand a dotted key; a plain UUID key is read too.
 */
const storedName = (names, uuid) =>
  typeof uuid === "string" ? (names?.[uuid.replaceAll(".", "|")] ?? names?.[uuid] ?? null) : null;

/** The parts for a document: a link while it exists, else 4.9's one fallback line. */
function reference(uuid, record, world, gone) {
  const live = typeof uuid === "string" && uuid ? world.resolve?.(uuid) : null;
  if (live?.name) return { uuid, text: live.name };
  const stored = uuid ? storedName(record.names, uuid) : null;
  return { muted: stored ? loc`${stored} (deleted)` : gone };
}

/** An antagonist row's name beside its live actor's: the row's own, or "new name (row's name)" after a rename. */
function antagonistName(row, live) {
  const recorded = String(row?.name ?? "").trim(),
    now = String(live ?? "").trim(),
    then = String(row?.actorName ?? "").trim(),
    renamed = !!now && !!then && now !== then && now !== recorded;
  return renamed && recorded ? `${now} (${recorded})` : recorded || now;
}

/** The same, as plain text: maps are never links. */
function plainReference(uuid, record, world, gone) {
  const part = reference(uuid, record, world, gone);
  return part.uuid ? part.text : part;
}

/**
 * Who a page is shown to: "GC only", "shown to players", "shown to Mara". A user's level is their own key, else
 * the page's default; either may inherit, and then reads the journal's (`parent`) for that user, as Foundry does.
 */
export function pageAudience(ownership, users = [], parent = null) {
  const own = (source, key) => (Number.isInteger(source?.[key]) ? source[key] : null);
  const level = key => {
    const page = own(ownership, key) ?? own(ownership, "default") ?? OWNERSHIP.INHERIT;
    if (page !== OWNERSHIP.INHERIT) return page;
    return own(parent, key) ?? own(parent, "default") ?? OWNERSHIP.NONE;
  };
  if (level("default") >= OWNERSHIP.OBSERVER) return loc`shown to players`;
  const named = users.filter(user => !user.isGM && level(user.id) >= OWNERSHIP.OBSERVER);
  return named.length ? loc`shown to ${named.map(user => user.name).join(", ")}` : loc`GC only`;
}

const objectiveResult = objective => (objective.complete ? loc`done` : loc`not done`);
const antagonistResult = npc => (npc.encountered ? loc`faced` : loc`not faced`);
const ROW_STATES = () => ({
  open: loc`open`,
  counted: loc`counted`,
  done: loc`done`,
  overcome: loc`overcome`,
  bypassed: loc`bypassed`,
  faced: loc`faced`,
  nothere: loc`not here`,
  notfaced: loc`not faced`
});

/**
 * @param {object|null} record  a mission record (design 11.1), or null for a journal that is no mission
 * @param {object} [world]      see the file header
 */
export function missionSummaryView(record, world = {}) {
  if (world.isGM === false) return { only: loc`This page is for the GC.` };
  if (!record) return { only: loc`This journal is not a mission.` };

  const journal = world.journal ?? {},
    state = missionStateOf(record),
    title = missionTitle(record, journal),
    scenes = storyScenesOf(record),
    planScenes = scenes.filter(scene => scene.number),
    intel = scenes.find(scene => scene.intel),
    inPlay = state === "active" || state === "ended",
    filed = state === "filed",
    results = inPlay || filed,
    figures = world.figures ?? {},
    users = list(world.users),
    pageOf = id => list(journal.pages).find(page => page.id === id),
    audience = page => pageAudience(page.ownership, users, journal.ownership),
    // A page of this journal that is gone: its stored name if File kept one.
    lostPage = id =>
      reference(
        journal.id ? `JournalEntry.${journal.id}.JournalEntryPage.${id}` : null,
        record,
        world,
        loc`page deleted`
      );

  const view = {
    state,
    chip: STATE_CHIPS()[state],
    title,
    stateLine: [title, missionSpan(record.date, record.endDate), world.season?.name].filter(Boolean).join(" · "),
    mark: record.legacy ? loc`(older record)` : record.damaged ? loc`(damaged)` : null,
    banner: null,
    status: [],
    button: null,
    note: null,
    tiles: [],
    facts: [],
    outcome: null,
    plan: null,
    pages: null
  };

  // At most one banner, the first that applies.
  if (journal.deleted) view.banner = [loc`In Deleted missions. Open in Prep to move it back.`];
  else if (world.copy) view.banner = [loc`Planned again as `, { uuid: world.copy.uuid, text: world.copy.name }, "."];
  else if (world.source) view.banner = [loc`Copied from `, { uuid: world.source.uuid, text: world.source.name }, "."];

  if (journal.inCompendium) view.note = loc`A compendium copy. Import this journal to plan it.`;
  else
    view.button =
      state === "active"
        ? { view: "play", label: loc`Open Play`, name: loc`Open ${title} in Play` }
        : state === "ended"
          ? { view: "wrapup", label: loc`Go to Wrap-up`, name: loc`Go to Wrap-up for ${title}` }
          : { view: "prep", label: loc`Open in Prep`, name: loc`Open ${title} in Prep` };

  const person = id => reference(`Actor.${id}`, record, world, loc`agent deleted`);
  const team = list(record.team);
  const teamLine = team.length ? [{ label: loc`Team:` }, " ", ...join(team.map(person))] : [loc`No team yet.`];

  if (record.legacy) {
    view.status = world.legacyPage
      ? [
          loc`Name and team only. Its written record: `,
          { uuid: world.legacyPage.uuid, text: world.legacyPage.name },
          "."
        ]
      : [loc`Name and team only. No written record.`];
    view.facts = [teamLine];
    return view;
  }

  const now = scenes.find(scene => scene.id === world.storySceneId) ?? null;
  if (record.damaged)
    view.status = [loc`This mission has missing parts; Prep can fill them in. What can be read follows.`];
  else if (state === "planned") {
    const place = world.planned;
    view.status = [
      !place
        ? loc`Planned.`
        : place.position === 1
          ? loc`Next to start (1st of ${place.of} planned).`
          : loc`${ordinal(place.position)} of ${place.of} planned.`,
      " ",
      loc`Change the plan in the GC Console.`
    ];
  } else if (state === "active")
    view.status = [
      now ? loc`Being played: ${now.short}, ${playedText(scenes)}.` : loc`Being played: ${playedText(scenes)}.`,
      " ",
      loc`The plan is changed in Prep.`
    ];
  else if (state === "ended") view.status = [loc`Ended: wrap-up in progress. ${playedText(scenes)}.`];
  else view.status = [loc`Filed. Changes in Prep do not change XP or standing already paid.`];

  // Facts: the four tiles, the team and, while Planned, Readiness.
  // A level "for now" is a Planned mission's only: once started the level is fixed, and a record that lost it
  // says so rather than borrow today's team.
  const fixedThreat = whole(record.threatLevel, 1, 20)
      ? record.threatLevel
      : state !== "planned" && whole(record.threatOverride, 1, 20)
        ? record.threatOverride
        : null,
    forNow =
      state === "planned"
        ? whole(record.threatOverride, 1, 20)
          ? record.threatOverride
          : whole(world.threatLevel, 1, 20)
            ? world.threatLevel
            : null
        : null,
    threat = fixedThreat ?? forNow;
  view.tiles = [
    { label: loc`Caliber`, help: "Caliber", value: ROMAN[record.caliber] ?? loc`not set` },
    {
      label: loc`Threat Level`,
      help: "ThreatLevel",
      value: threat === null ? loc`not set` : fixedThreat === null ? loc`${threat} for now` : String(threat)
    },
    { label: loc`Base XP`, value: Number.isFinite(figures.baseXP) ? number(figures.baseXP) : loc`not known` },
    {
      label: loc`Per story scene`,
      value: Number.isFinite(figures.perStoryScene) ? number(figures.perStoryScene) : loc`not known`
    }
  ];
  view.facts = [teamLine];
  if (state === "planned" && Number.isInteger(world.readinessNotes))
    view.facts.push([
      { label: loc`Readiness:` },
      " ",
      world.readinessNotes === 0
        ? loc`no notes`
        : world.readinessNotes === 1
          ? loc`1 note`
          : loc`${world.readinessNotes} notes`
    ]);

  // The rows of the record, by the key a story scene lists them under.
  const objectives = list(record.objectives),
    antagonists = list(record.antagonists),
    placed = [
      ...list(record.security).map(row => ({ ...row, kind: loc`security`, catalog: "security" })),
      ...list(record.otherComplications).map(row => ({ ...row, kind: null }))
    ],
    keyOf = row => row.key ?? row.id ?? null,
    find = (rows, key) => (key == null ? undefined : rows.find(row => keyOf(row) === key)),
    catalogName = (kind, row) => row.name || world.label?.(kind, row.id) || (kind ? row.id : null) || loc`unnamed`;

  const objectivePart = (objective, result) => {
    // Grades print in Roman numerals (style guide 4.4).
    const tags = [ROMAN[objective.grade] ? loc`grade ${ROMAN[objective.grade]}` : loc`grade not set`];
    if (objective.critical) tags.push(loc`critical`);
    else if (objective.secondary) tags.push(loc`secondary`);
    if (result) tags.push(result);
    return `${objective.name || loc`Objective`} (${tags.join(", ")})`;
  };
  const antagonistPart = (npc, listing, result) => {
    const notes = [];
    if (npc.promoted) notes.push(loc`promoted`);
    else if (npc.full) notes.push(loc`full special`);
    if (listing?.mayTurnUp) notes.push(loc`may turn up`);
    if (result) notes.push(result);
    // Once the actor is gone the row's own name still leads, over the actor name File stored.
    const goneName = () => {
      const kept = antagonistName(npc, storedName(record.names, npc.uuid));
      return { muted: kept ? loc`${kept} (deleted)` : loc`NPC deleted` };
    };
    const found = npc.uuid ? reference(npc.uuid, record, world, null) : null,
      linked = !npc.uuid ? null : found?.uuid ? found : goneName();
    // The link keeps the name the GC gave the row, as the console does: the actor's own name leads only once
    // it has been renamed since the row was recorded.
    const name = linked?.uuid
      ? { ...linked, text: antagonistName(npc, linked.text) }
      : (linked ?? (npc.name || loc`Antagonist`));
    return notes.length ? [name, `, ${notes.join(", ")}`] : [name];
  };
  const complicationPart = (row, result) => {
    const notes = [row.kind, result].filter(Boolean),
      name = catalogName(row.catalog, row);
    return notes.length ? `${name} (${notes.join(", ")})` : name;
  };

  const listed = { objectives: new Set(), antagonists: new Set(), complications: new Set() };
  const sceneBlock = scene => {
    // A listed row with nothing recorded is in its start state, as the counts read it (counts.mjs).
    const rowState = (kind, key) =>
        filed ? (ROW_STATES()[effectiveRowState(record, scene, kind, key)] ?? null) : null,
      parts = [];
    const maps = list(scene.maps).map(id => plainReference(`Scene.${id}`, record, world, loc`map deleted`));
    parts.push(maps.length ? [{ label: loc`Map:` }, " ", ...join(maps)] : [loc`No map`]);
    const notes = scene.notesPageId ? pageOf(scene.notesPageId) : null;
    if (notes)
      parts.push(
        scene.intel
          ? [{ uuid: notes.uuid, text: notes.name }, ` (${audience(notes)})`]
          : [{ label: loc`Notes:` }, " ", { uuid: notes.uuid, text: notes.name }]
      );
    else if (scene.notesPageId) parts.push([{ label: loc`Notes:` }, " ", lostPage(scene.notesPageId)]);
    else if (scene.intel) parts.push([loc`No briefing page`]);
    const handouts = list(scene.handouts).map(uuid => reference(uuid, record, world, loc`page deleted`));
    if (handouts.length) parts.push([{ label: loc`Handouts:` }, " ", ...join(handouts)]);

    const sceneObjectives = list(scene.objectives)
      .map(key => {
        listed.objectives.add(key);
        const objective = find(objectives, key);
        return objective ? objectivePart(objective, rowState("objective", key)) : null;
      })
      .filter(Boolean);
    if (sceneObjectives.length) parts.push([{ label: loc`Objectives:` }, " ", ...join(sceneObjectives, "; ")]);
    else if (!scene.intel) parts.push([loc`No objective`]);

    const sceneAntagonists = list(scene.antagonists)
      .map(listing => {
        listed.antagonists.add(listing?.key);
        const npc = find(antagonists, listing?.key);
        return npc ? antagonistPart(npc, listing, rowState("antagonist", listing.key)) : null;
      })
      .filter(Boolean);
    if (sceneAntagonists.length) parts.push([{ label: loc`Antagonists:` }, " ", ...join(sceneAntagonists, "; ")]);
    else if (!scene.intel) parts.push([loc`No antagonist`]);

    const sceneComplications = list(scene.complications)
      .map(key => {
        listed.complications.add(key);
        const row = find(placed, key);
        return row ? complicationPart(row, rowState("complication", key)) : null;
      })
      .filter(Boolean);
    if (sceneComplications.length) parts.push([{ label: loc`Complications:` }, " ", ...join(sceneComplications, "; ")]);

    const tags = [];
    if (scene.kind === "dramatic") tags.push(loc`dramatic`);
    if (results && scene.id === now?.id && state === "active") tags.push(loc`now`);
    else if (results && scene.played) tags.push(loc`played`);
    return { id: scene.id, heading: scene.long, tags, line: [...join(parts, ". "), "."] };
  };

  const blocks = scenes.map(sceneBlock);
  const heading = [{ help: "StoryScene", text: loc`Story scenes (${planScenes.length})` }];
  if (intel) heading.push(loc` and Intel Phase`);
  const xp = group => (Number.isFinite(group?.xp) ? ` ${loc`${number(group.xp)} XP`}` : "");
  const sums = [
    loc`Objectives (${objectives.length})` + xp(figures.objectives),
    loc`Antagonists (${antagonists.length})` + xp(figures.antagonists),
    loc`Complications (${figures.complications?.count ?? placed.length})` + xp(figures.complications)
  ];

  // Rows no story scene lists, each line only when it has rows; once in play each carries its result.
  const loose = [];
  const looseObjectives = objectives.filter(row => !listed.objectives.has(keyOf(row)));
  if (looseObjectives.length)
    loose.push([
      { label: loc`Objectives not in a story scene:` },
      " ",
      ...join(
        looseObjectives.map(row => objectivePart(row, results ? objectiveResult(row) : null)),
        "; "
      ),
      "."
    ]);
  const looseAntagonists = antagonists.filter(row => !listed.antagonists.has(keyOf(row)));
  if (looseAntagonists.length)
    loose.push([
      { label: loc`Antagonists not in a story scene:` },
      " ",
      ...join(
        looseAntagonists.map(row => antagonistPart(row, null, results ? antagonistResult(row) : null)),
        "; "
      ),
      "."
    ]);
  const ignored = row => (results && row.ignored ? loc`ignored` : null);
  const looseComplications = placed.filter(row => !listed.complications.has(keyOf(row)));
  if (looseComplications.length)
    loose.push([
      { label: loc`Complications not in a story scene:` },
      " ",
      ...join(
        looseComplications.map(row => complicationPart(row, ignored(row))),
        "; "
      ),
      "."
    ]);
  const wide = [
    ...list(record.qualities)
      .filter(row => row.scripted !== false)
      .map(row => ({ ...row, catalog: "quality" })),
    ...list(record.gearRestrictions).map(row => ({ ...row, catalog: "gearRestriction" })),
    ...list(record.exposure).map(row => ({ ...row, catalog: "exposure" }))
  ].map(row => complicationPart(row, ignored(row)));
  if (record.timeLimit)
    wide.push(results && record.timeLimit.ignored ? `${loc`Time limit`} (${loc`ignored`})` : loc`Time limit`);
  if (wide.length) loose.push([{ label: loc`Mission-wide:` }, " ", ...join(wide, "; "), "."]);

  view.plan = {
    heading,
    empty: planScenes.length || scenes.some(scene => scene.extra) ? null : loc`No story scenes yet. Add them in Prep.`,
    scenes: blocks,
    sums: `${sums.join(" · ")}.`,
    loose
  };

  // Pages: every page but the summary itself, with who sees it.
  const others = list(journal.pages).filter(page => page.type !== MISSION_PAGE_TYPE);
  view.pages = [
    ...(others.length
      ? join(
          others.map(page => [{ uuid: page.uuid, text: page.name }, `, ${audience(page)}`]),
          " · "
        )
      : [loc`No other page`]),
    ". ",
    loc`Players never see this summary.`
  ];

  if (filed) view.outcome = outcomeOf(record, world, { scenes, objectives, team, person });
  return view;
}

/** The Filed summary's Outcome lines (4.9, "After-action"): drawn from the record at each render. */
function outcomeOf(record, world, { scenes, objectives, team, person }) {
  const lines = [],
    figures = world.figures ?? {};
  const ended = missionDay(record.endDate);
  lines.push([`${playedText(scenes)}.`, ...(ended ? [" ", loc`Ended ${ended}.`] : [])]);

  const results = [];
  if (objectives.length) {
    const done = objectives.filter(row => row.complete).length,
      missed = objectives.filter(row => row.critical && !row.complete).length;
    results.push(
      { label: loc`Objectives:` },
      " ",
      missed
        ? loc`${done} of ${objectives.length} done; ${missed} critical not done.`
        : loc`${done} of ${objectives.length} done.`
    );
  }
  const dramatic = scenes
    .filter(scene => scene.kind === "dramatic" && scene.number && scene.played?.ranDramatic !== true)
    .map(scene => (scene.dramaticBypassed ? loc`${scene.short} was bypassed` : loc`${scene.short} did not come up`));
  if (dramatic.length)
    results.push(...(results.length ? [" "] : []), { label: loc`Dramatic:` }, " ", `${dramatic.join("; ")}.`);
  if (results.length) lines.push(results);

  const infractions = list(record.infractions);
  if (infractions.length)
    lines.push([
      { label: loc`Exposure:` },
      " ",
      ...join(
        infractions.map(row => [
          person(row.actor),
          `, ${row.name} (${row.penalty} ${row.currency === "netWorth" ? loc`Net Worth` : loc`Reputation`})`
        ]),
        "; "
      ),
      "."
    ]);

  // Fixed at End: the figure settlements use. A season switch since moves neither it nor this line.
  const settledXP = record.settlementFigures?.baseXP;
  if (Number.isFinite(settledXP)) {
    const line = [{ label: loc`Base XP earned:` }, " ", loc`${number(settledXP)}, fixed when the mission ended.`];
    if (Number.isFinite(figures.record) && figures.record !== settledXP)
      line.push(" ", { muted: loc`(${number(figures.record)} as the mission reads now)` });
    lines.push(line);
  } else if (Number.isFinite(figures.record))
    lines.push([{ label: loc`Base XP earned:` }, " ", loc`${number(figures.record)}, as the mission reads now.`]);

  // Read live from the actors: only who has settled. A deleted agent is in no list. With no list of rewards to
  // read (a copy in a compendium) nobody is named: an unread reward is not an unsettled one.
  const known = Array.isArray(world.settled),
    settled = new Set(known ? world.settled : []),
    alive = known ? team.filter(id => world.resolve?.(`Actor.${id}`)) : [],
    groups = [
      [loc`Settled:`, alive.filter(id => settled.has(id))],
      [loc`To settle:`, alive.filter(id => !settled.has(id) && !record.settleWaived?.[id])],
      [loc`Won't settle:`, alive.filter(id => !settled.has(id) && record.settleWaived?.[id])]
    ].filter(([, ids]) => ids.length),
    line = [];
  for (const [label, ids] of groups)
    line.push(...(line.length ? [" "] : []), { label }, " ", ...join(ids.map(person)), ".");
  if (team.length) {
    const paid = team.filter(id => record.standingPaid?.[id]).length;
    line.push(...(line.length ? [" "] : []), loc`Standing paid to ${paid} of ${team.length}.`);
  }
  if (line.length) lines.push(line);

  const notes = list(world.journal?.pages).find(page => page.afterAction);
  if (notes) lines.push([{ uuid: notes.uuid, text: notes.name }, ...(notes.empty ? [" ", loc`(empty)`] : [])]);
  return lines;
}

/**
 * The embed card's three lines (6.12), for GCs: the state line; team, Caliber and Threat Level; then what the
 * mission's state calls for. `summary` is `missionSummaryView`'s result for the same record and world.
 */
export function missionEmbedView(record, world = {}, summary = missionSummaryView(record, world)) {
  if (summary.only) return { only: summary.only };
  const lines = [[{ tag: summary.chip }, " ", summary.stateLine, ...(summary.mark ? [" ", summary.mark] : [])]];
  if (record.legacy) return { title: summary.title, lines: [...lines, ...summary.facts, summary.status] };
  const caliber = summary.tiles[0]?.value,
    threat = summary.tiles[1]?.value;
  lines.push([...summary.facts[0], " · ", loc`Caliber ${caliber}`, " · ", loc`Threat Level ${threat}`]);
  const scenes = storyScenesOf(record),
    plan = scenes.filter(scene => scene.number).length,
    figures = world.figures ?? {};
  if (summary.state === "planned") {
    const text = scenes.some(scene => scene.intel)
      ? plan === 1
        ? loc`1 story scene and Intel Phase`
        : loc`${plan} story scenes and Intel Phase`
      : plan === 1
        ? loc`1 story scene`
        : loc`${plan} story scenes`;
    lines.push([
      Number.isFinite(figures.baseXP) ? `${text} · ${loc`${number(figures.baseXP)} base XP planned`}` : text
    ]);
  } else if (summary.state === "filed") {
    const objectives = list(record.objectives),
      done = objectives.filter(row => row.complete).length,
      xp = Number.isFinite(record.settlementFigures?.baseXP) ? record.settlementFigures.baseXP : figures.record,
      parts = [playedText(scenes)];
    if (objectives.length) parts.push(loc`${done} of ${objectives.length} objectives done`);
    if (Number.isFinite(xp)) parts.push(loc`${number(xp)} base XP`);
    lines.push([parts.join(" · ")]);
  } else lines.push(summary.status.slice(0, 1));
  return { title: summary.title, lines };
}
