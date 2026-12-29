import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { refuse, refuseStep, Refusal } from "../error-notices.mjs";
/**
 * Undo for a step that wrote to characters. The step runs between two pictures of each character; what differs is
 * kept on a short note in chat, whispered to whoever did it, with an Undo button that puts the earlier values back.
 * Only what changed is stored, and Undo warns first when a value has moved again since.
 */
import { combatantName } from "./token-labels.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { canRevealHiddenTargetTo, fillTargetNameSlot } from "../rules/target-visibility.mjs";
import { loc } from "../i18n.mjs";
import { esc } from "../html.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { readSetting } from "../settings.mjs";
import { queueResources } from "../services/transactions.mjs";
import { setDamageUndo } from "../documents/actor/damage-applications.mjs";
import { sameReadySpend, triggeredReadied } from "../rules/action-budget.mjs";
import { shakenStatusGrade } from "../rules/shaken.mjs";
import { undoHook } from "../documents/undo-hook.mjs";
import { deletionEntry, replacementEntry } from "../rules/record-patch.mjs";
import { FOR_USERS, serving } from "../writers.mjs";

// An empty record is a value too: without it, a record the step created could not be told from one it filled.
const leaf = value => value === null || typeof value !== "object" || Array.isArray(value) || !Object.keys(value).length;

/** A nested object as dotted paths; arrays, null and empty records count as values. */
export function flatten(object, prefix = "", out = {}) {
  for (const [key, value] of Object.entries(object ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (leaf(value)) out[path] = value;
    else flatten(value, path, out);
  }
  return out;
}

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const hasGCSession = record => typeof record?.gcDiceSession === "string" && record.gcDiceSession.trim().length > 0;

/** Of a value in a flat map, where a record is listed as a value only while it is empty. */
const emptyRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const under = (map, path) => Object.keys(map).filter(key => key.startsWith(`${path}.`));
/** The nested value at `path`, rebuilt from the flat paths below it. */
const rebuilt = (map, path) => {
  const out = {};
  for (const key of under(map, path)) {
    const keys = key.slice(path.length + 1).split(".");
    let target = out;
    for (const part of keys.slice(0, -1)) target = target[part] ??= {};
    target[keys.at(-1)] = map[key];
  }
  return out;
};

/**
 * The shallowest part of `path` that did not exist before the step. A record the step created is removed at its own
 * key: removing only its values would leave an empty shell behind, which a later reader takes for a damaged record.
 */
const newRoot = (before, path) => {
  const keys = path.split(".");
  for (let depth = 1; depth < keys.length; depth++) {
    const top = keys.slice(0, depth).join(".");
    if (!(top in before) && !under(before, top).length) return top;
  }
  return path;
};

/**
 * What it takes to turn `after` back into `before`, both flat maps of path to value.
 * @returns {{restore: object, unset: string[], expect: object, whole: string[]}}  `restore` holds the earlier
 *   values, `unset` the paths that did not exist before, and `expect` the values the step left, to notice later
 *   changes. `whole` lists restored paths that changed kind (an empty record that was filled, or the reverse):
 *   those are replaced outright, because one update cannot both clear a record and remove its parts.
 */
export function differences(before, after) {
  const restore = {},
    unset = [],
    expect = {},
    whole = [];
  // A value on one side and a record with parts on the other: handled once, at the shallower path.
  const filled = Object.keys(before).filter(path => !(path in after) && under(after, path).length),
    emptied = Object.keys(after).filter(path => !(path in before) && under(before, path).length);
  const covered = path => [...filled, ...emptied].some(top => path.startsWith(`${top}.`));
  for (const path of filled) {
    for (const key of under(after, path)) expect[key] = after[key];
    // An empty record that gained parts: each new part is removed at its own key and the record stays.
    if (emptyRecord(before[path])) {
      for (const key of under(after, path)) unset.push(`${path}.${key.slice(path.length + 1).split(".")[0]}`);
      continue;
    }
    restore[path] = before[path];
    whole.push(path);
  }
  for (const path of emptied) {
    restore[path] = rebuilt(before, path);
    whole.push(path);
    expect[path] = after[path];
  }
  for (const path of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (filled.includes(path) || emptied.includes(path) || covered(path)) continue;
    if (same(before[path], after[path])) continue;
    if (path in before) restore[path] = before[path];
    else unset.push(newRoot(before, path));
    if (path in after) expect[path] = after[path];
  }
  return { restore, unset: [...new Set(unset)], expect, whole };
}

const COMBATANT_FLAGS = ["fluid", "actions", "readied", "initiativeBoost", "defeatedByDamageSave"];
const COMBATANT_FIELDS = ["defeated", "initiative", ...COMBATANT_FLAGS];

const combatantsOf = actor =>
  [...(globalThis.game?.combats ?? [])].flatMap(combat =>
    [...combat.combatants].filter(combatant => combatant.actor?.uuid === actor.uuid)
  );

/** A picture of everything a step may change about one character. */
export function snapshot(actor) {
  const source = actor.toObject?.() ?? { system: actor.system, flags: actor.flags };
  const undoFlags = { ...source.flags?.spycraft2 };
  delete undoFlags.damageApplications;
  delete undoFlags.hazardResolutions;
  delete undoFlags.attackDamageHits;
  delete undoFlags.countShifts;
  delete undoFlags.electricalOutcomes;
  delete undoFlags.fallTimelines;
  delete undoFlags.activeFallId;
  delete undoFlags.contagionExposures;
  delete undoFlags.directedReceipts;
  // The approval log only grows: undoing an approval records its own entry, and only the GC may rewrite the log.
  delete undoFlags.approvalAudit;
  return {
    data: flatten({ system: source.system ?? {}, flags: { spycraft2: undoFlags } }),
    effects: new Map([...(actor.effects ?? [])].map(effect => [effect.id, effect.toObject?.() ?? { ...effect }])),
    combatants: combatantsOf(actor).map(combatant => ({
      combat: combatant.parent?.id,
      id: combatant.id,
      defeated: !!combatant.defeated,
      initiative: combatant.initiative ?? null,
      // The combatant's own flags a step may write: a fluid initiative event from damage, the turn's half actions and a
      // readied action, an action die spent on the Count, and a defeat a damage save marked.
      ...Object.fromEntries(
        COMBATANT_FLAGS.map(key => [key, structuredClone(combatant.flags?.spycraft2?.[key] ?? null)])
      )
    }))
  };
}

const combatantNow = (combatant, key) =>
  key === "defeated"
    ? !!combatant.defeated
    : key === "initiative"
      ? (combatant.initiative ?? null)
      : (combatant.flags?.spycraft2?.[key] ?? null);

// A palette step can change a grade in place. Keep the effect identity, timer and unrelated flags intact.
function shakenSource(data) {
  if (
    data?.statuses?.length !== 1 ||
    shakenStatusGrade(data.statuses[0]) === null ||
    data.origin ||
    data.disabled ||
    data.changes?.length ||
    data.flags?.spycraft2?.shakenApplication
  )
    return null;
  return {
    status: data.statuses[0],
    name: data.name,
    img: data.img,
    grade: data.flags?.spycraft2?.shakenGrade ?? null,
    operation: data.flags?.spycraft2?.conditionOperation ?? null,
    duration: data.duration ?? null
  };
}

/** The undo record for one character, or null when the step left it as it was. */
export function undoEntry(actor, before, after, readySpend = null) {
  const { restore, unset, expect, whole } = differences(before.data, after.data);
  const created = [...after.effects.keys()].filter(id => !before.effects.has(id)),
    removed = [...before.effects].filter(([id]) => !after.effects.has(id)).map(([, data]) => data);
  const shaken = [];
  for (const [id, data] of after.effects) {
    const left = shakenSource(data),
      was = shakenSource(before.effects.get(id));
    if (left && (created.includes(id) || (was && was.status !== left.status))) shaken.push({ id, was, left });
  }
  const combatants = before.combatants
    .filter(was => {
      const now = after.combatants.find(entry => entry.id === was.id && entry.combat === was.combat);
      return now && COMBATANT_FIELDS.some(key => !same(now[key] ?? null, was[key] ?? null));
    })
    // Only the fields this step changed are kept, with what it left them at: Undo puts back those alone, and only while
    // nothing changed them since, so a later Spend, Count change or defeat stays.
    .map(was => {
      const now = after.combatants.find(entry => entry.id === was.id && entry.combat === was.combat),
        entry = { combat: was.combat, id: was.id },
        left = {};
      for (const key of COMBATANT_FIELDS)
        if (!same(now?.[key] ?? null, was[key] ?? null)) {
          entry[key] = was[key] ?? null;
          left[key] = structuredClone(now?.[key] ?? null);
        }
      entry.left = left;
      return entry;
    });
  // Keep this narrow receipt out of COMBATANT_FIELDS. Undo never accepts an arbitrary trigger replacement.
  if (readySpend) combatants.push(readySpend);
  const kept = before.kept === true;
  if (
    !Object.keys(restore).length &&
    !unset.length &&
    !created.length &&
    !removed.length &&
    !shaken.length &&
    !combatants.length &&
    !kept
  )
    return null;
  // Stored as pairs: a chat message expands dotted keys in its flags, which would turn each path into a nest.
  return {
    uuid: actor.uuid,
    name: actor.name,
    restore: Object.entries(restore),
    unset,
    expect: Object.entries(expect),
    whole,
    created,
    removed,
    ...(shaken.length ? { shaken } : {}),
    combatants,
    // Someone else wrote over part of the step while it ran, and Undo says that part stays (see keepOutside).
    ...(kept ? { kept } : {})
  };
}

/** A stored map as [path, value] pairs, whether it was kept as pairs or as an object. */
const pairs = value => (Array.isArray(value) ? value : Object.entries(flatten(value ?? {})));

const valueAt = (object, path) => path.split(".").reduce((value, key) => value?.[key], object);

/** Paths the step set that hold something else now: a later change that Undo would overwrite. */
export function movedSince(entry, source) {
  return pairs(entry.expect)
    .filter(([path, value]) => !same(valueAt(source, path), value))
    .map(([path]) => path);
}

const POOLS = ["vitality", "wounds"];
/** The least a pool can hold: only an agent's wounds are recorded below zero (module/data/actor.mjs). */
const lowest = (actor, pool) => (pool === "wounds" && actor.type === "agent" ? -Infinity : 0);
/**
 * Vitality and wounds that moved again after the step (a maximum followed a new Threat Level, or more damage came
 * in): Undo gives back what the step took, counted from where the pool stands now, instead of the old number.
 */
export function poolsGivenBack(entry, actor) {
  const out = {},
    restore = new Map(pairs(entry.restore)),
    expect = new Map(pairs(entry.expect));
  for (const pool of POOLS) {
    const path = `system.${pool}.value`,
      was = restore.get(path),
      left = expect.get(path),
      now = actor.system?.[pool]?.value,
      max = actor.system?.[pool]?.max;
    if (![was, left, now].every(Number.isFinite) || now === left) continue;
    const back = Math.max(now + (was - left), lowest(actor, pool));
    out[path] = Number.isFinite(max) && was <= max ? Math.min(back, Math.max(max, now)) : back;
  }
  return out;
}

const DICE = "system.actionDice.value",
  DICE_PAID = "flags.spycraft2.rollDicePaid";
/**
 * Action dice a step gained or spent. The balance shown is the stored value plus a paid mark, less what the roll
 * ledger has charged, and a stored value written alone is read as a new balance, which would hand back every die
 * spent on a roll since. So Undo moves each of the two stored numbers back by what the step moved it, counted from
 * where it stands now, and writes both: the ledger's later charges stay charged.
 * @param {object} entry   One character's part of an Undo note
 * @param {object} source  The character's stored data as it is now
 * @returns {object|null}  The two paths to write, or null when the step left the dice alone
 */
export function actionDiceGivenBack(entry, source) {
  const restore = new Map(pairs(entry.restore)),
    expect = new Map(pairs(entry.expect)),
    unset = entry.unset ?? [];
  if (![DICE, DICE_PAID].some(path => restore.has(path) || expect.has(path) || unset.includes(path))) return null;
  // A paid mark that is missing counts as none, as it does where the balance is worked out.
  const count = value => (Number.isSafeInteger(value) ? value : 0);
  const back = path => count(valueAt(source, path)) + count(restore.get(path)) - count(expect.get(path));
  const value = back(DICE);
  // The stored value cannot go below zero: dice owed past it are carried on the paid mark.
  return { [DICE]: Math.max(0, value), [DICE_PAID]: back(DICE_PAID) + Math.min(0, value) };
}

/** The update that puts one character back. A path that did not exist before is removed. */
export function restoreUpdate(entry) {
  const update = {};
  for (const [path, value] of pairs(entry.restore)) {
    const [key, next] = (entry.whole ?? []).includes(path) ? replacementEntry(path, value) : [path, value];
    update[key] = next;
  }
  for (const path of entry.unset ?? []) {
    const [key, gone] = deletionEntry(path);
    update[key] = gone;
  }
  return update;
}

/* -------------------------------------------- */
/*  Changes other people make during a step      */
/* -------------------------------------------- */

/** Values Undo gives back as a difference, so points from two people add up instead of one replacing the other. */
const COUNTED = [...POOLS.map(pool => `system.${pool}.value`), DICE, DICE_PAID];

/** Every record a path lies in, the nearest first. */
const holders = path => {
  const keys = path.split(".");
  return keys.slice(1).map((_key, index) => keys.slice(0, keys.length - 1 - index).join("."));
};

/** The record a path came with: one that did not exist in `before`, or that has replaced a plain value (null) there. */
const madeRoot = (before, path) =>
  holders(path).find(top => top in before && !emptyRecord(before[top])) ?? newRoot(before, path);

/** Put one value into a flat map, so that it never holds both a value and parts below that value. */
function place(map, path, value) {
  const parts = under(map, path);
  // Emptied by the other user, but the step had already taken parts out: those are still to be put back.
  if (parts.length && emptyRecord(value)) return;
  for (const part of parts) delete map[part];
  for (const top of holders(path)) delete map[top];
  map[path] = value;
}

/**
 * Take one value out of a flat map as another user took it off the character. The record it was in may now hold only
 * the step's own parts: without them that record is empty, not gone.
 */
function takeOut(map, path, now) {
  delete map[path];
  let top = path;
  while (top.includes(".")) {
    top = top.slice(0, top.lastIndexOf("."));
    if (top in map || under(map, top).length) return;
    if (!under(now, top).length) continue;
    map[top] = {};
    return;
  }
}

/**
 * Someone else changed a character while a step was running. The change is written into the step's "before" picture,
 * as if it had been there all along, so it is no part of what the step did and Undo leaves it. Where it went over
 * something the step had written, the step's own change is no longer there to take back: `before.kept` notes that.
 * @param {object} actor
 * @param {object} before  The step's picture of the character, corrected here
 * @param {object} was     The character just before the other user's change
 * @param {object} now     The character just after it
 */
function keepOutside(actor, before, was, now) {
  const data = before.data,
    changed = [...new Set([...Object.keys(was.data), ...Object.keys(now.data)])].filter(
      path => path in was.data !== path in now.data || !same(was.data[path], now.data[path])
    );
  const counted = new Map(),
    whole = new Set();
  // A whole record the other user removed takes along the parts the step had taken out of it before.
  for (const path of changed)
    if (!(path in now.data))
      for (const top of [path, ...holders(path)]) {
        if (top in now.data || under(now.data, top).length) break;
        if (top in data && !(top in was.data)) takeOut(data, top, now.data);
        for (const part of under(data, top).filter(key => !(key in was.data))) {
          before.kept = true;
          takeOut(data, part, now.data);
        }
      }
  // Worked out against the picture as it stands, before any of the rest is corrected.
  for (const path of changed) {
    if (path in data === path in was.data && same(data[path], was.data[path])) {
      if (path in data || !(path in now.data)) continue;
      // Something new from the other user: inside a record the step made, or in place of a record it took parts from.
      const root = madeRoot(data, path),
        inside = (root in was.data && !(root in data)) || under(was.data, root).length > 0;
      if (inside) whole.add(root);
      const over =
        (!emptyRecord(now.data[path]) && under(data, path).some(part => !(part in was.data))) ||
        holders(path).some(top => top in data && !emptyRecord(data[top]) && !(top in was.data));
      if (inside || over) before.kept = true;
      continue;
    }
    // The step emptied a record and the other user put something else in it: two separate changes.
    if (!(path in now.data) && emptyRecord(was.data[path]) && under(data, path).length) continue;
    const [had, left, holds] = [data, was.data, now.data].map(map => map[path] ?? 0);
    if (COUNTED.includes(path) && [had, left, holds].every(Number.isFinite)) {
      // Action dice may come out below zero here: actionDiceGivenBack writes no less than 0 and keeps the rest as owed.
      const pool = POOLS.find(name => path === `system.${name}.value`),
        max = pool ? actor.system?.[pool]?.max : NaN,
        value = Math.max(holds + had - left, pool ? lowest(actor, pool) : -Infinity);
      counted.set(path, Number.isFinite(max) ? Math.min(value, Math.max(max, holds, had)) : value);
      continue;
    }
    before.kept = true;
    // A record the step made and someone else then edited stays whole: half of it would read as a damaged record.
    if (!(path in data) && path in was.data) whole.add(madeRoot(data, path));
  }
  for (const path of changed) if (!(path in now.data) && path in data) takeOut(data, path, now.data);
  // The step put a plain value in place of a record, and the other user a new record in place of that: the first
  // record's parts have no place in theirs.
  for (const path of changed)
    if (!(path in now.data) && path in was.data && !emptyRecord(was.data[path]))
      for (const part of under(data, path)) delete data[part];
  for (const path of changed) if (path in now.data) place(data, path, now.data[path]);
  for (const root of whole)
    for (const path of [root, ...under(now.data, root)]) if (path in now.data) place(data, path, now.data[path]);
  for (const [path, value] of counted) place(data, path, value);

  for (const [id, effect] of now.effects) {
    if (same(was.effects.get(id), effect)) continue;
    // An effect the step made and someone else then edited stays, as a record does.
    if (was.effects.has(id) && !before.effects.has(id)) before.kept = true;
    before.effects.set(id, effect);
  }
  for (const id of was.effects.keys()) if (!now.effects.has(id)) before.effects.delete(id);

  const find = (picture, row) => picture.combatants.find(entry => entry.id === row.id && entry.combat === row.combat);
  for (const row of before.combatants) {
    const left = find(was, row),
      holds = find(now, row);
    if (!left || !holds) continue;
    for (const key of COMBATANT_FIELDS) {
      if (same(left[key], holds[key])) continue;
      if (!same(row[key], left[key])) before.kept = true;
      row[key] = holds[key];
    }
  }
}

/**
 * The characters of every step running on this client: { actor, before, was, askedBy }, `was` being the latest picture
 * and `askedBy` the players whose requests a GC's client was carrying out as the step began.
 */
const watched = new Set();
const watch = (actor, before, was = before) => {
  const row = {
    actor,
    before,
    askedBy: [...serving],
    was: {
      data: { ...was.data },
      effects: new Map(was.effects),
      combatants: was.combatants.map(c => ({ ...c }))
    }
  };
  watched.add(row);
  return row;
};

/**
 * For a step that posts its own Undo note instead of running through withUndo: other people's changes are kept out of
 * its record in the same way, from this call until `stop()`. Call `stop` in a `finally`.
 * @param {object} actor
 * @param {object} [before]  A picture to count from, when the step began before this call
 * @returns {{entry: (narrow?: (picture: object) => object) => object|null, stop: () => void}}  `entry` gives the undo
 *   record as things stand. `narrow` cuts each picture down to what the step may change; it may change the picture
 *   it is given, but not the maps inside it.
 */
export function followStep(actor, before = null) {
  const now = snapshot(actor),
    from = before ?? now,
    row = watch(actor, from, now);
  return {
    entry: (narrow = picture => picture) => undoEntry(actor, narrow({ ...from }), narrow(snapshot(actor))),
    stop: () => void watched.delete(row)
  };
}

/**
 * A document changed: Foundry's hooks say who did it. This user's writes are the step's, and so are those a GC's
 * client made because this user asked (FOR_USERS); anybody else's are kept out of the note. What a GC's client
 * writes for a player belongs to a step that request began there, and to no other step the GC has open.
 */
function followChange(subject, options, userId) {
  if (!watched.size || !subject) return;
  const me = game.user?.id,
    marked = options?.[FOR_USERS],
    served = Array.isArray(marked) && marked.length && game.users?.get?.(userId)?.isGM ? marked : null;
  for (const row of watched) {
    const { actor } = row,
      mine = !served
        ? userId === me
        : userId === me
          ? row.askedBy.some(id => served.includes(id))
          : served.includes(me),
      // An unlinked token's character also follows the one it was made from.
      copy =
        (actor.isToken || actor.parent?.isToken) &&
        subject.id === actor.id &&
        !(subject.isToken || subject.parent?.isToken);
    if (subject.uuid !== actor.uuid && !copy) continue;
    try {
      const now = snapshot(actor);
      if (!mine) keepOutside(actor, row.before, row.was, now);
      row.was = now;
    } catch (error) {
      console.warn("Field Agent's Handbook | A change made during a step could not be followed for Undo.", error);
    }
  }
}

const resultMessages = () => {
  const messages = globalThis.game?.messages;
  return messages?.contents ?? (Array.isArray(messages) ? messages : messages?.values ? [...messages.values()] : []);
};

/**
 * Run a step that may write to these characters, then leave an Undo note if it changed any of them.
 * @param {object[]} actors
 * @param {string} label           What the step was, as the note will say it
 * @param {() => Promise<any>} work
 * @param {object} [extra]         { gcDice: dice to give back, damageCard: {messageId, targetUuid},
 *   cardMarks: [{messageId, key}] marks the step set on a card, cleared so the card's button works again }
 */
export async function withUndo(actors, label, work, extra = {}, { targetNameHidden = false, labelTemplate = "" } = {}) {
  const list = (actors ?? []).filter(actor => actor?.uuid);
  const before = list.map(snapshot);
  const earlierMessages = new Set(resultMessages().map(message => message.id));
  const rows = list.map((actor, index) => watch(actor, before[index]));
  let result,
    failure = null;
  try {
    result = await work();
  } catch (error) {
    failure = error;
  }
  for (const row of rows) watched.delete(row);
  try {
    const rawEntries = list.map((actor, index) => undoEntry(actor, before[index], snapshot(actor))).filter(Boolean);
    // A step that failed part way still leaves a note for what it did write, without the extras it never reached.
    const extraObj = typeof extra === "function" ? (failure ? {} : extra(result)) : (extra ?? {});
    const hideNames = targetNameHidden === true || extraObj?.targetNameHidden === true;
    const baseTemplate = labelTemplate || extraObj?.labelTemplate || "";
    const hiddenMeta = hideNames
      ? {
          targetNameHidden: true,
          ...(baseTemplate ? { labelTemplate: failure ? loc`${baseTemplate} (stopped part way)` : baseTemplate } : {})
        }
      : {};
    const more = failure ? hiddenMeta : { ...extraObj, ...hiddenMeta };
    const entries = hideNames ? rawEntries.map(entry => ({ ...entry, name: loc`the target` })) : rawEntries;
    const named = failure ? loc`${label} (stopped part way)` : label;
    // A nested effect can roll and apply a standard NPC's save without returning its card to the outer step.
    const saves = resultMessages()
      .filter(
        message =>
          !earlierMessages.has(message.id) &&
          message.flags?.spycraft2?.npcDamageSave &&
          (message.isAuthor === true || message.author?.id === game.user?.id) &&
          entries.some(entry => entry.uuid === message.flags.spycraft2.actorUuid)
      )
      .map(message => ({ messageId: message.id, actorUuid: message.flags.spycraft2.actorUuid }));
    const cards = [...new Map([...(more?.resultCards ?? []), ...saves].map(card => [card.messageId, card])).values()];
    if (entries.length || more?.gcDice || more?.missionCaliber)
      await postUndo(named, entries, { ...more, ...(cards.length ? { resultCards: cards } : {}) });
  } catch (error) {
    console.warn("Field Agent's Handbook | No Undo note could be left for this step.", error);
  }
  if (failure) throw failure;
  return result;
}
// A document step (a mission XP settlement) leaves its Undo note through this.
undoHook.run = withUndo;

/** The value a card mark holds now, or undefined. */
function markValue(mark) {
  const card = mark?.messageId ? globalThis.game?.messages?.get?.(mark.messageId) : null;
  return String(mark?.key ?? "")
    .split(".")
    .reduce((value, key) => value?.[key], card?.flags?.spycraft2);
}

/**
 * Why a GC boost cannot come off its card, or "" when it can: the card must still exist, be unsettled and carry
 * exactly the boosts it had when this one was added.
 */
export function cardBoostRefusal(card, boost) {
  const check = card?.flags?.spycraft2;
  if (!check) return loc`That roll card is gone, so its boost cannot be taken back.`;
  if (check.resolved || check.superseded || check.attackResolution || check.criticalSuccess || check.criticalFailure)
    return loc`That roll has been settled since, so its boost stays. Correct the outcome by hand.`;
  // Confirming works the outcome out from the boosted total, so the boost can no longer come off on its own.
  if ("confirmed" in (boost.before ?? {}) && (check.successConfirmed ?? null) !== boost.before.confirmed)
    return loc`That result was confirmed since, so its boost stays. Correct the outcome by hand.`;
  if (
    (check.gcBoosts ?? []).length !== (boost.after?.count ?? 0) ||
    (check.boostTotal ?? 0) !== boost.after?.boostTotal
  )
    return loc`That roll was boosted again since. Undo the later boost first.`;
  return "";
}

/** Leave the Undo note: one line, seen only by whoever took the step. */
export function postUndo(
  label,
  entries,
  {
    gcDice = 0,
    damageCard = null,
    gcDiceSession,
    gcDefenseDeliveryUuid,
    npcHitDefenseUndo,
    flatFootedEndAttackUuid,
    declaredDCUndo,
    damageApplicationUndo,
    antagonist = null,
    dcBoost = null,
    standingPaid = null,
    cardMarks = null,
    resultCards = null,
    addedInfractions = null,
    missionRow = null,
    placedTokens = null,
    storyFaced = null,
    combatSurprise = null,
    combatTurn = null,
    closeSaves = null,
    missionCaliber = null,
    nextScene = null,
    cardBoost = null,
    targetNameHidden = false,
    labelTemplate = ""
  } = {}
) {
  return ChatMessage.create({
    speaker: { alias: loc`Undo` },
    // A player's note also goes to the GC, who can undo it too; a GC's note stays with that GC, so in a world with two
    // GCs neither is offered the other's steps.
    whisper: game.user.isGM
      ? [game.user.id]
      : [...new Set([game.user.id, ...(ChatMessage.getWhisperRecipients?.("GM") ?? []).map(user => user.id)])],
    content: `<div class="spycraft2 chat-note sc2-undo-note"><p>${esc(label)}</p></div>`,
    flags: {
      spycraft2: {
        undo: {
          label,
          ...(targetNameHidden ? { targetNameHidden: true, ...(labelTemplate ? { labelTemplate } : {}) } : {}),
          entries,
          gcDice,
          damageCard,
          ...(damageApplicationUndo ? { damageApplicationUndo } : {}),
          done: false,
          ...(gcDice > 0
            ? { gcDiceSession: gcDiceSession ?? String(readSetting("usagePeriods", {})?.session ?? "initial") }
            : {}),
          ...(gcDefenseDeliveryUuid ? { gcDefenseDeliveryUuid } : {}),
          ...(npcHitDefenseUndo ? { npcHitDefenseUndo } : {}),
          ...(flatFootedEndAttackUuid ? { flatFootedEndAttackUuid } : {}),
          ...(declaredDCUndo ? { declaredDCUndo } : {}),
          antagonist,
          dcBoost,
          standingPaid,
          // Each mark with the value the step left, so Undo clears it only while no later step has set it again.
          cardMarks: (cardMarks ?? null)?.map?.(mark => ({ ...mark, left: markValue(mark) })) ?? null,
          ...(resultCards?.length ? { resultCards } : {}),
          addedInfractions,
          missionRow,
          placedTokens,
          ...(storyFaced ? { storyFaced } : {}),
          combatSurprise,
          combatTurn: combatTurn
            ? { ...combatTurn, after: delayTurnEvidence(game.combats?.get?.(combatTurn.combat)) }
            : null,
          closeSaves,
          missionCaliber,
          nextScene,
          cardBoost
        }
      }
    }
  });
}

/** Puts a fight's turn back on a combatant; the combat tracker code fills it in (it imports this file, not the reverse). */
export const turnRestorer = { run: null };
const delayTurnEvidence = fight =>
  fight?.started
    ? {
        round: fight.round,
        combatant: fight.combatant?.id ?? null,
        actions: structuredClone(fight.combatant?.flags?.spycraft2?.actions ?? null)
      }
    : null;

/** A Delay may hand a turn back only before the next character acts or the turn moves on. */
export function delayUndoReason(record) {
  const turn = record?.combatTurn;
  if (!turn) return "";
  const fight = game.combats?.get?.(turn.combat);
  return !turn.after || !same(delayTurnEvidence(fight), turn.after)
    ? loc`The fight has moved on since this Delay. Keep the current turn; ask the GC to correct the Count by hand.`
    : "";
}

const running = new Set();
const chatDocument = uuid => {
  try {
    return globalThis.fromUuidSync?.(uuid) ?? game.messages?.get?.(String(uuid).split(".").at(-1));
  } catch {
    return null;
  }
};
/**
 * A pending Defense review still stands as a die left it when everything but its Defense corrections and reopenings
 * matches, and those logs only add to what it had: a correction or reopening made after the die keeps that die's Undo.
 */
const withoutHistory = review => {
  const rest = { ...(review ?? {}) };
  delete rest.corrections;
  delete rest.reopenings;
  return rest;
};
const prefixMatches = (had = [], now = []) => now.length >= had.length && same(now.slice(0, had.length), had);
const standsAsDieLeft = (pending, after) =>
  !!pending &&
  same(withoutHistory(pending), withoutHistory(after)) &&
  prefixMatches(after?.corrections, pending?.corrections) &&
  prefixMatches(after?.reopenings, pending?.reopenings);
/** The review before the die, with every Defense correction and reopening made since kept. */
const beforeKeepingCorrections = (before, pending) => {
  if (!pending?.corrections?.length && !pending?.reopenings?.length) return before;
  return {
    ...structuredClone(before),
    ...(pending.corrections?.length ? { corrections: structuredClone(pending.corrections) } : {}),
    ...(pending.reopenings?.length ? { reopenings: structuredClone(pending.reopenings) } : {})
  };
};

export function npcHitDefenseUndoReason(record) {
  const change = record?.npcHitDefenseUndo;
  if (!change) return "";
  if (!game.user?.isGM) return loc`The GC reviews a pending NPC Defense die.`;
  const attack = chatDocument(change.attackUuid),
    check = attack?.flags?.spycraft2,
    pending = check?.npcDefensePending;
  return !attack?.isOwner ||
    check.resolved ||
    pending?.state !== "pending" ||
    pending.id !== change.reviewId ||
    !standsAsDieLeft(pending, change.after)
    ? loc`Only the latest Defense die on this still-pending attack can be undone. Undo later dice first; completed outcomes need GC review.`
    : "";
}
export function declaredDCUndoReason(record) {
  const change = record?.declaredDCUndo;
  if (!change) return "";
  if (!game.user?.isGM) return loc`Only the GC can undo a declared DC.`;
  const actor = chatDocument(change.actorUuid),
    source = chatDocument(change.sourceUuid),
    marker = actor?.flags?.spycraft2?.declaredDCs?.[change.id],
    dc = source?.flags?.spycraft2?.declaredDC;
  return !actor?.isOwner ||
    !source?.isOwner ||
    marker?.sourceUuid !== change.sourceUuid ||
    marker?.state !== "available" ||
    dc?.id !== change.id ||
    dc.state !== "ready"
    ? loc`Only an unused DC declaration can be undone. A claimed check needs GC review.`
    : "";
}
function updateNpcUndoButtons() {
  for (const button of globalThis.document?.querySelectorAll?.("[data-npc-hit-undo-note]") ?? []) {
    const record = chatDocument(button.dataset.npcHitUndoNote)?.flags?.spycraft2?.undo;
    const reason = record?.done ? loc`Already undone.` : npcHitDefenseUndoReason(record);
    button.disabled = !!reason;
    button.dataset.tooltip =
      reason || loc`Undo this pending Defense die and return its GC payment when it belongs to the current session.`;
  }
  for (const button of globalThis.document?.querySelectorAll?.("[data-declared-dc-undo-note]") ?? []) {
    const record = chatDocument(button.dataset.declaredDcUndoNote)?.flags?.spycraft2?.undo,
      reason = !record || record.done ? loc`Already undone or unavailable.` : declaredDCUndoReason(record);
    button.disabled = !!reason;
    button.dataset.tooltip = reason || loc`Undo this unused DC declaration and refund its same-session payment.`;
  }
}
/** Put everything on a note back. Returns the names restored, or null when the GC backs out. */
export async function applyUndo(message) {
  const record = message?.flags?.spycraft2?.undo;
  if (!record || record.done) return null;
  // One note is undone once, however many copies of its button are pressed.
  const key = message.id ?? message;
  if (running.has(key)) return null;
  running.add(key);
  try {
    if (record.damageApplicationUndo) {
      const receipt = record.damageApplicationUndo;
      const actor = await fromUuid(receipt.actorUuid);
      if (!actor?.isOwner) throw new Refusal(loc`Own the damage target to undo its application.`);
      return await queueResources(
        [actor],
        async () => {
          const fresh = message.flags?.spycraft2?.undo;
          if (fresh?.done) return null;
          return undoRecord(message, fresh);
        },
        { messages: [message] }
      );
    }
    if (record.declaredDCUndo) {
      if (!game.user?.isGM) throw new Refusal(loc`Only the GC can undo a declared DC.`);
      const actor = await fromUuid(record.declaredDCUndo.actorUuid),
        source = await fromUuid(record.declaredDCUndo.sourceUuid);
      if (!actor?.isOwner || !source)
        throw new Refusal(loc`The DC's original character or source is unavailable for Undo.`);
      return await queueResources(
        [actor],
        () => {
          const fresh = message.flags?.spycraft2?.undo;
          return fresh?.done ? null : undoRecord(message, fresh);
        },
        { messages: [message, source] }
      );
    }
    if (record.npcHitDefenseUndo) {
      if (!game.user?.isGM) throw new Refusal(loc`The GC reviews a pending NPC Defense die.`);
      const npc = await fromUuid(record.npcHitDefenseUndo.actorUuid),
        attack = await fromUuid(record.npcHitDefenseUndo.attackUuid);
      if (!npc?.isOwner || !attack) throw new Refusal(loc`The original NPC or attack is unavailable for Undo.`);
      return await queueResources(
        [npc],
        () => {
          const fresh = message.flags?.spycraft2?.undo;
          return fresh?.done ? null : undoRecord(message, fresh);
        },
        { messages: [message, attack] }
      );
    }
    // Taking back a Next scene locks every character itself, so it cannot wait under one of those locks here. Only a
    // GC's own note carries one, and that note is offered to its author alone.
    if (trustedRecord(record, message.author).nextScene) return await undoRecord(message, record);
    // Any other note: a player's is offered to the GC too, and each client read it when its button was pressed. The
    // characters it puts back are locked and the note is read again from the server, so a note another client undid
    // meanwhile does nothing here. A busy character answers null: nothing was undone. The GC is asked about later
    // changes before the lock is taken, so no other step on those characters waits on an open dialog.
    const moved = await movedTargets(record, message.author);
    if (moved.length && !(await confirmMoved(moved))) return null;
    return await queueResources(
      await lockedForUndo(record, message.author),
      () => {
        const fresh = message.flags?.spycraft2?.undo;
        return !fresh || fresh.done ? null : undoRecord(message, fresh, { asked: moved.map(([entry]) => entry.uuid) });
      },
      { messages: [message] }
    );
  } finally {
    running.delete(key);
  }
}

/**
 * The characters a note puts back that this user may change; an item is locked through the character carrying it.
 * An item that belongs to no character has nothing to lock and is restored without one.
 */
async function lockedForUndo(record, author) {
  const actors = [];
  for (const entry of trustedRecord(record, author).entries ?? []) {
    const restored = await fromUuid(entry.uuid),
      holder = restored?.documentName === "Item" ? restored.parent : restored;
    if (holder?.isOwner) actors.push(holder);
  }
  return actors;
}

/** The note's characters, as this client sees them, that changed again since the step. */
async function movedTargets(record, author) {
  const moved = [];
  for (const entry of trustedRecord(record, author).entries ?? []) {
    if (entry.ammoPayment) continue;
    const actor = await fromUuid(entry.uuid);
    if (actor?.isOwner && movedSince(entry, actor.toObject?.() ?? actor).length) moved.push([entry, actor]);
  }
  return moved;
}

/** Ask before Undo writes over later changes to these characters. True to go on. */
function confirmMoved(moved) {
  return systemDialog.confirm({
    window: { title: loc`Undo` },
    content: `<p>${loc`${esc(moved.map(([entry]) => entry.name).join(", "))} changed again since this step. Undo gives back the vitality, wounds and action dice it took, and puts anything else it changed back as it was.`}</p>`,
    yes: { label: loc`Undo anyway` },
    no: { label: loc`Cancel` },
    rejectClose: false
  });
}

/** Paths a snapshot can hold: anything else on a note was not written by withUndo. */
const restorable = path =>
  typeof path === "string" && (path.startsWith("system.") || path.startsWith("flags.spycraft2."));
/** The marks a player's own step sets on a card and its Undo clears again. A player's note may name no other. */
const PLAYER_CARD_MARKS = new Set([
  "cheapShotSettlement",
  "criticalDeclined",
  "feintSettlement",
  "firstAid",
  "stabilized",
  "takedownSettlement",
  "tripSettlement"
]);
const listed = value => (Array.isArray(value) ? value : []);
/**
 * What a note may ask a GC's client to restore. The server vouches for a note's author and for nothing on the note,
 * so a note a player posted is only that player's claim. It is held to the characters that player owns and the
 * character paths a snapshot records, to those characters' own combatants, and to cards the player wrote or that
 * report on one of those characters. Its mission-wide parts (GC dice, mission rows, placed tokens, scene counts) are
 * left out. A GC's own note is trusted as written; a note whose author's user is gone is trusted for nothing.
 */
export function trustedRecord(record, author) {
  if (!author) return { label: record?.label, done: record?.done, entries: [] };
  if (author.isGM) return record;
  // Foundry's own test, asked about the note's author: would the server have let this player make the write?
  const owns = document => !!document?.testUserPermission?.(author, "OWNER");
  const owned = uuid => {
    if (typeof uuid !== "string" || !uuid) return false;
    try {
      return owns(globalThis.fromUuidSync?.(uuid));
    } catch {
      return false;
    }
  };
  const card = id => (typeof id === "string" ? (game.messages?.get?.(id) ?? null) : null);
  // A card the GC wrote about the player's character is the player's to mark, through the GC, and so to clear.
  const reportsOnOwn = message => owned(message?.flags?.spycraft2?.actorUuid);
  const clean = entry => ({
    ...entry,
    restore: pairs(entry.restore).filter(([path]) => restorable(path)),
    expect: pairs(entry.expect).filter(([path]) => restorable(path)),
    unset: (entry.unset ?? []).filter(restorable),
    whole: (entry.whole ?? []).filter(restorable),
    combatants: listed(entry.combatants).filter(row => {
      const combatant = game.combats?.get?.(row?.combat)?.combatants?.get?.(row?.id);
      return owns(combatant) && combatant.actor?.uuid === entry.uuid;
    })
  });
  const entries = (record.entries ?? []).filter(entry => owned(entry.uuid)).map(clean),
    restored = uuid => entries.some(entry => entry.uuid === uuid);
  const cardMarks = listed(record.cardMarks).flatMap(mark => {
    const marked = PLAYER_CARD_MARKS.has(mark?.key) ? card(mark.messageId) : null;
    if (!owns(marked) && !reportsOnOwn(marked)) return [];
    return [
      {
        messageId: mark.messageId,
        key: mark.key,
        ...("left" in mark ? { left: mark.left } : {}),
        ...(mark.whileOpen ? { whileOpen: true } : {}),
        // The heading line goes back only on a card the player wrote, which the player may rewrite anyway.
        ...(typeof mark.flavor === "string" && owns(marked) ? { flavor: mark.flavor } : {})
      }
    ];
  });
  // The applied-damage mark comes off the player's own card, or off any card for a target the player owns. A named
  // mark that is another target's is not this note's: it is then read as an older note that names none.
  const damage = record.damageCard,
    damaged = card(damage?.messageId),
    applied = damaged?.flags?.spycraft2?.damageAppliedBy ?? {},
    ownMark =
      typeof damage?.entryId === "string" &&
      Object.hasOwn(applied, damage.entryId) &&
      applied[damage.entryId]?.targetUuid === damage.targetUuid;
  const damageCard =
    damaged && typeof damage.targetUuid === "string" && (owns(damaged) || owned(damage.targetUuid))
      ? { messageId: damage.messageId, targetUuid: damage.targetUuid, ...(ownMark ? { entryId: damage.entryId } : {}) }
      : null;
  // The application row on the target follows the Undo, so the same card can be applied to that target again.
  const receipt = record.damageApplicationUndo;
  return {
    label: record.label,
    done: record.done,
    entries,
    damageCard,
    ...(restored(receipt?.actorUuid)
      ? { damageApplicationUndo: { actorUuid: receipt.actorUuid, key: receipt.key, attempt: receipt.attempt } }
      : {}),
    cardMarks,
    closeSaves: listed(record.closeSaves).filter(id => {
      const pending = card(id);
      return owns(pending) || reportsOnOwn(pending);
    }),
    resultCards: (record.resultCards ?? []).filter(
      card =>
        owned(card.actorUuid) &&
        (record.entries ?? []).some(entry => entry.uuid === card.actorUuid) &&
        game.messages?.get?.(card.messageId)?.author?.id === author.id
    )
  };
}

/**
 * @param {object} [options]
 * @param {string[]} [options.asked]  Characters the GC already agreed to Undo over, before the lock was taken: no
 *   dialog opens under the lock, and a character that changed since that answer stops the Undo instead.
 */
async function undoRecord(message, record, { asked = null } = {}) {
  // With no author there is nobody whose step this is, so nothing on the note is acted on and it is left as it is.
  if (!message.author)
    return refuse(
      loc`The user who took this step no longer exists, so its Undo note cannot be trusted. Correct what the step changed by hand.`
    );
  const delayReason = delayUndoReason(record);
  if (delayReason) return refuse(delayReason);
  record = trustedRecord(record, message.author);
  let hitAttack = null;
  let dcSource = null,
    dcActor = null;
  if (record.declaredDCUndo) {
    const reason = declaredDCUndoReason(record);
    if (reason) throw Error(reason);
    dcSource = await fromUuid(record.declaredDCUndo.sourceUuid);
    dcActor = await fromUuid(record.declaredDCUndo.actorUuid);
  }
  if (record.npcHitDefenseUndo) {
    const change = record.npcHitDefenseUndo;
    hitAttack = await fromUuid(change.attackUuid);
    const check = hitAttack?.flags?.spycraft2,
      pending = check?.npcDefensePending;
    if (
      !game.user?.isGM ||
      !hitAttack?.isOwner ||
      check.resolved ||
      pending?.state !== "pending" ||
      pending.id !== change.reviewId ||
      !standsAsDieLeft(pending, change.after)
    )
      throw new Refusal(
        loc`Only the latest Defense die on this still-pending attack can be undone. Undo later dice first; completed outcomes need GC review.`
      );
  }
  // A mark that only makes sense on an open card (a declined critical hit) stays once the roll is settled.
  for (const mark of record.cardMarks ?? []) {
    const settled = mark?.whileOpen ? game.messages?.get(mark.messageId)?.flags?.spycraft2 : null;
    if (settled?.resolved || settled?.superseded || settled?.attackResolution)
      throw new Refusal(loc`That roll has been settled since, so this step stays. Correct the outcome by hand.`);
  }
  // A GC boost comes off its card only while the card still stands as the boost left it.
  if (record.cardBoost && game.user.isGM) {
    const reason = cardBoostRefusal(game.messages?.get(record.cardBoost.messageId), record.cardBoost);
    if (reason) throw Error(reason);
  }
  // A Next scene is checked before anything is marked: once a later scene has begun it cannot be taken back.
  if (record.nextScene && game.user.isGM) {
    const { scenePeriodRevert } = await import("../services/periods.mjs");
    const { reason } = scenePeriodRevert(readSetting("usagePeriods", {}), record.nextScene);
    if (reason) throw Error(reason);
  }
  const targets = [];
  for (const entry of record.entries ?? []) {
    const actor = await fromUuid(entry.uuid);
    if (!actor) {
      // A character deleted since has nothing to put back; the rest of the step is still undone.
      ui.notifications.warn(loc`${entry.name} no longer exists, so it is skipped.`);
      continue;
    }
    if (!actor.isOwner) {
      ui.notifications.warn(loc`${entry.name} can no longer be changed from here.`);
      return null;
    }
    for (const { id, left, was } of entry.shaken ?? []) {
      const effect = actor.effects.get(id);
      if (
        !left ||
        (was && shakenStatusGrade(was.status) === null) ||
        !effect ||
        effect.isSuppressed ||
        !same(shakenSource(effect.toObject()), left)
      )
        throw new Refusal(loc`The Shaken source has changed since this step. Review its current grade.`);
    }
    targets.push([entry, actor]);
  }
  const moved = targets.filter(
    ([entry, actor]) => !entry.ammoPayment && movedSince(entry, actor.toObject?.() ?? actor).length
  );
  if (asked) {
    const unasked = moved.filter(([entry]) => !asked.includes(entry.uuid));
    if (unasked.length)
      return refuseStep(
        loc`${unasked.map(([entry]) => entry.name).join(", ")} changed again just now. Nothing was undone; press Undo again.`
      );
  } else if (moved.length && !(await confirmMoved(moved))) return null;
  // A Next scene's period goes back before the note is marked: when a busy character refuses that, nothing has
  // changed and the note can be pressed again. Such a note holds the scene period and nothing to give back twice.
  if (record.nextScene && game.user.isGM) {
    const { revertScenePeriod } = await import("../services/periods.mjs");
    await revertScenePeriod(record.nextScene);
  }
  // Marked first, so a failure half way cannot lead to dice being given back twice on a retry.
  if (record.damageApplicationUndo) {
    const receipt = record.damageApplicationUndo;
    await setDamageUndo(await fromUuid(receipt.actorUuid), receipt, "undoing");
  }
  await message.update({ "flags.spycraft2.undo.done": true });
  if (dcSource) {
    const id = record.declaredDCUndo.id;
    await dcSource.update({ "flags.spycraft2.declaredDC.state": "cancelled" });
    await dcActor.update({ [`flags.spycraft2.declaredDCs.${id}.state`]: "cancelled" });
  }
  if (hitAttack)
    await hitAttack.update({
      "flags.spycraft2.npcDefensePending": beforeKeepingCorrections(
        record.npcHitDefenseUndo.before,
        hitAttack.flags?.spycraft2?.npcDefensePending
      )
    });
  for (const [entry, actor] of targets) {
    // Ammo is conditional even when the user confirmed overwriting another change.
    if (entry.ammoPayment && movedSince(entry, actor.toObject?.() ?? actor).length) {
      ui.notifications.warn(loc`${actor.name} changed again in the fight since, so those later changes were kept.`);
      continue;
    }
    if (entry.kept)
      ui.notifications.warn(
        loc`Someone else also changed ${entry.name} during this step. Where they changed the same thing, their change was kept.`
      );
    const update = restoreUpdate(entry);
    Object.assign(update, poolsGivenBack(entry, actor));
    const dice = actionDiceGivenBack(entry, actor.toObject?.() ?? actor);
    if (dice) {
      // The paid mark is written, so a removal of it from the plain restore is dropped.
      delete update[deletionEntry(DICE_PAID)[0]];
      Object.assign(update, dice);
    }
    // If a paired combatant's action pips changed since a pip refund, never restore an Aim/Brace stance onto a later action.
    const actionsMoved = (entry.combatants ?? []).some(was => {
      if (was.readySpend || !was.left || !("actions" in was.left)) return false;
      const combatant = game.combats?.get(was.combat)?.combatants.get(was.id);
      return !!combatant && !same(combatantNow(combatant, "actions"), was.left.actions);
    });
    if (actionsMoved) {
      for (const key of Object.keys(update)) {
        if (/^(?:==)?flags\.spycraft2\.(?:aim|brace)(?:\.|$)/.test(key) && update[key] !== null) delete update[key];
      }
    }
    if (Object.keys(update).length) await actor.update(update);
    for (const { id, was } of entry.shaken ?? []) {
      if (was)
        await actor.effects.get(id).update({
          statuses: [was.status],
          name: was.name,
          img: was.img,
          ...(was.grade === null
            ? Object.fromEntries([deletionEntry("flags.spycraft2.shakenGrade")])
            : { "flags.spycraft2.shakenGrade": was.grade })
        });
    }
    const made = (entry.created ?? []).filter(id => actor.effects?.get?.(id));
    if (made.length) await actor.deleteEmbeddedDocuments("ActiveEffect", made);
    const gone = (entry.removed ?? []).filter(data => !actor.effects?.get?.(data._id));
    if (gone.length) await actor.createEmbeddedDocuments("ActiveEffect", gone, { keepId: true });
    for (const was of entry.combatants ?? []) {
      const combatant = game.combats?.get(was.combat)?.combatants.get(was.id);
      if (!combatant) continue;
      const change = {};
      let moved = false;
      if (was.readySpend) {
        const { fired, interrupted } = was.readySpend;
        const fight = combatant.parent,
          live = combatant.flags?.spycraft2?.readiedTriggered;
        if (
          combatant.isOwner &&
          combatant.actor?.uuid === entry.uuid &&
          !combatant.isDefeated &&
          fight?.started &&
          !!interrupted &&
          fight.combatant?.id === interrupted &&
          fight.round === live?.round &&
          fight.turn === live?.turn &&
          live?.used === true &&
          !live.lapsed &&
          sameReadySpend(live, fired) &&
          ![...fight.combatants].some(other => triggeredReadied(other, fight))
        ) {
          change["flags.spycraft2.readiedTriggered.used"] = false;
          change["flags.spycraft2.readiedTriggered.hudAttackId"] = null;
        } else moved = true;
      }
      for (const key of was.readySpend ? [] : COMBATANT_FIELDS) {
        if (!(key in was)) continue;
        // Changed again since the step (a later spend, Count change or defeat): putting the old value back would erase it.
        if (was.left && key in was.left && !same(combatantNow(combatant, key), was.left[key])) {
          moved = true;
          continue;
        }
        if (key === "defeated" || key === "initiative") change[key] = was[key];
        else {
          const [mark, value] = was[key]
            ? replacementEntry(`flags.spycraft2.${key}`, was[key])
            : deletionEntry(`flags.spycraft2.${key}`);
          change[mark] = value;
        }
      }
      if (moved)
        ui.notifications.warn(
          loc`${combatantName(combatant)} changed again in the fight since, so those later changes were kept.`
        );
      if (Object.keys(change).length) await combatant.update(change);
    }
  }
  if (record.gcDice > 0 && game.user.isGM && !hasGCSession(record)) {
    await message.update({
      "flags.spycraft2.undo.gcDiceRefundReview": { version: 1, state: "needsReview", count: record.gcDice }
    });
    ui.notifications.warn(
      loc`The character was restored. This old Undo note does not identify its GC session; review the original payment before crediting any dice.`
    );
  } else if (
    record.gcDice > 0 &&
    game.user.isGM &&
    record.gcDiceSession !== String(readSetting("usagePeriods", {})?.session ?? "initial")
  ) {
    ui.notifications.warn(
      loc`The character was restored. Its GC dice belong to another session, so the current pool was not credited.`
    );
  } else if (record.gcDice > 0 && game.user.isGM) {
    const { adjustGCDice } = await import("../services/gc-dice.mjs");
    // A new session has its own pool: the characters are still put back, and the GC is told about the dice.
    await adjustGCDice(record.gcDice, loc`Undo: ${record.label}`).catch(error =>
      ui.notifications.warn(loc`The GC action dice were not given back: ${error.message}`)
    );
  }
  // A placing that Faced its NPC in a story scene (GC Console plan 4.3): that state goes first, while the row is there.
  // Only within the run of the mission that placed: a copy or a later run keeps the same scene ids and keys.
  if (record.storyFaced && game.user.isGM) {
    const { fightHandoff } = await import("./gc/missions/plans/fight-handoff.mjs");
    const { missionEpoch } = await import("./gc/state.mjs");
    const samePeriod = record.storyFaced.period === undefined || record.storyFaced.period === missionEpoch();
    await Promise.resolve(samePeriod ? fightHandoff.unface?.(record.storyFaced) : null).catch(error =>
      ui.notifications.warn(loc`The Faced state was not put back: ${error.message}`)
    );
  }
  // A promotion's antagonist row goes back to what it was; the rest of the mission's list is left alone.
  // Only within the run of the mission that promoted: a later run keeps its own row as it is.
  if (record.antagonist?.id && game.user.isGM) {
    const { getMission, missionEpoch } = await import("./gc/state.mjs");
    const { todayWriteAsync: todayWrite } = await import("./gc/gm-loader.mjs");
    const { id, entry: was, period, sceneId, play } = record.antagonist,
      mine = entry => entry.id === id;
    const { fightHandoff } = await import("./gc/missions/plans/fight-handoff.mjs");
    // Placed in a story scene that was taken back and played again since: that play keeps its row.
    const now = play !== undefined && fightHandoff.play ? fightHandoff.play(sceneId) : play;
    const replayed = now !== play;
    if (replayed && !(period !== undefined && period !== missionEpoch()))
      ui.notifications.warn(
        now
          ? loc`The placed tokens were taken off, but the story scene was played again since, so the antagonist row was kept.`
          : loc`The placed tokens were taken off, but the story scene was taken back since, so the antagonist row was kept.`
      );
    else if (period !== undefined && period !== missionEpoch())
      ui.notifications.warn(
        record.placedTokens
          ? loc`The placed tokens were taken off, but a later mission has begun, so the antagonist row was kept.`
          : loc`The NPC was put back, but a later mission has begun, so its antagonist row was left as it is.`
      );
    else if ((getMission().antagonists ?? []).some(mine))
      await todayWrite("restoreAntagonistRow", { id, was: was ?? null, period }).catch(error =>
        ui.notifications.warn(loc`The antagonist list was not put back: ${error.message}`)
      );
  }
  // A standing payout's paid marks go back to what they were, so those agents can be paid again.
  // Only within the mission that paid: once a later mission has begun, its own marks are left as they are.
  const standing = record.standingPaid;
  if (standing?.marks && Object.keys(standing.marks).length && game.user.isGM) {
    const { missionEpoch } = await import("./gc/state.mjs");
    const { todayWriteAsync: todayWrite } = await import("./gc/gm-loader.mjs");
    if (standing.period !== missionEpoch())
      ui.notifications.warn(
        loc`The standing was given back, but a later mission has begun, so its paid marks were left as they are.`
      );
    else
      await todayWrite("restoreStandingPaid", { marks: standing.marks, period: standing.period }).catch(error =>
        ui.notifications.warn(loc`The standing paid marks were not put back: ${error.message}`)
      );
  }
  // Exposure rows the step added come off the mission record, within the mission that added them; rows added
  // before or since are kept.
  const added = record.addedInfractions;
  if (added?.ids?.length && game.user.isGM) {
    const { missionEpoch } = await import("./gc/state.mjs");
    const { todayWriteAsync: todayWrite } = await import("./gc/gm-loader.mjs");
    if (added.period === missionEpoch())
      await todayWrite("removeInfractions", { ids: added.ids, period: added.period }).catch(error =>
        ui.notifications.warn(loc`The exposure rows were not taken off: ${error.message}`)
      );
  }
  // A row taken off the mission record goes back where it was, within the run of the mission that removed it.
  const row = record.missionRow;
  if (row?.list && row.entry && game.user.isGM) {
    const { missionEpoch } = await import("./gc/state.mjs");
    const { todayWriteAsync: todayWrite } = await import("./gc/gm-loader.mjs");
    if (row.period !== missionEpoch())
      ui.notifications.warn(loc`A later mission has begun, so the removed row was not put back.`);
    else
      await todayWrite("restoreMissionRow", {
        list: row.list,
        key: row.key,
        index: row.index,
        entry: row.entry,
        period: row.period
      }).catch(error => ui.notifications.warn(loc`The mission row was not put back: ${error.message}`));
  }
  // A Caliber increase: the mission's Caliber goes back and the GC gives up the dice it brought, within the same run
  // and only while no later step has changed the Caliber again.
  const raised = record.missionCaliber;
  if (raised && game.user.isGM) {
    const { getMission, missionEpoch } = await import("./gc/state.mjs");
    const { todayWriteAsync: todayWrite } = await import("./gc/gm-loader.mjs");
    if (raised.period !== missionEpoch() || getMission().caliber !== raised.now)
      ui.notifications.warn(loc`The mission Caliber has changed since, so it was left as it is.`);
    else {
      // Written where the Caliber is checked again, so a raise made meanwhile keeps its dice too.
      const back = await todayWrite("setCaliber", {
        caliber: raised.was,
        expect: raised.now,
        period: raised.period
      }).then(
        () => true,
        error => (ui.notifications.warn(loc`The mission Caliber was not put back: ${error.message}`), false)
      );
      if (back && raised.gained > 0) {
        const { adjustGCDice } = await import("../services/gc-dice.mjs");
        await adjustGCDice(-raised.gained, loc`Undo: ${record.label}`).catch(error =>
          ui.notifications.warn(loc`The GC action dice were not taken back: ${error.message}`)
        );
      }
    }
  }
  // A GC boost: the card's total, cap and Triumph marks go back to what they were before the die was added.
  if (record.cardBoost && game.user.isGM) {
    const card = game.messages.get(record.cardBoost.messageId),
      before = record.cardBoost.before ?? {};
    await card.update({
      "flags.spycraft2.effectiveTotal": before.effectiveTotal,
      "flags.spycraft2.boostTotal": before.boostTotal ?? 0,
      "flags.spycraft2.capped": before.capped ?? false,
      "flags.spycraft2.potentialTriumph": before.potentialTriumph ?? false,
      "flags.spycraft2.gcBoosts": before.gcBoosts ?? [],
      flavor: before.flavor ?? card.flavor
    });
  }
  // Next scene: the scene period went back to the scene before (above), which brings back that scene's uses and the
  // damage its standard NPCs carried; here its dramatic state follows, and the scene comes off the mission's count
  // within the same mission.
  const scene = record.nextScene;
  if (scene && game.user.isGM) {
    const { getMission, missionEpoch } = await import("./gc/state.mjs");
    const { todayWriteAsync: todayWrite } = await import("./gc/gm-loader.mjs");
    if (scene.sceneState && scene.sceneState.scene === (scene.before?.scene ?? "initial"))
      await todayWrite("restoreSceneState", { sceneState: scene.sceneState }).catch(error =>
        ui.notifications.warn(loc`The dramatic scene state was not put back: ${error.message}`)
      );
    if (scene.counted) {
      if (scene.period !== missionEpoch())
        ui.notifications.warn(loc`A later mission has begun, so its scene count was left as it is.`);
      else if ((getMission().scenesPlayed ?? 0) > 0)
        await todayWrite("undoSceneCount", { period: scene.period }).catch(error =>
          ui.notifications.warn(loc`The scene count was not put back: ${error.message}`)
        );
    }
  }
  // A surprise round set from the console: the fight's mark goes back to what it was.
  const surprise = record.combatSurprise;
  if (surprise?.combat && game.user.isGM) {
    const fight = game.combats?.get(surprise.combat);
    if (!fight) ui.notifications.warn(loc`That fight has ended, so its surprise round was left as it is.`);
    else
      await fight
        .update({ "flags.spycraft2.surprise": surprise.was ?? null })
        .catch(error => ui.notifications.warn(loc`The surprise round was not put back: ${error.message}`));
  }
  // A Delay: once the Count is back, the turn goes back to the one who delayed, in the same round only.
  const turn = record.combatTurn;
  if (turn?.combat && game.user.isGM) {
    const fight = game.combats?.get(turn.combat);
    if (!fight?.started || fight.round !== turn.round)
      ui.notifications.warn(loc`The fight has moved on since, so the turn was left where it is.`);
    else {
      await Promise.resolve(turnRestorer.run?.(fight, turn.combatant)).catch(error =>
        ui.notifications.warn(loc`The turn was not put back: ${error.message}`)
      );
    }
  }
  // Tokens Add NPC placed come off their scene, and with them the combatants they joined as; other tokens stay.
  const placed = record.placedTokens;
  if (placed?.ids?.length && game.user.isGM) {
    const scene = game.scenes?.get(placed.scene),
      fight = placed.combat ? game.combats?.get(placed.combat) : null;
    const joinedNow = (placed.combatants ?? []).filter(id => fight?.combatants?.get(id));
    if (joinedNow.length)
      await fight
        .deleteEmbeddedDocuments("Combatant", joinedNow)
        .catch(error => ui.notifications.warn(loc`The combatants were not taken off: ${error.message}`));
    const there = placed.ids.filter(id => scene?.tokens?.get(id));
    if (!there.length) ui.notifications.warn(loc`Those tokens are no longer on the scene.`);
    else
      await scene
        .deleteEmbeddedDocuments("Token", there)
        .catch(error => ui.notifications.warn(loc`The tokens were not taken off: ${error.message}`));
  }
  // A DC boost counted against its check in this scene is taken off that check's count; other checks are left alone.
  if (record.dcBoost?.key && game.user.isGM) {
    const { getSceneState } = await import("./gc/state.mjs");
    const { todayWriteAsync: todayWrite } = await import("./gc/gm-loader.mjs");
    const scene = getSceneState(),
      counted = scene.dcBoostsByCheck?.[record.dcBoost.key];
    if (scene.scene === record.dcBoost.scene && counted?.count > 0)
      await todayWrite("undoDcBoost", { scene: record.dcBoost.scene, key: record.dcBoost.key }).catch(error =>
        ui.notifications.warn(loc`The DC boost count was not put back: ${error.message}`)
      );
  }
  // A step that marked a card done (First Aid applied, a grapple settled) can be taken on that card again.
  for (const mark of record.cardMarks ?? []) {
    const marked = mark?.messageId && mark.key ? game.messages?.get(mark.messageId) : null;
    if (!marked || !(marked.isAuthor || game.user.isGM)) continue;
    const keys = String(mark.key).split("."),
      last = keys.pop(),
      holder = keys.reduce((value, key) => value?.[key], marked.flags?.spycraft2);
    // Set again by a later step since: that step's mark stays.
    if ("left" in mark && mark.left !== undefined && !same(holder?.[last], mark.left)) continue;
    if (holder?.[last] !== undefined) {
      const [gone, value] = deletionEntry(`flags.spycraft2.${[...keys, last].join(".")}`);
      await marked
        .update({
          [gone]: value,
          // A mark that changed the card's heading line puts the earlier line back with it.
          ...(typeof mark.flavor === "string" ? { flavor: mark.flavor } : {})
        })
        .catch(() => null);
    }
  }
  // A save the step called for is closed: the damage it would follow from has been taken back.
  for (const id of record.closeSaves ?? []) {
    const pending = game.messages?.get(id);
    if (!pending?.flags?.spycraft2?.pendingSave || pending.flags.spycraft2.pendingSave.rolled) continue;
    const { markCard } = await import("./gc-relay.mjs");
    await Promise.resolve(markCard(pending, "pendingSave.rolled", true, { quiet: true })).catch(() => null);
  }
  if (record.damageApplicationUndo) {
    const receipt = record.damageApplicationUndo;
    await setDamageUndo(await fromUuid(receipt.actorUuid), receipt, "undone");
  }
  // The damage card may be applied to that target again.
  const card = record.damageCard ? game.messages?.get(record.damageCard.messageId) : null;
  if (card) {
    const applied = card.flags?.spycraft2?.damageAppliedBy ?? {},
      marks = Object.entries(applied).filter(([, entry]) => entry?.targetUuid === record.damageCard.targetUuid);
    // This step's own mark; an older note without one takes the newest mark for that target. An earlier
    // application of the same card stays recorded either way.
    const own = record.damageCard.entryId && applied[record.damageCard.entryId] ? record.damageCard.entryId : null,
      key = own ?? marks.at(-1)?.[0];
    // A player's own damage was marked on the GC's card through the GC, and is cleared the same way. A card from
    // before marks were keyed holds them in one array: its newest record for this target comes off instead.
    const legacy =
      !key && (card.flags?.spycraft2?.damageApplied ?? []).some?.(e => e?.targetUuid === record.damageCard.targetUuid);
    if (key || legacy) {
      const { unmarkDamage } = await import("./gc-relay.mjs");
      await Promise.resolve(
        unmarkDamage(card, key, legacy ? { legacyTargetUuid: record.damageCard.targetUuid } : {})
      ).catch(error => ui.notifications.warn(loc`The damage card still reads as applied: ${error.message}`));
    }
  }
  // Keep the original dice and consumed outcome as evidence, but stop presenting its effects as current.
  for (const result of record.resultCards ?? []) {
    const card = game.messages?.get?.(result.messageId);
    if (
      !card ||
      !(card.isAuthor || game.user.isGM) ||
      card.flags?.spycraft2?.actorUuid !== result.actorUuid ||
      !targets.some(([entry]) => entry.uuid === result.actorUuid)
    )
      continue;
    await card
      .update({ "flags.spycraft2.resultUndone": true })
      .catch(error =>
        ui.notifications.warn(loc`The save's effects were undone, but its card could not be marked: ${error.message}`)
      );
  }
  return targets.map(([entry]) => entry.name);
}

/** Review an old note after its actor changes were undone; the pool remembers its decision across lost responses. */
export async function reviewLegacyGCRefund(message, input = {}) {
  if (!game.user?.isGM) throw new Refusal(loc`Only the GC reviews an old action-die refund.`);
  const initial = message?.flags?.spycraft2?.undo;
  if (!initial?.done || hasGCSession(initial) || !Number.isSafeInteger(initial.gcDice) || initial.gcDice < 1)
    throw new Refusal(loc`Choose an undone legacy note with an unscoped GC payment.`);
  if (initial.gcDiceRefundReview?.state === "complete") return initial.gcDiceRefundReview;
  const expected = JSON.stringify(initial.gcDiceRefundReview ?? null);
  const session =
    initial.gcDiceRefundReview?.state === "submitting"
      ? initial.gcDiceRefundReview.session
      : String(readSetting("usagePeriods", {})?.session ?? "initial");
  if (initial.gcDiceRefundReview?.state !== "submitting" && !Object.hasOwn(input ?? {}, "outcome")) {
    input = await systemDialog.input({
      window: { title: loc`Review old GC refund` },
      rejectClose: false,
      ok: { label: loc`Record refund review` },
      content: fieldsMarkup([
        {
          note: loc`The character changes are already undone, but this note lacks the original GC session. Check that payment before returning ${initial.gcDice} dice.`
        },
        raw(
          `<label>${loc`Original payment`} <select name="outcome"><option value="earlier">${loc`Earlier session; do not credit this pool`}</option><option value="current">${loc`Current session; return the dice`}</option></select></label>`
        ),
        { text: "note", label: loc`GC review note`, required: true }
      ])
    });
  }
  if (!input) return null;
  const { gcDiceController, reviewUndoGCDice } = await import("../services/gc-dice.mjs");
  return queueResources(
    [gcDiceController({ required: false })],
    async () => {
      const current = message.flags.spycraft2.undo;
      if (current.gcDiceRefundReview?.state === "complete") return current.gcDiceRefundReview;
      if (
        !current.done ||
        hasGCSession(current) ||
        current.gcDice !== initial.gcDice ||
        JSON.stringify(current.gcDiceRefundReview ?? null) !== expected
      )
        throw new Refusal(loc`The old refund changed during review. Review the current note again.`);
      let intent = current.gcDiceRefundReview;
      if (intent?.state !== "submitting") {
        if (!["current", "earlier"].includes(input.outcome) || !String(input.note ?? "").trim())
          throw new Refusal(loc`Choose the original session and give the GC's refund review note.`);
        intent = {
          version: 1,
          state: "submitting",
          session,
          count: current.gcDice,
          credit: input.outcome === "current",
          note: String(input.note).trim(),
          reviewerId: game.user.id
        };
        try {
          await message.update({ "flags.spycraft2.undo.gcDiceRefundReview": intent });
        } catch (error) {
          if (!same(message.flags.spycraft2.undo.gcDiceRefundReview, intent)) throw error;
        }
      }
      const receipt = await reviewUndoGCDice({
        sourceUuid: message.uuid,
        count: intent.count,
        session: intent.session,
        credit: intent.credit,
        note: intent.note
      });
      const result = { ...intent, state: "complete", receipt };
      await message.update({ "flags.spycraft2.undo.gcDiceRefundReview": result });
      return result;
    },
    { messages: [message] }
  );
}

/** The id of the chat card an Undo note's step changed, when it changed one. */
export const undoSourceCard = record =>
  record?.damageCard?.messageId ??
  record?.cardBoost?.messageId ??
  record?.cardMarks?.[0]?.messageId ??
  record?.resultCards?.[0]?.messageId ??
  null;

function undoTargetActor(record) {
  const uuid = record?.damageCard?.targetUuid || record?.entries?.[0]?.uuid || "";
  if (!uuid) return null;
  try {
    return globalThis.fromUuidSync?.(uuid) ?? null;
  } catch {
    return null;
  }
}

function undoLabelForViewer(record, user = globalThis.game?.user) {
  const label = String(record?.label ?? "");
  if (!record?.targetNameHidden) return label;
  const target = undoTargetActor(record);
  if (!target || !canRevealHiddenTargetTo(target, { user })) return label;
  return record.labelTemplate ? fillTargetNameSlot(record.labelTemplate, characterName(target), label) : label;
}

/** The Undo button on a note (the `renderChatMessageHTML` hook). */
export function renderUndo(message, html) {
  if (
    message.flags?.spycraft2?.resultUndone &&
    message.isContentVisible !== false &&
    (!message.blind || game.user?.isGM)
  ) {
    const content = html.querySelector(".message-content");
    if (content && !content.querySelector(".sc2-undone-result")) {
      const notice = document.createElement("p");
      notice.className = "spycraft2 hint sc2-undone-result";
      notice.setAttribute("role", "status");
      notice.textContent = loc`Save effects undone. The original roll remains for reference.`;
      content.prepend(notice);
    }
  }
  const record = message.flags?.spycraft2?.undo;
  if (!record || !(message.isAuthor || (game.user?.isGM && !message.author?.isGM))) return;
  const displayLabel = undoLabelForViewer(record, game.user);
  if (record.targetNameHidden) {
    const noteLine = html.querySelector?.(".sc2-undo-note p");
    if (noteLine && displayLabel && noteLine.textContent !== displayLabel) noteLine.textContent = displayLabel;
  }
  const row = document.createElement("div");
  row.className = "spycraft2 roll-controls";
  if (!message.isAuthor && message.author?.name) {
    // A GC looking at a player's note: say whose step it was.
    const by = document.createElement("p");
    by.className = "hint";
    by.textContent = loc`Step taken by ${message.author.name}.`;
    row.append(by);
  }
  const source = undoSourceCard(record);
  if (source && game.messages?.get(source)) {
    // The note sits apart from the card it takes back, so it offers the way there.
    const show = document.createElement("button");
    show.type = "button";
    show.className = "sc2-quiet-action";
    show.textContent = loc`Show the card`;
    show.dataset.tooltip = loc`Scrolls the chat log to the card this step changed`;
    show.addEventListener("click", () => {
      const card = document.querySelector(
        `#chat [data-message-id="${source}"], .chat-log [data-message-id="${source}"]`
      );
      if (!card) {
        ui.notifications.info(loc`That card is further back in the chat log. Scroll up to load it.`);
        return;
      }
      card.scrollIntoView({ block: "center" });
      card.classList.add("sc2-card-shown");
      setTimeout(() => card.classList.remove("sc2-card-shown"), 2000);
    });
    row.append(show);
  }
  if (record.done) {
    // The step's own line no longer holds, so it reads as taken back.
    html.querySelector?.(".sc2-undo-note")?.classList.add("sc2-undone");
    const note = document.createElement("p");
    note.className = "hint";
    note.setAttribute("role", "status");
    note.textContent = loc`Undone.`;
    row.append(note);
    if (game.user?.isGM && record.gcDice > 0 && !hasGCSession(record)) {
      if (record.gcDiceRefundReview?.state === "complete") {
        const result = document.createElement("p");
        result.className = "hint";
        result.textContent = record.gcDiceRefundReview.receipt?.credit
          ? loc`GC refund reviewed and credited.`
          : loc`GC refund reviewed; this pool was not credited.`;
        row.append(result);
      } else {
        const review = document.createElement("button");
        review.type = "button";
        review.className = "sc2-quiet-action";
        review.textContent = loc`Review GC refund`;
        review.addEventListener("click", async () => {
          review.disabled = true;
          try {
            await reviewLegacyGCRefund(message);
          } catch (error) {
            ui.notifications.warn(error.message);
          } finally {
            review.disabled = false;
          }
        });
        row.append(review);
      }
    }
  } else {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sc2-quiet-action";
    button.textContent = loc`Undo`;
    // Several notes each carry a button: its name says which step it takes back.
    button.setAttribute("aria-label", loc`Undo: ${displayLabel}`);
    button.dataset.tooltip = loc`Puts back what this step changed${record.gcDice ? loc` and returns ${record.gcDice} GC action di${record.gcDice === 1 ? "e" : "ce"}` : ""}`;
    if (record.npcHitDefenseUndo) {
      button.dataset.npcHitUndoNote = message.uuid;
      const reason = npcHitDefenseUndoReason(record);
      button.disabled = !!reason;
      button.dataset.tooltip =
        reason || loc`Undo this pending Defense die and return its GC payment when it belongs to the current session.`;
    }
    if (record.declaredDCUndo) {
      button.dataset.declaredDcUndoNote = message.uuid;
      const reason = declaredDCUndoReason(record);
      button.disabled = !!reason;
      button.dataset.tooltip = reason || loc`Undo this unused DC declaration and refund its same-session payment.`;
    }
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        const names = await applyUndo(message);
        if (names) ui.notifications.info(loc`Undone: ${displayLabel}`);
        else button.disabled = false;
      } catch (error) {
        button.disabled = false;
        ui.notifications.warn(loc`Undo could not finish: ${error.message}`);
      }
    });
    row.append(button);
  }
  html.append(row);
}

export function installUndo() {
  Hooks.on("renderChatMessageHTML", renderUndo);
  Hooks.on("updateChatMessage", updateNpcUndoButtons);
  Hooks.on("updateActor", updateNpcUndoButtons);
  Hooks.on("updateActor", (actor, _change, options, userId) => followChange(actor, options, userId));
  Hooks.on("updateItem", (item, _change, options, userId) => followChange(item, options, userId));
  Hooks.on("createActiveEffect", (effect, options, userId) => followChange(effect.parent, options, userId));
  Hooks.on("updateActiveEffect", (effect, _change, options, userId) => followChange(effect.parent, options, userId));
  Hooks.on("deleteActiveEffect", (effect, options, userId) => followChange(effect.parent, options, userId));
  Hooks.on("updateCombatant", (combatant, _change, options, userId) => followChange(combatant.actor, options, userId));
}
