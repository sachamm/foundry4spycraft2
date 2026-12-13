import { classFeatureLevels } from "./class-features.mjs";
import { originRuleName } from "./rule-name.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";

// Names, limits and printed pages only. Effects and circumstances are resolved at the table.
export const MANUAL_ORIGIN_USES = [
  ["Caustic", 1, 18],
  ["Cunning", 1, 19],
  ["Persistent", "startingDice", 20],
  ["Resolute", 1, 20],
  ["Witty", 1, 21],
  ["Entertainer", 1, 22],
  ["Grifter", 1, 23],
  ["Icon", 2, 23],
  ["Playboy", 1, 24],
  ["Student", 1, 25],
  ["Suit", 1, 25]
];
export const MANUAL_ORIGIN_MISSION_USES = [
  ["Celebrity", 1, 22, "free invitation pick"],
  ["Clergyman", 1, 22, "free lodging pick"],
  ["Playboy", 1, 24, "free civilians pick"],
  ["Tribesman", 1, 25, "free low-Caliber melee weapon"]
];
export const MANUAL_CLASS_USES = [
  ["explorer", "Lifeline", 14, "session", "classLevel", 33],
  ["faceman", "1,000 Faces", 1, "mission", "startingDice", 34],
  ["pointman", "Lead", 3, "session", "lead", 40],
  ["pointman", "Orders", 4, "session", "orders", 40],
  ["conArtist", "Cool Customer", 4, "session", 1, 68],
  ["conArtist", "Shill", 4, "session", "startingDice", 68],
  ["conArtist", "Long Con", 8, "never", "charisma", 68, "Task or conflict ID"],
  ["counterterrorist", "Crowd Control", 1, "session", "startingDice", 69],
  ["fieldAnalyst", "Plan of Action", 4, "session", 1, 71],
  ["grunt", "Alpha Strike", 1, "round", 1, 72],
  ["grunt", "Dead to Rights", 2, "combat", "startingDice", 72],
  ["guide", "Forage", 3, "session", 1, 73],
  ["illuminatus", "Shadow Cabinet", 10, "session", 1, 75],
  ["inventor", "Assembly", 3, "session", 1, 75],
  ["politico", "Diplomatic Solution", 8, "scene", 1, 77],
  ["transporter", "Protect the Package", 1, "session", 1, 83],
  ["triggerman", "Bag Full of Guns", 6, "mission", 1, 84]
];
export const MANUAL_OPTION_USES = [
  ["advocate", "Charm", "session", 1, 30],
  ["advocate", "Cover-up (city)", "session", 1, 30],
  ["faceman", "Convincing", "session", 1, 34, 1],
  ["faceman", "Fake It", "session", "startingDice", 34],
  ["intruder", "Tricky", "round", 1, 39],
  ["wheelman", "Spare Keys", "mission", 1, 51],
  ["wheelman", "Trade-In", "mission", 1, 51]
];
export const COUNTER_PERIODS = ["round", "combat", "scene", "session", "mission", "day", "custom", "never"];
const token = value => encodeURIComponent(value).replaceAll(".", "%2E");
const norm = value =>
  String(value ?? "")
    .trim()
    .toLowerCase();
const amount = (rule, system, level) =>
  ({
    startingDice: system.actionDice?.max,
    classLevel: level,
    charisma: Math.max(1, system.abilities?.cha?.mod ?? 0),
    lead: 1 + Math.max(0, Math.floor((level - 3) / 2)),
    orders: Math.floor(level / 4)
  })[rule] ?? rule;

export function manualUseSpecs(system, items = []) {
  const rows = [],
    levels = classFeatureLevels(system);
  const add = (id, name, period, limit, page, extra = {}) =>
    rows.push({
      id,
      name,
      period,
      limit,
      cost: 0,
      workflow: "manual",
      manualReviewable: true,
      ...(page ? { page } : {}),
      ...(["round", "combat"].includes(period) ? { combatScoped: true } : {}),
      ...extra
    });
  for (const [name, limit, page] of MANUAL_ORIGIN_USES)
    if (items.some(item => item.type === "origin" && originRuleName(item) === name))
      add(`originUse_${token(name)}`, loc`${name}: origin benefit`, "session", amount(limit, system, 0), page);
  for (const [name, limit, page, detail] of MANUAL_ORIGIN_MISSION_USES)
    if (items.some(item => item.type === "origin" && originRuleName(item) === name))
      add(`originMissionUse_${token(name)}`, loc`${name}: ${detail}`, "mission", amount(limit, system, 0), page);
  for (const [classId, name, at, period, limit, page, scope] of MANUAL_CLASS_USES) {
    const level = levels[classId] ?? 0;
    if (level >= at)
      add(
        `manualClass_${classId}_${token(name)}`,
        name,
        period,
        amount(limit, system, level),
        page,
        scope ? { manualScope: scope } : {}
      );
  }
  for (const [classId, name, period, limit, page, cost = 0] of MANUAL_OPTION_USES)
    if (system.classOptionSelections?.some(row => row.classId === classId && norm(row.name) === norm(name)))
      add(`manualOption_${classId}_${token(name)}`, name, period, amount(limit, system, levels[classId] ?? 0), page, {
        cost
      });
  for (const [classId, name, period, page, scope, cost] of [
    ["advocate", "Persistent", "never", 30, "Complex Task ID", 1],
    ["faceman", "Doublespeak", "scene", 33, "Target actor UUID", 1],
    ["grunt", "Hot-Blooded", "combat", 72, "", 0],
    ["hacker", "Custom 'Ware", "mission", 35, "", 0]
  ])
    if (system.coreClassIds?.includes(classId))
      add(`manualCore_${classId}`, name, period, 1, page, {
        cost,
        ...(scope ? { manualScope: scope } : {})
      });
  if (system.activeFeatNames?.includes("Spirit Moves")) {
    add("vitalize", "Vitalize", "scene", 1, 187, { manualScope: "Teammate actor UUID", workflow: "vitalize" });
    add("oneWarning", "One Warning", "combat", 1, 187, { manualScope: "Opponent actor UUID", workflow: "oneWarning" });
  }
  if (system.activeFeatNames?.includes("Kicking Supremacy")) {
    add("hurricaneKick", "Hurricane Kick declaration", "round", 1, 186, { workflow: "hurricaneKick" });
    add("hurricaneKickAttacks", "Hurricane Kick attacks", "round", 5, 186, {
      workflow: "hurricaneKickAttacks",
      hidden: true
    });
  }
  const qualities = system.npcProfile?.qualities ?? [];
  if (qualities.some(row => row.id === "feral")) add("npcFeral", "Feral", "combat", 1, 447);
  if (qualities.some(row => row.id === "captivating")) {
    add("npcCaptivating", "Captivating: active use", "scene", 1, 446, { manualScope: "Opponent actor UUID" });
    add("npcCaptivatingEncounter", "Captivating: first encounter", "mission", 1, 446, {
      manualScope: "Opponent actor UUID"
    });
  }
  const classAbilities = new Map();
  for (const [index, row] of qualities.filter(row => row.id === "class-ability").entries()) {
    const name = String(row.details ?? "").trim();
    if (!name) {
      add(
        `npcClassAbility_unselected_${index}`,
        loc`Class Ability: choose its ability on the NPC builder`,
        "scene",
        NaN,
        446
      );
      continue;
    }
    const id = `npcClassAbility_${token(norm(name))}`;
    const previous = classAbilities.get(id);
    const units = row.units ?? 1;
    classAbilities.set(id, {
      name,
      limit: (previous?.limit ?? 0) + (Number.isSafeInteger(units) && units > 0 ? units : NaN)
    });
  }
  for (const [id, row] of classAbilities)
    add(id, loc`Class Ability: ${row.name} (active uses only)`, "scene", row.limit, 446);
  for (const row of system.manualUseDefinitions ?? []) {
    const sourcePresent = !row.itemId || items.some(item => (item.id ?? item._id) === row.itemId);
    if (sourcePresent)
      add(
        `customUse_${token(String(row.id))}`,
        row.name,
        row.period === "custom" ? `custom:${row.id}` : row.period,
        /^[A-Za-z0-9_-]+$/.test(row.id) && COUNTER_PERIODS.includes(row.period) ? row.limit : NaN,
        null,
        {
          customCounter: true,
          definitionId: row.id,
          source: row.source,
          cost: row.cost ?? 0,
          combatScoped: row.period === "combat",
          ...(row.scope ? { manualScope: row.scope } : {})
        }
      );
  }
  return rows;
}

export function scopedUseSpec(spec, scope) {
  const value = String(scope ?? "").trim();
  if (!spec?.manualScope || !value || value.length > 200)
    throw new Refusal(loc`Enter a stable target, task or conflict ID for this use.`);
  return {
    ...spec,
    id: `${spec.id}__scope_${token(value)}`,
    baseId: spec.id,
    ...(spec.scopeLimit !== undefined
      ? { sharedSourceId: spec.id, limit: spec.scopeLimit, period: spec.scopePeriod ?? spec.period, cost: 0 }
      : {}),
    scopeKey: value,
    name: `${spec.name} (${value})`
  };
}
export function resolveUseSpec(specs, id) {
  const exact = specs?.find(spec => spec.id === id);
  if (exact) return exact;
  for (const spec of specs ?? []) {
    const prefix = `${spec.id}__scope_`;
    if (spec.manualScope && id.startsWith(prefix)) {
      try {
        const result = scopedUseSpec(spec, decodeURIComponent(id.slice(prefix.length)));
        if (result.id === id) return result;
      } catch {
        /* Malformed saved keys cannot create a use source. */
      }
    }
  }
  return null;
}
export function expandedUseSpecs(specs, uses = {}) {
  return (specs ?? []).flatMap(spec => [
    spec,
    ...(spec.manualScope
      ? Object.keys(uses).flatMap(id => {
          const row = resolveUseSpec([spec], id);
          return row?.scopeKey ? [row] : [];
        })
      : [])
  ]);
}

/** A calendar day uses campaign time; custom/never pools never borrow scene or mission epochs. */
export function manualUsePeriods(system, game = globalThis.game) {
  const periods = { never: "lifetime" };
  for (const row of system.manualUseDefinitions ?? [])
    if (row.period === "custom") periods[`custom:${row.id}`] = system.manualUsePeriods?.[row.id] ?? "initial";
  try {
    const epoch = game?.settings?.get("spycraft2", "clock")?.epoch;
    const time = game?.time?.worldTime;
    if (Number.isSafeInteger(epoch) && Number.isFinite(time)) {
      const date = game.time.calendar?.timeToComponents?.(time + epoch);
      if (date && [date.year, date.month, date.dayOfMonth ?? date.day].every(Number.isFinite))
        periods.day = `${date.year}:${date.month}:${date.dayOfMonth ?? date.day}`;
    }
  } catch {
    /* An unset campaign calendar does not silently grant daily refreshes. */
  }
  return periods;
}

export function validateCounterDefinition(input, items = []) {
  const name = String(input.name ?? "").trim(),
    source = String(input.source ?? "").trim();
  const number = value =>
    typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
  const limit = number(input.limit),
    cost = number(input.cost ?? 0),
    period = input.period;
  const itemId = String(input.itemId ?? "");
  if (!name || name.length > 120 || !source || source.length > 500)
    throw new Refusal(loc`Name the benefit and record its printed source or GC ruling.`);
  if (
    !Number.isSafeInteger(limit) ||
    limit < 0 ||
    !Number.isSafeInteger(cost) ||
    cost < 0 ||
    !COUNTER_PERIODS.includes(period)
  )
    throw new Refusal(loc`Choose a valid period and nonnegative whole allowance and action-die cost.`);
  if (itemId && !items.some(item => (item.id ?? item._id) === itemId))
    throw new Refusal(loc`Choose a source item owned by this character.`);
  return {
    name,
    source,
    limit,
    cost,
    period,
    itemId,
    scope: String(input.scope ?? "")
      .trim()
      .slice(0, 80)
  };
}

export function guardCounterConfiguration(changed, user = globalThis.game?.user) {
  if (user?.isGM) return;
  const text = JSON.stringify(changed.system ?? {});
  if (
    /"(?:-=)?manualUse(?:Definitions|Periods)"\s*:/.test(text) ||
    Object.keys(changed).some(key => /^system\.(?:-=)?manualUse(?:Definitions|Periods)(?:\.|$)/.test(key))
  )
    throw new Refusal(loc`Only the GC can define an ability's allowance or reset its custom period.`);
}
