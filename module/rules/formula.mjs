/**
 * Small, safe formula evaluator for bonus values such as "@tb.t1", "max(1, @abilities.cha.mod)"
 * or "(4 + (@level - 1))". Only numbers, arithmetic and a few Math functions are allowed.
 */
const ALLOWED_FN = ["floor", "ceil", "round", "max", "min", "abs"];
const ALLOWED_FN_VALUES = ALLOWED_FN.map(f => Math[f]);
const ALLOWED_FN_RE = new RegExp(`\\b(${ALLOWED_FN.join("|")})\\b`, "g");
const SAFE = /^[\d\s+\-*/().,]*$/;
const NUM_LITERAL = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const BARE_PATH = /^@([A-Za-z0-9_.]+)$/;
const COMPILED_CACHE = new Map();
const MAX_CACHE = 2048;

function lookupParts(data, parts) {
  let v = data;
  for (let i = 0; i < parts.length; i++) {
    if (v === null || v === undefined) return 0;
    v = v[parts[i]];
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function compileFormula(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return () => 0;
  if (NUM_LITERAL.test(trimmed)) {
    const n = Number(trimmed);
    const val = Number.isFinite(n) ? n : 0;
    return () => val;
  }
  const bare = BARE_PATH.exec(trimmed);
  if (bare) {
    const parts = bare[1].split(".");
    return data => lookupParts(data, parts);
  }
  const stripped = trimmed.replace(/@[A-Za-z0-9_.]+/g, "0").replace(ALLOWED_FN_RE, "");
  if (!SAFE.test(stripped)) return () => 0;
  const paths = [];
  const expr = trimmed.replace(/@([A-Za-z0-9_.]+)/g, (_, p) => {
    const idx = paths.length;
    paths.push(p.split("."));
    return `(+v[${idx}])`;
  });
  try {
    const fn = new Function(...ALLOWED_FN, "v", `return (${expr});`);
    return data => {
      try {
        const vals = new Array(paths.length);
        for (let i = 0; i < paths.length; i++) vals[i] = lookupParts(data, paths[i]);
        const res = fn(...ALLOWED_FN_VALUES, vals);
        return Number.isFinite(res) ? res : 0;
      } catch {
        return 0;
      }
    };
  } catch {
    return () => 0;
  }
}

/** Evaluate a formula string (or number) against roll data. Returns 0 on any error. */
export function evaluate(formula, data = {}) {
  if (typeof formula === "number") return formula;
  if (formula === null || formula === undefined || formula === "") return 0;
  const key = String(formula);
  let compiled = COMPILED_CACHE.get(key);
  if (!compiled) {
    compiled = compileFormula(key);
    if (COMPILED_CACHE.size >= MAX_CACHE) COMPILED_CACHE.clear();
    COMPILED_CACHE.set(key, compiled);
  }
  return compiled(data);
}

/** Replace [[formula]] placeholders in descriptive text with evaluated numbers. */
export function renderTemplate(text, data = {}) {
  return String(text ?? "").replace(/\[\[(.+?)\]\]/g, (_, f) => String(evaluate(f, data)));
}

/** VLOOKUP-style approximate lookup in a [[key, value], ...] table sorted by key. */
export function stepLookup(table, key) {
  let out = 0;
  for (const [k, v] of table) {
    if (k <= key) out = v;
    else break;
  }
  return out;
}

const HUMAN = [
  [/^@level$/, "career level"],
  [/^@actionDice\.max$/, "action dice"],
  [/^@classes\.\w+\.levels$/, "class level"],
  [/^@abilities\.(\w+)\.mod$/, (m, a) => `${a[0].toUpperCase()}${a.slice(1)} modifier`],
  [/^@abilities\.(\w+)\.value$/, (m, a) => `${a[0].toUpperCase()}${a.slice(1)} score`]
];

/** Describe [[formula]] placeholders in words (for sheets with no actor context). */
export function humanizeTemplate(text) {
  return String(text ?? "").replace(/\[\[(.+?)\]\]/g, (_, f) => {
    const words = f.trim().replace(/@[A-Za-z0-9_.]+/g, tok => {
      for (const [re, rep] of HUMAN) if (re.test(tok)) return tok.replace(re, rep);
      return tok.slice(1);
    });
    return `[${words.replace(/^\((.*)\)$/, "$1")}]`;
  });
}
