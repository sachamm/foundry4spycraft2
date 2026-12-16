/**
 * The Scenes directory for a GC (docs/design/gc-console.md 4.5): badges that say which mission and story scene use
 * a map, and the map menu's entries. Added by hooks; the directory's own behaviour is unchanged. Also the Actor
 * directory's "Missions using this NPC". Everything returns at once while `spycraft2.missionsNext` is off or for a
 * player.
 *
 * "Go to Cellar (3) here…" opens Next story scene, which the Play view owns: it supplies the opener with
 * `setGoToStoryScene(fn)`; until then the entry is not offered.
 *
 * A menu entry's name is fixed when Foundry builds the menu, so an entry that names a story scene carries a
 * getter: it reads the map the menu last asked about (each entry's `condition` is asked first). If a Foundry
 * version reads the name only once, the entry keeps its general name ("Unlink from a story scene…") and still
 * acts on the right map, because every callback works from the entry it is handed.
 */
import { loc } from "../../../i18n.mjs";
import { esc } from "../../../html.mjs";
import { fieldsMarkup, raw } from "../../dialog-kit.mjs";
import { systemDialog } from "../../dialog-theme.mjs";
import { missionsNextEnabled } from "./gate.mjs";
import { missionRecordOf } from "./access.mjs";
import { missionOp } from "./ops.mjs";
import { linkChoices, mapBadges, mapUses, missionsUsingActor, missionsUsingMap, sceneMenu } from "./maps-core.mjs";
import { mapsWorld } from "./maps.mjs";

const SYSTEM = "spycraft2";
/** The one class our nodes in the directory carry; a redraw removes them first. */
export const BADGES_CLASS = "sc2-map-badges";

const active = () => missionsNextEnabled() && game.user?.isGM === true;
const elementOf = target => (target instanceof HTMLElement ? target : (target?.[0] ?? null));
const entryId = target => {
  const element = elementOf(target)?.closest?.("[data-entry-id], [data-document-id]");
  return element?.dataset.entryId ?? element?.dataset.documentId ?? null;
};

let goToStoryScene = null;
/**
 * The Play view supplies how "Go to … here…" opens Next story scene: `fn({ missionId, storySceneId, sceneId })`.
 * `missionId` is the mission in play when the entry was checked; Play should refuse when it is no longer in play.
 */
export function setGoToStoryScene(fn) {
  goToStoryScene = typeof fn === "function" ? fn : null;
}

/**
 * Draw the badges into a rendered Scenes directory. Idempotent: every node of ours is removed first.
 * @param {HTMLElement} root  the directory's element
 * @param {object} badges     `mapBadges(world)`
 */
export function drawMapBadges(root, badges) {
  for (const old of root.querySelectorAll(`.${BADGES_CLASS}`)) old.remove();
  for (const entry of root.querySelectorAll("[data-entry-id]")) {
    const mine = badges[entry.dataset.entryId];
    if (!mine) continue;
    const holder = root.ownerDocument.createElement("span");
    holder.className = BADGES_CLASS;
    holder.setAttribute("role", "note");
    holder.setAttribute("aria-label", mine.lines.join("; "));
    holder.dataset.tooltipHtml = mine.lines.map(line => esc(line)).join("<br>");
    for (const badge of mine.badges) {
      const node = root.ownerDocument.createElement("span");
      node.className = `sc2-map-badge sc2-map-badge-${badge.kind}`;
      node.textContent = badge.text;
      holder.append(node);
    }
    entry.append(holder);
  }
}

/** Redraw the Scenes directory, and its popped-out window when there is one. */
const renderScenes = () => {
  ui.scenes.render();
  if (ui.scenes.popout?.rendered) ui.scenes.popout.render();
};

let drawn = "";
let waiting = null;
/** Redraw the Scenes directory when what the badges say has changed (GC clients). */
function refreshBadges() {
  if (!active() || waiting) return;
  waiting = setTimeout(() => {
    waiting = null;
    if (!active() || !ui.scenes?.rendered) return;
    if (JSON.stringify(mapBadges(mapsWorld())) !== drawn) renderScenes();
  }, 50);
}

const report = result => {
  if (!result?.ok && result?.message) ui.notifications?.warn(result.message);
  return result;
};

/** "Link this map to a story scene…": pick a story scene of a mission in play or Planned. */
async function linkDialog(sceneId) {
  const scene = game.scenes?.get(sceneId);
  const choices = linkChoices(mapsWorld(), sceneId);
  if (!scene) return;
  if (!choices.some(mission => mission.storyScenes.some(entry => !entry.linked)))
    return void ui.notifications?.info(
      choices.length
        ? loc`${scene.name} is already linked to every story scene of the missions in play or planned.`
        : loc`No mission in play or planned has a story scene yet. Add one in Prep first.`
    );
  const options = choices
    .map(
      mission =>
        `<optgroup label="${esc(mission.name)}">${mission.storyScenes
          .map(
            entry =>
              `<option value="${esc(`${mission.missionId}|${entry.id}`)}"${entry.linked ? " disabled" : ""}>${esc(entry.linked ? loc`${entry.label} (linked)` : entry.label)}</option>`
          )
          .join("")}</optgroup>`
    )
    .join("");
  const input = await systemDialog.input({
    window: { title: loc`Link ${scene.name} to a story scene` },
    rejectClose: false,
    ok: { label: loc`Link map` },
    content: fieldsMarkup([
      { note: loc`A story scene's first map is its main map. A map can be linked to many story scenes.` },
      { select: "target", label: loc`Story scene`, optionsHtml: raw(options) }
    ])
  });
  const [journalId, storySceneId] = String(input?.target ?? "").split("|");
  if (journalId && storySceneId) report(await missionOp("linkMap", { journalId, storySceneId, sceneId }));
}

/**
 * One entry of several, chosen in a small dialog; a single entry needs no question, unless `always` says the menu
 * promised one.
 */
async function chooseOne(entries, { title, label, ok, always = false }) {
  if (!entries.length) return null;
  if (entries.length < 2 && !always) return entries[0];
  const input = await systemDialog.input({
    window: { title },
    rejectClose: false,
    ok: { label: ok },
    content: fieldsMarkup([
      {
        select: "index",
        label,
        optionsHtml: raw(entries.map((entry, index) => `<option value="${index}">${esc(entry.long)}</option>`).join(""))
      }
    ])
  });
  return input ? (entries[Number(input.index)] ?? null) : null;
}

async function unlinkFrom(sceneId, shown = null, { always = false } = {}) {
  const world = mapsWorld();
  const uses = (mapUses(world)[sceneId] ?? []).filter(use => use.state !== "filed");
  // The entry that named one link removes that link and no other, even if the links changed while the menu was open.
  if (shown)
    return void report(
      await missionOp("unlinkMap", { journalId: shown.missionId, storySceneId: shown.storySceneId, sceneId })
    );
  const use = await chooseOne(
    uses.map(entry => ({ ...entry, long: loc`${entry.name}: ${entry.long}` })),
    {
      title: loc`Unlink ${game.scenes?.get(sceneId)?.name ?? ""}`,
      label: loc`Story scene`,
      ok: loc`Unlink map`,
      always
    }
  );
  if (use) report(await missionOp("unlinkMap", { journalId: use.missionId, storySceneId: use.storySceneId, sceneId }));
}

const fightRunning = () => {
  // `game.combat` is only the fight being viewed; a fight started on another scene counts too.
  if (!game.combat?.started && ![...(game.combats ?? [])].some(combat => combat.started)) return false;
  ui.notifications?.warn(loc`A fight is running. Finish it before changing story scene.`);
  return true;
};

/**
 * "Go to … here…". An entry that named one story scene goes to that one and no other; an entry that offered a
 * choice asks. Either way the destination is checked again at the end: the story scene in play may have changed
 * while the menu or the question was open.
 */
async function goTo(sceneId, shown = null, { always = false } = {}) {
  if (fightRunning()) return;
  const entry =
    shown ??
    (await chooseOne(sceneMenu(mapsWorld(), sceneId).goTo, {
      title: loc`Go to a story scene`,
      label: loc`Story scene`,
      ok: loc`Go there…`,
      always
    }));
  if (!entry || fightRunning()) return;
  // Both ids are checked: another mission may be in play now, with a story scene of the same id listing this map.
  const still = now => now.missionId === entry.missionId && now.storySceneId === entry.storySceneId;
  if (!game.scenes?.get(sceneId) || !sceneMenu(mapsWorld(), sceneId).goTo.some(still))
    return void ui.notifications?.warn(loc`That story scene can no longer be gone to from this map.`);
  await goToStoryScene?.({ missionId: entry.missionId, storySceneId: entry.storySceneId, sceneId });
}

/** A plain list in a dialog: who uses this map or NPC. */
function usingDialog(title, lines, none) {
  const body = lines.length
    ? `<ul>${lines.map(entry => `<li>${esc(entry.line)}</li>`).join("")}</ul>`
    : `<p>${esc(none)}</p>`;
  return systemDialog.prompt({ window: { title }, content: body, ok: { label: loc`Close` }, rejectClose: false });
}

/** The map menu's entries (4.5). Each works from the entry the menu hands it. */
export function sceneMenuEntries() {
  let asked = null;
  const menuFor = target => (asked = { ...sceneMenu(mapsWorld(), entryId(target)), sceneId: entryId(target) });
  const run = fn => target => {
    const id = entryId(target);
    if (id) Promise.resolve(fn(id)).catch(error => console.error(loc`Field Agent's Handbook | Maps`, error));
  };
  return [
    {
      name: loc`Link this map to a story scene…`,
      icon: '<i class="fa-solid fa-link"></i>',
      condition: target => active() && menuFor(target).link,
      callback: run(linkDialog)
    },
    {
      get name() {
        return asked?.unlinks.length === 1 ? asked.unlinks[0].label : loc`Unlink from a story scene…`;
      },
      icon: '<i class="fa-solid fa-link-slash"></i>',
      condition: target => active() && menuFor(target).unlinks.length > 0,
      // An entry that offered a choice asks, even if another GC has since removed all the links but one.
      callback: run(id => {
        const mine = asked?.sceneId === id ? asked.unlinks : [];
        return unlinkFrom(id, mine.length === 1 ? mine[0] : null, { always: mine.length > 1 });
      })
    },
    {
      get name() {
        return asked?.goTo.length === 1 ? asked.goTo[0].label : loc`Go to a story scene here…`;
      },
      icon: '<i class="fa-solid fa-forward-step"></i>',
      condition: target => active() && Boolean(goToStoryScene) && menuFor(target).goTo.length > 0,
      callback: run(id => {
        const mine = asked?.sceneId === id ? asked.goTo : [];
        return goTo(id, mine.length === 1 ? mine[0] : null, { always: mine.length > 1 });
      })
    },
    {
      name: loc`Missions using this map…`,
      icon: '<i class="fa-solid fa-list"></i>',
      condition: target => active() && menuFor(target).using,
      callback: run(id =>
        usingDialog(
          loc`Missions using ${game.scenes?.get(id)?.name ?? ""}`,
          missionsUsingMap(mapsWorld(), id),
          loc`No mission uses this map.`
        )
      )
    }
  ];
}

/** The Actor directory's entry: which missions list this NPC as an antagonist. */
export function actorMenuEntry() {
  const actorOf = target => game.actors?.get(entryId(target));
  return {
    name: loc`Missions using this NPC`,
    icon: '<i class="fa-solid fa-list"></i>',
    condition: target => active() && Boolean(actorOf(target)) && actorOf(target).type !== "agent",
    callback: target => {
      const actor = actorOf(target);
      if (actor)
        usingDialog(
          loc`Missions using ${actor.name}`,
          missionsUsingActor(mapsWorld(), actor.uuid),
          loc`No mission lists this NPC as an antagonist.`
        ).catch(error => console.error(loc`Field Agent's Handbook | Maps`, error));
    }
  };
}

/** The drag data of a mission row in the Campaign view: `{ type, id: journalId, name }`. */
export const MISSION_DRAG = "spycraft2.mission";
/**
 * The macro a mission row makes on the hotbar: it opens the console's Prep view on that mission, in the window
 * `open()` answers with (the popout when the console is windowed; the mission shown is per window).
 */
export const prepMacroCommand = journalId =>
  `const app = await game.spycraft2.gc.open();\nawait app?.showView?.("prep", { missionId: ${JSON.stringify(journalId)} });`;

/**
 * A macro this drop may reuse: one the system made for this mission, made by a GC, that no player can edit (a GC
 * running a macro a player changed would run the player's code with a GC's rights).
 */
function trustedMacro(macro, journalId) {
  if (macro.flags?.[SYSTEM]?.missionPrep !== journalId || !macro.author?.isGM) return false;
  const OWNER = CONST.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
  return !Object.entries(macro.ownership ?? {}).some(
    ([id, level]) => level >= OWNER && (id === "default" || !game.users?.get(id)?.isGM)
  );
}

const making = new Map();
/** `hotbarDrop`: a mission row makes (or finds) its macro. Returns false when it took the drop. */
export function onMissionHotbarDrop(_bar, data, slot) {
  if (!active() || data?.type !== MISSION_DRAG || !/^[A-Za-z0-9]+$/.test(data.id ?? "")) return true;
  const journal = game.journal?.get(data.id);
  // Only a mission journal makes the macro; anything else is left to Foundry.
  if (!journal || !missionRecordOf(journal)) return true;
  const command = prepMacroCommand(journal.id);
  (async () => {
    // Two drops before the first macro exists share its making.
    let macro = game.macros.find(entry => entry.command === command && trustedMacro(entry, journal.id));
    if (!macro && making.has(command)) macro = await making.get(command);
    if (!macro) {
      const made = foundry.documents.Macro.implementation.create({
        name: loc`Open ${journal.name} in Prep`,
        type: "script",
        img: "icons/svg/book.svg",
        command,
        flags: { [SYSTEM]: { missionPrep: journal.id } }
      });
      making.set(command, made);
      try {
        macro = await made;
      } finally {
        making.delete(command);
      }
    }
    // A module's hook can stop the macro being made; the slot then keeps what it had.
    if (macro) await game.user.assignHotbarMacro(macro, slot);
  })().catch(error => console.error(loc`Field Agent's Handbook | Maps`, error));
  return false;
}

/** Hooks for the directories. Called once in `init`. */
export function registerMissionMapsDirectory() {
  Hooks.on("renderSceneDirectory", (app, html) => {
    const root = elementOf(html) ?? app?.element;
    if (!root?.querySelectorAll) return;
    if (!active()) return void root.querySelectorAll(`.${BADGES_CLASS}`).forEach(node => node.remove());
    const badges = mapBadges(mapsWorld());
    drawn = JSON.stringify(badges);
    drawMapBadges(root, badges);
  });
  // The hook fires for any application that builds a Scene menu; only the directory gets our entries.
  Hooks.on("getSceneContextOptions", (app, entries) => {
    const Directory = foundry.applications?.sidebar?.tabs?.SceneDirectory;
    if (Directory && app instanceof Directory) entries.push(...sceneMenuEntries());
  });
  Hooks.on("getActorContextOptions", (app, entries) => {
    const Directory = foundry.applications?.sidebar?.tabs?.ActorDirectory;
    if (Directory && app instanceof Directory) entries.push(actorMenuEntry());
  });
  Hooks.on("hotbarDrop", onMissionHotbarDrop);
  const settingChanged = setting => {
    // usagePeriods: a new scene usage period ends the story scene being played ("now").
    if ([`${SYSTEM}.mission`, `${SYSTEM}.sceneState`, `${SYSTEM}.usagePeriods`].includes(setting?.key)) refreshBadges();
    // Switching the new missions on or off draws or clears every badge.
    else if (setting?.key === `${SYSTEM}.missionsNext` && game.user?.isGM && ui.scenes?.rendered) renderScenes();
  };
  Hooks.on("createSetting", settingChanged);
  Hooks.on("updateSetting", settingChanged);
  for (const hook of ["createJournalEntry", "updateJournalEntry", "deleteJournalEntry"]) Hooks.on(hook, refreshBadges);
}
