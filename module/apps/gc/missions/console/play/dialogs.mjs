/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Play view's two dialogs (docs/design/gc-console.md 6.6 and 6.7; workstream M, #487): Next story scene and All
 * at stake. The lines come from the pure plan (`plans/next-story-scene.mjs`); the confirm is one `nextStoryScene`
 * operation carrying the digest of those lines, so a line another GC changed meanwhile is shown again, not overwritten.
 */
import { loc } from "../../../../../i18n.mjs";
import { refuse } from "../../../../../error-notices.mjs";
import { consoleDialog } from "../dialog.mjs";
import { consoleAction, consoleFact } from "../registry.mjs";
import { roveTabStops } from "../keys.mjs";
import { clockSteps, confirmClockJump } from "../../../../game-clock.mjs";
import { missionCatalog } from "../../../../../rules/gc/mission-catalog.mjs";
import { missionBaseXP } from "../../../../../rules/gc/mission.mjs";
import { getCampaign, getMission, getSceneState } from "../../../state.mjs";
import { missionOp } from "../../ops.mjs";
import { missionRun } from "../../plans/closing.mjs";
import { nextStoryScenePlan } from "../../plans/next-story-scene.mjs";
import {
  dramaticCost,
  gcDiceNow,
  carryingDamage,
  nextStorySceneDigest,
  scenePeriodBlock,
  scenePeriodNow
} from "../../plans/next-story-scene-ops.mjs";
import { roman, sceneHandoff } from "./play-view.mjs";

const TEMPLATES = "systems/spycraft2/templates/apps/gc/missions/play";
const HOUR = 3600;
const renderTemplate = (path, data) =>
  (foundry.applications.handlebars?.renderTemplate ?? globalThis.renderTemplate)(path, data);

/** The mission's base XP as a record would earn it, season qualities included (as `missionXP` counts it). */
function baseXP(record) {
  const season = getCampaign().qualities.map(id => ({ id: typeof id === "string" ? id : id.id, scripted: true }));
  return missionBaseXP({ ...record, qualities: [...season, ...(record.qualities ?? [])] }, missionCatalog, {}).total;
}

/** What the world adds to the plan's lines. */

function planWorld() {
  const record = getMission();
  const mapNames = Object.fromEntries([...(game.scenes ?? [])].map(scene => [scene.id, scene.name]));
  return {
    sceneState: getSceneState(),
    fight: !!game.combat,
    carrying: carryingDamage(),
    mapNames,
    caliber: roman(record?.caliber),
    // Whoever raises the Caliber (Campaign's "Raise the Caliber…") registers this fact: the new Caliber as a Roman
    // numeral while it rose in the story scene being played, else nothing.
    caliberRose: consoleFact("caliberRose", null),
    dramaticCost: dramaticCost(),
    gcDice: gcDiceNow(),
    baseXP,
    number: value => Number(value).toLocaleString(game.i18n?.lang ?? "en")
  };
}

const labels = () => ({
  players: loc`Map for all players`,
  ending: loc`Ending:`,
  countHint: loc`Untick for a brief transition the table did not play out`,
  countedIn: loc`Counted in it`,
  countedHelp: loc`A row pays once for each played story scene in which it is counted. Untick a row that did not come up here.`,
  openHelp: loc`An open objective pays only once it is Done.`,
  next: loc`Next:`,
  title: loc`Its title`,
  endMission: loc`End mission…`,
  clock: loc`Move the clock on`,
  clockBy: loc`How far the clock moves`,
  changes: loc`What changes:`,
  happened: loc`What happened (optional)`,
  happenedHint: loc`A line or two for the record, if nothing above says it`
});

/** Wire the dialog's local ticks: the lines under "Next" follow the chosen story scene. */
function wire(root, plan) {
  const form = root.querySelector(".gc-next-scene");
  if (!form) return;
  const one = selector => form.querySelector(selector);
  const choiceOf = id => plan.choices.find(choice => choice.id === id) ?? plan.extra;
  const dramatic = one('[name="dramatic"]');
  const refresh = ({ chosen = false } = {}) => {
    const id = one('[name="next"]:checked')?.value ?? "";
    const choice = choiceOf(id);
    one(".gc-next-title").hidden = id !== "";
    const skips = one(".gc-next-skips");
    skips.hidden = !choice.skips;
    skips.textContent = choice.skips ?? "";
    // A planned dramatic story scene starts ticked; a paid one starts unticked.
    if (chosen) dramatic.checked = !!choice.dramatic.planned;
    // A paid dramatic scene the pool cannot buy stays off, and the line under it says why.
    const unavailable = choice.dramatic.unavailable ?? null;
    dramatic.disabled = !!unavailable;
    if (unavailable) dramatic.checked = false;
    one(".gc-next-dramatic").textContent = choice.dramatic.label;
    const unticked = one(".gc-next-unticked");
    unticked.hidden = !unavailable && !(choice.dramatic.planned && !dramatic.checked);
    unticked.textContent = unavailable ?? choice.dramatic.unticked ?? "";
    const map = one(".gc-next-map");
    if (chosen) {
      const select = map.querySelector("select");
      const links = choice.links ?? [];
      const available = links.filter(link => link.name);
      select.replaceChildren(
        new Option(loc`Choose where players go`, ""),
        new Option(loc`Keep the current map`, "stay"),
        ...available.map(link => new Option(link.label, link.id))
      );
      select.value = choice.preferred ?? "";
      one(".gc-map-warning").textContent = !available.length
        ? loc`No linked map is available. Choose to keep the current map to continue.`
        : available.length < links.length
          ? loc`A linked map is missing. Choose another map or stay here.`
          : "";
    }
    one(".gc-next-clock").hidden = !choice.clock;
    const ok = root.querySelector('.form-footer button[data-action="ok"]');
    if (ok) ok.textContent = id ? loc`Go to ${choice.short}` : loc`Go to the extra story scene`;
  };
  form.addEventListener("change", event => {
    const target = event.target;
    if (target.name === "next") refresh({ chosen: true });
    else if (target.name === "dramatic") refresh();
    else if (target.name === "counted") {
      const rows = one(".gc-next-rows");
      if (rows) rows.hidden = !target.checked;
    } else if (target.name === "row") {
      const note = target.closest("label")?.querySelector(".gc-next-note");
      const was = target.dataset.was === "true";
      if (note) note.textContent = target.checked === was ? note.dataset.note : note.dataset.other;
    }
  });
  refresh({ chosen: true });
}

function withChosenMap(plan, record, storySceneId, mapId, review) {
  if (!plan.choices) return plan;
  const scenes = [...(game.scenes ?? [])];
  return {
    ...plan,
    choices: plan.choices.map(choice => {
      const { links, clear } = sceneHandoff(record.storyScenes[choice.id], scenes);
      const requested = choice.id === storySceneId && mapId;
      const preferred = requested
        ? links.find(link => link.id === requested && link.name)?.id
        : clear
          ? links[0].id
          : null;
      return { ...choice, links, preferred: review ? null : preferred };
    })
  };
}

/** What the GC chose, read from the dialog's form. */
function readChoices(form, plan) {
  const data = new FormData(form);
  const rows = {};
  for (const box of form.querySelectorAll('[name="row"]'))
    if (box.checked !== (box.dataset.was === "true")) rows[box.value] = box.checked;
  const id = String(data.get("next") ?? "");
  const choice = plan.choices.find(entry => entry.id === id) ?? plan.extra;
  return {
    next: id ? { id } : { extra: { id: foundry.utils.randomID(8), title: String(data.get("title") ?? "") } },
    counted: plan.ending?.countLabel ? data.has("counted") : true,
    rows,
    ...(plan.ending ? { note: String(data.get("note") ?? "") } : {}),
    dramatic: data.has("dramatic"),
    paidDramatic: data.has("dramatic") && !choice.dramatic.planned,
    mapChosen:
      data.get("activateMap") === "stay" ||
      choice.links?.some(link => link.name && link.id === data.get("activateMap")),
    activateMap: choice.links?.find(link => link.name && link.id === data.get("activateMap"))?.id ?? null,
    clock: choice.clock && data.has("clock") ? Number(data.get("clockStep")) || 0 : 0
  };
}

/**
 * Open Next story scene. `storySceneId` chooses that story scene instead of the planned next one (the map menu and
 * the map line). Resolves to the operation's result, or null when the GC cancels or the dialog may not open.
 */
export async function openNextStoryScene({
  storySceneId = null,
  mapId = null,
  message: why = null,
  strict = false,
  missionId = null
} = {}) {
  const blocked = scenePeriodBlock();
  if (blocked) return refuse(blocked);
  let message = why,
    kept = null;
  for (;;) {
    const record = getMission(),
      world = planWorld(),
      plan = withChosenMap(nextStoryScenePlan(record, world), record, storySceneId, mapId, !!message);
    // A refusal that ends the dialog still shows any What happened text typed in it, so none is lost.
    const unsaved = kept?.value?.trim() && kept.value.trim() !== kept.was ? kept.value.trim() : null;
    const stop = reason => refuse(unsaved ? loc`${reason} What happened was not saved: "${unsaved}"` : reason);
    if (plan.refuse) return stop(plan.refuse);
    // From a map: still that mission, on every retry too.
    if (missionId && missionId !== (game.settings.get("spycraft2", "mission")?.missionId ?? null))
      return stop(loc`That map belongs to a mission that is not in play.`);
    const digest = nextStorySceneDigest(record, world.sceneState);
    // `strict` (a map's "Go to … here…"): that story scene or nothing, also on a retry after it was played meanwhile.
    if (strict && (!storySceneId || !plan.choices.some(choice => choice.id === storySceneId)))
      return stop(loc`That story scene was played or taken out of the plan meanwhile.`);
    const first = plan.choices.find(choice => choice.id === storySceneId) ?? plan.choices[0] ?? null;
    // Before the template is drawn, so `message` (shown above the content) carries what is said here.
    // What happened, typed before a retry (a stale line, dice spent): put back while the same play is still ending.
    const endingPlay = plan.ending
      ? `${missionRun(record)}@${plan.ending.id}@${record.storyScenes?.[plan.ending.id]?.played?.play ?? ""}`
      : null;
    // The story scene it was typed for was ended meanwhile: the text is not put on the new one, only shown above.
    if (kept && kept.play !== endingPlay && kept.value.trim() && kept.value.trim() !== kept.was) {
      message = [message, loc`What happened was not saved for the story scene ended meanwhile: "${kept.value.trim()}"`]
        .filter(Boolean)
        .join(" ");
      kept = null;
    }
    // Another GC saved a different note meanwhile: the field shows theirs, and the GC's own text stays readable above.
    if (
      kept &&
      kept.play === endingPlay &&
      kept.was !== (plan.ending?.happened ?? "") &&
      kept.value.trim() &&
      kept.value.trim() !== kept.was
    )
      message = [message, loc`Another GC changed What happened. Yours was: "${kept.value.trim()}"`]
        .filter(Boolean)
        .join(" ");
    const at = game.time.worldTime;
    const steps = clockSteps();
    const content = await renderTemplate(`${TEMPLATES}/next-story-scene.hbs`, {
      ...plan,
      choices: plan.choices.map(choice => ({ ...choice, chosen: choice === first })),
      extra: { ...plan.extra, chosen: !first },
      clockSteps: steps.map(step => ({ ...step, chosen: step.seconds === HOUR })),
      t: labels()
    });
    let endMission = false,
      endNote = null;
    const choices = await consoleDialog("input", {
      window: { title: loc`Next story scene` },
      rejectClose: false,
      content: message
        ? `<p class="gc-note bad" role="alert">${foundry.utils.escapeHTML(message)}</p>${content}`
        : content,
      ok: {
        label: loc`Go to the next story scene`,
        callback: (event, button) => readChoices(button.form, plan)
      },
      render: (event, dialog) => {
        const root = dialog?.element ?? event?.target;
        wire(root, plan);
        const noteField = root.querySelector('[name="note"]');
        // Not over a note another GC saved meanwhile: the field then shows theirs, and the refusal says why.
        if (noteField && kept && kept.play === endingPlay && kept.was === (plan.ending?.happened ?? ""))
          noteField.value = kept.value;
        // "What happened" keeps its own Enter: it ends the line and goes on to the confirm button.
        root.querySelector('[name="note"]')?.addEventListener("keydown", key => {
          if (key.key !== "Enter" || key.isComposing) return;
          key.preventDefault();
          key.stopPropagation();
          root.querySelector('.form-footer button[data-action="ok"]')?.focus();
        });
        root.querySelector("[data-next-end]")?.addEventListener("click", () => {
          endMission = true;
          endNote = root.querySelector('[name="note"]')?.value ?? null;
          dialog.close();
        });
        // Enter confirms: the keyboard starts on the filled button (5.1).
        setTimeout(() => root.querySelector('.form-footer button[data-action="ok"]')?.focus(), 0);
      }
    });
    // End mission is its own view's action (it need not have a button on screen, as with no planned story scene).
    if (endMission) {
      // What happened in the last story scene, typed here, is saved before the mission ends.
      if (plan.ending && endNote !== null && endNote !== (plan.ending.happened ?? "")) {
        const saved = await missionOp("setStorySceneNote", {
          sceneId: plan.ending.id,
          note: endNote,
          run: missionRun(record),
          play: record.storyScenes?.[plan.ending.id]?.played?.play ?? "",
          was: plan.ending.happened ?? ""
        });
        // A note changed meanwhile: the dialog opens again on the fresh one, with the refusal above it.
        if (!saved.ok) {
          kept = { play: endingPlay, was: plan.ending?.happened ?? "", value: endNote };
          message = saved.message ?? loc`That note could not be saved.`;
          continue;
        }
      }
      const end = consoleAction("endMission");
      return end ? end(null, null, ui.gc) : refuse(loc`End mission is not available in this console yet.`);
    }
    if (!choices || choices === "cancel") return null;
    if (choices.note !== undefined) kept = { play: endingPlay, was: plan.ending?.happened ?? "", value: choices.note };
    if (!choices.mapChosen) {
      message = loc`Choose a map or keep the current map.`;
      continue;
    }
    // The pool may have been spent while the dialog was open: nothing begins that could not then be paid for.
    if (choices.paidDramatic && gcDiceNow() < dramaticCost()) {
      message = loc`The GC no longer has the action dice a dramatic scene costs.`;
      continue;
    }
    if (choices.clock && at === game.time.worldTime && !(await confirmClockJump(choices.clock))) {
      message = loc`Time did not advance. Review the clock choice or continue without moving it.`;
      continue;
    }
    if (choices.clock && at !== game.time.worldTime) {
      message = loc`The clock moved. Review the new time.`;
      continue;
    }
    const result = await beginNext(plan, digest, choices);
    if (result.ok) {
      ui.notifications.info(loc`${result.result?.label ?? loc`The next story scene`} begun: scene abilities are back.`);
      return result;
    }
    // A shown line changed while the dialog was open: say which, and show the fresh lines.
    if (result.status !== "changed") return refuse(result.message ?? loc`The next story scene could not be begun.`);
    message = result.message;
  }
}

/** Run Next story scene with the choices made (in the dialog, or the planned defaults of the one-click button). */
function beginNext(plan, digest, choices) {
  const now = game.time.worldTime;
  return missionOp(
    "nextStoryScene",
    {
      fromId: plan.ending?.id ?? null,
      next: choices.next,
      counted: choices.counted,
      rows: choices.rows,
      ...(choices.note !== undefined ? { note: choices.note } : {}),
      dramatic: choices.dramatic,
      // Paid by a step of the operation, where its Undo can refund it; never part of the scripted count (p.398).
      paidDramatic: choices.paidDramatic,
      activateMap: choices.activateMap,
      ...(choices.clock ? { clockTo: now + choices.clock } : {}),
      session: String(game.settings.get("spycraft2", "usagePeriods")?.session ?? "initial"),
      at: now,
      // Names this confirm: a repair of it shares the Undo note; the same step taken again after an Undo does not.
      confirm: foundry.utils.randomID(8),
      scenePeriod: scenePeriodNow()
    },
    { digest }
  );
}

/**
 * The filled Next story scene button and Alt+Shift+N: straight on to the planned next story scene (a new extra one
 * when none is left) with the dialog's defaults and no dialog. The ending story scene keeps its count and states as
 * the panel shows them, a planned dramatic story scene runs as planned, its map is made active and the clock stays.
 * The Undo note it leaves is the way back; Choose… opens the dialog.
 */
export async function quickNextStoryScene({ expect = null } = {}) {
  const blocked = scenePeriodBlock();
  if (blocked) return refuse(blocked);
  const record = getMission(),
    world = planWorld(),
    plan = nextStoryScenePlan(record, world);
  if (plan.refuse) return refuse(plan.refuse);
  const first = plan.choices[0] ?? null;
  const handoff = sceneHandoff(record.storyScenes?.[first?.id], [...(game.scenes ?? [])]);
  if (!handoff.clear || !expect?.signature || expect.signature !== handoff.signature)
    return openNextStoryScene({
      storySceneId: first?.id ?? null,
      message: loc`Review where players will go before starting the scene.`
    });
  // `expect`: the run and story scene the click was made on; moved on since, the dialog shows what stands now.
  const endingPlay = plan.ending ? (record.storyScenes?.[plan.ending.id]?.played?.play ?? "") : "";
  if (
    expect &&
    (expect.run !== missionRun(record) ||
      expect.fromId !== (plan.ending?.id ?? null) ||
      (expect.fromPlay !== undefined && expect.fromPlay !== endingPlay) ||
      (expect.toId !== undefined && expect.toId !== (first?.id ?? null)))
  )
    return openNextStoryScene({ storySceneId: first?.id ?? null });
  const choices = {
    next: first ? { id: first.id } : { extra: { id: foundry.utils.randomID(8), title: "" } },
    counted: plan.ending?.countLabel ? plan.ending.counted : true,
    rows: {},
    dramatic: !!first?.dramatic?.planned,
    paidDramatic: false,
    activateMap: first?.map?.id ?? null,
    clock: 0
  };
  const result = await beginNext(plan, nextStorySceneDigest(record, world.sceneState), choices);
  if (!result.ok && result.status !== "changed")
    return refuse(result.message ?? loc`Review the unfinished scene change.`);
  if (result.ok) {
    ui.notifications.info(loc`${result.result?.label ?? loc`The next story scene`} begun: scene abilities are back.`);
    return result;
  }
  // Something changed under the click: the dialog shows what stands now, under the reason.
  return openNextStoryScene({ storySceneId: first?.id ?? null, message: result.message ?? null });
}

/**
 * All at stake: every row of the mission with its state choice in one story scene (the one being played, or the one
 * a fix names; `title` and `intro` replace the defaults). `rowsHtml()` draws
 * the rows afresh; `setRowState({ kind, key, state })` writes one. The dialog redraws its rows after each press.
 */
export async function openAllAtStake({ rowsHtml, setRowState, title = null, intro = null }) {
  const draw = async () =>
    renderTemplate(`${TEMPLATES}/all-at-stake.hbs`, {
      rowsHtml: await rowsHtml(),
      intro:
        intro ??
        loc`Every objective, complication and NPC of the mission. A row counted here adds this story scene to what it pays.`
    });
  return consoleDialog("wait", {
    window: { title: title ?? loc`All at stake` },
    rejectClose: false,
    content: await draw(),
    buttons: [{ action: "close", label: loc`Close`, default: true }],
    render: (event, dialog) => {
      const root = dialog?.element ?? event?.target;
      root.addEventListener("click", async press => {
        const option = press.target.closest('[role="radio"], [data-action="countHere"]');
        if (!option || option.disabled) return;
        press.preventDefault();
        press.stopPropagation();
        const group = option.closest("[data-choice]");
        const change = group
          ? {
              kind: group.dataset.kind,
              key: group.dataset.rowKey,
              state: option.dataset.value,
              shownIn: group.dataset.shownIn || null
            }
          : {
              kind: option.dataset.kind,
              key: option.dataset.key,
              state: null,
              shownIn: option.dataset.shownIn || null
            };
        const focus = option.closest("[data-row]")?.dataset.row;
        await setRowState(change);
        // Drawn first, then the body looked up: a redraw that finished meanwhile has replaced the old one.
        const html = await draw();
        const body = root.querySelector(".gc-all-stake");
        if (!body) return;
        body.outerHTML = html;
        roveTabStops(root);
        // Back to the row pressed: its chosen state, else its first button (Count here).
        const row = root.querySelector(`[data-row="${CSS.escape(focus ?? "")}"]`);
        (row?.querySelector('[role="radio"][aria-checked="true"]') ?? row?.querySelector("button"))?.focus();
      });
      // A state choice is one Tab stop; the arrow keys move along it and choose, as in the console (style guide).
      root.addEventListener("keydown", key => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[key.key];
        const group = key.target.closest?.('[role="radiogroup"]');
        if (!step || !group || key.altKey || key.ctrlKey || key.metaKey) return;
        const options = [...group.querySelectorAll('[role="radio"]')].filter(option => !option.disabled);
        const at = options.indexOf(key.target.closest('[role="radio"]'));
        const next = options[(at + step + options.length) % options.length];
        if (!next) return;
        key.preventDefault();
        next.click();
      });
      roveTabStops(root);
    }
  });
}
