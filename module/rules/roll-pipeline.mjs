import { loc } from "../i18n.mjs";
import { skillPenaltyEntries, skillPenaltyDivisor } from "./skill-penalties.mjs";
import { Refusal } from "../error-notices.mjs";
/**
 * Roll pipeline: one registry that rule modules join instead of being wired into the Actor document by hand.
 *
 * A contributor is a plain object. Every phase is optional:
 *
 *   {
 *     id: 'takedownSave',            // unique
 *     kinds: ['save'],               // optional: only these check kinds (attack, damage, save, skill, …)
 *     order: 0,                      // optional: lower runs first; ties keep registration order
 *     skillChecks(ctx, checks),      // return the named checks offered for ctx.skillKey
 *     dialogs: ['skill'],            // which roll dialogs `dialog` and `read` take part in
 *     dialog(ctx),                   // return [{at, html}] pieces of that dialog's form, placed by `at`
 *     layout(ctx, pieces),           // one per dialog: draw the form (a template) around the sorted pieces, each
 *                                    // {at, html}; without one the pieces are joined in order
 *     read(ctx, input),              // return fields to merge into what the player entered (coercion, lookups)
 *     acquire(ctx),                  // return run => … to reserve something before the roll, or nothing
 *     validate(ctx),                 // throw to stop the roll; runs before and after the dice (ctx.phase)
 *     terms(ctx),                    // return this rule's part of a planned check (see planTerms), or nothing
 *     modifiers(ctx),                // return [{label, value}] added to the roll
 *     stage: 'plan',                 // when `modifiers` applies: 'plan' (part of the previewed total) or 'roll' (default)
 *     flags(ctx),                    // return an object merged into the chat message's check record
 *     record: ['takedown'],          // roll options copied onto that record as they are (null when absent)
 *     chatControls(ctx)              // return [{label, run, placement?, emphasis?, disabled?}] buttons for a posted check;
 *                                    // emphasis "primary" marks the card's next step, "quiet" a minor one
 *     hitDamage(ctx)                 // for an attack card (ctx.check, ctx.message, ctx.actor): return what its own rule
 *                                    // makes of the damage roll for its hit, {label?, hint?, options?, after?(damage)}
 *   }
 *
 * A rule registers from its own module; module/rolls/index.mjs imports every module that does. Phases are
 * independent: `order` only ranks contributors within the same phase.
 *
 * This module is pure: it knows nothing about Foundry, so it runs under Node tests.
 */

const PHASES = [
  "skillChecks",
  "dialog",
  "layout",
  "read",
  "acquire",
  "validate",
  "terms",
  "modifiers",
  "flags",
  "chatControls",
  "hitDamage"
];

export class RollPipeline {
  #contributors = [];
  #ids = new Set();
  #sequence = 0;
  #dirty = false;
  #byPhase = null;
  #byPhaseKind = null;
  #byDialog = null;
  #recordContributors = null;

  #invalidate() {
    this.#dirty = true;
    this.#byPhase = null;
    this.#byPhaseKind = null;
    this.#byDialog = null;
    this.#recordContributors = null;
  }

  #ensureReady() {
    if (this.#dirty) {
      this.#contributors.sort((a, b) => a.order - b.order || a.sequence - b.sequence);
      this.#dirty = false;
    }
    if (this.#byPhase) return;
    this.#byPhase = Object.fromEntries(PHASES.map(p => [p, []]));
    this.#byPhaseKind = Object.fromEntries(PHASES.map(p => [p, new Map()]));
    this.#byDialog = { dialog: new Map(), layout: new Map(), read: new Map() };
    this.#recordContributors = [];
    for (const c of this.#contributors) {
      if (c.record?.length) this.#recordContributors.push(c);
      for (const phase of PHASES) {
        if (typeof c[phase] !== "function") continue;
        this.#byPhase[phase].push(c);
        if (phase === "dialog" || phase === "layout" || phase === "read") {
          for (const d of new Set(c.dialogs)) {
            let list = this.#byDialog[phase].get(d);
            if (!list) {
              list = [];
              this.#byDialog[phase].set(d, list);
            }
            list.push(c);
          }
        }
      }
    }
  }

  /** Add a contributor. Returns the pipeline so registrations can be chained. */
  register(spec) {
    if (!spec || typeof spec !== "object") throw new TypeError(loc`A roll contributor must be an object.`);
    const { id } = spec;
    if (typeof id !== "string" || !id) throw new TypeError(loc`A roll contributor needs a non-empty string id.`);
    if (this.#ids.has(id)) throw new Refusal(loc`Roll contributor "${id}" is already registered.`);
    if (spec.kinds !== undefined && !(Array.isArray(spec.kinds) && spec.kinds.every(k => typeof k === "string"))) {
      throw new TypeError(loc`Roll contributor "${id}": kinds must be an array of check kinds.`);
    }
    if (spec.stage !== undefined && !["plan", "roll"].includes(spec.stage)) {
      throw new TypeError(loc`Roll contributor "${id}": stage must be "plan" or "roll".`);
    }
    if (spec.order !== undefined && !Number.isFinite(spec.order)) {
      throw new TypeError(loc`Roll contributor "${id}": order must be a finite number.`);
    }
    for (const phase of PHASES) {
      if (spec[phase] !== undefined && typeof spec[phase] !== "function") {
        throw new TypeError(loc`Roll contributor "${id}": ${phase} must be a function.`);
      }
    }
    if (
      (spec.dialog || spec.layout || spec.read) &&
      !(Array.isArray(spec.dialogs) && spec.dialogs.length && spec.dialogs.every(d => typeof d === "string"))
    ) {
      throw new TypeError(
        loc`Roll contributor "${id}": dialog and read need a dialogs list naming the dialogs they join.`
      );
    }
    if (
      spec.record !== undefined &&
      !(Array.isArray(spec.record) && spec.record.every(k => typeof k === "string" && k))
    ) {
      throw new TypeError(loc`Roll contributor "${id}": record must be an array of option names.`);
    }
    if (!PHASES.some(phase => typeof spec[phase] === "function") && !spec.record?.length) {
      throw new TypeError(loc`Roll contributor "${id}" implements no phase.`);
    }
    this.#ids.add(id);
    this.#contributors.push({ ...spec, order: spec.order ?? 0, sequence: this.#sequence++ });
    this.#invalidate();
    return this;
  }

  /** Remove a contributor; returns whether it was registered. */
  unregister(id) {
    if (!this.#ids.has(id)) return false;
    const index = this.#contributors.findIndex(c => c.id === id);
    if (index < 0) return false;
    this.#contributors.splice(index, 1);
    this.#ids.delete(id);
    this.#invalidate();
    return true;
  }

  has(id) {
    return this.#ids.has(id);
  }

  /** Registered ids in running order. */
  get ids() {
    this.#ensureReady();
    return this.#contributors.map(c => c.id);
  }

  /** Ids of the contributors that implement `phase`, in running order (for example, the chat-card buttons). */
  idsFor(phase) {
    if (!PHASES.includes(phase)) throw new TypeError(loc`Unknown roll pipeline phase "${phase}".`);
    this.#ensureReady();
    return this.#byPhase[phase].map(c => c.id);
  }

  #active(phase, ctx) {
    this.#ensureReady();
    const kind = ctx?.checkKind;
    const cache = this.#byPhaseKind[phase];
    let list = cache.get(kind);
    if (!list) {
      list = this.#byPhase[phase].filter(c => !c.kinds || c.kinds.includes(kind));
      cache.set(kind, list);
    }
    return list;
  }

  /** Named checks offered for a skill: each contributor receives the list so far and returns the next one. */
  skillChecks(ctx, checks = []) {
    let list = checks;
    for (const c of this.#active("skillChecks", ctx)) {
      list = c.skillChecks(ctx, list);
      if (!Array.isArray(list)) throw new TypeError(loc`Roll contributor "${c.id}": skillChecks must return an array.`);
    }
    return list;
  }

  #inDialog(phase, ctx) {
    if (typeof ctx?.dialog !== "string" || !ctx.dialog) throw new TypeError(loc`A dialog context names its dialog.`);
    this.#ensureReady();
    return this.#byDialog[phase].get(ctx.dialog) ?? [];
  }

  /**
   * The HTML of a roll dialog's form: every contributor's pieces for `ctx.dialog`, in `at` order.
   * Pieces with the same `at` keep contributor order. An empty or missing piece adds nothing.
   */
  dialog(ctx) {
    const pieces = [];
    for (const c of this.#inDialog("dialog", ctx)) {
      const result = c.dialog(ctx);
      if (result === undefined || result === null) continue;
      if (!Array.isArray(result)) throw new TypeError(loc`Roll contributor "${c.id}": dialog must return an array.`);
      for (const piece of result) {
        if (!piece || !Number.isFinite(piece.at)) {
          throw new TypeError(loc`Roll contributor "${c.id}": each dialog piece needs a numeric position.`);
        }
        const html = piece.html === undefined || piece.html === null || piece.html === false ? "" : String(piece.html);
        if (html) pieces.push({ at: piece.at, html, sequence: pieces.length });
      }
    }
    pieces.sort((a, b) => a.at - b.at || a.sequence - b.sequence);
    const layouts = this.#inDialog("layout", ctx);
    if (layouts.length > 1)
      throw new TypeError(
        loc`Roll dialog "${ctx.dialog}" has more than one layout: ${layouts.map(c => c.id).join(", ")}.`
      );
    if (layouts.length)
      return String(
        layouts[0].layout(
          ctx,
          pieces.map(({ at, html }) => ({ at, html }))
        )
      );
    return pieces.map(piece => piece.html).join("");
  }

  /** What the player entered, after every contributor for `ctx.dialog` has added or corrected its fields. */
  read(ctx, input) {
    let current = input;
    for (const c of this.#inDialog("read", ctx)) {
      const patch = c.read(ctx, current);
      if (patch === undefined || patch === null) continue;
      if (typeof patch !== "object" || Array.isArray(patch)) {
        throw new TypeError(loc`Roll contributor "${c.id}": read must return an object of fields.`);
      }
      if (Object.keys(patch).length) current = { ...current, ...patch };
    }
    return current;
  }

  /**
   * The first reservation that still has to be taken before this roll, or null.
   * The returned function receives `next(extraOptions)`, which must re-enter the roll with those options added.
   */
  acquire(ctx) {
    for (const c of this.#active("acquire", ctx)) {
      const pending = c.acquire(ctx);
      if (pending === undefined || pending === null || pending === false) continue;
      if (typeof pending !== "function")
        throw new TypeError(loc`Roll contributor "${c.id}": acquire must return a function.`);
      return pending;
    }
    return null;
  }

  /**
   * Run every validator in order; the first one to throw stops the roll.
   * Synchronous validators are not awaited, so nothing else can run between two of them.
   */
  async validate(ctx) {
    for (const c of this.#active("validate", ctx)) {
      const result = c.validate(ctx);
      if (result && typeof result.then === "function") await result;
    }
  }

  /**
   * The parts of a planned check that rules own, in contributor order: [{id, key?, plan?, …}].
   * A term with a `key` is also stored on `ctx.plans`, so a later contributor can read an earlier one's plan.
   * What the other fields mean is up to the check that asks (see planTerms).
   */
  terms(ctx) {
    const list = [];
    if (ctx && !ctx.plans) ctx.plans = {};
    const active = this.#active("terms", ctx);
    for (let i = 0; i < active.length; i++) {
      const c = active[i];
      const result = c.terms(ctx);
      if (result === undefined || result === null) continue;
      if (Array.isArray(result)) {
        for (let j = 0; j < result.length; j++) {
          const term = result[j];
          if (!term || typeof term !== "object" || Array.isArray(term)) {
            throw new TypeError(loc`Roll contributor "${c.id}": each term must be an object.`);
          }
          if (term.key !== undefined && (typeof term.key !== "string" || !term.key)) {
            throw new TypeError(loc`Roll contributor "${c.id}": a term key must be a non-empty string.`);
          }
          if (term.key) {
            if (Object.hasOwn(ctx.plans, term.key)) {
              throw new Refusal(loc`Roll contributor "${c.id}": the term "${term.key}" is already planned.`);
            }
            ctx.plans[term.key] = term.plan ?? null;
          }
          list.push(Object.assign({}, term, { id: c.id }));
        }
      } else {
        const term = result;
        if (typeof term !== "object") {
          throw new TypeError(loc`Roll contributor "${c.id}": each term must be an object.`);
        }
        if (term.key !== undefined && (typeof term.key !== "string" || !term.key)) {
          throw new TypeError(loc`Roll contributor "${c.id}": a term key must be a non-empty string.`);
        }
        if (term.key) {
          if (Object.hasOwn(ctx.plans, term.key)) {
            throw new Refusal(loc`Roll contributor "${c.id}": the term "${term.key}" is already planned.`);
          }
          ctx.plans[term.key] = term.plan ?? null;
        }
        list.push(Object.assign({}, term, { id: c.id }));
      }
    }
    return list;
  }

  /**
   * Numeric adjustments from contributors: {total, rows: [{id, label, value}]}. Zero-value rows are dropped.
   * `ctx.stage` selects which contributors answer: "plan" while a total is being worked out (so previews and the
   * roll agree), "roll" when the dice are thrown. A contributor belongs to exactly one stage, so nothing counts twice.
   */
  modifiers(ctx) {
    const stage = ctx?.stage ?? "roll";
    const rows = [];
    for (const c of this.#active("modifiers", ctx)) {
      if ((c.stage ?? "roll") !== stage) continue;
      const result = c.modifiers(ctx);
      if (result === undefined || result === null) continue;
      if (!Array.isArray(result)) throw new TypeError(loc`Roll contributor "${c.id}": modifiers must return an array.`);
      for (const row of result) {
        if (!row || typeof row.label !== "string" || !row.label || !Number.isSafeInteger(row.value)) {
          throw new TypeError(loc`Roll contributor "${c.id}": each modifier needs a label and a whole-number value.`);
        }
        if (row.value !== 0) rows.push({ id: c.id, label: row.label, value: row.value });
      }
    }
    return { total: rows.reduce((sum, row) => sum + row.value, 0), rows };
  }

  /**
   * Extra fields for the posted check record: every `record` option first (whatever the check kind, so a record
   * always has the same fields), then each contributor's own `flags`. Later contributors win on a shared key.
   */
  flags(ctx) {
    this.#ensureReady();
    const merged = {};
    for (const c of this.#recordContributors) for (const key of c.record) merged[key] = ctx?.options?.[key] ?? null;
    for (const c of this.#active("flags", ctx)) {
      const result = c.flags(ctx);
      if (result === undefined || result === null) continue;
      // A contributor's mistake is for the console, not the table: its flags are left off and the roll goes on.
      if (typeof result !== "object" || Array.isArray(result)) {
        console.warn(`Field Agent's Handbook | Roll contributor "${c.id}": flags must return an object.`);
        continue;
      }
      Object.assign(merged, result);
    }
    return merged;
  }

  /** Buttons to show under a posted check: [{id, label, run, placement, hint?}]; the hint is the button's tooltip. */
  chatControls(ctx) {
    const controls = [];
    const list = this.#active("chatControls", ctx);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const result = c.chatControls(ctx);
      if (result === undefined || result === null) continue;
      if (!Array.isArray(result))
        throw new TypeError(loc`Roll contributor "${c.id}": chatControls must return an array.`);
      for (let j = 0; j < result.length; j++) {
        const control = result[j];
        if (!control || typeof control.label !== "string" || !control.label || typeof control.run !== "function") {
          throw new TypeError(loc`Roll contributor "${c.id}": each chat control needs a label and a run function.`);
        }
        const entry = {
          id: c.id,
          label: control.label,
          run: control.run,
          placement: control.placement ?? "plain"
        };
        if (control.split === true) entry.split = true;
        if (typeof control.compactLabel === "string") entry.compactLabel = control.compactLabel;
        if (typeof control.labelKey === "string" && control.labelKey) entry.labelKey = control.labelKey;
        if (typeof control.hint === "string" && control.hint) entry.hint = control.hint;
        if (typeof control.key === "string" && control.key) entry.key = control.key;
        if (typeof control.disabled === "string" && control.disabled) entry.disabled = control.disabled;
        if (control.emphasis === "primary" || control.emphasis === "quiet") entry.emphasis = control.emphasis;
        if (control.leadsWhenFree === true) entry.leadsWhenFree = true;
        if (control.gcStep === true) entry.gcStep = true;
        if (control.playerFirst === true) entry.playerFirst = true;
        if (control.inlineCover && typeof control.inlineCover === "object") entry.inlineCover = control.inlineCover;
        controls.push(entry);
      }
    }
    return controls;
  }

  /**
   * What an attack's own rule (a Kick, a trick, a halved final attack, …) makes of the damage roll that answers its
   * hit, or null when no rule speaks: `options` are the roll options of every rule that applies, `label` and `hint`
   * name the roll after the first rule that has them, and `after(damage)` runs what each rule does once the damage
   * card is posted. The card's damage step and the damage roll itself both read it, so the two cannot differ.
   */
  hitDamage(ctx) {
    const options = {},
      after = [];
    let label = "",
      hint = "",
      found = false;
    for (const c of this.#active("hitDamage", ctx)) {
      const result = c.hitDamage(ctx);
      if (result === undefined || result === null) continue;
      if (typeof result !== "object" || Array.isArray(result)) {
        console.warn(`Field Agent's Handbook | Roll contributor "${c.id}": hitDamage must return an object.`);
        continue;
      }
      found = true;
      if (!label && typeof result.label === "string" && result.label) {
        label = result.label;
        if (typeof result.hint === "string") hint = result.hint;
      }
      if (result.options) Object.assign(options, result.options);
      if (typeof result.after === "function") after.push(result.after);
    }
    if (!found) return null;
    return {
      label,
      hint,
      options,
      async after(damage) {
        for (const step of after) await step(damage);
      }
    };
  }
}

/** Apply a pipeline modifier total to a roll formula without disturbing the formula recorded for rerolls. */
export function formulaWithModifiers(formula, total) {
  if (!Number.isSafeInteger(total)) throw new TypeError(loc`A roll modifier total must be a whole number.`);
  if (total === 0) return formula;
  return `${formula} ${total < 0 ? "-" : "+"} ${Math.abs(total)}`;
}

/** One line of chat text for the modifiers a roll received, or an empty string. */
export function describeModifiers(rows = []) {
  return rows.map(row => `${row.label} ${row.value >= 0 ? "+" : "−"}${Math.abs(row.value)}`).join("; ");
}

/** The pipeline every roll on this system goes through. */
export const rollPipeline = new RollPipeline();

/**
 * Work out a roll's bonus from labelled parts, then let plan-stage contributors add theirs.
 * @param {string} kind       check kind ("attack", "skill", "save", …)
 * @param {object} context    what a contributor may need (system, weapon, skillKey, options, …)
 * @param {Array<[string, number]>} entries  the rule's own [label, value] parts
 * @returns {{total: number, modifiers: object[], planModifiers: object[]}} the sum, its non-zero rows, and the
 *   rows contributors added (recorded on the posted check)
 */
export function planTotal(kind, context, entries, pipeline = rollPipeline) {
  let total = 0;
  const modifiers = [];
  for (const [label, value] of entries) {
    total += value;
    if (value) modifiers.push({ label, value });
  }
  const added = pipeline.modifiers({ ...context, checkKind: kind, stage: "plan" });
  if (kind === "skill" && skillPenaltyDivisor(context.system) === 2) {
    const rows = skillPenaltyEntries(context.system, added.rows);
    added.total += rows.reduce((n, row, i) => n + row.value - added.rows[i].value, 0);
    added.rows = rows.map(row =>
      row.originalValue !== undefined
        ? { ...row, label: loc`${row.label} (Omni-Competent: ${row.originalValue} → ${row.value})` }
        : row
    );
  }
  return { total: total + added.total, modifiers: [...modifiers, ...added.rows], planModifiers: added.rows };
}

/**
 * Ask every rule for its part of a planned check and fold the answers.
 *
 * A term is a plain object. Every field is optional:
 *
 *   {
 *     key: "sniper", plan: {…},     // returned to the caller under `plans.sniper` (evidence, proofs, …)
 *     at: 420,                      // where its rows, notes and block reason sit among the check's own
 *     rows: [[label, value]],       // labelled parts of the bonus       (position: rowAt ?? at)
 *     notes: ["…"],                 // text for the posted check          (position: noteAt ?? at)
 *     blocked: "reason",            // stops the check; first by position (position: blockAt ?? at)
 *     threat: 1, error: 1, …        // any number a check sums with `sum(field)`
 *   }
 *
 * @param {string} kind     check kind ("attack", "skill", "save", …)
 * @param {object} context  the facts a rule may need (system, weapon, options, …)
 * @returns {{list: object[], plans: object, sum: Function, merge: Function}}
 */
const PLAN_TERM_POSITIONS = {
  rows: "rowAt",
  notes: "noteAt",
  segment: "noteAt",
  blocked: "blockAt",
  bonuses: "bonusAt"
};

export function planTerms(kind, context, pipeline = rollPipeline) {
  const ctx = Object.assign({}, context, { checkKind: kind, stage: "plan", plans: {} });
  const list = pipeline.terms(ctx);
  return {
    list,
    plans: ctx.plans,
    /** The total of a numeric field over every term. */
    sum(field) {
      let total = 0;
      for (let i = 0; i < list.length; i++) total += Number(list[i][field]) || 0;
      return total;
    },
    /** Every term's values of a field, in contributor order (arrays are flattened once). */
    all(field) {
      const out = [];
      for (let i = 0; i < list.length; i++) {
        const v = list[i][field];
        if (v === undefined || v === null) continue;
        if (Array.isArray(v)) {
          for (let j = 0; j < v.length; j++) out.push(v[j]);
        } else {
          out.push(v);
        }
      }
      return out;
    },
    /**
     * The check's own positioned items and the terms' items for one list, in position order.
     * @param {"rows"|"notes"|"blocked"} field
     * @param {Array<[number, *]>} own  [position, item or items]; ties keep the check's own items first
     */
    merge(field, own = []) {
      const entries = [];
      let prevAt = -Infinity;
      let sorted = true;
      for (let i = 0; i < own.length; i++) {
        const at = own[i][0];
        if (at < prevAt) sorted = false;
        prevAt = at;
        entries.push({ at, value: own[i][1], sequence: entries.length });
      }
      const posKey = PLAN_TERM_POSITIONS[field] ?? `${field}At`;
      for (let i = 0; i < list.length; i++) {
        const term = list[i];
        const value = term[field];
        if (value === undefined || value === null || value === "" || value === false) continue;
        const at = term[posKey] ?? term.at ?? 0;
        if (at < prevAt) sorted = false;
        prevAt = at;
        entries.push({ at, value, sequence: entries.length });
      }
      if (!sorted) entries.sort((a, b) => a.at - b.at || a.sequence - b.sequence);
      const out = [];
      // Rows are [label, value] pairs: a term's list of rows is flattened, a single own pair is not.
      if (field === "rows") {
        for (let i = 0; i < entries.length; i++) {
          const val = entries[i].value;
          if (Array.isArray(val[0]) || !val.length) {
            for (let j = 0; j < val.length; j++) out.push(val[j]);
          } else {
            out.push(val);
          }
        }
        return out;
      }
      for (let i = 0; i < entries.length; i++) {
        const val = entries[i].value;
        if (Array.isArray(val)) {
          for (let j = 0; j < val.length; j++) {
            const item = val[j];
            if (item !== "" && item !== null && item !== undefined && item !== false) out.push(item);
          }
        } else if (val !== "" && val !== null && val !== undefined && val !== false) {
          out.push(val);
        }
      }
      return out;
    }
  };
}

/**
 * The term of a skill check plan for a rule that answers in the usual shape:
 * {evidence, bonuses, notes, blockedReason, sizeBonus, synergies}. Its notes become one segment of the check's
 * note text, followed by a space.
 * @param {string} key        the field the evidence is returned under
 * @param {object} plan       what the rule's plan function returned
 * @param {object} positions  {noteAt, blockAt, bonusAt}: where its notes, block reason and bonuses sit
 */
export function skillPlanTerm(key, plan, positions = {}) {
  return {
    key,
    plan: plan.evidence ?? null,
    bonuses: plan.bonuses ?? [],
    segment: `${(plan.notes ?? []).join(" ")} `,
    blocked: plan.blockedReason ?? "",
    adjustment: plan.sizeBonus ?? 0,
    synergies: plan.synergies ?? [],
    ...positions
  };
}
