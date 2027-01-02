/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The new GC Console's frame (workstream I, plan v17 sections 5.1, 5.2, 6.11, 8, 9): status strip, the four views as
 * a tablist, Find, and the tab panel a registered view draws into. It is `ui.gc` (sidebar tab and Alt+G window),
 * set in `../../console.mjs`.
 *
 * What a view gets and gives is in registry.mjs. For views, the application offers:
 * - `showView(view, { missionId })`  switch view (and open a mission in Prep);
 * - `showOpenRolls()`  open the Open rolls summary (the strip's count);
 * - `announce(text)`  say a line politely to screen readers (a reorder, a state choice);
 * - `focusAfter(selector)`  where the keyboard goes after the next redraw;
 * - `runAction(handler, event, target, { detached })`  what every registered action runs through; `detached` for a
 *   tool run by name with no control on screen (a hotbar macro).
 * Lists and state choices get their keys from keys.mjs.
 */
import { loc } from "../../../../i18n.mjs";
import { mountOrderPalettes } from "../../../condition-palette.mjs";
import { refuse } from "../../../../error-notices.mjs";
import { readSetting } from "../../../../settings.mjs";
import {
  adjustGCDice,
  gcDiceAttendanceProposal,
  gcDiceStatus,
  hasPendingGCDiceOffer,
  manageGCDice,
  setUpGCDice
} from "../../../../services/gc-dice.mjs";
import { characterName } from "../../../../rules/token-numbers.mjs";
import { advanceClock, nearestDue, clockParts, openGameClock, setClockDateDialog } from "../../../game-clock.mjs";
import { wireNpcDrop } from "../../add-npc.mjs";
import { wireHotbarTools } from "../../hotbar-drag.mjs";
import { spendGCDice } from "../../spend.mjs";
import { getMission } from "../../state.mjs";
import { clearPinnedTurnBar, placementMoved } from "../../console-view.mjs";
import { shellContext } from "./context.mjs";
import { roveTabStops, wireConsoleKeys } from "./keys.mjs";
import { NO_REDRAW, consoleAction, consoleFact, consolePanels, consoleView, ensureConsoleLoaded } from "./registry.mjs";
import { SHELL_VIEWS, findMatches, findResults, findStatus, missionFindEntries, viewTitles } from "./shell-view.mjs";
import { loadValueButtonPartial, VALUE_BUTTON_TEMPLATE } from "./value-button.mjs";
import { ensureTemplates } from "../../../../templates/registry.mjs";
import { fastUpdatePosition } from "../../../window-position.mjs";
import { openRowMenu } from "./campaign/row-menu.mjs";
import { flushWrites } from "./writes.mjs";

// The console's dialogs follow one rule; views open theirs through these.
export { confirmKeyLabel, consoleDialog, refocusConsoleDialog } from "./dialog.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { AbstractSidebarTab } = foundry.applications.sidebar;

const TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/shell.hbs";
const VIEW_SETTING = "gcConsoleView";
/** What Find looks through in the view on screen: its folding sections and any block a view marks. */
const FIND_BLOCKS = "details.gc-section, [data-find-block]";
const FOCUSABLE =
  'summary, a[href], :is(button, input, select, textarea, [tabindex]):not([disabled], [aria-disabled="true"])';
const FIND_CONTROLS = "button, a[href], input, select, textarea, [data-search-terms]";
const TOP_HOTBAR_ACTIONS = new Set(["requestCheck", "directedCheck", "addNpcToScene"]);
/**
 * Actions that open standalone non-modal dialogs, sheets, journals, or row menus and should not hold
 * `MissionsConsole.#busy` open while the user leaves them up on screen.
 */
const NON_BLOCKING_ACTIONS = new Set([
  "openGlossary",
  "combatReference",
  "openExceptionLog",
  "reviewPossessionRequests",
  "securityDevice",
  "events",
  "possessions",
  "npcKnowledge",
  "prepXPBreakdown",
  "requestCheck",
  "addNpcToScene",
  "placePreparedNpc",
  "placePreparedNpcCenter",
  "placePreparedNpcOptions",
  "openAgent",
  "openOrganizationNpc",
  "organizationCard",
  "storySceneNotes",
  "openMissionJournal",
  "openHandout",
  "afterActionNotes",
  "openCombatant",
  "actingConditions",
  "showOpenRoll",
  "missionMenu",
  "seasonMenu",
  "storySceneMenu"
]);

/** If a top-pane control is marked unavailable (`aria-disabled="true"`), explain why via notice and stop. */
function unavailableNotice(target) {
  if (target?.getAttribute?.("aria-disabled") !== "true") return false;
  const reason = target.dataset?.tooltip || target.getAttribute?.("aria-description");
  if (reason) globalThis.ui?.notifications?.info?.(reason);
  return true;
}

const renderTemplate = (path, data) =>
  (foundry.applications.handlebars?.renderTemplate ?? globalThis.renderTemplate)(path, data);

const kebab = key => key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
/** A selector that finds a control again after a redraw: its id, its own key, or its action and what it acts on. */
export function focusSelector(element) {
  if (!element?.tagName) return null;
  const tag = element.tagName.toLowerCase(),
    data = element.dataset ?? {};
  if (element.id) return `#${CSS.escape(element.id)}`;
  if (data.focusKey) return `[data-focus-key="${CSS.escape(data.focusKey)}"]`;
  if (data.guideTarget) return `[data-guide-target="${CSS.escape(data.guideTarget)}"]`;
  // An option of a state choice is known by its row and its value.
  const group = element.getAttribute?.("role") === "radio" ? element.closest?.('[role="radiogroup"][data-key]') : null;
  if (group && data.value !== undefined)
    return `[role="radiogroup"][data-key="${CSS.escape(group.dataset.key)}"] [role="radio"][data-value="${CSS.escape(data.value)}"]`;
  if (data.action)
    return (
      tag +
      Object.keys(data)
        .filter(key => !/^tooltip|^searchTerms$|^sc2/.test(key))
        .map(key => `[data-${kebab(key)}="${CSS.escape(data[key])}"]`)
        .join("")
    );
  return element.name ? `${tag}[name="${CSS.escape(element.name)}"]` : null;
}

/** Every word a control answers to: its label, its tooltip, its extra terms. */
const wordsOf = element =>
  [
    element.textContent,
    element.dataset?.tooltip,
    element.dataset?.searchTerms,
    element.getAttribute?.("aria-label"),
    // A field's visible name is its label's text.
    ...[...(element.labels ?? [])].map(label => label.textContent)
  ]
    .filter(Boolean)
    .join(" ");

export class MissionsConsole extends HandlebarsApplicationMixin(AbstractSidebarTab) {
  static tabName = "gc";

  static DEFAULT_OPTIONS = {
    classes: ["spycraft2", "gc-console", "gc-missions"],
    // One column of controls needs no more width than this, and a narrower window leaves the map in view.
    position: { width: 480, height: 800 },
    window: {
      get title() {
        return loc`GC Console`;
      },
      resizable: true
    },
    actions: {
      shellView(event, target) {
        return this.showView(target.dataset.view, {
          missionId: target.dataset.missionId || undefined,
          focus: event?.detail === 0 ? focusSelector(target) : null
        });
      },
      shellFind() {
        return this.toggleFind();
      },
      shellOpenRolls() {
        return this.showOpenRolls();
      },
      shellFindGo(event, target) {
        return this.#goToFound(target);
      },
      consoleWindow() {
        return game.spycraft2?.gc?.open?.({ window: true });
      },
      async shellDiceStep(event, target) {
        if (unavailableNotice(target)) return null;
        const delta = Math.trunc(Number(target.dataset.delta) || 0);
        if (!delta) return null;
        try {
          const pool = await adjustGCDice(delta, delta > 0 ? loc`GC added 1 die` : loc`GC removed 1 die`);
          await this.render();
          return pool;
        } catch (error) {
          return refuse(error.message);
        }
      },
      async shellDiceManage() {
        const m = getMission();
        const proposal = gcDiceAttendanceProposal({ mission: m });
        try {
          const result = await manageGCDice({
            playersPresent: proposal.suggestedPlayers,
            caliber: proposal.suggestedCaliber
          });
          await this.render();
          return result;
        } catch (error) {
          return refuse(error.message);
        }
      },
      async shellSetUpDice() {
        const m = getMission();
        const proposal = gcDiceAttendanceProposal({ mission: m });
        try {
          const result = await setUpGCDice({
            playersPresent: proposal.suggestedPlayers,
            caliber: proposal.suggestedCaliber,
            attendanceNote: proposal.discrepancy
          });
          await this.render();
          return result;
        } catch (error) {
          return refuse(error.message);
        }
      },
      async shellTableTools(event, target) {
        const items = [
          { id: "requestCheck", label: loc`Ask for a check` },
          { id: "directedCheck", label: loc`Directed check` },
          { id: "addNpcToScene", label: loc`Add NPC to map` },
          { id: "recordInfraction", label: loc`Record exposure infraction` },
          { id: "shellSpendDice", label: loc`Spend GC action dice` },
          { id: "shellAwardDie", label: loc`Award action die` },
          { id: "shellClockOpen", label: loc`Timers and game clock` }
        ];
        target?.setAttribute?.("aria-expanded", "true");
        let picked;
        try {
          picked = await openRowMenu(target, items, { label: loc`Table tools` });
        } finally {
          target?.setAttribute?.("aria-expanded", "false");
        }
        if (!picked) return null;
        if (picked === "shellSpendDice") return this.options.actions.shellSpendDice.call(this, event, target);
        if (picked === "shellAwardDie") return this.options.actions.shellAwardDie.call(this, event, target);
        if (picked === "shellClockOpen") return this.options.actions.shellClockOpen.call(this, event, target);
        const handler = consoleAction(picked);
        if (!handler) return null;
        // Pass the real DOM button and forward the picked tool's exclusivity policy (e.g. non-blocking `requestCheck`).
        return this.runAction(handler, event, target, {
          detached: true,
          exclusive: !NON_BLOCKING_ACTIONS.has(picked)
        });
      },
      async shellSpendDice(event, target) {
        if (unavailableNotice(target)) return null;
        const result = await spendGCDice();
        await this.render();
        return result;
      },
      async shellAwardDie(event, target) {
        if (unavailableNotice(target)) return null;
        const agents = [...(globalThis.game?.actors ?? [])]
          .filter(
            actor =>
              actor.type === "agent" && !actor.isToken && actor.system?.companionOf?.feat !== "Personal Lieutenant"
          )
          .map(actor => ({ id: actor.id, label: characterName(actor) }))
          .sort((a, b) => a.label.localeCompare(b.label));
        if (!agents.length) return null;
        target?.setAttribute?.("aria-expanded", "true");
        let actorId;
        try {
          actorId = await openRowMenu(target, agents, { label: loc`Award action die` });
        } finally {
          target?.setAttribute?.("aria-expanded", "false");
        }
        if (!actorId) return null;
        const actor = globalThis.game?.actors?.get?.(actorId);
        if (!actor?.awardActionDice) return refuse(loc`That agent is no longer available.`);
        try {
          const awarded = await actor.awardActionDice({ count: 1, reason: loc`GC award` });
          await this.render();
          if (awarded) {
            const text = loc`Awarded 1 action die to ${characterName(actor)} (+1 GC die).`;
            globalThis.ui?.notifications?.info?.(text);
            this.announce(text);
          }
          return awarded;
        } catch (error) {
          return refuse(error.message);
        }
      },
      async shellClockStep(event, target) {
        const result = await advanceClock(Number(target.dataset.seconds), target.dataset.at);
        await this.render();
        return result;
      },
      async shellClockDate() {
        const result = await setClockDateDialog();
        await this.render();
        return result;
      },
      shellClockOpen() {
        return openGameClock();
      }
    }
  };

  static PARTS = { main: { template: TEMPLATE, scrollable: [""] } };

  /** The mission open in Prep (a journal id), per window. */
  missionId = null;
  #find = { open: false, query: "", opener: null };
  /** One action at a time across the sidebar tab and its pop-out: both act on the same world. */
  static #busy = false;
  #kept = null;
  #askedTarget = null;
  #focusNext = null;
  #focusOnlyFrom = null;
  #pressed = null;
  #rows = {};
  #last = null;
  #shell = null;

  _canRender(options) {
    if (!game.user.isGM) return false;
    return super._canRender(options);
  }

  _updatePosition(position) {
    if (!this.isPopout) return super._updatePosition(position);
    return fastUpdatePosition(this, position, pos => super._updatePosition(pos), { minWidth: 360, minHeight: 320 });
  }

  async render(options, _options) {
    const opts = typeof options === "boolean" ? { force: options } : (options ?? {});
    // Avoid rendering an inactive sidebar tab on startup or background document updates; catch up when activated.
    if (!this.isPopout && !this.active && !opts.forceRenderHidden && globalThis.ui?.sidebar?.tabGroups?.primary) {
      this._sc2Stale = true;
      if (this.popout?.rendered) await this.popout.render(options, _options);
      return this;
    }
    this._sc2Stale = false;
    return super.render(options, _options);
  }

  _onActivate() {
    super._onActivate?.();
    if (this._sc2Stale || !this.rendered) {
      this._sc2Stale = false;
      this.render({ force: true });
    }
  }

  /** One registered block (a view or a panel) as HTML; a block that fails says so instead of taking the console down. */
  async #draw(definition, shell) {
    try {
      const data = (await definition.prepare(shell)) ?? {};
      // The shared figure-by-hand partial (plan v18 19.1) is there for every view's template. A failed load stops
      // only a view that uses it (its template then fails here); every other view draws, and the next draw retries.
      await ensureTemplates([definition.template, VALUE_BUTTON_TEMPLATE]);
      await loadValueButtonPartial().catch(error => console.warn("spycraft2 | value button partial", error));
      return { html: await renderTemplate(definition.template, { ...data, shell }), data, ok: true };
    } catch (error) {
      console.error(`spycraft2 | console block "${definition.id}" failed`, error);
      const note = document.createElement("p");
      note.className = "gc-note bad";
      note.textContent = loc`This part of the console could not be drawn: ${error.message}`;
      return { html: note.outerHTML, data: null, ok: false };
    }
  }

  /** A view's name: its own `title` when it registered one, else the plan's. */
  #viewTitle(id, titles) {
    const own = consoleView(id)?.title;
    return this.#guard({ id }, () => (typeof own === "function" ? own() : own), null) || titles[id];
  }

  /** A hook of a registered block (`when`, `onRender`) that throws is logged and does not take the frame down. */
  #guard(definition, run, fallback = undefined) {
    try {
      return run();
    } catch (error) {
      console.error(`spycraft2 | console block "${definition.id}" failed`, error);
      return fallback;
    }
  }

  async _prepareContext(options) {
    const shell = shellContext({ stored: readSetting(VIEW_SETTING, {}), missionId: this.missionId });
    if (!consoleView(shell.view) && globalThis.game?.user?.isGM) await ensureConsoleLoaded();
    shell.narrow = !this.isPopout;
    shell.app = this;
    this.#shell = shell;
    const titles = viewTitles(),
      title = id => this.#viewTitle(id, titles);
    const view = consoleView(shell.view),
      drawn = view ? await this.#draw(view, shell) : null,
      panels = [];
    for (const panel of consolePanels()) {
      if (!this.#guard(panel, () => panel.when(shell), false)) continue;
      panels.push({ panel, ...(await this.#draw(panel, shell)) });
    }
    this._drawn = { view, data: drawn?.data ?? null, ok: !!drawn?.ok, panels };
    const strip = shell.strip,
      dice = gcDiceStatus(),
      agents = [...(globalThis.game?.actors ?? [])]
        .filter(
          actor => actor.type === "agent" && !actor.isToken && actor.system?.companionOf?.feat !== "Personal Lieutenant"
        )
        .map(actor => ({ id: actor.id, name: characterName(actor) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      clock = clockParts();
    return {
      ...(await super._prepareContext(options)),
      uid: this.id,
      view: shell.view,
      narrow: shell.narrow,
      strip: {
        ...strip,
        missionId: shell.record?.missionId ?? "",
        missionLabel: strip.inPlay ? loc`${strip.mission}: open in Prep` : "",
        storySceneLabel: strip.storyScene ? loc`${strip.storyScene.title}${strip.storyScene.suffix}: go to Play` : ""
      },
      topWidgets: {
        compact: !!shell.fight?.started,
        dice: {
          current: !!dice.current,
          showSetupOffer: !dice.current && hasPendingGCDiceOffer(),
          value: dice.value ?? 0,
          canSub: !!dice.current && (dice.value ?? 0) > 0,
          canAdd: !!dice.current,
          canSpend: !!dice.current && (dice.value ?? 0) > 0,
          noSessionHint: loc`Begin a session before changing GC action dice`,
          noDiceHint: loc`No GC action dice left`
        },
        agents,
        clock,
        at: Math.floor(game.time?.worldTime ?? 0),
        due: nearestDue(),
        clockSteps: [
          { label: "R>", seconds: 6, tip: loc`Advance 1 round (6 seconds; Alt+R)`, keys: "Alt+R" },
          { label: "M>", seconds: 60, tip: loc`Advance 1 minute`, keys: "" },
          { label: "H>", seconds: 3600, tip: loc`Advance 1 hour`, keys: "" },
          { label: "D>", seconds: 86400, tip: loc`Advance 1 day`, keys: "" }
        ]
      },
      tabs: SHELL_VIEWS.map(id => ({ id, label: title(id), selected: id === shell.view })),
      viewTitle: title(shell.view),
      viewHtml: drawn?.html ?? "",
      viewEmpty: loc`Nothing here yet.`,
      panelsHtml: panels.map(entry => entry.html).join(""),
      search: { open: this.#find.open, query: this.#find.query },
      t: {
        heading: loc`GC Console`,
        views: loc`Console views`,
        dramatic: loc`DRAMATIC`,
        findButton: loc`Find`,
        findHint: loc`Searches the console's tools and the missions by name (Ctrl+F inside the console)`,
        findLabel: loc`Find in the console`,
        findClose: loc`Close`,
        findCloseHint: loc`Closes the search and shows the whole view again (Esc)`,
        findResults: loc`Found elsewhere`,
        window: loc`Open the console in its own window`,
        windowHint: loc`Opens the GC Console as a window, so the chat log stays in the sidebar`,
        topWidgetsLabel: loc`Table controls`,
        gcDiceLabel: loc`GC dice`,
        gcDiceGlossary: loc`GC action dice: The GC's own pool of action dice for NPCs.`,
        subDieHint: loc`Remove 1 GC action die`,
        addDieHint: loc`Add 1 GC action die`,
        manageDiceHint: loc`Manage or set up GC action dice`,
        spendDice: loc`Spend`,
        spendDiceHint: loc`Spend GC action dice (Alt+D)`,
        awardLabel: loc`Award die`,
        awardHint: loc`Choose an agent to award 1 action die immediately (also adds 1 GC die)`,
        clockGroupLabel: loc`Game clock and timers`,
        editDateHint: loc`Set the game date and time`,
        timers: loc`Timers`,
        timersHint: loc`Open the game clock and timers window`,
        quickActionsLabel: loc`Quick table actions`,
        ask: loc`Ask for a check`,
        askHint: loc`Ask selected players to make a skill, attribute or save check (Alt+K)`,
        directed: loc`Directed check`,
        directedHint: loc`Start a directed check where one character guides another`,
        addNpc: loc`Add NPC to map`,
        addNpcHint: loc`Places numbered copies of an NPC on the map, or drop an NPC actor here`,
        recordInfraction: loc`Record exposure infraction`,
        recordInfractionHint: loc`Adds exposure to the agents who were seen or caught; each row has an Undo`,
        setupDiceLabel: loc`Set up GC dice`,
        setupDiceHint: loc`Set up this session’s GC action dice without blocking the screen`,
        tableToolsLabel: loc`Table tools`,
        tableToolsHint: loc`Ask for a check, directed check, add NPC, exposure infraction, dice and timers`,
        roundStepTip: loc`Advance 1 round (6 seconds; Alt+R)`
      }
    };
  }

  /** What had the keyboard is kept across a redraw. */
  async _preRender(context, options) {
    await ensureTemplates([TEMPLATE, VALUE_BUTTON_TEMPLATE]);
    const root = this.element,
      active = root?.ownerDocument?.activeElement,
      kept = root?.contains?.(active) ? active : null,
      selector =
        focusSelector(kept) ?? (kept && kept === this.#askedTarget?.element ? this.#askedTarget.selector : null);
    this.#kept = kept ? { selector, element: kept } : null;
    this.#askedTarget = null;
    return super._preRender?.(context, options);
  }

  _onRender(context, options) {
    super._onRender(context, options);
    // Keep `game.spycraft2.gc.console` populated even when opened from the sidebar tab without `openGCConsole`.
    if (!this.isPopout && globalThis.game?.spycraft2?.gc && !game.spycraft2.gc.console)
      game.spycraft2.gc.console = this;
    const root = this.element;
    mountOrderPalettes(root);
    // A tooltip left up from before the redraw would sit over whatever is drawn in its place.
    globalThis.game?.tooltip?.deactivate?.();
    this.#wireKeys(root);
    this.#wireFind(root);
    const topWidgets = root.querySelector(".gc-top-widgets");
    if (topWidgets) {
      wireHotbarTools(topWidgets, TOP_HOTBAR_ACTIONS);
      wireNpcDrop(topWidgets);
    }
    const panel = root.querySelector(".gc-view");
    const drawn = this._drawn ?? {};
    // Remove any previously pinned turn bar before panels render so ended fights or non-Play views never keep a stale bar.
    clearPinnedTurnBar(root);
    // A block that could not be drawn has no markup of its own to wire.
    for (const entry of drawn.panels ?? [])
      if (entry.ok)
        this.#guard(entry.panel, () => entry.panel.onRender?.(root.querySelector(".gc-panels"), entry.data, this));
    if (drawn.ok) this.#guard(drawn.view, () => drawn.view.onRender?.(panel, drawn.data, this));
    wireConsoleKeys(root, this, this.#rows);
    this.#applyFind(root);
    this.#restoreFocus(root);
    this.#sayLiveLine();
  }

  /** The fight's turn and the player requests waiting are said once each time they change (fact `liveLine`). */
  #sayLiveLine() {
    // With the console both in the sidebar and in its own window, only the window speaks.
    if (!this.isPopout && this.popout?.rendered) return;
    const line = this.#guard({ id: "liveLine" }, () => consoleFact("liveLine", ""), "") ?? "";
    if (line === this._liveLine) return;
    this._liveLine = line;
    if (line) this.announce(line);
  }

  /**
   * Where the keyboard goes after the next redraw. With `onlyFrom` (a selector), only if the keyboard is then still
   * inside that element: a choice written after a pause must not pull the focus back from where the GC went.
   */
  focusAfter(selector, { onlyFrom = null } = {}) {
    this.#focusNext = selector;
    this.#focusOnlyFrom = onlyFrom;
  }

  /** The tablist is one Tab stop: arrows, Home and End move and select. Ctrl+F opens Find from anywhere inside. */
  #wireKeys(root) {
    if (root.dataset.sc2ShellKeys) return;
    root.dataset.sc2ShellKeys = "true";
    root.addEventListener("keydown", event => {
      // Keys that belong to an input method (Esc dismissing its candidates) are not the console's.
      if (event.isComposing) return;
      if (event.key.toLowerCase() === "f" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        this.toggleFind(true);
        return;
      }
      // Esc ends an open search from anywhere in the console: Enter may have moved the focus on to a tool found.
      if (event.key === "Escape" && this.#find.open) {
        event.preventDefault();
        event.stopPropagation();
        this.toggleFind(false);
        return;
      }
      // The frame's own tabs only: a view may draw a tablist of its own.
      const tab = event.target?.closest?.('.gc-tabs [role="tab"]');
      if (!tab || event.altKey || event.ctrlKey || event.metaKey) return;
      const at = SHELL_VIEWS.indexOf(tab.dataset.view),
        last = SHELL_VIEWS.length - 1,
        to = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at ? at - 1 : last, Home: 0, End: last }[event.key];
      if (to === undefined || at < 0) return;
      event.preventDefault();
      const next = SHELL_VIEWS[to];
      this.showView(next, { focus: `[role="tab"][data-view="${next}"]` });
    });
  }

  /**
   * Switch view. The choice is kept for the state it was made in (5.2). A waiting write is saved first (9).
   * @param {string} view
   * @param {{missionId?: string, focus?: string|null}} [options]  `focus`: a selector to focus after the redraw
   */
  async showView(view, { missionId, focus = null } = {}) {
    if (!SHELL_VIEWS.includes(view)) return null;
    try {
      await flushWrites();
    } catch (error) {
      return refuse(error.message);
    }
    if (missionId !== undefined) this.missionId = missionId || null;
    // Read now, not from the last draw: an action may have moved the state on before asking for a view.
    const shell = shellContext({ missionId: this.missionId });
    await game.settings.set("spycraft2", VIEW_SETTING, { view, state: shell.state, key: shell.key });
    this.focusAfter(focus);
    await this.render();
    return this;
  }

  /**
   * The strip's Open rolls count: opens the Open rolls summary in one click. In a fight it is in the fight's block,
   * above every view; between fights it is in Play, which is shown first. Its open state is kept like Play's other
   * sections, so the redraws that follow leave it open.
   */
  async showOpenRolls() {
    const selector = '.gc-open-rolls details[data-section="openRolls"]';
    if (!this.element?.querySelector(selector)) await this.showView("play");
    const details = this.element?.querySelector(selector);
    if (!details) return null;
    // During a fight the list sits inside Combat: every fold around it opens too, or its summary cannot take focus.
    for (let fold = details; fold; fold = fold.parentElement?.closest("details")) fold.open = true;
    details.querySelector("summary")?.focus();
    details.scrollIntoView?.({ block: "nearest" });
    return this;
  }

  /** An action is running, in this window or the other: a state choice waits for it (keys.mjs). */
  get busy() {
    return MissionsConsole.#busy;
  }

  /** A registered action runs once at a time (unless non-blocking); a refusal becomes a notice; the console redraws when it settles. */
  async runAction(handler, event, target, { detached = false, exclusive } = {}) {
    // A control that is switched off does nothing, however it was reached (a click, Enter, a shortcut).
    if (target?.disabled || target?.getAttribute?.("aria-disabled") === "true") return false;
    if (MissionsConsole.#busy) return false;
    const lock = exclusive ?? !NON_BLOCKING_ACTIONS.has(target?.dataset?.action ?? "");
    let result = false,
      raw = undefined;
    if (lock) MissionsConsole.#busy = true;
    // A keyboard press that opens a dialog leaves the focus on the page; the pressed control gets it back. Kept
    // here until the action's own redraw: a redraw in between (a save, the world moving on) would use it up.
    const selector = focusSelector(target),
      pressed = event?.detail === 0 ? selector : null;
    if (lock) target?.setAttribute?.("aria-busy", "true");
    try {
      await flushWrites();
      // A waiting save redraws the console: the action is handed the control as it is drawn now.
      // Re-check `#busy` for non-blocking actions in case an exclusive action started during `flushWrites()`.
      let stands = lock || !MissionsConsole.#busy;
      // A tool run by name (a hotbar macro: `detached`) has no drawn control to stand for, so it always runs.
      if (stands && !detached && target && !target.isConnected && selector) {
        const drawn = this.#guard({ id: "action" }, () => this.element?.querySelector(selector), null);
        // The redraw took the control away, or switched it off: what was pressed no longer stands.
        stands = !!drawn && !drawn.disabled && drawn.getAttribute("aria-disabled") !== "true";
        if (stands) {
          target = drawn;
          if (lock) target.setAttribute("aria-busy", "true");
        }
      }
      if (stands) {
        raw = await handler.call(this, event, target, this);
        result = raw === NO_REDRAW ? false : (raw ?? true);
      }
    } catch (error) {
      refuse(error.message);
    }
    // Busy until the redraw is done: a second press must not act on the rows of the old drawing.
    // A dismissed non-blocking menu (`NO_REDRAW`) changed nothing; skipping its redraw avoids tearing down
    // the button the user just clicked to dismiss it (and avoids leaving a stale `#pressed` selector behind).
    // If an exclusive operation is currently in flight, skip the non-blocking redraw; the exclusive one will redraw.
    const redraw = lock || (raw !== NO_REDRAW && !MissionsConsole.#busy);
    if (redraw) this.#pressed = pressed;
    try {
      if (redraw) await this.render();
    } catch (error) {
      console.error("spycraft2 | the console could not be redrawn", error);
    } finally {
      if (lock) {
        MissionsConsole.#busy = false;
        target?.removeAttribute?.("aria-busy");
      }
    }
    return result;
  }

  /** Buttons of the views and panels: their handlers are looked up when pressed, so a view may register late. */
  _onClickAction(event, target) {
    // A right click never presses a console button.
    if (event?.type === "contextmenu" || (event?.button ?? 0) !== 0) return super._onClickAction?.(event, target);
    const handler = consoleAction(target.dataset.action);
    return handler ? this.runAction(handler, event, target) : super._onClickAction?.(event, target);
  }

  /** Say a line once, politely, from a region the redraw leaves in place. */
  announce(text) {
    const root = this.element;
    if (!root) return;
    let live = root.querySelector(":scope > .gc-live");
    if (!live) {
      live = root.ownerDocument.createElement("p");
      live.className = "gc-live sc2-visually-hidden";
      live.setAttribute("role", "status");
      root.append(live);
    }
    // The same line twice in a row is said twice: the region is emptied first, and filled a frame later so a
    // screen reader sees the change (and a region just made has had time to be noticed).
    live.textContent = "";
    const view = root.ownerDocument.defaultView;
    view?.cancelAnimationFrame?.(this._sayLater);
    this._sayLater = view?.requestAnimationFrame
      ? view.requestAnimationFrame(() => (live.textContent = text))
      : void (live.textContent = text);
  }

  /* ---------------------------------------- Find ---------------------------------------- */

  /** Open Find (Ctrl+F, or its button) or close it; closing clears the search and gives the focus back. */
  toggleFind(open = !this.#find.open) {
    const root = this.element,
      box = root?.querySelector(".gc-find");
    if (!box) return;
    const active = root.ownerDocument.activeElement;
    if (open && !this.#find.open) this.#find.opener = root.contains(active) ? focusSelector(active) : null;
    this.#find.open = open;
    if (!open) this.#find.query = "";
    box.hidden = !open;
    for (const toggle of root.querySelectorAll('.gc-find-toggle[data-action="shellFind"]'))
      toggle.setAttribute("aria-expanded", String(open));
    const input = box.querySelector("input");
    if (!open) input.value = "";
    this.#applyFind(root);
    if (open) {
      // Scrolled into view: Ctrl+F deep in a long view must show the field it opens.
      input.focus();
      input.select?.();
      return;
    }
    // What opened Find gets the keyboard back, unless a redraw since left it gone, switched off or folded away.
    const opener = this.#find.opener && root.querySelector(this.#find.opener),
      away = !opener || opener.disabled || opener.closest("[hidden], details:not([open]) > :not(summary)"),
      back = away ? root.querySelector(".gc-find-toggle") : opener;
    this.#find.opener = null;
    back?.focus?.({ preventScroll: true });
  }

  #wireFind(root) {
    const box = root.querySelector(".gc-find"),
      input = box?.querySelector("input");
    if (!input || box.dataset.sc2Find) return;
    box.dataset.sc2Find = "true";
    input.addEventListener("input", () => {
      this.#find.query = input.value;
      this.#applyFind(root);
    });
    box.addEventListener("keydown", event => {
      // Enter moves to the first thing found, so a second Enter presses it; nothing is pressed from the field.
      if (event.key !== "Enter" || event.isComposing || event.target !== input) return;
      event.preventDefault();
      // A hit that cannot take the focus, or a section found by its heading alone, gives its first control.
      const shown = element => !element.closest("[hidden], [data-find-hidden]"),
        reach = element =>
          element.matches(FOCUSABLE) ? element : [...element.querySelectorAll(FOCUSABLE)].find(shown),
        hits = [
          ...root.querySelectorAll(
            ".gc-top-widgets .sc2-search-hit, .gc-view .sc2-search-hit, .gc-panels .sc2-search-hit"
          )
        ].filter(shown),
        blocks = this.#find.query.trim()
          ? [...root.querySelectorAll(":is(.gc-view, .gc-panels) :is(" + FIND_BLOCKS + ")")].filter(shown)
          : [];
      const first = [...hits, ...blocks].map(reach).find(Boolean) ?? box.querySelector(".gc-find-results button");
      first?.focus?.();
    });
  }

  /** Entries Find lists besides what is on screen: the missions, and what the other views answer to. */
  #findEntries() {
    const shell = this.#shell ?? {},
      named = viewTitles(),
      titles = Object.fromEntries(SHELL_VIEWS.map(id => [id, this.#viewTitle(id, named)])),
      entries = missionFindEntries(shell.missions ?? []);
    for (const id of SHELL_VIEWS) {
      if (id === shell.view) continue;
      let own = [];
      try {
        own = consoleView(id)?.find?.() ?? [];
      } catch (error) {
        console.error(`spycraft2 | console view "${id}" find failed`, error);
      }
      for (const entry of own) entries.push({ ...entry, view: id, label: loc`${entry.label} (in ${titles[id]})` });
    }
    return entries;
  }

  /** Narrow the view on screen to what matches, and list what matches elsewhere. Nothing typed shows everything. */
  #applyFind(root) {
    const box = root.querySelector(".gc-find");
    if (!box) return;
    const query = this.#find.open ? this.#find.query.trim() : "";
    const found = [];
    for (const hit of root.querySelectorAll(".sc2-search-hit")) hit.classList.remove("sc2-search-hit");
    // Inner blocks first: a block that holds others is found by one of them, or by its own heading alone (its
    // whole text would match words spread over blocks that are each hidden, and show an empty section).
    for (const block of [...root.querySelectorAll(FIND_BLOCKS)].reverse()) {
      const hits = query ? [...block.querySelectorAll(FIND_CONTROLS)].filter(c => findMatches(wordsOf(c), query)) : [];
      const inner = [...block.querySelectorAll(FIND_BLOCKS)],
        heading = block.querySelector(":scope > summary"),
        byName = inner.length > 0 && !!heading && findMatches(wordsOf(heading), query),
        text = inner.length ? byName : findMatches(wordsOf(block), query);
      const matches = !query || hits.length > 0 || inner.some(each => found.includes(each)) || text;
      // Found by its heading only: everything in it is shown.
      if (query && byName && !inner.some(each => found.includes(each)))
        for (const each of inner) each.removeAttribute("data-find-hidden");
      block.toggleAttribute("data-find-hidden", !matches);
      for (const hit of hits) hit.classList.add("sc2-search-hit");
      if (query && matches) found.push(block);
      if (block.tagName !== "DETAILS") continue;
      // A section the search opened closes again when the search ends; the GC's own choice is left alone.
      if (query && matches) {
        if (!block.open) {
          block.dataset.findOpened = "true";
          block.open = true;
        }
      } else if (block.dataset.findOpened) {
        delete block.dataset.findOpened;
        block.open = false;
      }
    }
    // A block that holds a matching block is not counted beside it.
    let shown = found.filter(block => !found.some(other => other !== block && block.contains(other))).length;
    // A control that stands alone (outside any section, including the persistent top pane) is found too.
    if (query)
      for (const control of root.querySelectorAll(`:is(.gc-top-widgets, .gc-view, .gc-panels) :is(${FIND_CONTROLS})`)) {
        if (control.closest(FIND_BLOCKS) || !findMatches(wordsOf(control), query)) continue;
        control.classList.add("sc2-search-hit");
        shown++;
      }
    // After the rows are shown or hidden, so a list's one Tab stop is always on a row in view.
    roveTabStops(root, this.#rows);
    const results = findResults(query, this.#findEntries()),
      list = box.querySelector(".gc-find-results");
    list.replaceChildren(
      ...results.map(entry => {
        const item = root.ownerDocument.createElement("li"),
          button = root.ownerDocument.createElement("button");
        button.type = "button";
        button.dataset.action = "shellFindGo";
        button.dataset.view = entry.view;
        if (entry.missionId) button.dataset.missionId = entry.missionId;
        if (entry.action) button.dataset.findAction = entry.action;
        button.textContent = entry.label;
        item.append(button);
        return item;
      })
    );
    list.hidden = !results.length;
    box.querySelector(".gc-find-status").textContent = findStatus(query, shown, results.length);
  }

  /** A result chosen: the search ends, its view opens, and the tool it named takes the focus (Enter then presses it). */
  async #goToFound(target) {
    const { view, missionId, findAction } = target.dataset;
    // The search closes only once the view can change: a save that fails leaves it open as it is shown.
    try {
      await flushWrites();
    } catch (error) {
      return refuse(error.message);
    }
    this.#find = { open: false, query: "", opener: null };
    await this.showView(view, {
      missionId,
      focus: findAction ? `[data-action="${CSS.escape(findAction)}"]` : `#${CSS.escape(this.id)}-panel`
    });
  }

  /* ---------------------------------------- Focus and place ---------------------------------------- */

  /**
   * After a redraw: the control asked for, else the one that had the keyboard, else (when the state moved on: a
   * mission started, ended or filed, a fight ended) the filled button, else the first row of a list, else the view.
   */
  #restoreFocus(root) {
    const panel = root.querySelector(".gc-view"),
      doc = root.ownerDocument,
      shell = this.#shell ?? {},
      now = { state: shell.setting, fight: !!shell.fight },
      before = this.#last;
    // Something that can take the focus: not switched off, not hidden. A closed section is opened further down.
    const find = (selector, within = root) => {
      try {
        const all = selector ? [...within.querySelectorAll(selector)] : [];
        return (
          all.find(
            el =>
              !el.disabled && el.getAttribute("aria-disabled") !== "true" && !el.closest("[hidden], [data-find-hidden]")
          ) ?? null
        );
      } catch {
        return null;
      }
    };
    const landing = () =>
      find(".gc-primary:not([disabled]):not([aria-disabled='true'])") ??
      find('[role="grid"] [tabindex="0"]', panel) ??
      panel;
    const kept = this.#kept,
      from = this.#focusOnlyFrom,
      asked = from && !kept?.element?.closest?.(from) ? null : this.#focusNext,
      pressed = this.#pressed;
    this.#focusNext = null;
    this.#focusOnlyFrom = null;
    this.#pressed = null;
    this.#kept = null;
    // With the console both in the sidebar and in its own window, only the window moves the focus by itself.
    const leads = this.isPopout || !this.popout?.rendered;
    const moved = before && leads && (before.state !== now.state || (before.fight && !now.fight));
    const idle = !doc.activeElement || doc.activeElement === doc.body || root.contains(doc.activeElement);
    // A redraw while an action's dialog still has the keyboard leaves the move for the action's own redraw.
    if (!(moved && !idle && MissionsConsole.#busy)) this.#last = now;
    let target = null,
      usedSelector = null;
    if (asked) {
      target = find(asked);
      if (target) usedSelector = asked;
      else if (kept || idle) target = landing();
    }
    // A field the GC is typing in (Find, a quick-add) keeps the keyboard through a change it did not ask for.
    else if (moved && idle && !(kept?.element?.matches?.("input, textarea, select") && find(kept.selector)))
      target = landing();
    else if (kept) {
      target = find(kept.selector);
      if (target) usedSelector = kept.selector;
      else target = landing();
    }
    // A keyboard press that opened a dialog left the focus on the page: the pressed control gets it back.
    else if (pressed && idle) target = find(pressed) ?? landing();
    // A control inside a folded section cannot take the focus: its section opens first.
    // Its own fold's summary can, closed as it is: the folds are looked for from outside that one.
    const inside = target?.matches?.("summary") ? target.parentElement?.parentElement : target;
    for (
      let fold = inside?.closest?.("details:not([open])");
      fold;
      fold = fold.parentElement?.closest("details:not([open])")
    )
      fold.open = true;
    target?.focus?.({ preventScroll: target === panel });
    this.#askedTarget =
      target && usedSelector && !focusSelector(target) ? { element: target, selector: usedSelector } : null;
  }

  async close(options) {
    // Escape closes what is on top (a token HUD, a dialog) and then every window: the console in its own window is
    // the GC's standing tool and stays; its X closes it.
    if (options?.closeKey && this.isPopout) return this;
    await flushWrites().catch(error => refuse(error.message));
    clearTimeout(this._positionTimer);
    this.#rememberPlacement();
    return super.close(options);
  }

  /** Enforce a readable minimum window size on the pop-out console (without breaking minimization). */
  setPosition(position = {}) {
    if (this.isPopout && position) {
      const next = { ...position };
      if (Number.isFinite(next.width)) next.width = Math.max(380, next.width);
      if (!this.minimized && Number.isFinite(next.height)) next.height = Math.max(440, next.height);
      return super.setPosition(next);
    }
    return super.setPosition(position);
  }

  /** The window's place is kept as it moves, so a reload or a crash does not lose it. */
  _onPosition(position) {
    super._onPosition?.(position);
    if (!this.isPopout || !game.user?.isGM) return;
    clearTimeout(this._positionTimer);
    this._positionTimer = setTimeout(() => this.#rememberPlacement(), 400);
  }

  /** Only a window moved or sized since it opened is remembered; `_sc2OpenedAt` is set by `openGCConsole`. */
  #rememberPlacement() {
    const opened = this._sc2OpenedAt,
      now = this.position;
    if (!this.isPopout || !opened || !now || !Number.isFinite(now.left) || !Number.isFinite(now.top)) return;
    if (!this._sc2Placed && !placementMoved(opened, now)) return;
    this._sc2Placed = true;
    const { left, top, width, height } = now;
    Promise.resolve(
      game.settings.set("spycraft2", "gcConsolePosition", { left, top, width, height, placed: true })
    ).catch(() => null);
  }
}
if (MissionsConsole.name !== "MissionsConsole")
  Object.defineProperty(MissionsConsole, "name", { value: "MissionsConsole", configurable: true });
