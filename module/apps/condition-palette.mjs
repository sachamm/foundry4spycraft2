import { loc } from "../i18n.mjs";
import { announce } from "../announcements.mjs";
import { Refusal } from "../error-notices.mjs";
import { applyPalette, canUse, conditionName, gradeLabel, scopeFor } from "./hud-operations.mjs";
import { combatStamp } from "./turn-guard.mjs";
import { shakenStateFromActor } from "../rules/shaken.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { conditionTags } from "./gc/console-turn.mjs";
import { combatantName } from "./token-labels.mjs";
import { withUndo } from "./undo.mjs";

const defaults = ["flat-footed", "vulnerable", "stunned", "bleeding", "dazed"];
const groups = () => [
  [loc`Movement and restraint`, "bound held pinned entangled paralyzed reeling"],
  [loc`Awareness and defense`, "flat-footed vulnerable helpless hidden blind deaf mute stunned dazed"],
  [loc`Health`, "bleeding sickened nauseated fatigued exhausted unconscious dying drunk sleep"],
  [loc`Mind and morale`, "enraged baffled incompetent fixated frightened terrified frenzied"]
];
export function registerFavorites() {
  game.settings.register("spycraft2", "conditionFavorites", {
    scope: "client",
    config: false,
    type: Array,
    onChange: refreshPalettes,
    default: defaults
  });
}
const mountedPalettes = new Set();
const paletteCleanupDocs = new WeakSet();

function prunePalettes() {
  for (const el of mountedPalettes) {
    if (!el?.isConnected || !el.ownerDocument?.defaultView) mountedPalettes.delete(el);
  }
}

export function mountedPaletteCount() {
  prunePalettes();
  return mountedPalettes.size;
}

function trackPaletteRoot(root) {
  prunePalettes();
  mountedPalettes.add(root);
  const doc = root?.ownerDocument;
  const win = doc?.defaultView;
  if (!doc || doc === globalThis.document || !win?.addEventListener || paletteCleanupDocs.has(doc)) return;
  paletteCleanupDocs.add(doc);
  const cleanup = () => {
    for (const el of mountedPalettes) {
      if (el.ownerDocument === doc || !el.isConnected || !el.ownerDocument?.defaultView) mountedPalettes.delete(el);
    }
    paletteCleanupDocs.delete(doc);
  };
  win.addEventListener("pagehide", cleanup, { once: true });
}

export function refreshPalettes() {
  prunePalettes();
  const roots = new Set(globalThis.document?.querySelectorAll(".sc2-conditions") ?? []);
  for (const el of mountedPalettes) roots.add(el);
  for (const el of roots) {
    const win = el.ownerDocument?.defaultView;
    if (!win?.Event) {
      mountedPalettes.delete(el);
      continue;
    }
    el.dispatchEvent(new win.Event("sc2refresh"));
  }
  syncCompactDrawers();
}
export function node(parent, tag, text = "", className = "") {
  const el = parent.ownerDocument.createElement(tag);
  el.className = className;
  el.textContent = text;
  parent.append(el);
  return el;
}
export function button(parent, label, run, reason = "") {
  const b = node(parent, "button", label, "sc2-action");
  b.type = "button";
  if (reason) {
    b.setAttribute("aria-disabled", "true");
    b.setAttribute("aria-description", reason);
    b.dataset.tooltip = reason;
  }
  b.addEventListener("click", async e => {
    e.stopPropagation();
    if (b.getAttribute("aria-disabled") === "true")
      return void ui.notifications.info(b.getAttribute("aria-description"));
    if (b.ariaBusy === "true") return;
    b.ariaBusy = "true";
    try {
      await run(e, b);
    } catch (err) {
      ui.notifications.warn(err.message);
    } finally {
      b.ariaBusy = "false";
    }
  });
  return b;
}

// Native top layer escapes the token's zoom transform and the sidebar's scroll clipping.
export function place(panel, anchor) {
  if (!anchor?.isConnected) return;
  const { innerWidth: w, innerHeight: h } = panel.ownerDocument.defaultView;
  const a = anchor.getBoundingClientRect(),
    { width, height } = panel.getBoundingClientRect();
  const x = a.right + width + 10 <= w ? a.right + 6 : a.left - width - 6;
  panel.style.left = Math.max(4, Math.min(x, w - width - 4)) + "px";
  panel.style.top = Math.max(4, Math.min(a.top, h - height - 4)) + "px";
}
export function drawer(anchor, build) {
  const parent = anchor.closest(".sc2-hud-tools");
  parent.querySelector(".sc2-drawer")?.remove();
  const panel = node(parent, "div", "", "spycraft2 sc2-hud-tools sc2-drawer");
  panel.popover = "auto";
  anchor.setAttribute("aria-expanded", "true");
  panel.addEventListener("toggle", e => {
    if (e.newState === "closed") {
      anchor.setAttribute("aria-expanded", "false");
      panel.remove();
    }
  });
  panel.addEventListener("keydown", e => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      panel.hidePopover();
      anchor.focus();
    }
  });
  panel.addEventListener("click", e => e.stopPropagation());
  build(panel);
  panel.showPopover({ source: anchor });
  place(panel, anchor);
  panel.querySelector("input,button,select")?.focus({ preventScroll: true });
  return panel;
}

// Persistent compact drawer sessions per Document so tracker/console redraws never tear down an open popover.
const activeCompactDrawers = new WeakMap();
const allCompactSessions = new Set();

function resolveThemeClass(element) {
  const themed = element?.closest?.(".theme-dark, .theme-light");
  if (themed) return themed.classList.contains("theme-dark") ? "theme-dark" : "theme-light";
  const doc = element?.ownerDocument;
  const iface = doc?.getElementById?.("interface");
  if (iface?.classList?.contains("theme-dark")) return "theme-dark";
  if (iface?.classList?.contains("theme-light")) return "theme-light";
  return doc?.body?.classList?.contains("theme-dark") ? "theme-dark" : "theme-light";
}

function captureDrawerFocus(panel) {
  const active = panel.ownerDocument?.activeElement;
  if (!active || !panel.contains(active)) return null;
  if (active.matches?.('input[type="search"]')) {
    return {
      kind: "search",
      start: active.selectionStart,
      end: active.selectionEnd
    };
  }
  if (active.matches?.(".sc2-favorites select")) {
    const selects = [...panel.querySelectorAll(".sc2-favorites select")];
    return { kind: "favSelect", index: selects.indexOf(active) };
  }
  if (active.dataset?.presetDuration) {
    return { kind: "preset", duration: active.dataset.presetDuration };
  }
  if (active.dataset?.activeConditionId) {
    const buttons = [...panel.querySelectorAll(".sc2-condition-active button[data-active-condition-id]")];
    return {
      kind: "activeCondition",
      id: active.dataset.activeConditionId,
      index: buttons.indexOf(active)
    };
  }
  if (active.dataset?.conditionId) {
    return {
      kind: "condition",
      id: active.dataset.conditionId,
      action: active.dataset.conditionAction ?? "",
      inFav: !!active.closest(".sc2-condition-favorites")
    };
  }
  return { kind: "label", label: active.getAttribute("aria-label") || active.textContent };
}

function restoreDrawerFocus(panel, saved, getAnchor = null) {
  if (!saved) return;
  if (saved.kind === "activeEmpty") {
    const anchor = getAnchor?.();
    if (anchor?.isConnected) {
      anchor.focus({ preventScroll: true });
      return;
    }
    panel.querySelector("input,button,select")?.focus({ preventScroll: true });
    return;
  }
  let target = null;
  if (saved.kind === "search") {
    target = panel.querySelector('input[type="search"]');
    if (target) {
      target.focus({ preventScroll: true });
      if (Number.isInteger(saved.start) && Number.isInteger(saved.end)) {
        try {
          target.setSelectionRange(saved.start, saved.end);
        } catch {
          /* non-selectable input */
        }
      }
      return;
    }
  } else if (saved.kind === "activeCondition") {
    const activeButtons = [...panel.querySelectorAll(".sc2-condition-active button[data-active-condition-id]")];
    target =
      panel.querySelector(`.sc2-condition-active button[data-active-condition-id="${CSS.escape(saved.id)}"]`) ??
      (activeButtons.length ? activeButtons[Math.min(Math.max(0, saved.index ?? 0), activeButtons.length - 1)] : null);
    if (!target) {
      const anchor = getAnchor?.();
      if (anchor?.isConnected) {
        anchor.focus({ preventScroll: true });
        return;
      }
    }
  } else if (saved.kind === "preset") {
    target = panel.querySelector(`.sc2-presets button[data-preset-duration="${CSS.escape(saved.duration)}"]`);
  } else if (saved.kind === "favSelect") {
    target = panel.querySelectorAll(".sc2-favorites select")[saved.index] ?? null;
  } else if (saved.kind === "condition") {
    const scope = saved.inFav ? (panel.querySelector(".sc2-condition-favorites") ?? panel) : panel;
    const selector = `button[data-condition-id="${CSS.escape(saved.id)}"]${
      saved.action ? `[data-condition-action="${CSS.escape(saved.action)}"]` : ""
    }`;
    target =
      scope.querySelector(selector) ?? panel.querySelector(`button[data-condition-id="${CSS.escape(saved.id)}"]`);
  } else if (saved.kind === "label") {
    target = [...panel.querySelectorAll("button")].find(
      el => (el.getAttribute("aria-label") || el.textContent) === saved.label
    );
  }
  (target ?? panel.querySelector("button,input,select"))?.focus({ preventScroll: true });
}

export function closeCompactDrawer(doc = globalThis.document) {
  const session = doc ? activeCompactDrawers.get(doc) : null;
  session?.close();
}

export function syncCompactDrawers(combat = globalThis.game?.combat, changedDoc = null) {
  for (const session of [...allCompactSessions]) {
    if (changedDoc && !session.isRelevant(changedDoc)) continue;
    const liveCombat = session.combatId ? (globalThis.game?.combats?.get?.(session.combatId) ?? null) : combat;
    session.sync(liveCombat);
  }
}

const selection = () => (game.settings.get("core", "noCanvas") ? [] : (globalThis.canvas?.tokens?.controlled ?? []));
const signature = tokens => JSON.stringify(tokens.map(t => [t.document?.uuid ?? t.id, t.actor?.uuid]).sort());
export function mountPalette(
  parent,
  actor,
  valid = () => true,
  state = {},
  { compact = false, combatantId = "", combatId = "", consoleRow = false, containerId = "" } = {}
) {
  parent.querySelector(":scope > .sc2-conditions")?.remove();
  if (!canUse(actor)) return;
  const root = node(
    parent,
    "div",
    "",
    compact ? "spycraft2 sc2-hud-tools sc2-conditions sc2-conditions-compact" : "spycraft2 sc2-hud-tools sc2-conditions"
  );
  if (consoleRow) {
    const count = parent.querySelector(":scope > .gc-row-count");
    if (count) parent.insertBefore(root, count);
  }
  trackPaletteRoot(root);
  root.addEventListener("sc2refresh", () => {
    all = false;
    if (!canUse(actor) || !valid()) {
      mountedPalettes.delete(root);
      root.remove();
    } else render();
  });
  root.addEventListener("dblclick", e => e.stopPropagation());
  const choices = groups().map(([label, ids]) => [
    label,
    ids.split(" ").filter(id => CONFIG.statusEffects.some(e => e.id === id))
  ]);
  const ids = choices.flatMap(([, list]) => list);
  let all = !!state.selection;
  function renderDrawerBody(
    panel,
    getAnchor,
    { includeQuickControls = false, actingMore = false, isStillValid = valid, onRebuilt = null } = {}
  ) {
    const tokens = selection(),
      key = signature(tokens);
    if (tokens.length < 2 || key !== state.selection || !tokens.every(t => canUse(t.actor))) all = false;
    if (!all) state.selection = null;
    const validate = () => {
      if (!canUse(actor) || !isStillValid() || signature(selection()) !== key)
        throw new Refusal(loc`Selection changed. Choose again.`);
    };
    const scope = scopeFor(actor, tokens, all);
    const favorites = [...new Set([...game.settings.get("spycraft2", "conditionFavorites"), ...defaults])]
      .filter(id => ids.includes(id))
      .slice(0, 5);
    const current = ids.filter(id => actor.statuses.has(id));
    const rebuildPreservingState = (overrideFocus = null) => {
      if (!panel.isConnected) return;
      const savedFocus = overrideFocus ?? captureDrawerFocus(panel);
      const scrollTop = panel.scrollTop;
      const query = panel.querySelector('input[type="search"]')?.value ?? "";
      const editingFavs = !!panel.querySelector(".sc2-favorites");
      const favValues = [...panel.querySelectorAll(".sc2-favorites select")].map(s => s.value);
      const openPresetId =
        panel.querySelector(".sc2-presets")?.closest(".sc2-condition-row")?.querySelector("button[data-preset-for]")
          ?.dataset?.presetFor ?? "";
      panel.replaceChildren();
      renderDrawerBody(panel, getAnchor, { includeQuickControls, actingMore, isStillValid, onRebuilt });
      const searchInput = panel.querySelector('input[type="search"]');
      if (searchInput && query) {
        searchInput.value = query;
        searchInput.dispatchEvent(new panel.ownerDocument.defaultView.Event("input"));
      }
      if (editingFavs) {
        panel.querySelector("[data-edit-favorites]")?.click();
        panel.querySelectorAll(".sc2-favorites select").forEach((s, i) => {
          if (favValues[i] !== undefined) s.value = favValues[i];
        });
      }
      if (openPresetId) {
        const presetTrigger = panel.querySelector(
          `button[data-preset-for="${CSS.escape(openPresetId)}"]:not([aria-disabled="true"])`
        );
        presetTrigger?.click();
      }
      panel.scrollTop = scrollTop;
      const liveAnchor = getAnchor();
      if (liveAnchor) place(panel, liveAnchor);
      restoreDrawerFocus(panel, savedFocus, getAnchor);
      onRebuilt?.();
    };
    const applyInPanel = async (op, b) => {
      if (!panel.isConnected) return;
      const savedFocus = captureDrawerFocus(panel) ?? {
        kind: b.dataset?.conditionId ? "condition" : "label",
        id: b.dataset?.conditionId ?? "",
        action: b.dataset?.conditionAction ?? "",
        inFav: !!b.closest(".sc2-condition-favorites"),
        label: b.getAttribute("aria-label") || b.textContent
      };
      await applyPalette(scope, op, validate);
      if (op.delta)
        announce([...new Set(scope.map(row => gradeLabel(row.actor)))].join(", "), { doc: panel.ownerDocument });
      if (!panel.isConnected) return;
      if (!canUse(actor) || !isStillValid()) {
        panel.hidePopover?.();
        return;
      }
      if (!includeQuickControls && root.isConnected) {
        // Keep the Token HUD's inline Shaken readout and favorite toggles in sync without closing its open drawer.
        const status = root.querySelector(':scope > [role="status"]');
        if (status) status.textContent = [...new Set(scope.map(row => gradeLabel(row.actor)))].join(", ");
        for (const favBtn of root.querySelectorAll(":scope > button[data-condition-id]")) {
          const cid = favBtn.dataset.conditionId;
          if (!cid || favBtn.dataset.conditionAction) continue;
          const activeNow = actor.statuses.has(cid);
          const cname = conditionName(cid);
          favBtn.setAttribute("aria-pressed", String(activeNow));
          favBtn.setAttribute("aria-label", activeNow ? loc`Remove ${cname}` : loc`Apply ${cname}`);
        }
      }
      rebuildPreservingState(savedFocus);
    };
    const actionInPanel = (container, id, active, short = false) => {
      const name = conditionName(id);
      const label = active ? loc`Apply ${name}` : loc`Remove ${name}`;
      const b = button(container, short ? name : label, (_, b) => applyInPanel({ id, active }, b));
      b.setAttribute("aria-label", label);
      b.dataset.conditionId = id;
      if (short) b.setAttribute("aria-pressed", String(!active));
      else b.dataset.conditionAction = active ? "apply" : "remove";
    };
    const pairInPanel = (container, id) => {
      if (all) {
        actionInPanel(container, id, true);
        actionInPanel(container, id, false);
      } else actionInPanel(container, id, !current.includes(id), true);
    };
    if (actingMore) {
      const activeTags = conditionTags(actor);
      if (activeTags.length) {
        const activeRow = node(panel, "div", "", "sc2-condition-active");
        activeRow.setAttribute("role", "group");
        activeRow.setAttribute("aria-label", loc`Active now`);
        node(activeRow, "strong", loc`Active now`, "sc2-condition-active-label");
        for (const [index, tag] of activeTags.entries()) {
          const text = tag.left ? `${tag.name} · ${tag.left}` : tag.name;
          const b = button(activeRow, text, async () => {
            if (!panel.isConnected) return;
            if (!canUse(actor) || !isStillValid())
              throw new Refusal(loc`You no longer have permission for this action.`);
            if (actor.statuses?.has(tag.id)) {
              const liveCombat = combatId
                ? (globalThis.game?.combats?.get?.(combatId) ?? globalThis.game?.combat)
                : globalThis.game?.combat;
              const combatant = liveCombat?.combatants?.get?.(combatantId);
              const who = combatant ? combatantName(combatant) : actor.name;
              await withUndo([actor], loc`Remove ${tag.name}: ${who}`, () =>
                setConditionStatus(actor, tag.id, false, { label: tag.name })
              );
            }
            if (!panel.isConnected) return;
            if (!canUse(actor) || !isStillValid()) {
              panel.hidePopover?.();
              return;
            }
            const remaining = conditionTags(actor);
            const nextFocus = remaining.length
              ? {
                  kind: "activeCondition",
                  id: remaining[Math.min(index, remaining.length - 1)].id,
                  index: Math.min(index, remaining.length - 1)
                }
              : { kind: "activeEmpty" };
            rebuildPreservingState(nextFocus);
          });
          b.dataset.activeConditionId = tag.id;
          b.setAttribute("aria-label", tag.remove);
          b.dataset.tooltip = tag.remove;
        }
      }
    }
    if (includeQuickControls) {
      if (tokens.length > 1) {
        const banner = node(panel, "div", "", "sc2-scope");
        const reason = tokens.every(t => canUse(t.actor)) ? "" : loc`Choose only tokens you own.`;
        const toggle = button(
          banner,
          all ? loc`Applying to ${tokens.length} selected tokens` : loc`This token only`,
          () => {
            all = !all;
            state.selection = all ? key : null;
            rebuildPreservingState({
              kind: "label",
              label: all ? loc`Applying to ${tokens.length} selected tokens` : loc`This token only`
            });
          },
          all ? "" : reason
        );
        toggle.setAttribute("aria-pressed", String(all));
        if (!reason && !all && tokens.some(t => t.actor === actor && t.document?.actorLink))
          toggle.dataset.tooltip = loc`Linked tokens share this actor’s conditions.`;
      }
      const shakenRow = node(panel, "div", "", "sc2-condition-shaken");
      const grades = scope.map(r => shakenStateFromActor(r.actor).grade);
      const step = (delta, label) => {
        const reason = grades.every(n => n === (delta > 0 ? 4 : 0)) ? loc`Shaken is at its limit.` : "";
        button(shakenRow, delta > 0 ? "+" : "−", (_, b) => applyInPanel({ delta }, b), reason).setAttribute(
          "aria-label",
          label
        );
      };
      step(-1, loc`Decrease Shaken`);
      const live = node(shakenRow, "span", [...new Set(scope.map(row => gradeLabel(row.actor)))].join(", "));
      live.setAttribute("role", "status");
      step(1, loc`Increase Shaken`);
      const favRow = node(panel, "div", "", "sc2-condition-favorites");
      for (const id of new Set([...current, ...favorites])) pairInPanel(favRow, id);
    }
    const search = node(panel, "input");
    search.type = "search";
    search.placeholder = loc`Find a condition`;
    search.setAttribute("aria-label", search.placeholder);
    const configure = button(panel, loc`Edit favorites`, () => {
      const form = node(panel, "div", "", "sc2-favorites");
      configure.hidden = true;
      const selects = favorites.map((id, i) => {
        const select = node(form, "select");
        select.setAttribute("aria-label", loc`Favorite ${i + 1}`);
        for (const key of ids) node(select, "option", conditionName(key)).value = key;
        select.value = id;
        return select;
      });
      button(form, loc`Save favorites`, async () => {
        const values = selects.map(s => s.value);
        if (new Set(values).size !== 5) throw new Refusal(loc`Choose five different conditions.`);
        // Close the editor before saving so settings onChange -> syncCompactDrawers does not reopen it.
        form.remove();
        configure.hidden = false;
        await game.settings.set("spycraft2", "conditionFavorites", values);
        if (includeQuickControls && panel.isConnected) {
          rebuildPreservingState({ kind: "search" });
        } else render();
      });
      selects[0].focus();
      const liveAnchor = getAnchor();
      if (liveAnchor) place(panel, liveAnchor);
    });
    configure.dataset.editFavorites = "";
    const list = node(panel, "div", "", "sc2-condition-list");
    function filter() {
      list.replaceChildren();
      for (const [label, items] of choices) {
        const visible = items.filter(id =>
          conditionName(id).toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase())
        );
        if (!visible.length) continue;
        const group = node(list, "section");
        node(group, "strong", label);
        for (const id of visible) {
          const row = node(group, "div", "", "sc2-condition-row");
          pairInPanel(row, id);
          const timed = button(
            row,
            loc`Time…`,
            () => {
              panel.querySelector(".sc2-presets")?.remove();
              const presets = node(row, "div", "", "sc2-presets");
              for (const [duration, title] of [
                ["round", loc`1 round`],
                ["three", loc`3 rounds`],
                ["minute", loc`1 minute`]
              ]) {
                const presetBtn = button(presets, title, (_, b) => applyInPanel({ id, active: true, duration }, b));
                presetBtn.dataset.presetDuration = duration;
              }
              presets.firstChild.focus();
              const liveAnchor = getAnchor();
              if (liveAnchor) place(panel, liveAnchor);
            },
            scope.some(row => row.actor.statuses.has(id))
              ? loc`Remove the existing condition before applying a timer.`
              : ""
          );
          timed.dataset.presetFor = id;
          timed.setAttribute("aria-label", loc`Apply ${conditionName(id)} for a duration`);
        }
      }
      const liveAnchor = getAnchor();
      if (panel.isConnected && panel.matches(":popover-open") && liveAnchor) place(panel, liveAnchor);
    }
    search.addEventListener("input", filter);
    filter();
    return rebuildPreservingState;
  }
  function openCompactDrawer(anchor, { actingMore = false } = {}) {
    const doc = anchor.ownerDocument;
    const existing = activeCompactDrawers.get(doc);
    if (
      existing &&
      existing.combatantId === combatantId &&
      existing.containerId === containerId &&
      existing.consoleRow === consoleRow &&
      Boolean(existing.actingMore) === actingMore
    ) {
      existing.close({ restoreFocus: true });
      return null;
    }
    existing?.close();
    const themeClass = resolveThemeClass(anchor);
    const panel = node(doc.body, "div", "", `spycraft2 sc2-hud-tools sc2-drawer sc2-compact-drawer ${themeClass}`);
    panel.popover = "auto";
    let currentValid = valid;
    const findAnchor = () => {
      const container = containerId ? doc.getElementById?.(containerId) : null;
      const scope = container ?? doc;
      if (actingMore) {
        return (
          scope.querySelector(`button[data-action="actingConditions"][data-combatant="${CSS.escape(combatantId)}"]`) ??
          scope.querySelector(`.gc-acting button.gc-condition[data-combatant="${CSS.escape(combatantId)}"]`) ??
          scope.querySelector(
            `.gc-combat-rows button[data-action="openConditions"][data-combatant="${CSS.escape(combatantId)}"]`
          ) ??
          (anchor.isConnected ? anchor : null)
        );
      }
      if (consoleRow) {
        return (
          scope.querySelector(
            `.gc-combat-rows button[data-action="openConditions"][data-combatant="${CSS.escape(combatantId)}"]`
          ) ?? (anchor.isConnected ? anchor : null)
        );
      }
      return (
        scope.querySelector(
          `.combatant[data-combatant-id="${CSS.escape(combatantId)}"] button[data-action="openConditions"]`
        ) ?? (anchor.isConnected ? anchor : null)
      );
    };
    let closed = false;
    const close = ({ restoreFocus = false } = {}) => {
      if (closed) return;
      closed = true;
      if (activeCompactDrawers.get(doc) === session) activeCompactDrawers.delete(doc);
      allCompactSessions.delete(session);
      const liveAnchor = findAnchor();
      liveAnchor?.setAttribute("aria-expanded", "false");
      if (panel.matches?.(":popover-open")) {
        try {
          panel.hidePopover();
        } catch {
          /* already closed */
        }
      }
      panel.remove();
      if (restoreFocus) liveAnchor?.focus?.({ preventScroll: true });
    };
    const isStillValid = () => {
      if (!canUse(actor) || !currentValid()) return false;
      if (combatId) {
        const liveCombat = globalThis.game?.combats?.get?.(combatId) ?? globalThis.game?.combat;
        if (!liveCombat || liveCombat.id !== combatId) return false;
        const entry = liveCombat.combatants?.get?.(combatantId);
        if (!entry || entry.actor !== actor || (entry.hidden && !globalThis.game?.user?.isGM)) return false;
      }
      return true;
    };
    const stateKey = () => {
      const tokens = selection();
      const stamps = all && tokens.length > 1 ? tokens.map(t => combatStamp(t.actor)) : [combatStamp(actor)];
      return JSON.stringify([
        actor.isOwner === true,
        [...(actor.statuses ?? [])].sort(),
        shakenStateFromActor(actor).grade,
        game.settings.get("spycraft2", "conditionFavorites") ?? [],
        signature(tokens),
        all,
        stamps
      ]);
    };
    let lastStateKey = "";
    const rebuild = renderDrawerBody(panel, findAnchor, {
      includeQuickControls: true,
      actingMore,
      isStillValid,
      onRebuilt: () => {
        lastStateKey = stateKey();
      }
    });
    lastStateKey = stateKey();
    const session = {
      panel,
      combatantId,
      combatId,
      actor,
      consoleRow,
      actingMore,
      containerId,
      close,
      isRelevant(changedDoc) {
        const docName = changedDoc?.documentName;
        if (docName === "Item" || docName === "ActiveEffect") return changedDoc.parent === actor;
        if (docName === "Actor") return changedDoc === actor;
        if (docName === "Combatant") return changedDoc.id === combatantId || changedDoc.parent?.id === combatId;
        if (docName === "Combat") return !combatId || changedDoc.id === combatId;
        return true;
      },
      sync(nextCombat, nextValid = null) {
        if (nextValid) currentValid = nextValid;
        const liveCombat =
          nextCombat !== undefined
            ? nextCombat
            : combatId
              ? globalThis.game?.combats?.get?.(combatId)
              : globalThis.game?.combat;
        const entry = liveCombat?.combatants?.get?.(combatantId);
        const validNow =
          panel.isConnected &&
          (!combatId || (liveCombat && liveCombat.id === combatId)) &&
          !!entry &&
          entry.actor === actor &&
          canUse(actor) &&
          (!entry.hidden || globalThis.game?.user?.isGM) &&
          currentValid();
        if (!validNow) {
          close();
          return;
        }
        const liveAnchor = findAnchor();
        if (!liveAnchor) {
          close();
          return;
        }
        liveAnchor.setAttribute("aria-expanded", "true");
        panel.classList.remove("theme-dark", "theme-light");
        panel.classList.add(resolveThemeClass(liveAnchor));
        place(panel, liveAnchor);
        const nextKey = stateKey();
        if (nextKey !== lastStateKey) {
          lastStateKey = nextKey;
          rebuild();
        }
      }
    };
    activeCompactDrawers.set(doc, session);
    allCompactSessions.add(session);
    anchor.setAttribute("aria-expanded", "true");
    panel.addEventListener("toggle", e => {
      if (e.newState === "closed") close();
    });
    panel.addEventListener("keydown", e => {
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        close({ restoreFocus: true });
      }
    });
    panel.addEventListener("click", e => e.stopPropagation());
    panel.showPopover({ source: anchor });
    place(panel, anchor);
    panel.querySelector("input,button,select")?.focus({ preventScroll: true });
    return panel;
  }
  function render() {
    root.replaceChildren();
    if (compact) {
      const open = button(root, loc`Conditions`, (_, b) => {
        if (b._sc2ToggleClosing) {
          b._sc2ToggleClosing = false;
          const stillOpen = activeCompactDrawers.get(b.ownerDocument);
          if (
            stillOpen &&
            stillOpen.combatantId === combatantId &&
            stillOpen.containerId === containerId &&
            stillOpen.consoleRow === consoleRow
          )
            stillOpen.close({ restoreFocus: true });
          return;
        }
        openCompactDrawer(b);
      });
      open.addEventListener("pointerdown", () => {
        const existing = activeCompactDrawers.get(open.ownerDocument);
        open._sc2ToggleClosing =
          !!existing &&
          existing.combatantId === combatantId &&
          existing.containerId === containerId &&
          existing.consoleRow === consoleRow &&
          !existing.actingMore;
      });
      for (const evt of ["pointercancel", "pointerleave"])
        open.addEventListener(evt, () => {
          open._sc2ToggleClosing = false;
        });
      open.setAttribute("aria-expanded", "false");
      open.dataset.hudMenu = "conditions";
      open.dataset.action = "openConditions";
      if (combatantId) open.dataset.combatant = combatantId;
      open.dataset.tooltip = loc`Apply or remove conditions, favorites and Shaken.`;
      root._sc2OpenCompactDrawer = openCompactDrawer;
      return;
    }
    const tokens = selection(),
      key = signature(tokens);
    if (tokens.length < 2 || key !== state.selection || !tokens.every(t => canUse(t.actor))) all = false;
    if (!all) state.selection = null;
    const validate = () => {
      if (!valid() || signature(selection()) !== key) throw new Refusal(loc`Selection changed. Choose again.`);
    };
    if (tokens.length > 1) {
      const banner = node(root, "div", "", "sc2-scope");
      const reason = tokens.every(t => canUse(t.actor)) ? "" : loc`Choose only tokens you own.`;
      const toggle = button(
        banner,
        all ? loc`Applying to ${tokens.length} selected tokens` : loc`This token only`,
        () => {
          all = !all;
          state.selection = all ? key : null;
          render();
          root.querySelector(".sc2-scope button")?.focus({ preventScroll: true });
        },
        all ? "" : reason
      );
      toggle.setAttribute("aria-pressed", String(all));
      if (!reason && !all && tokens.some(t => t.actor === actor && t.document?.actorLink))
        toggle.dataset.tooltip = loc`Linked tokens share this actor’s conditions.`;
    }
    const scope = scopeFor(actor, tokens, all);
    const favorites = [...new Set([...game.settings.get("spycraft2", "conditionFavorites"), ...defaults])]
      .filter(id => ids.includes(id))
      .slice(0, 5);
    const current = ids.filter(id => actor.statuses.has(id));
    const apply = async (op, b) => {
      if (!root.isConnected) return;
      const focus = b.getAttribute("aria-label") || b.textContent;
      await applyPalette(scope, op, validate);
      if (op.delta)
        announce([...new Set(scope.map(row => gradeLabel(row.actor)))].join(", "), { doc: root.ownerDocument });
      if (!root.isConnected) return;
      render();
      const buttons = [...root.querySelectorAll("button")];
      (buttons.find(el => (el.getAttribute("aria-label") || el.textContent) === focus) ?? buttons[0])?.focus({
        preventScroll: true
      });
    };
    function action(container, id, active, short = false) {
      const name = conditionName(id);
      const label = active ? loc`Apply ${name}` : loc`Remove ${name}`;
      const b = button(container, short ? name : label, (_, b) => apply({ id, active }, b));
      b.setAttribute("aria-label", label);
      b.dataset.conditionId = id;
      if (short) b.setAttribute("aria-pressed", String(!active));
      else b.dataset.conditionAction = active ? "apply" : "remove";
    }
    function pair(container, id) {
      if (all) {
        action(container, id, true);
        action(container, id, false);
      } else action(container, id, !current.includes(id), true);
    }
    const open = button(root, loc`Conditions…`, (_, b) =>
      drawer(b, panel => renderDrawerBody(panel, () => b, { includeQuickControls: false }))
    );
    open.setAttribute("aria-expanded", "false");
    open.dataset.hudMenu = "conditions";
    const grades = scope.map(r => shakenStateFromActor(r.actor).grade);
    const step = (delta, label) => {
      const reason = grades.every(n => n === (delta > 0 ? 4 : 0)) ? loc`Shaken is at its limit.` : "";
      button(root, delta > 0 ? "+" : "−", (_, b) => apply({ delta }, b), reason).setAttribute("aria-label", label);
    };
    step(-1, loc`Decrease Shaken`);
    const live = node(root, "span", [...new Set(scope.map(row => gradeLabel(row.actor)))].join(", "));
    live.setAttribute("role", "status");
    step(1, loc`Increase Shaken`);
    for (const id of new Set([...current, ...favorites])) pair(root, id);
    const hud = root.closest(".sc2-token-actions");
    if (hud) hud.dispatchEvent(new root.ownerDocument.defaultView.Event("sc2toolbar"));
    if (hud?.matches(":popover-open")) place(hud, hud.parentElement);
  }
  render();
}

export function openActingConditionsDrawer(anchor, combatantId, combat = globalThis.game?.combat) {
  if (!anchor || !combatantId) return null;
  const container =
    anchor.closest?.("#combat, #combat-popout, .combat-sidebar, .gc-console, .application") ?? anchor.ownerDocument;
  const rowBtn = container?.querySelector?.(
    `.gc-combat-rows button[data-action="openConditions"][data-combatant="${CSS.escape(combatantId)}"]`
  );
  const opener = rowBtn?.closest?.(".sc2-conditions")?._sc2OpenCompactDrawer;
  if (typeof opener === "function") return opener(anchor, { actingMore: true });
  // Fallback if the acting combatant's order row palette was not mounted yet.
  if (combat) {
    mountOrderPalettes(container, combat);
    const freshOpener = container
      ?.querySelector?.(
        `.gc-combat-rows button[data-action="openConditions"][data-combatant="${CSS.escape(combatantId)}"]`
      )
      ?.closest?.(".sc2-conditions")?._sc2OpenCompactDrawer;
    if (typeof freshOpener === "function") return freshOpener(anchor, { actingMore: true });
  }
  return null;
}

export function mountOrderPalettes(root, combat = globalThis.game?.combat) {
  const container = root?.closest?.("#combat, #combat-popout, .combat-sidebar, .gc-console, .application") ?? root;
  const containerId = container?.id ?? "";
  const combatId = combat?.id ?? "";
  const doc = root?.ownerDocument;
  const session = doc ? activeCompactDrawers.get(doc) : null;
  let sessionValidFn = null;
  let sawConsoleRow = false;
  for (const row of root?.querySelectorAll?.(
    ".gc-combat-rows .gc-row-button[data-id], .combatant[data-combatant-id]"
  ) ?? []) {
    const consoleRow = row.matches(".gc-row-button");
    if (consoleRow) sawConsoleRow = true;
    const id = consoleRow ? row.dataset.id : row.dataset.combatantId;
    const entry = combat?.combatants?.get?.(id);
    const actor = entry?.actor;
    const host = consoleRow ? row.parentElement : (row.querySelector(".token-name") ?? row);
    const valid = () => combat?.combatants?.get?.(id)?.actor === actor && (!entry?.hidden || game.user.isGM);
    if (session && session.combatantId === id && session.consoleRow === consoleRow) sessionValidFn = valid;
    mountPalette(
      host,
      valid() ? actor : null,
      valid,
      {},
      {
        compact: true,
        combatantId: id,
        combatId,
        consoleRow,
        containerId
      }
    );
  }
  const actingMore = root?.querySelector?.('button[data-action="actingConditions"][data-combatant]');
  if (actingMore && !actingMore.dataset.sc2ConditionsWired) {
    actingMore.dataset.sc2ConditionsWired = "true";
    const id = actingMore.dataset.combatant;
    actingMore.addEventListener("pointerdown", () => {
      const existing = activeCompactDrawers.get(actingMore.ownerDocument);
      actingMore._sc2ToggleClosing =
        !!existing &&
        existing.combatantId === id &&
        existing.containerId === containerId &&
        existing.consoleRow &&
        Boolean(existing.actingMore);
    });
    for (const evt of ["pointercancel", "pointerleave"])
      actingMore.addEventListener(evt, () => {
        actingMore._sc2ToggleClosing = false;
      });
    actingMore.addEventListener("click", e => {
      e.stopPropagation();
      if (actingMore._sc2ToggleClosing) {
        actingMore._sc2ToggleClosing = false;
        const stillOpen = activeCompactDrawers.get(actingMore.ownerDocument);
        if (
          stillOpen &&
          stillOpen.combatantId === id &&
          stillOpen.containerId === containerId &&
          stillOpen.consoleRow &&
          Boolean(stillOpen.actingMore)
        )
          stillOpen.close({ restoreFocus: true });
        return;
      }
      openActingConditionsDrawer(actingMore, id, combat);
    });
  }
  if (session && (!session.containerId || !containerId || session.containerId === containerId)) {
    const isConsoleRoot = sawConsoleRow || !!root?.closest?.(".gc-console");
    if (session.consoleRow === isConsoleRoot) session.sync(combat, sessionValidFn);
  }
  const win = doc?.defaultView;
  if (win?.Event) root.dispatchEvent(new win.Event("sc2trackerpalettes", { bubbles: true }));
}
