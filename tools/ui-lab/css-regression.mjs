/**
 * Before-and-after screenshots for CSS clean-ups, without Foundry. Every template under templates/actor, item and apps
 * is drawn with the hbs harness's two stub contexts (every branch, and every else-branch) inside a sheet-like frame,
 * with the system's real CSS, in light and dark. Run once to save a baseline, change the CSS, run again to compare:
 *
 *   CHROMIUM_PATH=/opt/pw-browsers/chromium node tools/ui-lab/css-regression.mjs save <dir>
 *   CHROMIUM_PATH=/opt/pw-browsers/chromium node tools/ui-lab/css-regression.mjs compare <dir>
 *
 * `compare` lists each template whose image changed and writes the new image beside the old one.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { createEnvironment, everything, templatePaths, SYSTEM_PATH } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";

const [mode = "save", dir = "/tmp/css-regression"] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const frame = rel => {
  if (rel.startsWith("actor/agent")) return "application spycraft2 sheet actor agent";
  if (rel.startsWith("actor/npc")) return "application spycraft2 sheet actor npc";
  if (rel.startsWith("actor/vehicle")) return "application spycraft2 sheet actor vehicle";
  if (rel.startsWith("actor/")) return "application spycraft2 sheet actor";
  if (rel.startsWith("item/")) return "application spycraft2 sheet item";
  return "application spycraft2";
};
const env = createEnvironment(),
  contexts = { all: everything(), none: {} },
  css = systemCss();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 900, height: 800 }, deviceScaleFactor: 1 });
// Foundry draws the sheet tabs from its own template (templates/generic/tab-navigation.hbs); this stands in for it.
const tabs = `<nav class="sheet-tabs tabs" aria-roledescription="Form Tab Navigation">${["Play", "Skills", "Gear", "Abilities", "Dossier"].map((name, i) => `<a class="item${i ? "" : " active"}" data-action="tab" data-group="primary" data-tab="${name.toLowerCase()}">${name}</a>`).join("")}</nav>`;
const fixtures = ["actor/agent-tabs.fixture", "actor/npc-tabs.fixture", "item/item-tabs.fixture"].map(rel => [
  rel,
  { fixture: tabs }
]);
const changed = [];
let count = 0;
for (const [rel, renders] of [
  ...templatePaths().map(path => [path.slice(`${SYSTEM_PATH}templates/`.length), { path }]),
  ...fixtures
]) {
  if (!/^(actor|item|apps)\//.test(rel)) continue;
  for (const [contextName, context] of Object.entries(contexts)) {
    let html;
    try {
      html = renders.fixture ?? env.render(renders.path, context);
    } catch {
      continue;
    }
    for (const theme of ["light", "dark"]) {
      await page.setContent(
        `<style>${css}</style><body class="theme-${theme}"><div class="${frame(rel)} themed theme-${theme}" style="width:880px"><section class="window-content">${html}</section></div></body>`
      );
      const shot = await page.screenshot({ fullPage: true, animations: "disabled" });
      const name = `${rel.replace(/[/.]/g, "_")}-${contextName}-${theme}.png`;
      count++;
      if (mode === "save") writeFileSync(join(dir, name), shot);
      else if (!existsSync(join(dir, name)) || !readFileSync(join(dir, name)).equals(shot)) {
        changed.push(name);
        writeFileSync(join(dir, name.replace(/\.png$/, ".after.png")), shot);
      }
    }
  }
}
await browser.close();
console.log(mode === "save" ? `saved ${count} images` : `${changed.length} of ${count} images changed`);
for (const name of changed) console.log(`  ${name}`);
