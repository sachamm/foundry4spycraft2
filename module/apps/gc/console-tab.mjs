/**
 * Lightweight startup registration for the GM-only GC Console sidebar tab.
 * Defers loading the full GC Console, Missions shell, conflicts, and GM tables until a GM enters `ready` or opens the
 * console, keeping player startup completely free of GM UI code.
 */
import { loc } from "../../i18n.mjs";

const { AbstractSidebarTab } = foundry.applications.sidebar;

/** Redraw the GC Console sidebar, popout, or standalone console instance when rendered and visible. */
export function renderGCConsole() {
  const primary = globalThis.ui?.gc ?? null,
    popout = primary?.popout ?? null,
    saved = globalThis.game?.spycraft2?.gc?.console ?? null;
  // `AbstractSidebarTab#render` already redraws `this.popout` when rendered, so avoid redrawing it twice.
  // Skip rendering a hidden sidebar tab; mark it stale so activating the tab renders the fresh state immediately.
  if (primary?.rendered) {
    if (primary.active !== false) primary.render(false);
    else {
      primary._sc2Stale = true;
      if (popout?.rendered) popout.render(false);
    }
  } else if (popout?.rendered) popout.render(false);
  if (saved && saved !== primary && saved !== popout && saved.rendered !== false) {
    if (saved.active !== false || saved.isPopout) saved.render?.(false);
    else saved._sc2Stale = true;
  }
}

/** Register the sidebar tab and a lazy GC Console shell in `init`. */
export function registerLazyGCConsoleTab(loadGM) {
  let upgradePromise = null;
  const upgrade = () => {
    if (!upgradePromise) {
      upgradePromise = (async () => {
        const gm = await loadGM();
        gm.initMissionConsoleModules();
        gm.registerGCConsoleTab();
        const RealConsole = CONFIG.ui.gc;
        const instance = new RealConsole();
        if (globalThis.ui) globalThis.ui.gc = instance;
        if (globalThis.game?.spycraft2?.gc) globalThis.game.spycraft2.gc.console = instance;
        return instance;
      })().catch(error => {
        upgradePromise = null;
        throw error;
      });
    }
    return upgradePromise;
  };

  class LazyGCConsole extends AbstractSidebarTab {
    static tabName = "gc";
    static DEFAULT_OPTIONS = { id: "gc", classes: ["spycraft2", "gc-console", "gc-missions"] };
    async _renderHTML() {
      return document.createElement("div");
    }
    _replaceHTML(result, content) {
      content.replaceChildren(result);
    }
    async render(options, _options) {
      if (!globalThis.game?.user?.isGM) return this;
      // Keep world startup free of GC Console templates & context work while another sidebar tab (e.g. Chat) is active.
      if (!this.active && !this.isPopout && !options?.forceUpgrade) {
        this._sc2Stale = true;
        return super.render(options, _options);
      }
      const real = await upgrade();
      return real.render(options, _options);
    }
    _onActivate() {
      super._onActivate?.();
      if (!globalThis.game?.user?.isGM) return;
      upgrade()
        .then(real => real.render({ force: true }))
        .catch(error => console.error("Field Agent's Handbook | GC Console failed to open", error));
    }
    async renderPopout() {
      if (!globalThis.game?.user?.isGM) return null;
      const real = await upgrade();
      return real.renderPopout();
    }
    async showView(...args) {
      if (!globalThis.game?.user?.isGM) return null;
      const real = await upgrade();
      return real.showView(...args);
    }
    async runAction(...args) {
      if (!globalThis.game?.user?.isGM) return null;
      const real = await upgrade();
      return real.runAction(...args);
    }
  }

  CONFIG.ui.gc = LazyGCConsole;
  const Sidebar = CONFIG.ui.sidebar;
  const tabs = Object.entries(Sidebar.TABS).filter(([name]) => name !== "gc");
  const after = tabs.findIndex(([name]) => name === "combat");
  tabs.splice(after < 0 ? tabs.length : after + 1, 0, [
    "gc",
    { tooltip: loc`GC Console`, icon: "fa-solid fa-user-secret", gmOnly: true }
  ]);
  Sidebar.TABS = Object.fromEntries(tabs);
  return { upgrade };
}
