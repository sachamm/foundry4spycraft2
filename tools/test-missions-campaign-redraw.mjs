/** The Campaign list's own redraw: which GC Console windows it draws, and that each is drawn once. */
import test from "node:test";
import assert from "node:assert/strict";
import { installFoundry } from "./lib/fake-foundry.mjs";

const world = installFoundry({ user: { isGM: true } });
const hooks = {};
globalThis.Hooks = { on: (name, fn) => (hooks[name] ??= []).push(fn), once() {}, callAll() {} };
const { registerCampaignView } = await import("../module/apps/gc/missions/console/campaign/campaign.mjs");
registerCampaignView();
test.after(() => world.restore());

test("the campaign list's redraw draws each open console showing it once", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const drawn = [];
  const consoleWindow = (name, popout = null) => ({
    name,
    popout,
    rendered: true,
    busy: false,
    showsList: true,
    element: null,
    // As Foundry's sidebar tab does, a console passes its redraw on to a popout that is open.
    render() {
      if (this.popout?.rendered) this.popout.render();
      drawn.push(name);
    }
  });
  const popout = consoleWindow("popout"),
    sidebar = consoleWindow("sidebar", popout);
  for (const app of [popout, sidebar])
    app.element = { querySelector: selector => (selector === ".gc-campaign-missions" && app.showsList ? {} : null) };
  globalThis.ui.gc = sidebar;
  const change = (wait = 150) => {
    drawn.length = 0;
    for (const fn of hooks.createActor) fn({});
    t.mock.timers.tick(wait);
    return drawn;
  };

  assert.deepEqual(change(), ["popout", "sidebar"], "both show the list");
  sidebar.showsList = false;
  assert.deepEqual(change(), ["popout"], "only the popout shows the list");
  sidebar.showsList = true;
  popout.showsList = false;
  assert.deepEqual(change(), ["popout", "sidebar"], "only the sidebar shows it; Foundry passes the redraw on");
  popout.rendered = false;
  assert.deepEqual(change(), ["sidebar"], "the popout is closed");
  sidebar.showsList = false;
  assert.deepEqual(change(), [], "no window shows the list");

  sidebar.showsList = sidebar.busy = true;
  assert.deepEqual(change(), [], "an action is running");
  sidebar.busy = false;
  t.mock.timers.tick(200);
  assert.deepEqual(drawn, ["sidebar"], "the redraw follows the action");
});
