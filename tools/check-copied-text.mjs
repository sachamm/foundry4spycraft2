#!/usr/bin/env node
/**
 * Looks for runs of words in our data and UI strings that also appear, word for word, in a local text copy of the
 * rulebook. AGENTS.md forbids copying the book's wording; this is the check to run before committing new text.
 *
 * The rulebook is not in the repository and never will be, so the check needs a path to your own copy:
 *
 *   SPYCRAFT_RULEBOOK_TEXT=/path/to/rulebook.md npm run check:copy
 *   npm run check:copy -- /path/to/rulebook.md [--min 12] [--report 8]
 *
 * Labels are allowed (AGENTS.md), and lists of them (skill names, vehicle quality codes, table titles) often match
 * the book for many words. So a run only counts as prose when at least 30% of its words are function words such as
 * "the", "of" or "your"; label lists score far lower. Prose runs of at least --report words (default 8) are listed,
 * and the check fails when one reaches --min words (default 12). --all also lists the label runs.
 * Without a rulebook path the check prints a note and exits 0; a path that does not exist is an error, so a typo
 * cannot pass for a clean scan.
 *
 * A run is only reported when its words follow each other in the book as they do in our text: overlapping windows
 * found in different places of the book do not join into one run.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const FUNCTION_WORDS = new Set(
  "a an the of to you your is are and or in on with it this that by for as be if at its their they them from into each any one not no can may must when while than then who which per has have had was were do does".split(
    " "
  )
);
export const proseShare = run => run.filter(w => FUNCTION_WORDS.has(w)).length / run.length;

/** Lower-case words with typographic quotes and dashes folded, so “don’t” and "don't" compare equal. */
export const words = text =>
  text
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .toLowerCase()
    .match(/[a-z0-9']+/g) ?? [];

/** Every window of `size` words in the book, with the positions it starts at. */
export function bookIndex(bookText, size) {
  const bookWords = words(bookText),
    index = new Map();
  for (let i = 0; i + size <= bookWords.length; i++) {
    const key = bookWords.slice(i, i + size).join(" ");
    const at = index.get(key);
    if (at) at.push(i);
    else index.set(key, [i]);
  }
  return { index, size };
}

/**
 * Every run of words in `text` that the book holds word for word, longest first: { start, length, prose, run }.
 * Each place in the book is followed on its own, so a run grows only while the next window continues the same
 * passage, and an earlier match never hides a longer one that starts a few words later. A run that lies inside a
 * longer one is left out.
 */
export function matchingRuns(text, { index, size }) {
  const w = words(text),
    spans = [];
  // Book offset (book position minus text position) -> text position where that alignment began.
  let open = new Map();
  const windows = Math.max(0, w.length - size + 1);
  for (let i = 0; i <= windows; i++) {
    const at = i < windows ? (index.get(w.slice(i, i + size).join(" ")) ?? []) : [],
      next = new Map();
    for (const p of at) next.set(p - i, open.get(p - i) ?? i);
    for (const [offset, from] of open) if (!next.has(offset)) spans.push({ start: from, length: i - from + size - 1 });
    open = next;
  }
  spans.sort((a, b) => b.length - a.length || a.start - b.start);
  const runs = [];
  for (const span of spans) {
    if (runs.some(r => r.start <= span.start && span.start + span.length <= r.start + r.length)) continue;
    const run = w.slice(span.start, span.start + span.length);
    runs.push({ ...span, prose: proseShare(run) >= 0.3, run: run.join(" ") });
  }
  return runs;
}

function* strings(value, path = "") {
  if (typeof value === "string") yield [path, value];
  else if (Array.isArray(value)) for (const [i, v] of value.entries()) yield* strings(v, `${path}[${i}]`);
  else if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) yield* strings(v, `${path}/${k}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const i = args.indexOf(name);
    if (i < 0) return fallback;
    const [, value] = args.splice(i, 2);
    return Number.parseInt(value, 10);
  };
  const minRun = option("--min", 12);
  const reportRun = option("--report", 8);
  const showAll = args.includes("--all") && Boolean(args.splice(args.indexOf("--all"), 1));
  const bookPath = args[0] ?? process.env.SPYCRAFT_RULEBOOK_TEXT;
  if (!bookPath) {
    console.log("check-copied-text: no rulebook text given (SPYCRAFT_RULEBOOK_TEXT or a path argument); skipped.");
    process.exit(0);
  }
  if (!existsSync(bookPath)) {
    console.error(`check-copied-text: the rulebook text "${bookPath}" does not exist; nothing was scanned.`);
    process.exit(1);
  }
  const book = bookIndex(readFileSync(bookPath, "utf8"), reportRun);
  const files = [
    ...readdirSync(join(root, "src/data"))
      .filter(f => f.endsWith(".json"))
      .map(f => join(root, "src/data", f)),
    join(root, "lang/en.json")
  ].filter(existsSync);
  const hits = [];
  const scan = (file, path, text) => {
    // A long label run must not hide a shorter prose run in the same string: prose is reported first.
    const runs = matchingRuns(text, book),
      shown = runs.find(run => run.prose) ?? (showAll ? runs[0] : null);
    if (shown) hits.push({ file, path, ...shown });
  };
  for (const file of files) {
    const data = JSON.parse(readFileSync(file, "utf8"));
    for (const [path, text] of strings(data)) scan(relative(root, file), path, text);
  }
  // The text written in the JavaScript, collected from the source itself, so that lang/text-template.json being
  // behind (it is refreshed before a release, not in every change) never hides a new string from this check.
  const { collectStrings } = await import("./extract-strings.mjs");
  for (const [key, text] of collectStrings()) scan("module/ (loc text)", `/SPYCRAFT/Text/${key}`, text);
  hits.sort((a, b) => b.length - a.length);
  const failing = hits.filter(h => h.prose && h.length >= minRun);
  for (const h of hits) {
    const mark = failing.includes(h) ? "FAIL" : h.prose ? "note" : "label";
    console.log(`${mark} ${h.length} words  ${h.file} ${h.path}\n      ${h.run.slice(0, 200)}`);
  }
  console.log(
    `check-copied-text: ${hits.filter(h => h.prose).length} string(s) share a prose run of ${reportRun}+ words with the rulebook; ${failing.length} reach ${minRun}.`
  );
  process.exit(failing.length ? 1 : 0);
}
