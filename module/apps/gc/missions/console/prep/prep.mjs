/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Prep view of the new GC Console (docs/design/gc-console.md, 6.3): one mission's header, facts, Readiness and
 * story-scene list, registered with the console shell. What it shows is worked out in prep-view.mjs from the world
 * read in world.mjs; every change goes through the named operations of plan.mjs on the lead GC (11.2).
 *
 * Actions this view registers: openStoryScene, storySceneMenu, sceneKind, sceneMoveTop, sceneRemove,
 * undoSceneRemove, reorderStoryScene, addStoryScene, addIntelPhase, focusStoryScenes, prepSection, readinessFix,
 * prepXPBreakdown, linkUnlistedMap. Actions it presses but other views own are drawn from data, never written in the
 * template: missionMenu, editDetails, newMission, restoreMission (Campaign), startMission (Start), undoFile
 * (Wrap-up), showGuide (the first mission guide).
 *
 * For other workstreams:
 * - `prepHooks.editor` is the story scene editor's opener, `({ app, missionId, sceneId, at }) => Promise`; the
 *   `openStoryScene` action calls it (`data-key` the story scene, optional `data-mission-id`, `data-at`).
 * - The template has `<div data-guide-slot hidden>` under the header and facts, and the quick-add field carries
 *   `data-guide-target="quickAdd"`.
 * - `registerConsoleFact("readinessCount", () => journalId => number)` is registered here for the guide.
 * - Facts read through the shell's registry: `guide` (`holdsReadiness`), `unlistedMaps` (`journalId => [{ id,
 *   name }]`), `prepSettleBanner` (`journalId => { text, buttons } | null`), `canUndoFile`.
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { registerMissionOp } from "../../ops.mjs";
import { consoleDialog } from "../dialog.mjs";
import { NO_REDRAW, consoleFact, registerConsoleFact, registerConsoleView } from "../registry.mjs";
import { openStoryScene, refreshStorySceneEditors } from "./editor.mjs";
import { openRowMenu } from "../campaign/row-menu.mjs";
import { PLAN_OPS, plannedIds } from "./plan.mjs";
import { prepMissionId, prepModel, storySceneRows } from "./prep-view.mjs";
import { ROW_OPS, quickRowArgs } from "./rows.mjs";
import { runPlanOp } from "./run.mjs";
import { wireValueButtons } from "../value-button.mjs";
import { missionCatalog } from "../../../../../rules/gc/mission-catalog.mjs";
import { missionState } from "../../record.mjs";
import { consoleAction } from "../registry.mjs";
import { prepSections, sectionLabels } from "./sections-view.mjs";
import { SECTIONS, removedRow } from "./sections.mjs";
import { missionXPRows, prepWorld } from "./world.mjs";

const TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/prep/prep.hbs";
const QUICK_ADD = 'input[name="prepNewStoryScene"]';
/** The quick-add line of Prep's Objectives, Antagonists or Complications section. */
const QUICK_ROW = list => `input[name="prepQuickRow"][data-list="${CSS.escape(list)}"]`;

/** What later slices and other workstreams plug in. */
export const prepHooks = { editor: openStoryScene };

const esc = text => foundry.utils.escapeHTML(String(text ?? ""));
const newId = () => foundry.utils.randomID();

export { runPlanOp };

/** What this window remembers between redraws: open sections, the open row menu, the last removal. */
const memory = app => (app._prep ??= { open: {}, menu: null, removed: null });

const labels = () => ({
  none: loc`No mission chosen.`,
  toCampaign: loc`Go to Campaign`,
  newMission: loc`New mission…`,
  mission: loc`Mission`,
  menu: loc`More for this mission`,
  menuHint: loc`Edit details, Duplicate, Open journal, Delete`,
  fix: loc`Fix`,
  storyScenes: loc`Story scenes`,
  addStoryScene: loc`Add story scene`,
  addStorySceneHint: loc`Moves to the title field: type a title and press Enter`,
  newTitle: loc`New story scene title`,
  newTitlePlaceholder: loc`New story scene title…`,
  add: loc`Add`,
  quickObjective: loc`New objective: grade, name, ! if critical`,
  quickObjectivePlaceholder: loc`3 Steal the plans !`,
  quickAntagonist: loc`New antagonist: name, then XP`,
  quickXpPlaceholder: loc`Dock guard 120`,
  quickComplication: loc`New complication: name, then XP`,
  quickComplicationPlaceholder: loc`Alarm grid 50`,
  // What each line's Add writes to the mission (style guide 7.7).
  quickObjectiveTip: loc`Adds the objective typed to the mission's plan.`,
  quickAntagonistTip: loc`Adds the antagonist typed to the mission's plan as a standard NPC. No actor is made and no token placed: Edit links one.`,
  quickComplicationTip: loc`Adds the complication typed to the mission's plan, with the XP typed.`,
  noScenes: loc`No story scenes yet. A story scene is one stretch of the mission: a place, its objectives and its NPCs.`,
  open: loc`Open`,
  makeDramatic: loc`Make dramatic`,
  makeStandard: loc`Make standard`,
  moveTop: loc`Move to top`,
  remove: loc`Remove`,
  played: loc`Played: it stays in the plan`,
  undo: loc`Undo`,
  link: loc`Link`,
  reorderHint: loc`Drag a row, or press Alt+Up or Alt+Down, to change the order`
});

async function prepare(shell) {
  const app = shell.app,
    missionId = prepMissionId({
      opened: shell.missionId,
      // A Filed mission the setting still holds is not in play.
      inPlayId: shell.state !== "none" ? (shell.record?.missionId ?? null) : null,
      missions: shell.missions
    });
  // A mission opened here and since moved to Deleted missions is not in the list: it stays shown, with Restore.
  const opened = app?.missionId && app.missionId !== missionId ? prepWorld(app.missionId) : null;
  if (opened?.world.deleted) return prepared(shell, app.missionId, opened);
  return prepared(shell, missionId, missionId ? prepWorld(missionId) : null);
}

function prepared(shell, missionId, found) {
  const app = shell.app,
    kept = memory(app);
  // The mission shown becomes the window's, so this view's actions act on it.
  if (app && missionId && app.missionId !== missionId) app.missionId = missionId;
  const t = labels();
  if (!found) return { none: true, t, newMissionAction: "newMission" };
  if (kept.removed && kept.removed.missionId !== missionId) kept.removed = null;
  // Another mission, however it was reached: a copy shares its story scenes' ids, so no row menu stays open.
  if (kept.missionId !== missionId) {
    kept.menu = null;
    kept.draft = "";
    kept.rowDrafts = {};
  }
  kept.missionId = missionId;
  // The guide holds Readiness for the mission this console shows (the sidebar and the window each have their own).
  const guide = consoleFact("guide", null, { missionId });
  const model = prepModel({
    ...found,
    world: { ...found.world, canSwitchSeason: !!consoleAction("switchSeason") },
    shell,
    guide,
    open: kept.open
  });
  for (const row of model.scenes.rows) row.menuOpen = kept.menu === row.id;
  const lower = prepSections({
    record: found.record,
    missionId,
    xpRows: missionXPRows(found.record, found.xpSeason).rows,
    lookup: missionCatalog,
    open: kept.open,
    guide,
    has: name => !!consoleAction(name),
    // "Against the mission in play": the setting's mission only while it is in play, not once filed.
    world: {
      inSetting: found.world.inSetting && !["planned", "filed"].includes(missionState(found.record)),
      planned: missionState(found.record) === "planned"
    }
  });
  const gone = removedRow(app)?.missionId === missionId ? removedRow(app) : null;
  const section = (block, lists, add, edit, quick) => ({
    ...block,
    add,
    quick,
    rows: block.rows.map(row => ({ ...row, list: row.list ?? lists[0], edit: row.list && !row.canEdit ? "" : edit })),
    removed: gone && lists.includes(gone.list) ? { text: loc`Removed ${gone.name}.` } : null
  });
  return {
    ...model,
    lower: [
      section(
        lower.objectives,
        ["objectives"],
        { action: "prepAddObjective", label: sectionLabels().addObjective },
        "prepEditObjective",
        {
          list: "objectives",
          label: t.quickObjective,
          placeholder: t.quickObjectivePlaceholder,
          tip: t.quickObjectiveTip
        }
      ),
      section(
        lower.antagonists,
        ["antagonists"],
        { action: "prepAddAntagonist", label: sectionLabels().addAntagonist },
        "prepEditAntagonist",
        { list: "antagonists", label: t.quickAntagonist, placeholder: t.quickXpPlaceholder, tip: t.quickAntagonistTip }
      ),
      section(
        lower.complications,
        [
          "qualities",
          "security",
          "gearRestrictions",
          "exposure",
          "bundle",
          "bundleCommonItems",
          "timeLimit",
          "otherComplications",
          "scriptedEvents"
        ],
        { action: "prepAddComplication", label: sectionLabels().addComplication },
        "prepEditComplication",
        {
          list: "complications",
          label: t.quickComplication,
          placeholder: t.quickComplicationPlaceholder,
          tip: t.quickComplicationTip
        }
      )
    ],
    more: lower.more,
    s: sectionLabels(),
    t,
    menu: { action: "missionMenu", from: "prep" },
    startAction: "startMission",
    removed: kept.removed ? { text: loc`Removed ${kept.removed.title}.` } : null
  };
}

const sceneTitle = scene =>
  scene.kind === "intel" ? scene.title || loc`the Intel Phase` : scene.title || loc`Untitled`;

/** The view as the shell takes it. Its actions are written as a literal: the template test reads their names. */
const VIEW = {
  template: TEMPLATE,
  prepare,
  actions: {
    /** Open a story scene's editor (the row, a Readiness fix, a guide step). */
    async openStoryScene(event, target, app) {
      const missionId = target.dataset.missionId || app.missionId;
      if (missionId && missionId !== app.missionId) app.missionId = missionId;
      memory(app).menu = null;
      return prepHooks.editor?.({ app, missionId, sceneId: target.dataset.key, at: target.dataset.at || null });
    },
    /** The row's menu floats from its button (shared with Campaign's row menus). */
    async storySceneMenu(event, target, app) {
      const id = target.dataset.key,
        found = prepWorld(app.missionId),
        journalId = found?.world?.id ?? app.missionId;
      const row = found?.record ? storySceneRows(found.record).find(entry => entry.id === id) : null;
      if (!row || !journalId) return;
      const items = [{ id: "open", label: loc`Open` }];
      if (row.canMakeDramatic) items.push({ id: "dramatic", label: loc`Make dramatic` });
      if (row.canMakeStandard) items.push({ id: "standard", label: loc`Make standard` });
      if (row.canMoveTop) items.push({ id: "moveTop", label: loc`Move to top` });
      if (row.canRemove) items.push({ id: "remove", label: loc`Remove`, danger: true });
      const choice = await openRowMenu(target, items, { label: row.menuLabel });
      if (!choice) return NO_REDRAW;
      await app.runAction(
        () => {
          if (choice === "open") return VIEW.actions.openStoryScene(event, target, app);
          if (choice === "dramatic" || choice === "standard") {
            return runPlanOp("updateStoryScene", { journalId, id, changes: { kind: choice } });
          }
          if (choice === "moveTop") return runPlanOp("moveStoryScene", { journalId, id, to: 0 });
          if (choice === "remove") return VIEW.actions.sceneRemove(event, target, app);
          return null;
        },
        event,
        target,
        { detached: true, exclusive: true }
      );
      return NO_REDRAW;
    },
    async sceneKind(event, target, app) {
      memory(app).menu = null;
      await runPlanOp("updateStoryScene", {
        journalId: app.missionId,
        id: target.dataset.key,
        changes: { kind: target.dataset.kind }
      });
    },
    async sceneMoveTop(event, target, app) {
      memory(app).menu = null;
      await runPlanOp("moveStoryScene", { journalId: app.missionId, id: target.dataset.key, to: 0 });
    },
    /**
     * Called by the shell's list keys (Alt+Up, Alt+Down) as `{ key, delta }`, and by a drop as `{ key, planned }`
     * (the new place among the planned story scenes). The grid's first row is the Intel Phase, so the shell's own
     * `to` is not the planned place.
     */
    async reorderStoryScene(event, row, app, { key, delta = 0, planned = null } = {}) {
      if (!key) return;
      const order = plannedIds(prepWorld(app.missionId)?.record),
        at = order.indexOf(key);
      if (at < 0) throw new Refusal(loc`Only the numbered story scenes change places.`);
      const to = planned ?? at + Math.sign(delta);
      if (to < 0) throw new Refusal(loc`Already the first story scene.`);
      if (to >= order.length) throw new Refusal(loc`Already the last story scene.`);
      // `{ to, of }` among the numbered story scenes: the shell announces that place, not the grid row's.
      return runPlanOp("moveStoryScene", { journalId: app.missionId, id: key, to });
    },
    /** A removal a tick cannot put back leaves a line with Undo (6.4). */
    async sceneRemove(event, target, app) {
      const kept = memory(app),
        // Read before the wait: the picker can show another mission while the operation runs.
        missionId = app.missionId;
      kept.menu = null;
      const removed = await runPlanOp("removeStoryScene", { journalId: missionId, id: target.dataset.key });
      // A change the lead GC found already made answers with no result: then there is nothing to undo from here.
      if (!removed?.scene) return;
      kept.removed = { missionId, ...removed, title: sceneTitle(removed.scene) };
      app.announce(loc`Removed ${sceneTitle(removed.scene)}.`);
    },
    async undoSceneRemove(event, target, app) {
      const kept = memory(app),
        { missionId, id, scene, leadsFrom } = kept.removed ?? {};
      if (!id) return;
      await runPlanOp("restoreStoryScene", { journalId: missionId, id, scene, leadsFrom });
      kept.removed = null;
    },
    /** Quick-add: the title typed becomes a standard story scene at the end of the plan; the field keeps the focus. */
    async addStoryScene(event, target, app) {
      const input = app.element.querySelector(QUICK_ADD),
        // Only Enter in the field and the field's own Add make a story scene; the section's button goes to the field
        // and keeps what is typed there.
        fromField = target === input || target?.dataset?.from === "field",
        title = fromField ? (input?.value.trim() ?? "") : "";
      if (!title) {
        // The section's own button, or an empty field: go to the field rather than refuse.
        memory(app).open.storyScenes = true;
        await app.showView("prep", { focus: QUICK_ADD });
        return;
      }
      const kept = memory(app);
      // A second Enter on the same title while the first is on its way to the lead GC adds nothing.
      if (kept.adding?.has(title)) return;
      (kept.adding ??= new Set()).add(title);
      try {
        await runPlanOp("addStoryScene", { journalId: app.missionId, id: newId(), title });
      } finally {
        kept.adding.delete(title);
      }
      // Only the title just added is cleared: anything typed while the write was on its way stays. The redraw may
      // have made a new field, so it is read again.
      if ((kept.draft ?? "").trim() === title) kept.draft = "";
      const field = app.element?.querySelector(QUICK_ADD);
      if (field && field.value.trim() === title) field.value = "";
      app.announce(loc`Added ${title}.`);
    },
    /**
     * A quick-add line of Objectives, Antagonists or Complications (v18 19.2): Enter adds the row typed and the field
     * keeps the keyboard; an empty line goes to the field. The same care as the story-scene line: a second Enter on
     * the same text while the first is on its way adds nothing, and text typed meanwhile stays.
     */
    async prepQuickRow(event, target, app) {
      const list = target.dataset.list,
        kept = memory(app),
        input = app.element.querySelector(QUICK_ROW(list)),
        text = input?.value.trim() ?? "";
      const quick = quickRowArgs(list, text, newId());
      if (!quick) {
        kept.open[list] = true;
        await app.showView("prep", { focus: QUICK_ROW(list) });
        return;
      }
      // Keyed by mission too: the GC may pick another mission and type the same line while this one is written.
      const missionId = app.missionId,
        pending = `${missionId}\n${list}\n${text}`;
      if (kept.adding?.has(pending)) return;
      (kept.adding ??= new Set()).add(pending);
      // Kept open after the write: an empty section is drawn open, and once it has a row it would otherwise close.
      kept.open[list] = true;
      // Cleared now, so the next line typed right after Enter starts empty; given back if the write is refused.
      kept.rowDrafts ??= {};
      if ((kept.rowDrafts[list] ?? "").trim() === text) kept.rowDrafts[list] = "";
      if (input && input.value.trim() === text) input.value = "";
      try {
        await runPlanOp(quick.op, { journalId: missionId, ...quick.args });
      } catch (error) {
        // Given back for the same mission: to the empty field, and to the remembered draft when nothing newer was typed
        // (the view may not be drawn now). The refusal names the line, so a second refused one is not lost either.
        if (app.missionId === missionId) {
          const field = app.element?.querySelector(QUICK_ROW(list));
          if (field && !field.value.trim()) field.value = text;
          if (!(kept.rowDrafts[list] ?? "").trim() && (!field || field.value.trim() === text))
            kept.rowDrafts[list] = text;
        }
        if (error instanceof Refusal) throw new Refusal(loc`“${text}” was not added: ${error.message}`);
        throw error;
      } finally {
        kept.adding.delete(pending);
      }
      if (app.missionId === missionId)
        app.announce(quick.noXp ? loc`Added ${quick.name}, 0 XP: Edit sets its XP.` : loc`Added ${quick.name}.`);
    },
    async addIntelPhase(event, target, app) {
      await runPlanOp("addStoryScene", { journalId: target.dataset.key || app.missionId, id: newId(), kind: "intel" });
    },
    focusStoryScenes(event, target, app) {
      memory(app).open.storyScenes = true;
      return app.showView("prep", { focus: QUICK_ADD });
    },
    /** A Readiness fix that lives in one of Prep's sections: open it and go to its first tool. */
    prepSection(event, target, app) {
      const section = target.dataset.section;
      memory(app).open[section] = true;
      return app.showView("prep", { focus: `details[data-section="${CSS.escape(section)}"] button` });
    },
    /** The one-press answers of a Readiness note (11.4). */
    async readinessFix(event, target, app) {
      const { op, year } = target.dataset,
        journalId = target.dataset.key || app.missionId;
      if (op === "setOwnYear") return runPlanOp("setOwnYear", { journalId, year: Number(year) });
      if (op === "clearDate") return runPlanOp("clearDate", { journalId });
      if (op === "setSeasonFlashback") {
        const seasonId = prepWorld(journalId)?.record.seasonId;
        if (!seasonId) return;
        return runPlanOp("updateSeason", { id: seasonId, changes: { playedAsFlashback: true } });
      }
      throw new RangeError(`Unknown Readiness answer: ${op}`);
    },
    /** The base XP as it is worked out, row by row. */
    async prepXPBreakdown(event, target, app) {
      const found = prepWorld(target.dataset.key || app.missionId);
      if (!found) return;
      const xp = missionXPRows(found.record, found.xpSeason),
        groups = [...new Set(xp.rows.map(row => row.group))];
      const body = groups
        .map(
          group =>
            `<tbody><tr><th scope="rowgroup" colspan="2">${esc(group)}</th></tr>${xp.rows
              .filter(row => row.group === group)
              .map(row => `<tr><td>${esc(row.label)}</td><td class="sc2-num">${esc(row.xp)}</td></tr>`)
              .join("")}</tbody>`
        )
        .join("");
      await consoleDialog("prompt", {
        window: { title: loc`${found.name}: base XP` },
        content: `<table class="sc2-table gc-prep-xp"><caption class="sc2-visually-hidden">${esc(loc`Base XP, row by row`)}</caption>${body}
        <tfoot><tr><th scope="row">${esc(loc`Base XP`)}</th><td class="sc2-num">${esc(xp.rawTotal)}</td></tr></tfoot></table>`,
        ok: { label: loc`Close` },
        rejectClose: false
      });
    },
    /** A map of the mission's folder that no story scene lists: choose the story scene it belongs to. */
    async linkUnlistedMap(event, target, app) {
      // Read before the dialog: the picker can show another mission while it is open.
      const journalId = app.missionId,
        found = prepWorld(journalId);
      if (!found) return;
      const scenes = prepModel({ ...found, shell: { missions: [] } }).scenes.rows;
      if (!scenes.length) throw new Refusal(loc`Add a story scene first.`);
      const options = scenes.map(row => `<option value="${esc(row.id)}">${esc(row.name)}</option>`).join("");
      const chosen = await consoleDialog("input", {
        window: { title: loc`Link ${target.dataset.name || loc`this map`}` },
        content: `<label>${esc(loc`Story scene`)} <select name="sceneId" autofocus>${options}</select></label>`,
        ok: { label: loc`Link` }
      });
      if (!chosen?.sceneId) return;
      await runPlanOp("listInStoryScene", {
        journalId,
        id: chosen.sceneId,
        list: "maps",
        key: target.dataset.key,
        listed: true
      });
    }
  },
  onRender,
  find
};
Object.assign(VIEW.actions, SECTIONS.actions);

/** Wiring the template cannot say: the picker, Enter in quick-add, open sections, and dragging a row. */
function onRender(element, context, app) {
  if (!element || !context) return;
  const kept = memory(app);
  element.querySelector('select[name="prepMission"]')?.addEventListener("change", event => {
    kept.menu = null;
    app.showView("prep", { missionId: event.target.value, focus: 'select[name="prepMission"]' });
  });
  const input = element.querySelector(QUICK_ADD);
  // A title half typed outlives a redraw (onRender makes a new field each time).
  if (input && kept.draft && !input.value) input.value = kept.draft;
  input?.addEventListener("input", () => {
    kept.draft = input.value;
  });
  input?.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    // The field itself is the action's target, so the focus comes back to it after the redraw (9).
    app.runAction(VIEW.actions.addStoryScene, event, input);
  });
  // The Base XP fact: the GC's own figure, or blank or Clear for the rules' (v18 19.1). Written for the mission the
  // control was drawn for (its scope), never the one shown when a slow save lands; the control redraws itself.
  // Then the view is drawn again (as an action's end does), so the caption and the average per story scene follow.
  const BASE_XP = '[data-fact="baseXP"] [data-value-button]';
  const setBaseXp = async (scope, value) => {
    await runPlanOp("setBaseXpOverride", { journalId: scope, value });
    // Only the drawing the GC saved from is drawn again. A slow save that lands after the view was drawn anew (another
    // mission opened, Prep left, or back again with a newer edit begun) draws nothing and moves no focus, so that edit
    // is kept; the view reads the saved figure when it is next drawn.
    if (app.missionId !== scope || !element.isConnected) return;
    // The keyboard stays on the figure through the redraw when it was there (or nowhere), as the control itself does.
    const active = app.element?.ownerDocument?.activeElement;
    if (!active || active === active.ownerDocument.body || active.closest?.('[data-fact="baseXP"]'))
      app.focusAfter?.(BASE_XP);
    await app.render();
  };
  wireValueButtons(element, {
    onSet: (name, value, control, scope) => setBaseXp(scope, value),
    onClear: (name, control, scope) => setBaseXp(scope, null)
  });
  kept.rowDrafts ??= {};
  for (const field of element.querySelectorAll('input[name="prepQuickRow"]')) {
    const list = field.dataset.list;
    if (kept.rowDrafts[list] && !field.value) field.value = kept.rowDrafts[list];
    field.addEventListener("input", () => {
      kept.rowDrafts[list] = field.value;
    });
    field.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      app.runAction(VIEW.actions.prepQuickRow, event, field);
    });
  }
  for (const section of element.querySelectorAll("details[data-section]"))
    section.addEventListener("toggle", () => {
      // A section Find opened is not the GC's own choice.
      if (!section.dataset.findOpened) kept.open[section.dataset.section] = section.open;
    });
  const grid = element.querySelector('[data-grid="storyScenes"]');
  if (!grid) return;
  let dragged = null;
  grid.addEventListener("dragstart", event => {
    dragged = event.target.closest?.('[role="row"][draggable="true"]')?.dataset.key ?? null;
    if (!dragged) return;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", dragged);
  });
  // A drag given up (Esc, or dropped elsewhere) is over: a later, unrelated drop moves nothing.
  grid.addEventListener("dragend", () => {
    dragged = null;
  });
  grid.addEventListener("dragover", event => {
    if (dragged && event.target.closest?.('[role="row"]')) event.preventDefault();
  });
  grid.addEventListener("drop", event => {
    const row = event.target.closest?.('[role="row"]'),
      key = dragged;
    dragged = null;
    if (!key || !row || row.dataset.key === key) return;
    event.preventDefault();
    const record = prepWorld(app.missionId)?.record,
      order = plannedIds(record),
      over = order.indexOf(row.dataset.key);
    // Dropped on the Intel Phase: first place. On an extra story scene: last.
    const to = over >= 0 ? over : record?.storyScenes?.[row.dataset.key]?.kind === "intel" ? 0 : order.length - 1;
    app.runAction(() => VIEW.actions.reorderStoryScene(event, row, app, { key, planned: to }), event, row);
  });
}

/** What Find answers from the other views. */
function find() {
  return [
    { label: loc`Add story scene`, words: loc`story scene plan new`, action: "addStoryScene" },
    { label: loc`Readiness`, words: loc`notes ready check fix` }
  ];
}

let registered = false;
/** Register the plan's operations and the Prep view. Called once, at `init`. */
export function registerPrepView() {
  if (registered) return;
  registered = true;
  for (const [name, definition] of Object.entries({ ...PLAN_OPS, ...ROW_OPS })) registerMissionOp(name, definition);
  // A change to a mission, here or on another client, redraws its open story scene editors.
  // Every open editor: the journal may be a mission or a handout one lists.
  globalThis.Hooks?.on("updateJournalEntry", () => refreshStorySceneEditors());
  // A handout (a journal or one of its pages) renamed or deleted: every open editor may list it.
  for (const hook of ["updateJournalEntryPage", "deleteJournalEntryPage"])
    globalThis.Hooks?.on(hook, () => refreshStorySceneEditors());
  // A mission journal deleted shows its editors' "gone" state; an actor or a map deleted updates Place on map….
  globalThis.Hooks?.on("deleteJournalEntry", () => refreshStorySceneEditors());
  for (const hook of ["deleteActor", "deleteScene", "updateScene"])
    globalThis.Hooks?.on(hook, () => refreshStorySceneEditors());
  globalThis.Hooks?.on("updateSetting", setting => {
    if (setting.key === "spycraft2.mission") refreshStorySceneEditors();
  });
  registerConsoleView("prep", VIEW);
  // For the first mission guide's last step: how many Readiness notes a mission has.
  registerConsoleFact("readinessCount", () => missionId => prepWorld(missionId)?.readiness.notes.length ?? 0);
}
