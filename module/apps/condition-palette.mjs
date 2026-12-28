import { loc } from "../i18n.mjs";
import { announce } from "../announcements.mjs";
import { Refusal } from "../error-notices.mjs";
import { applyPalette, canUse, conditionName, gradeLabel, scopeFor } from "./hud-operations.mjs";
import { shakenStateFromActor } from "../rules/shaken.mjs";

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
export function refreshPalettes() {
  for (const el of globalThis.document?.querySelectorAll(".sc2-conditions") ?? [])
    el.dispatchEvent(new el.ownerDocument.defaultView.Event("sc2refresh"));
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
      const liveAnchor = anchor.isConnected
        ? anchor
        : anchor.dataset?.combatant && anchor.dataset?.action
          ? panel.ownerDocument.querySelector(
              `[data-combatant-id="${CSS.escape(anchor.dataset.combatant)}"] button[data-action="${CSS.escape(anchor.dataset.action)}"]`
            )
          : null;
      liveAnchor?.focus?.({ preventScroll: true });
    }
  });
  panel.addEventListener("click", e => e.stopPropagation());
  build(panel);
  panel.showPopover({ source: anchor });
  place(panel, anchor);
  panel.querySelector("input,button,select")?.focus({ preventScroll: true });
  return panel;
}

const selection = () => (game.settings.get("core", "noCanvas") ? [] : (globalThis.canvas?.tokens?.controlled ?? []));
const signature = tokens => JSON.stringify(tokens.map(t => [t.document?.uuid ?? t.id, t.actor?.uuid]).sort());
export function mountPalette(
  parent,
  actor,
  valid = () => true,
  state = {},
  { compact = false, combatantId = "" } = {}
) {
  parent.querySelector(":scope > .sc2-conditions")?.remove();
  if (!canUse(actor)) return;
  const root = node(
    parent,
    "div",
    "",
    compact ? "spycraft2 sc2-hud-tools sc2-conditions sc2-conditions-compact" : "spycraft2 sc2-hud-tools sc2-conditions"
  );
  root.addEventListener("sc2refresh", () => {
    all = false;
    if (!canUse(actor) || !valid()) root.remove();
    else render();
  });
  root.addEventListener("dblclick", e => e.stopPropagation());
  const choices = groups().map(([label, ids]) => [
    label,
    ids.split(" ").filter(id => CONFIG.statusEffects.some(e => e.id === id))
  ]);
  const ids = choices.flatMap(([, list]) => list);
  let all = !!state.selection;
  function renderDrawerBody(panel, anchor, { includeQuickControls = false } = {}) {
    const tokens = selection(),
      key = signature(tokens);
    if (tokens.length < 2 || key !== state.selection || !tokens.every(t => canUse(t.actor))) all = false;
    if (!all) state.selection = null;
    const validate = () => {
      if (!valid() || signature(selection()) !== key) throw new Refusal(loc`Selection changed. Choose again.`);
    };
    const scope = scopeFor(actor, tokens, all);
    const favorites = [...new Set([...game.settings.get("spycraft2", "conditionFavorites"), ...defaults])]
      .filter(id => ids.includes(id))
      .slice(0, 5);
    const current = ids.filter(id => actor.statuses.has(id));
    const applyInPanel = async (op, b) => {
      if (!panel.isConnected) return;
      const focus = b.getAttribute("aria-label") || b.textContent;
      await applyPalette(scope, op, validate);
      if (op.delta) announce([...new Set(scope.map(row => gradeLabel(row.actor)))].join(", "));
      if (!panel.isConnected) return;
      const query = panel.querySelector('input[type="search"]')?.value ?? "";
      panel.replaceChildren();
      renderDrawerBody(panel, anchor, { includeQuickControls });
      const searchInput = panel.querySelector('input[type="search"]');
      if (searchInput && query) {
        searchInput.value = query;
        searchInput.dispatchEvent(new panel.ownerDocument.defaultView.Event("input"));
      }
      const buttons = [...panel.querySelectorAll("button")];
      (buttons.find(el => (el.getAttribute("aria-label") || el.textContent) === focus) ?? buttons[0])?.focus({
        preventScroll: true
      });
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
            panel.replaceChildren();
            renderDrawerBody(panel, anchor, { includeQuickControls });
            panel.querySelector(".sc2-scope button")?.focus({ preventScroll: true });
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
        await game.settings.set("spycraft2", "conditionFavorites", values);
        if (includeQuickControls && panel.isConnected) {
          panel.replaceChildren();
          renderDrawerBody(panel, anchor, { includeQuickControls });
          panel.querySelector("input,button,select")?.focus({ preventScroll: true });
        } else render();
      });
      selects[0].focus();
      place(panel, anchor);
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
              ])
                button(presets, title, (_, b) => applyInPanel({ id, active: true, duration }, b));
              presets.firstChild.focus();
              place(panel, anchor);
            },
            scope.some(row => row.actor.statuses.has(id))
              ? loc`Remove the existing condition before applying a timer.`
              : ""
          );
          timed.setAttribute("aria-label", loc`Apply ${conditionName(id)} for a duration`);
        }
      }
      if (panel.isConnected && panel.matches(":popover-open")) place(panel, anchor);
    }
    search.addEventListener("input", filter);
    filter();
  }
  function render() {
    root.replaceChildren();
    if (compact) {
      const open = button(root, loc`Conditions`, (_, b) =>
        drawer(b, panel => renderDrawerBody(panel, b, { includeQuickControls: true }))
      );
      open.setAttribute("aria-expanded", "false");
      open.dataset.hudMenu = "conditions";
      open.dataset.action = "openConditions";
      if (combatantId) open.dataset.combatant = combatantId;
      open.dataset.tooltip = loc`Apply or remove conditions, favorites and Shaken.`;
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
      if (op.delta) announce([...new Set(scope.map(row => gradeLabel(row.actor)))].join(", "));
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
      drawer(b, panel => renderDrawerBody(panel, b, { includeQuickControls: false }))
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
    if (hud?.matches(":popover-open")) place(hud, hud.parentElement);
  }
  render();
}

export function mountOrderPalettes(root, combat = globalThis.game?.combat) {
  for (const row of root?.querySelectorAll?.(
    ".gc-combat-rows .gc-row-button[data-id], .combatant[data-combatant-id]"
  ) ?? []) {
    const consoleRow = row.matches(".gc-row-button");
    const id = consoleRow ? row.dataset.id : row.dataset.combatantId;
    const entry = combat?.combatants?.get?.(id);
    const actor = entry?.actor;
    const host = consoleRow ? row.parentElement : (row.querySelector(".token-name") ?? row);
    const valid = () => combat?.combatants?.get?.(id)?.actor === actor && (!entry?.hidden || game.user.isGM);
    mountPalette(host, valid() ? actor : null, valid, {}, { compact: true, combatantId: id });
  }
  const win = root?.ownerDocument?.defaultView;
  if (win?.Event) root.dispatchEvent(new win.Event("sc2trackerpalettes"));
}
