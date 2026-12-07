import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import Handlebars from "handlebars";
import { systemCss } from "../lib/system-css.mjs";
import { countNoun } from "../../module/i18n.mjs";
const source = readFileSync(new URL("../../module/apps/token-movement.mjs", import.meta.url), "utf8");
const ruler = source.slice(source.indexOf("function color("), source.indexOf("export function installTokenMovement"));
const renderLabel = Handlebars.compile(
  readFileSync(new URL("../../templates/hud/movement-label.hbs", import.meta.url), "utf8")
);

for (const theme of ["light", "dark"])
  test(`movement ruler splits the cost boundary and labels actions in ${theme}`, async ({ page }) => {
    await page.setContent(`<body class="theme-${theme}"><style>${systemCss()}</style><div class="spycraft2" style="padding:24px;width:700px">
    <svg width="640" height="100"></svg><div id="label"></div></div>`);
    await page.addScriptTag({
      content: `
    const EPSILON = 1e-7;
    const positive = value => Number.isFinite(value) && value > 0;
    const moves = feet => Math.ceil(Math.max(0, feet - EPSILON));
    const FREE_MOVEMENT = "spycraftFree";
    const tokenMovementState = () => ({ feet: 20, speed: 30, receipts: {} });
    const loc = (parts, ...values) => parts.reduce((s, part, i) => s + part + (values[i] ?? ""), "");
    const countNoun = ${countNoun.toString()};
    ${ruler.replace("export function", "function")}
    class Base {
      _preparePath() {}
      _shouldRenderWaypoint() { return false; }
      _getSegmentStyle() { return { width: 4 }; }
      _getWaypointLabelContext() { return { position: { x: 620, y: 50 }, cssClass: "destination" }; }
    }
    class Ray { constructor(a, b) { this.A = a; this.B = b; } }
    const ruler = new (movementRulerClass(Base))();
    ruler.token = { document: {} };
    const start = { x: 20, y: 50, elevation: 0, center: { x: 20, y: 50 }, cost: 0, stage: "planned", action: "walk" };
    const end = { ...start, x: 620, center: { x: 620, y: 50 }, cost: 30, previous: start, ray: new Ray(start.center, { x: 620, y: 50 }) };
    start.next = end;
    const path = [start, end];
    ruler._preparePath(path);
    for (const point of path.slice(1)) {
      const style = ruler._getSegmentStyle(point);
      const segment = document.createElementNS("http://www.w3.org/2000/svg", "line");
      for (const [name, value] of Object.entries({ x1: point.previous.x, x2: point.x, y1: 50, y2: 50, stroke: "#" + style.color.toString(16).padStart(6, "0"), "stroke-width": style.width })) segment.setAttribute(name, value);
      document.querySelector("svg").append(segment);
    }
    window.labelContext = ruler._getWaypointLabelContext(path.at(-1), {});
    window.split = path[1].x;
  `
    });
    const context = await page.evaluate(() => window.labelContext);
    expect(context.position).toEqual({ x: 620, y: 50 });
    await page.locator("#label").evaluate((element, html) => (element.innerHTML = html), renderLabel(context));
    await expect(page.locator(".waypoint-label.destination.sc2-movement-label")).toBeVisible();
    expect(await page.evaluate(() => window.split)).toBe(220);
    const colors = await page.locator("svg line").evaluateAll(lines => lines.map(line => line.getAttribute("stroke")));
    expect(colors).toEqual(theme === "light" ? ["#2c6440", "#8a6410"] : ["#6fbf8a", "#d8b25a"]);
    await expect(page.getByText("50 / 30 ft. · 2 move actions")).toBeVisible();
    const labelColors = await page.locator(".sc2-movement-label").evaluate(node => {
      const style = getComputedStyle(node);
      return { background: style.backgroundColor, foreground: style.color };
    });
    expect(labelColors.foreground).not.toBe(labelColors.background);
  });
