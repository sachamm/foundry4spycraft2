/**
 * The mission record (docs/design/gc-console.md, 4.1 and 11.1): one shape, kept in a mission journal's
 * `flags.spycraft2.mission` and, for the mission in play, in the `mission` world setting.
 *
 * One table, FIELDS, names every key of the record with its class, kind and default. From it come:
 *   - `RECORD_KEYS`            `{ key: "plan" | "result" }`, the classing a copy uses (4.1 "Copies")
 *   - `defaultMissionRecord()` a plain record of defaults, usable in Node
 *   - `missionRecordProblems()` a plain check of a record against the table, usable in Node
 *   - `MissionRecord`          the `foundry.abstract.DataModel` the lead GC validates a write with
 *
 * The setting also carries an envelope (`missionId`, `rev`, `pending`) that is not part of the record and belongs to
 * the write path (ops.mjs). `ENVELOPE_KEYS` names it so a caller can tell the two apart.
 *
 * Rulings this file makes where the plan leaves the choice open:
 *   - `names` and any other map keyed by a document UUID use `uuidKey(uuid)` as the key (dots become "|"), because
 *     a document update expands a dotted key into nested objects and the journal copy would then differ from the
 *     setting's (round 17, FX17-01). Read with `keyUuid(key)`.
 *   - `state` is the authority; `active` and `ended` are kept for today's readers and always agree with it. Write
 *     them together with `stateFields(state)`; read a record of any age with `missionState(record)`.
 *   - Today's fields whose stored shape varies (for example `timeLimit`, a flag or an object) are checked only for
 *     being present, so validation never rejects a record today's console wrote.
 */
import { defaultMission } from "../../../rules/gc/mission.mjs";

/** The record's model version (`schema`). Today's records carry `version: 1` and no `schema`. */
export const MISSION_SCHEMA = 7;

export const MISSION_STATES = Object.freeze(["planned", "active", "ended", "filed"]);
export const STORY_SCENE_KINDS = Object.freeze(["intel", "standard", "dramatic"]);
/** What a played story scene records against a row (4.3). */
export const ROW_RESULTS = Object.freeze([
  "open",
  "counted",
  "done",
  "overcome",
  "bypassed",
  "faced",
  "nothere",
  "notfaced"
]);
/** Keys the `mission` setting adds around the record (11.1); owned by the write path. */
export const ENVELOPE_KEYS = Object.freeze(["missionId", "rev", "pending"]);

const plan = (kind, initial, extra = {}) => ({ class: "plan", kind, initial, ...extra });
const result = (kind, initial, extra = {}) => ({ class: "result", kind, initial, ...extra });
const today = defaultMission();

/**
 * Every key of the record. `kind` is one of: string, number, integer, boolean, array, object, any. `nullable`
 * allows null; `choices` limits a string; `initial` is the default (a function when it must be a fresh value).
 * A key is "plan" when a copy keeps it and "result" when a copy rebuilds it from the default (4.1).
 */
const FIELDS = Object.freeze({
  // The model
  schema: plan("integer", MISSION_SCHEMA),
  version: plan("integer", today.version),
  state: result("string", "planned", { choices: MISSION_STATES }),
  active: result("boolean", false),
  ended: result("boolean", false),
  damaged: result("boolean", false),
  legacy: result("boolean", false),
  recordId: result("string", null, { nullable: true }),
  copiedFrom: result("string", null, { nullable: true }),
  mirrorOf: result("integer", 0),

  // Identity, order and dates
  name: plan("string", today.name),
  code: plan("string", ""),
  seasonId: plan("string", null, { nullable: true }),
  order: result("number", 0),
  playedOrder: result("integer", null, { nullable: true }),
  date: plan("object", null, { nullable: true }),
  ownYear: plan("integer", null, { nullable: true }),
  endDate: result("object", null, { nullable: true }),
  plannedDate: result("object", null, { nullable: true }),
  playedAt: result("any", null, { nullable: true }),
  startedAt: result("number", null, { nullable: true }),
  periodKey: result("any", null, { nullable: true }),
  // Each team agent's downtime anchor as Start set it, `{ [actorId]: { year, month, day } }`; End reads it (4.2).
  startAnchors: result("object", () => ({})),
  endAnchors: result("object", null, { nullable: true }),

  // The plan
  published: plan("boolean", false),
  mapsFolderId: plan("string", null, { nullable: true }),
  // Read from the source by a copy to decide whether `mapsFolderId` comes along (4.7); the copy starts without it.
  keepFolder: result("boolean", false),
  storyScenes: plan("object", () => ({})),
  dramaticOverride: plan("any", null, { nullable: true }),
  // The GC's own base XP for the mission (plan v18, 19.1): null, or a whole number that `missionBaseXP` returns as
  // the total whatever the rules work out. A plan key, so Duplicate keeps it.
  baseXpOverride: plan("integer", null, { nullable: true }),
  caliber: plan("integer", today.caliber),
  threatAdjust: plan("integer", today.threatAdjust),
  threatOverride: plan("integer", today.threatOverride, { nullable: true }),
  team: plan("array", () => []),
  objectives: plan("array", () => []),
  antagonists: plan("array", () => []),
  dramaticScenes: plan("integer", today.dramaticScenes),
  security: plan("array", () => []),
  gearRestrictions: plan("any", () => []),
  exposure: plan("array", () => []),
  bundle: plan("array", () => []),
  bundleCommonItems: plan("number", today.bundleCommonItems),
  timeLimit: plan("any", today.timeLimit),
  qualities: plan("array", () => []),
  otherComplications: plan("array", () => []),
  scriptedEvents: plan("array", () => []),
  notes: plan("string", today.notes),

  // What a run leaves
  threatLevel: result("integer", today.threatLevel, { nullable: true }),
  threatBase: result("integer", null, { nullable: true }),
  teamLevels: result("array", null, { nullable: true }),
  threatAdjustApplied: result("integer", null, { nullable: true }),
  dramaticOutcome: result("any", null, { nullable: true }),
  qualitiesAtEnd: result("array", null, { nullable: true }),
  infractions: result("array", () => []),
  scenesPlayed: result("integer", today.scenesPlayed),
  standingPaid: result("object", () => ({})),
  settleWaived: result("object", () => ({})),
  settlementFigures: result("object", null, { nullable: true }),
  triumphMessageId: result("string", null, { nullable: true }),
  reportPosted: result("boolean", false),
  names: result("object", () => ({}))
});

/** `{ key: "plan" | "result" }` for every key of the record. */
export const RECORD_KEYS = Object.freeze(
  Object.fromEntries(Object.entries(FIELDS).map(([key, field]) => [key, field.class]))
);

const initialOf = field => (typeof field.initial === "function" ? field.initial() : field.initial);

/** A new Planned record with every key at its default. Plain data; each call returns fresh arrays and objects. */
export function defaultMissionRecord() {
  return Object.fromEntries(Object.entries(FIELDS).map(([key, field]) => [key, initialOf(field)]));
}

/**
 * The fields of one story scene in `storyScenes` (11.1), at their defaults. `played` is null until it is played:
 * `{ session, at, order, counted, ranDramatic, rows }`, where `ranDramatic` is a boolean and `rows` maps a row to
 * one of ROW_RESULTS.
 *
 * Row keys: `objectives`, `complications` and `antagonists[].key` hold the id the row already has in the record's
 * `objectives`, `antagonists`, `security` or `otherComplications`; `events` holds a scripted event's `key`;
 * `played.rows` is keyed the same way.
 *
 * `STORY_SCENE_KEYS` classes each field as `RECORD_KEYS` classes the record's: `played` and `dramaticBypassed`
 * are results (a copy clears them; End sets `dramaticBypassed`, Resume clears it), the rest is plan.
 */
export function defaultStoryScene(kind = "standard") {
  return {
    sort: 0,
    title: "",
    kind: STORY_SCENE_KINDS.includes(kind) ? kind : "standard",
    style: null,
    ownYear: null,
    maps: [],
    objectives: [],
    antagonists: [],
    complications: [],
    events: [],
    leadsTo: [],
    handouts: [],
    notesPageId: null,
    played: null,
    dramaticBypassed: false,
    extra: false
  };
}

const SCENE_RESULTS = ["played", "dramaticBypassed"];
/** `{ key: "plan" | "result" }` for every field of a story scene. */
export const STORY_SCENE_KEYS = Object.freeze(
  Object.fromEntries(
    Object.keys(defaultStoryScene()).map(key => [key, SCENE_RESULTS.includes(key) ? "result" : "plan"])
  )
);

/**
 * The state of a record of any age. A record from before `state` existed reads by its `active` and `ended` flags;
 * one ended before the `ended` flag existed (inactive with a fixed Threat Level) reads as ended, as today.
 */
export function missionState(record) {
  if (MISSION_STATES.includes(record?.state)) return record.state;
  if (record?.active) return "active";
  if (record?.ended) return "ended";
  if (plainObject(record) && !("ended" in record) && record.threatLevel != null) return "ended";
  return "planned";
}

/** The three fields that say a record's state, agreeing: spread into a change that moves a record to `state`. */
export function stateFields(state) {
  if (!MISSION_STATES.includes(state)) throw new RangeError(`Unknown mission state: ${state}`);
  return { state, active: state === "active", ended: state === "ended" };
}

/** A key for a map held in the record that is safe in a document update: a UUID's dots become "|". */
export const uuidKey = uuid => String(uuid).replaceAll(".", "|");
/** The UUID a `uuidKey` stands for. */
export const keyUuid = key => String(key).replaceAll("|", ".");

const plainObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const KIND_CHECKS = {
  string: value => typeof value === "string",
  number: value => typeof value === "number" && Number.isFinite(value),
  integer: value => Number.isSafeInteger(value),
  boolean: value => typeof value === "boolean",
  array: value => Array.isArray(value),
  object: plainObject,
  any: () => true
};

const fieldProblem = (key, field, value) => {
  if (value === undefined) return `${key}: missing`;
  if (value === null) return field.nullable || field.kind === "any" ? null : `${key}: empty`;
  if (!KIND_CHECKS[field.kind](value)) return `${key}: not ${field.kind}`;
  if (field.choices && !field.choices.includes(value)) return `${key}: unknown value`;
  return null;
};

const storySceneProblems = (id, scene) => {
  if (!plainObject(scene)) return [`storyScenes.${id}: not object`];
  const problems = [];
  if (!STORY_SCENE_KINDS.includes(scene.kind)) problems.push(`storyScenes.${id}.kind: unknown value`);
  for (const key of ["maps", "objectives", "antagonists", "complications", "events", "leadsTo", "handouts"])
    if (!Array.isArray(scene[key])) problems.push(`storyScenes.${id}.${key}: not array`);
  if (scene.dramaticBypassed != null && typeof scene.dramaticBypassed !== "boolean")
    problems.push(`storyScenes.${id}.dramaticBypassed: not boolean`);
  if (scene.played != null) {
    if (!plainObject(scene.played)) problems.push(`storyScenes.${id}.played: not object`);
    else {
      if (scene.played.ranDramatic != null && typeof scene.played.ranDramatic !== "boolean")
        problems.push(`storyScenes.${id}.played.ranDramatic: not boolean`);
      if (scene.played.rows != null && !plainObject(scene.played.rows))
        problems.push(`storyScenes.${id}.played.rows: not object`);
      else
        for (const [row, value] of Object.entries(scene.played.rows ?? {}))
          if (!ROW_RESULTS.includes(value)) problems.push(`storyScenes.${id}.played.rows.${row}: unknown value`);
    }
  }
  return problems;
};

/** A failing story scene with each failing field at its default and the fields that pass kept. */
const repairedStoryScene = (id, scene) => {
  const fresh = defaultStoryScene();
  const repaired = { ...fresh, ...(plainObject(scene) ? scene : {}) };
  for (const line of storySceneProblems(id, repaired)) {
    const key = line.slice(`storyScenes.${id}.`.length).split(/[.:]/)[0];
    repaired[key] = fresh[key];
  }
  return repaired;
};

/**
 * What is wrong with a record, as a list of short technical lines for the log (empty: nothing). Envelope keys are
 * ignored; any other key the table does not name is reported, so a new key cannot be written without being classed.
 */
export function missionRecordProblems(record) {
  if (!plainObject(record)) return ["record: not object"];
  const problems = [];
  for (const [key, field] of Object.entries(FIELDS)) {
    const problem = fieldProblem(key, field, record[key]);
    if (problem) problems.push(problem);
  }
  for (const key of Object.keys(record))
    if (!Object.hasOwn(FIELDS, key) && !ENVELOPE_KEYS.includes(key)) problems.push(`${key}: unknown key`);
  if (plainObject(record.storyScenes))
    for (const [id, scene] of Object.entries(record.storyScenes)) problems.push(...storySceneProblems(id, scene));
  if (MISSION_STATES.includes(record.state)) {
    const agree = stateFields(record.state);
    if (record.active !== agree.active || record.ended !== agree.ended) problems.push("state: flags disagree");
  }
  return problems;
}

/**
 * A stored record of any age brought to the current shape without judging it: defaults under the stored values,
 * the state read from the old flags when there is no `state`, and `schema` set. Unknown keys are kept, so nothing a
 * newer build wrote is lost on read. Reading never validates (4.1).
 */
export function completeMissionRecord(stored) {
  const source = plainObject(stored) ? stored : {};
  // A record a newer build wrote keeps its higher model version.
  const schema = Number.isSafeInteger(source.schema) && source.schema > MISSION_SCHEMA ? source.schema : MISSION_SCHEMA;
  return { ...defaultMissionRecord(), ...source, ...stateFields(missionState(source)), schema };
}

/**
 * The record as the lead GC writes it (4.1 "Validation"): the given record when it passes, else the same record
 * with every failing key put to its default and `damaged: true`, so a write never stores a broken shape and the
 * console can offer to fill the missing parts in (10).
 * @returns {{ record: object, problems: string[] }}
 */
export function checkedMissionRecord(record) {
  const problems = missionRecordProblems(record);
  if (!problems.length) return { record, problems };
  const source = plainObject(record) ? record : {};
  const repaired = { ...source };
  for (const [key, field] of Object.entries(FIELDS))
    if (fieldProblem(key, field, source[key])) repaired[key] = initialOf(field);
  for (const key of Object.keys(repaired))
    if (!Object.hasOwn(FIELDS, key) && !ENVELOPE_KEYS.includes(key)) delete repaired[key];
  for (const [id, scene] of Object.entries(repaired.storyScenes))
    if (storySceneProblems(id, scene).length)
      repaired.storyScenes = { ...repaired.storyScenes, [id]: repairedStoryScene(id, scene) };
  Object.assign(repaired, stateFields(MISSION_STATES.includes(repaired.state) ? repaired.state : "planned"));
  return { record: { ...repaired, damaged: true }, problems };
}

const dataFieldFor = (field, fields) => {
  const options = { required: true, nullable: Boolean(field.nullable), initial: field.initial };
  switch (field.kind) {
    case "string":
      return new fields.StringField({
        ...options,
        blank: !field.choices,
        ...(field.choices ? { choices: field.choices } : {})
      });
    case "number":
      return new fields.NumberField(options);
    case "integer":
      return new fields.NumberField({ ...options, integer: true });
    case "boolean":
      return new fields.BooleanField(options);
    case "array":
      return new fields.ArrayField(new fields.AnyField({ nullable: true }), options);
    case "object":
      return new fields.ObjectField(options);
    default:
      return new fields.AnyField({ ...options, nullable: true });
  }
};

const DataModel = globalThis.foundry?.abstract?.DataModel ?? class {};

/**
 * The record as a Foundry data model, for validation on the lead GC at write. Outside Foundry (Node tests) the base
 * class is an empty stand-in; use `missionRecordProblems` and `checkedMissionRecord` there.
 */
export class MissionRecord extends DataModel {
  static SCHEMA_VERSION = MISSION_SCHEMA;

  static defineSchema() {
    const fields = foundry.data.fields;
    return Object.fromEntries(Object.entries(FIELDS).map(([key, field]) => [key, dataFieldFor(field, fields)]));
  }

  /** The story-scene and state rules the field types cannot say. */
  static validateJoint(data) {
    const problems = missionRecordProblems(data).filter(line => /^(storyScenes\.|state: flags)/.test(line));
    if (problems.length) throw new RangeError(problems.join("; "));
  }
}
