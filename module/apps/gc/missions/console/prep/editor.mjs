/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The story scene editor (docs/design/gc-console.md, 6.4): a 560px window that is a live form. Every change is
 * written when it is made, each as one named operation (11.2); there is no Save or Cancel, only Close, and Close and
 * Esc write the field being typed in first. One editor per story scene per client. A change made elsewhere redraws
 * the editor but never overwrites the field being typed in: a line offers the other value instead.
 *
 * What it draws is `editorModel` (editor-view.mjs); what it writes are the operations of plan.mjs and rows.mjs.
 * `openStoryScene({ missionId, sceneId, at })` is what Prep's rows, Readiness fixes and the guide open it through;
 * `at` (maps, objective, antagonist, briefing) is where the keyboard starts.
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal, refuse } from "../../../../../error-notices.mjs";
import { consoleDialog } from "../dialog.mjs";
import { addAntagonistDialog, addObjectiveDialog } from "./add-rows.mjs";
import { countsHere, editorLabels, editorModel, shownLine } from "./editor-view.mjs";
import { TITLE_MAX } from "./plan.mjs";
import { parseObjectiveLine } from "./rows.mjs";
import { runPlanOp } from "./run.mjs";
import { prepWorld } from "./world.mjs";

const TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/prep/editor.hbs";

const esc = text => foundry.utils.escapeHTML(String(text ?? ""));
const newId = () => foundry.utils.randomID();
const safe = (read, fallback) => {
  try {
    return read() ?? fallback;
  } catch {
    return fallback;
  }
};

/** Where the keyboard starts for each `at` a caller may name. */
const AT = {
  maps: '[data-action="editorAddMap"]',
  objective: 'input[name="objectiveLine"]',
  antagonist: '[data-action="editorAddAntagonist"]',
  briefing: '[data-action="editorOpenNotes"]'
};

/** Who can read the Briefing and each handout: by the handout's UUID and the Briefing's page id. */
function shownLines(journal, scene) {
  const lines = {};
  const briefing = scene?.notesPageId ? journal?.pages?.get?.(scene.notesPageId) : null;
  if (briefing) lines[scene.notesPageId] = shownLine(briefing);
  for (const uuid of scene?.handouts ?? []) {
    const doc = safe(() => fromUuidSync(uuid), null);
    // A whole journal: only the players who can read every page of it are named.
    lines[uuid] = shownLine(doc?.pages ? [...doc.pages] : doc ? [doc] : []);
  }
  return lines;
}

/** The names the world supplies to `editorModel` for one story scene, or null when the mission is gone. */
export function editorWorld(missionId, sceneId, known = new Map()) {
  const found = prepWorld(missionId);
  if (!found) return null;
  const journal = globalThis.game?.journal?.get(missionId),
    scene = found.record.storyScenes?.[sceneId],
    // A compendium document resolved ahead (its pack index may not be loaded yet), else the world's own.
    nameOf = uuid => (known.has(uuid) ? known.get(uuid) : (safe(() => fromUuidSync(uuid), null)?.name ?? null));
  return {
    ...found,
    names: {
      maps: Object.fromEntries([...(globalThis.game?.scenes ?? [])].map(map => [map.id, map.name])),
      docs: Object.fromEntries((scene?.handouts ?? []).map(uuid => [uuid, nameOf(uuid)]).filter(([, name]) => name)),
      pages: Object.fromEntries([...(journal?.pages ?? [])].map(page => [page.id, page.name])),
      // Place on map… is off for a row whose actor is gone: the picker would otherwise offer another NPC.
      // The actor checked is the one Place on map… would use: a token's own actor is placed as its base NPC.
      goneActors: (found.record.antagonists ?? [])
        .filter(row => {
          const placed = placedUuid(row);
          return placed && !nameOf(placed);
        })
        .map(row => row.uuid),
      shown: shownLines(journal, scene),
      nowId: found.world.nowId,
      xp: found.xp?.scenes ?? [],
      // Readiness's exception is for a published mission (record.published), whatever its state.
      published: found.record.published === true
    }
  };
}

/** Where Place on map… finds a row's actor: a token's own actor is placed as its base NPC. */
const placedUuid = row => (row?.uuid?.includes(".Token.") && row.typeKey ? row.typeKey : row?.uuid);

/**
 * The names of the compendium documents this story scene's editor shows (handouts, antagonists' actors), read
 * asynchronously: a pack's index is not loaded at startup, so `fromUuidSync` alone would call them deleted.
 */
async function compendiumNames(missionId, sceneId) {
  const record = prepWorld(missionId)?.record,
    uuids = [
      ...(record?.storyScenes?.[sceneId]?.handouts ?? []),
      ...(record?.antagonists ?? []).map(placedUuid)
    ].filter(uuid => String(uuid ?? "").startsWith("Compendium."));
  const names = new Map();
  await Promise.all(
    [...new Set(uuids)].map(async uuid => {
      const found = await Promise.resolve(fromUuid(uuid)).catch(() => null);
      names.set(uuid, found?.name ?? null);
    })
  );
  return names;
}

/** The text fields written on blur, Enter or Close, and what each writes. */
const TEXT_CHANGES = {
  title: value => ({ title: value }),
  ownYear: value => ({ ownYear: value === "" ? null : Math.trunc(Number(value)) })
};

/** A field written when it is left: a text of TEXT_CHANGES or an antagonist's count. The new objective line is not. */
const typedField = input =>
  Object.hasOwn(TEXT_CHANGES, input?.name ?? "") || (input?.dataset?.list === "antagonists" && input.type === "number");

/** The open editors of this client, by mission and story scene. */
const editors = new Map();
const editorKey = (missionId, sceneId) => `${missionId}.${sceneId}`;

let Editor = null;
/** The editor's class, made when first needed: Foundry's application classes do not exist when modules load. */
function editorClass() {
  if (Editor) return Editor;
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  Editor = class StorySceneEditor extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      classes: ["spycraft2", "gc-story-scene-editor"],
      position: { width: 560, height: "auto" },
      window: { resizable: false },
      actions: {
        editorViewMap(event, target) {
          return this.run(() => game.scenes.get(target.dataset.key)?.view());
        },
        /** Remove a map link, a handout, an event, a lead or an antagonist's listing: a line with Undo follows. */
        editorUnlist(event, target) {
          const { list, key } = target.dataset;
          return this.run(() => this.unlist(list, key, target.dataset.name ?? ""));
        },
        editorUndo() {
          return this.run(async () => {
            const removed = this.removed;
            if (!removed) return;
            this.removed = null;
            try {
              await this.op("listInStoryScene", { list: removed.list, key: removed.key, ...removed.listing });
            } catch (error) {
              // Refused: the Undo line stays, to try again (unless another removal took its place meanwhile).
              this.removed ??= removed;
              throw error;
            }
            this.focusNext = removed.focus ?? null;
          });
        },
        /** The answer to "Also stop counting it here?" (4.3). */
        editorAsk(event, target) {
          return this.run(async () => {
            const ask = this.ask;
            if (!ask) return;
            this.ask = null;
            // The keyboard goes back to the row's tick (an Undo line, where there is one, takes it instead).
            this.focusNext = `input[data-list="${CSS.escape(ask.list)}"][data-key="${CSS.escape(ask.key)}"]`;
            await this.unlist(ask.list, ask.key, ask.name, { keepCounting: target.dataset.answer === "keep" });
          });
        },
        editorUseRemote() {
          this.deferred = null;
          const remote = this.remote,
            input = remote ? this.field(remote.name) : null;
          // A redraw under way does not put the draft taken over back.
          if (remote) this.typing = this.typing?.filter(typing => typing.name !== remote.name) ?? null;
          if (input) {
            // The other value is what is stored: taking it writes nothing.
            input.value = remote.value;
            input.dataset.was = remote.value;
            input.focus();
          }
          this.remote = null;
          this.showRemote();
        },
        editorAddMap(event, target) {
          return this.interact(() => this.addMap(), target);
        },
        editorAddObjective(event, target) {
          // A line typed beside the button is added as Enter would; an empty or unreadable one opens the dialog.
          const line = this.field("objectiveLine");
          if (line && parseObjectiveLine(line.value)) return this.addObjectiveLine(line);
          return this.interact(() => addObjectiveDialog({ missionId: this.missionId, sceneId: this.sceneId }), target);
        },
        editorAddAntagonist(event, target) {
          return this.interact(() => addAntagonistDialog({ missionId: this.missionId, sceneId: this.sceneId }), target);
        },
        editorPlace(event, target) {
          return this.interact(() => this.place(target.dataset.key), target);
        },
        /** Show to players (4.1): the Briefing (`data-page`) or a handout (`data-key`, a UUID). */
        editorShow(event, target) {
          return this.run(() => this.show(target.dataset), target);
        },
        editorOpenNotes(event, target) {
          return this.interact(() => this.openNotes(), target);
        },
        editorClose() {
          return this.close();
        }
      }
    };

    static PARTS = { body: { template: TEMPLATE } };

    constructor({ missionId, sceneId, ...options } = {}) {
      super({ ...options, id: `gc-story-scene-${missionId}-${sceneId}` });
      this.missionId = missionId;
      this.sceneId = sceneId;
      /** A row unticked in the story scene being played that still counts: the editor asks before it writes. */
      this.ask = null;
      /** The last removal a tick cannot put back. */
      this.removed = null;
      /** A new objective typed but not yet added. */
      this.objectiveDraft = "";
      /** A value changed elsewhere while its field was being typed in. */
      this.remote = null;
      this.focusNext = null;
      this.queue = Promise.resolve();
    }

    get title() {
      return this.model?.name || loc`Story scene`;
    }

    field(name) {
      return this.element?.querySelector(`[name="${CSS.escape(name)}"]`) ?? null;
    }

    /** One named operation on this story scene; a refusal is thrown and shown by `run`. */
    async op(name, args) {
      return runPlanOp(name, { journalId: this.missionId, id: this.sceneId, ...args });
    }

    /**
     * Everything the editor does runs one after another: a change written on blur is settled before the press that
     * took the focus away is acted on, and Close waits for the last of them.
     */
    run(work, target = null) {
      if (target?.dataset && this.element?.contains(target) && !this.focusNext) this.focusNext = selectorOf(target);
      const next = this.queue.then(async () => {
        this.drawing = false;
        try {
          await work();
        } catch (error) {
          // A refusal is said as a notice; a fault goes on to the console's error notice.
          if (!(error instanceof Refusal)) throw error;
          refuse(error.message);
        }
        if (this.rendered) await this.render();
      });
      this.queue = next.catch(() => {});
      return next;
    }

    /**
     * A dialog, a map placement or a page opened from the editor. Writes already made settle first, but the dialog
     * itself waits outside the queue: redraws from other clients, edits here and Close go on while it is open. One
     * at a time: a second press while one is open does nothing.
     */
    async interact(work, target = null) {
      if (this.asking) return;
      this.asking = true;
      // Found again after the dialog: a write it made may have redrawn the editor, replacing the button.
      const back = target?.dataset && this.element?.contains(target) ? selectorOf(target) : null;
      try {
        await this.queue;
        await work();
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        refuse(error.message);
      } finally {
        this.asking = false;
      }
      if (!this.rendered) return;
      this.focusNext ??= back;
      return this.run(() => {});
    }

    async _prepareContext() {
      const known = await compendiumNames(this.missionId, this.sceneId),
        found = editorWorld(this.missionId, this.sceneId, known),
        model = found ? editorModel(found.record, this.sceneId, found.names, this.ask) : null;
      this.model = model;
      if (!model)
        return { gone: true, t: { gone: loc`This story scene is no longer in the plan.`, close: loc`Close` } };
      if (!model.live) this.ask = null;
      return {
        ...model,
        uid: this.id,
        titleMax: TITLE_MAX,
        t: editorLabels(model),
        asked: model.asked
          ? { text: loc`${model.asked.name} still counts in this story scene. Also stop counting it here?` }
          : null,
        removed: this.removed ? { text: loc`Removed ${this.removed.name}.` } : null
      };
    }

    /**
     * Every field holding a draft (text not yet written, or a write refused) is remembered before a redraw, so a
     * change made elsewhere does not take it over. Read from the fields, not the keyboard: one left while the redraw
     * was being prepared still holds its draft, and its own blur writes it after.
     */
    async _preRender(context, options) {
      await super._preRender?.(context, options);
      this.typing = [...(this.element?.querySelectorAll("input[data-was]") ?? [])]
        .filter(input => typedField(input) && input.value.trim() !== input.dataset.was)
        .map(input => ({ name: input.name, value: input.value, was: input.dataset.was }));
      // A control with the keyboard keeps it through a redraw this editor did not ask for (a write's own hook, say).
      const active = this.element?.ownerDocument?.activeElement;
      this.refocus = active && this.element.contains(active) ? selectorOf(active) : null;
      // A browser may send "change" for a typed-in field as the redraw takes it away: that is not the GC's blur.
      this.drawing = true;
    }

    _onRender(context, options) {
      super._onRender?.(context, options);
      const root = this.element;
      this.drawing = false;
      if (!root) return;
      const heading = root.querySelector(".window-title");
      if (heading && this.model) heading.textContent = this.model.name;
      for (const typing of this.typing ?? []) {
        // A draft held back while the keyboard is on Use it is put back below.
        const input = this.deferred?.name === typing.name ? null : this.field(typing.name);
        if (!input) continue;
        const drawn = input.value;
        if (drawn !== typing.was && drawn !== typing.value.trim()) this.remote = { name: typing.name, value: drawn };
        // The other client saved what is being typed: an older offer is no longer a choice.
        else if (drawn === typing.value.trim() && this.remote?.name === typing.name) this.remote = null;
        // A draft still differing from what is stored keeps what it says, and is still unwritten.
        // (Its data-was is drawn from what is stored, so leaving the field writes it.)
        if (drawn !== typing.value.trim()) input.value = typing.value;
      }
      this.typing = null;
      // A draft held back while the keyboard is on "Use it" keeps its text through a redraw, and the newest other
      // value is offered; the keyboard goes back to the redrawn Use it, so leaving it still writes the draft.
      const held = this.deferred,
        heldInput = held ? this.field(held.name) : null;
      if (heldInput && heldInput.value === held.value.trim()) {
        // The other client wrote the same thing: nothing is left to choose.
        this.deferred = null;
        this.remote = null;
      } else if (heldInput) {
        this.remote = { name: held.name, value: heldInput.value };
        heldInput.value = held.value;
      } else if (held) this.deferred = null;
      // A new objective typed but not yet added keeps its text through any redraw, focused or not.
      const line = this.field("objectiveLine");
      if (line && this.objectiveDraft && !line.value) line.value = this.objectiveDraft;
      // An offer about a field no longer drawn, or one the field already holds, is dropped.
      const offered = this.remote ? this.field(this.remote.name) : null;
      if (this.remote && (!offered || offered.value.trim() === this.remote.value)) this.remote = null;
      this.showRemote();
      if (heldInput && this.remote) this.focusNext ??= '[data-action="editorUseRemote"]';
      if (!root.dataset.sc2Editor) {
        root.dataset.sc2Editor = "true";
        root.addEventListener("change", event => this.changed(event));
        root.addEventListener("keydown", event => this.key(event));
        root.addEventListener("input", event => {
          if (event.target?.name === "objectiveLine") this.objectiveDraft = event.target.value;
          // Typing again after a Close was refused: the next refused Close keeps the editor open once more.
          else if (typedField(event.target)) this.keptOpen = false;
        });
        // A press on "Use it" must not first write the text it replaces: the field keeps the keyboard.
        root.addEventListener("mousedown", event => {
          if (event.target.closest?.('[data-action="editorUseRemote"]')) event.preventDefault();
        });
        root.addEventListener("focusout", event => {
          // A draft put back after a redraw is not "changed" to the browser: leaving its field writes it all the same.
          const text = event.target;
          if (!this.drawing && typedField(text) && text.value.trim() !== text.dataset.was) this.textChanged(text);
          if (this.drawing) return;
          const leaving = event.target?.closest?.('[data-action="editorUseRemote"]'),
            back = event.relatedTarget && this.deferred && event.relatedTarget === this.field(this.deferred.name);
          if (leaving && this.deferred && !back) this.writeDeferred();
          if (back) this.deferred = null;
        });
        root.addEventListener("dragover", event => event.preventDefault());
        root.addEventListener("drop", event => this.dropped(event));
      }
      // The control the editor asked for wins; otherwise the one that had the keyboard, if it lost it.
      const refocus = root.contains(root.ownerDocument.activeElement) ? null : this.refocus,
        focus = this.focusNext ?? refocus;
      this.focusNext = null;
      this.refocus = null;
      if (focus) safe(() => root.querySelector(focus), null)?.focus();
    }

    /** "Changed elsewhere: The cipher vault [Use it]", under the field it is about. */
    showRemote() {
      const line = this.element?.querySelector(".gc-editor-remote");
      if (!line) return;
      const remote = this.remote;
      line.hidden = !remote;
      // The offer sits right after its field, so Tab from the field reaches Use it first.
      const field = remote ? this.field(remote.name) : null;
      if (field) (field.closest("label") ?? field).after(line);
      line.querySelector("span").textContent = remote ? loc`Changed elsewhere: ${remote.value || loc`(blank)`}` : "";
    }

    /** A field changed: write it. Ticks, numbers and choices write at once; text writes on blur or Enter. */
    changed(event) {
      const target = event.target,
        name = target?.name;
      if (!name || !this.model || this.drawing) return;
      const { list, key } = target.dataset;
      if (Object.hasOwn(TEXT_CHANGES, name)) return this.textChanged(target);
      if (name === "kind")
        return this.run(() => this.op("updateStoryScene", { changes: { kind: target.value } }), target);
      if (name === "style")
        return this.run(() => this.op("updateStoryScene", { changes: { style: target.value || null } }), target);
      if (name === "addAntagonistRow" || name === "addEvent" || name === "addLead") {
        if (!target.value) return;
        const value = target.value,
          into = { addAntagonistRow: "antagonists", addEvent: "events", addLead: "leadsTo" }[name];
        // The last choice listed takes the choice away: the keyboard goes to the row just listed (its Remove).
        if ([...target.options].filter(option => option.value).length <= 1)
          this.focusNext = `[data-action="editorUnlist"][data-list="${into}"][data-key="${CSS.escape(value)}"]`;
        return this.run(() => this.op("listInStoryScene", { list: into, key: value }), target);
      }
      if (target.type === "checkbox" && (list === "objectives" || list === "complications")) {
        if (target.checked) return this.run(() => this.op("listInStoryScene", { list, key, listed: true }), target);
        return this.run(() => this.unlist(list, key, target.dataset.name ?? "", { undo: false }), target);
      }
      if (list === "antagonists" && target.type === "number") return this.textChanged(target);
      if (list === "antagonists" && target.type === "checkbox")
        return this.run(() => this.op("listInStoryScene", { list, key, mayTurnUp: target.checked }), target);
    }

    /**
     * A text field or a count left: write it, unless the keyboard went to "Use it" for this field's other value.
     * Then the draft waits: pressing Use it drops it, leaving Use it any other way writes it (the mouse path never blurs the field).
     */
    textChanged(input) {
      // The GC is typing again: a Close refused earlier is not a reason to close at once next time.
      this.keptOpen = false;
      if (this.remote?.name !== input.name) return this.commitText(input);
      // The choice waits in the queue, so a press that follows (Remove, Close, Place on map…) waits for it too.
      return this.run(async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
        // Use it was pressed meanwhile (the offer is gone): the draft it replaced is not written.
        if (this.remote?.name !== input.name) return;
        // A redraw meanwhile replaced the field: the one on screen holds the draft now.
        const field = input.isConnected ? input : this.field(input.name);
        if (!field) return;
        const active = field.ownerDocument?.activeElement;
        if (active?.closest?.('[data-action="editorUseRemote"]'))
          this.deferred = { name: field.name, value: field.value };
        else await this.commitField(field)?.();
      });
    }

    /** The draft held back while the keyboard was on "Use it" is written after all. */
    writeDeferred() {
      const held = this.deferred,
        input = held ? this.field(held.name) : null;
      this.deferred = null;
      if (!input) return;
      input.value = held.value;
      return this.commitText(input);
    }

    /** Write a typed field (a text or an antagonist's count) unless it holds what was drawn. */
    commitText(input) {
      const work = this.commitField(input);
      return work ? this.run(work) : this.queue;
    }

    /** What writing a typed field takes, or null when there is nothing to write. Marks the field as written. */
    commitField(input) {
      if (!typedField(input)) return null;
      const value = input.value.trim();
      if (value === input.dataset.was) {
        // Typed back to what is stored: the other value is no longer a choice to make.
        if (this.remote?.name === input.name) {
          this.remote = null;
          this.showRemote();
        }
        return null;
      }
      if (this.remote?.name === input.name) this.remote = null;
      const changes = TEXT_CHANGES[input.name],
        { list, key } = input.dataset;
      // No control is named: the keyboard stays where the GC took it (Tab, a click), not back on the field. The
      // browser moves the keyboard after "change", so the write waits a turn for it to land before the redraw.
      const was = input.dataset.was,
        name = input.name;
      input.dataset.was = value;
      return async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
        try {
          if (changes) await this.op("updateStoryScene", { changes: changes(value) });
          else await this.op("listInStoryScene", { list, key, place: Number(value) });
        } catch (error) {
          // Refused: the field keeps the draft, still unwritten, to correct or try again (the redraw keeps it).
          const field = input.isConnected ? input : this.field(name);
          if (field) {
            if (field.dataset.was === value) field.dataset.was = was;
            // A redraw while the write waited drew what is stored: the draft goes back, unless typed over since.
            if (field.value.trim() === field.dataset.was) field.value = value;
          }
          this.refused = true;
          throw error;
        }
      };
    }

    /** The new objective line ("3 Steal the plans !") is added to this story scene. */
    addObjectiveLine(input) {
      const objective = parseObjectiveLine(input.value);
      if (!objective) return;
      const typed = input.value;
      input.value = "";
      this.objectiveDraft = "";
      this.focusNext = 'input[name="objectiveLine"]';
      return this.run(async () => {
        try {
          await runPlanOp("addObjective", {
            journalId: this.missionId,
            id: newId(),
            sceneId: this.model?.intel ? null : this.sceneId,
            ...objective
          });
        } catch (error) {
          // Refused: the text comes back, unless another objective has been typed since.
          if (!this.objectiveDraft) this.objectiveDraft = typed;
          throw error;
        }
      });
    }

    key(event) {
      if (event.key !== "Enter" || event.isComposing) return;
      const input = event.target;
      if (input?.name === "objectiveLine") {
        event.preventDefault();
        return this.addObjectiveLine(input);
      }
      if (input?.matches?.("input[data-was]")) {
        event.preventDefault();
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }

    /**
     * Take a row off this story scene. In the story scene being played, a row that still counts is asked about
     * first (4.3). A removal a tick cannot put back leaves a line with Undo.
     */
    async unlist(list, key, name, { keepCounting = null, undo = true } = {}) {
      const record = editorWorld(this.missionId, this.sceneId)?.record,
        scene = record?.storyScenes?.[this.sceneId];
      if (!scene) return;
      if (keepCounting === null && this.model?.live && countsHere(record, this.sceneId, list, key)) {
        this.ask = { list, key, name };
        this.focusNext = '[data-action="editorAsk"]';
        return;
      }
      // The removal itself says what it took off (count, "may turn up" or place in the list) and what the row had
      // recorded before and after it, read inside the serialized write (null result: it was not listed).
      const removed = await this.op("listInStoryScene", { list, key, listed: false, keepCounting: !!keepCounting });
      if (removed && undo && !["objectives", "complications"].includes(list)) {
        this.removed = {
          list,
          key,
          name: name || loc`the row`,
          // After Undo the keyboard goes to the row put back (its Remove), where there is one.
          focus: `[data-action="editorUnlist"][data-list="${CSS.escape(list)}"][data-key="${CSS.escape(key)}"]`,
          // An Undo: a row listed again meanwhile keeps that listing as the other client left it.
          listing: { undo: true, ...removed }
        };
        this.focusNext = '[data-action="editorUndo"]';
      }
    }

    async addMap() {
      const listed = new Set(this.model?.maps.map(map => map.id)),
        maps = [...game.scenes].filter(map => !listed.has(map.id)).sort((a, b) => a.name.localeCompare(b.name));
      if (!maps.length) throw new Refusal(loc`Every map of this world is already linked here. Create one in Scenes.`);
      const options = maps.map(map => `<option value="${esc(map.id)}">${esc(map.name)}</option>`).join("");
      const chosen = await consoleDialog("input", {
        window: { title: loc`Add a map` },
        content: `<label>${esc(loc`Map`)} <select name="mapId" autofocus>${options}</select></label>
          <p class="hint">${esc(loc`The first map linked is the main one: Start and Next story scene view it.`)}</p>`,
        ok: { label: loc`Link map` },
        rejectClose: false
      });
      if (chosen?.mapId) await this.op("listInStoryScene", { list: "maps", key: chosen.mapId });
    }

    /** Something dropped on the editor: a map, an NPC, or (in the Intel Phase) a handout. */
    dropped(event) {
      const data = safe(() => foundry.applications.ux.TextEditor.implementation.getDragEventData(event), null);
      if (!data?.uuid) return;
      event.preventDefault();
      return this.interact(async () => {
        if (data.type === "Scene") {
          const map = await fromUuid(data.uuid);
          if (!map?.id || map.pack) throw new Refusal(loc`Import that map into the world first.`);
          return this.op("listInStoryScene", { list: "maps", key: map.id });
        }
        if (data.type === "Actor") {
          const actor = await fromUuid(data.uuid);
          if (actor?.type !== "npc") throw new Refusal(loc`Only an NPC is listed as an antagonist.`);
          return addAntagonistDialog({ missionId: this.missionId, sceneId: this.sceneId, uuid: actor.uuid });
        }
        if (["JournalEntry", "JournalEntryPage"].includes(data.type)) {
          if (!this.model?.intel) throw new Refusal(loc`Handouts are listed in the Intel Phase.`);
          return this.op("listInStoryScene", { list: "handouts", key: data.uuid });
        }
        throw new Refusal(loc`Drop a map, an NPC or a handout here.`);
      });
    }

    /**
     * Place on map… (the only placing path in Prep): the editor steps aside, the main map is viewed and Add NPC to
     * scene opens for this NPC; the editor comes back with the keyboard on the row.
     */
    async place(key) {
      const row = this.model?.antagonists.find(entry => entry.key === key),
        mapId = this.model?.maps.find(map => map.main)?.id,
        map = mapId ? game.scenes.get(mapId) : null;
      if (!row?.canPlace || !map) throw new Refusal(row?.placeHint || loc`Link a map first`);
      const { addNpcToScene } = await import("../../../add-npc.mjs");
      await this.minimize();
      try {
        if (canvas?.scene?.id !== map.id) await map.view();
        // A token's own actor is not in Add NPC to scene's list: its base NPC is placed instead.
        const uuid = placedUuid(row);
        // The actor may have been deleted since the editor was drawn: the picker must not fall back to another NPC.
        if (!(await fromUuid(uuid).catch(() => null))) throw new Refusal(loc`Its NPC actor was deleted`);
        await addNpcToScene({ uuid, copies: row.place, hidden: true });
      } finally {
        // The editor may have been closed while the placement was open.
        if (this.rendered) await this.maximize();
        this.focusNext = `[data-action="editorPlace"][data-key="${CSS.escape(key)}"]`;
      }
    }

    /** The story scene's notes page (the Briefing, for the Intel Phase): made on first use, then opened. */
    async openNotes() {
      const journal = game.journal.get(this.missionId);
      if (!journal) throw new Refusal(loc`That mission's journal is gone.`);
      let page = this.model?.notes.pageId ? (journal.pages.get(this.model.notes.pageId) ?? null) : null;
      // Captured before any await: a redraw meanwhile may already show another GC's new page.
      const stored = this.model?.notes.pageId || null,
        missing = stored && !journal.pages.get(stored) ? stored : null;
      if (!page) {
        // The story scene was deleted meanwhile: no page is made for it.
        if (!this.model) throw new Refusal(loc`This story scene is no longer in the plan.`);
        const name = this.model?.intel ? loc`Briefing` : this.model?.title || this.model?.name || loc`Story scene`;
        [page] = await journal.createEmbeddedDocuments("JournalEntryPage", [{ name, type: "text" }]);
        // Two GCs opening the notes at once: the first page written down is the one both use; the other is removed.
        const claim = gone => this.op("claimNotesPage", { pageId: page.id, gone });
        let kept;
        try {
          kept = await claim(missing);
          // The page recorded was deleted meanwhile: this one takes its place.
          if (kept?.pageId && kept.pageId !== page.id && !journal.pages.get(kept.pageId))
            kept = await claim(kept.pageId);
        } catch (error) {
          // Not recorded (the story scene went, say): the empty page is not left behind.
          await page.delete().catch(() => {});
          throw error;
        }
        if (kept?.pageId && kept.pageId !== page.id && journal.pages.get(kept.pageId)) {
          await page.delete().catch(() => {});
          page = journal.pages.get(kept.pageId);
        }
      }
      await journal.sheet.render(true, { pageId: page.id });
    }

    /** Show the Briefing or a handout to the players: readable from now on, and opened on their screens. */
    async show({ page: pageId, key: uuid }) {
      const journal = game.journal.get(this.missionId);
      const doc = pageId ? journal?.pages.get(pageId) : await Promise.resolve(fromUuid(uuid)).catch(() => null);
      if (!doc) throw new Refusal(loc`That page is gone.`);
      // One page at a time: a whole journal may hold pages that are the GC's alone (its notes, say).
      if (doc.documentName !== "JournalEntryPage")
        throw new Refusal(loc`Link the page to show, not the whole journal: a journal may hold the GC's own pages.`);
      const pages = [doc];
      const { showToPlayers } = await import("../../ownership.mjs"),
        { isWorldMissionJournal } = await import("../../access.mjs");
      let shown = 0;
      for (const page of pages) {
        // A mission journal's page follows the mission sharing rule (#481). A page of an ordinary world journal is
        // shown as core's Show Players does (its own ownership only), so its sibling pages keep what they had.
        if (isWorldMissionJournal(page.parent)) {
          if (await showToPlayers(page)) shown += 1;
        } else if (page.documentName === "JournalEntryPage" && !page.pack && page.parent && !page.parent.pack) {
          // Readable from now on: unless players already read it by default (its own default, or its journal's when
          // it inherits), the page's own default becomes Observer. Only this page changes; its siblings and their
          // inheritance are left as they are. Then it is opened on the players' screens.
          const observer = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER,
            own = Number(page.ownership?.default),
            level = own === CONST.DOCUMENT_OWNERSHIP_LEVELS.INHERIT ? Number(page.parent.ownership?.default) : own;
          if (!(level >= observer)) {
            // Breaking inheritance keeps every player's higher level from the journal (an owner stays owner).
            const kept = {};
            if (own === CONST.DOCUMENT_OWNERSHIP_LEVELS.INHERIT)
              for (const [id, value] of Object.entries(page.parent.ownership ?? {}))
                if (id !== "default" && Number(value) > observer && !Object.hasOwn(page.ownership ?? {}, id))
                  kept[`ownership.${id}`] = Number(value);
            await page.update({ "ownership.default": observer, ...kept });
          }
          await game.journal.constructor.show(page, { force: false });
          shown += 1;
        }
      }
      if (!shown) throw new Refusal(loc`${doc.name} could not be shown: it is not a journal page of this world.`);
      // Said as it now is: a player's own "None" on the page keeps it from them, and Show does not override that.
      const line = shownLine([doc]);
      if (!line)
        throw new Refusal(
          loc`${doc.name} was opened, but no player can read it: a player's own setting on it keeps it hidden.`
        );
      ui.notifications.info(loc`${doc.name}: ${line}.`);
    }

    /**
     * Close and Esc write the field being typed in first (6.4). A write refused then keeps the editor open with the
     * draft in its field, to correct or try again; a second Close straight after closes without it.
     */
    async close(options) {
      const again = this.keptOpen;
      this.keptOpen = false;
      this.refused = false;
      // Any field holding a draft, a text or a count, is written before the window goes (one whose earlier write
      // was refused too). Only a field holding something other than what is stored writes: ticks and choices wrote
      // when changed.
      for (const input of this.element?.querySelectorAll("input[data-was]") ?? [])
        if (typedField(input) && input.value.trim() !== input.dataset.was) this.commitText(input);
      this.writeDeferred();
      await this.queue;
      if (this.refused && !again && this.rendered) {
        this.keptOpen = true;
        return this;
      }
      editors.delete(editorKey(this.missionId, this.sceneId));
      return super.close(options);
    }
  };
  return Editor;
}

/** A selector that finds a control of the editor again after a redraw. */
function selectorOf(target) {
  if (target.name) {
    const key = target.dataset.key ? `[data-key="${CSS.escape(target.dataset.key)}"]` : "";
    const value = target.type === "radio" ? `[value="${CSS.escape(target.value)}"]` : "";
    return `[name="${CSS.escape(target.name)}"]${key}${value}`;
  }
  const { action, key, list, answer, page } = target.dataset;
  if (!action) return null;
  return (
    `[data-action="${CSS.escape(action)}"]` +
    (page ? `[data-page="${CSS.escape(page)}"]` : "") +
    (list ? `[data-list="${CSS.escape(list)}"]` : "") +
    (key ? `[data-key="${CSS.escape(key)}"]` : "") +
    (answer ? `[data-answer="${CSS.escape(answer)}"]` : "")
  );
}

/**
 * Open a story scene's editor, or bring the one already open to the front.
 * @param {{ missionId: string, sceneId: string, at?: string|null }} where
 */
export async function openStoryScene({ missionId, sceneId, at = null } = {}) {
  const found = editorWorld(missionId, sceneId);
  if (!found?.record.storyScenes?.[sceneId]) throw new Refusal(loc`That story scene is no longer in the plan.`);
  const key = editorKey(missionId, sceneId);
  let editor = editors.get(key);
  if (!editor) {
    editor = new (editorClass())({ missionId, sceneId });
    editors.set(key, editor);
  }
  editor.focusNext = AT[at] ?? (editor.rendered ? null : 'input[name="title"]');
  await editor.render({ force: true });
  editor.bringToFront?.();
  return editor;
}

/** A change to a mission anywhere redraws its open editors; one whose story scene is gone says so. */
export function refreshStorySceneEditors(missionId = null) {
  for (const editor of editors.values())
    if (editor.rendered && (!missionId || editor.missionId === missionId)) editor.run(() => {});
}

/** The open editors, for tests. */
export const openEditors = () => [...editors.values()];
