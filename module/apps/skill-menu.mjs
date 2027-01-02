/**
 * Shared top-layer `popover="auto"` skill check menu and 1-question in-place micro-popover.
 * Used identically across the Agent Play tab, Skills tab, and Token HUD.
 */
import { loc } from "../i18n.mjs";
import { readSetting } from "../settings.mjs";
import { skipDialog } from "./remembered-choices.mjs";
import { place } from "./condition-palette.mjs";
import { rollPipeline } from "../rolls/index.mjs";
import { orderSkillChecks, gearMark } from "../rules/skill-check-order.mjs";
import {
  improvisedSkillCheck,
  usualCheckForSkill,
  dualAttributeContext,
  skillTotalForAbility,
  ownedFocusNames
} from "../rules/skill-defaults.mjs";
import { skillGearDefault } from "../rules/skill-gear.mjs";
import { checkFocus } from "../rules/check-identity.mjs";
import { resolveSkillCheck } from "../rules/skills.mjs";
import { stoneColdSkillPlan } from "../rules/stone-cold.mjs";
import { rememberSceneGear, getSceneGearMemory } from "../documents/actor/skill-rolls.mjs";
import { SKILL_DRAG } from "./hotbar.mjs";

const activeSessions = new WeakMap();
const recentLightDismiss = new WeakMap();
const LIGHT_DISMISS_TOGGLE_MS = 400;
const signed = n => (Number.isFinite(n) ? (n >= 0 ? `+${n}` : `−${Math.abs(n)}`) : "");

function sceneIdOf(actor) {
  return String(actor?.system?.usagePeriods?.scene ?? globalThis.game?.scenes?.viewed?.id ?? "");
}

export function actorSkillChecks(actor, skillKey) {
  const skill = actor?.system?.skillTotals?.[skillKey];
  const optionalRules = globalThis.game?.settings?.get?.("spycraft2", "linguistics") ? ["linguistics"] : [];
  const raw = rollPipeline.skillChecks(
    { actor, checkKind: "skill", skillKey, options: {}, optionalRules },
    globalThis.CONFIG?.SPYCRAFT?.skills?.[skillKey]?.checks ?? []
  );
  return orderSkillChecks([...raw, ...(raw.some(c => c.id === "general") ? [] : [improvisedSkillCheck(skill)])]);
}

function checkTotalLabel(actor, skillKey, check, sceneMemory = null) {
  if (!check) return "";
  const dual = !check.improvised ? dualAttributeContext(skillKey, check.id) : null;
  const skill = actor.system?.skillTotals?.[skillKey];
  const owned = skill?.focus ? ownedFocusNames(actor.system, skillKey) : [];
  const defaultFocus = skill?.focus && !checkFocus(skillKey, check) && owned.length ? owned[0] : "";
  const def = !check.improvised ? skillGearDefault(check, actor.items, { system: actor.system, sceneMemory }) : null;
  const gearInput =
    def?.gearItem && def?.quickCanRoll
      ? { gearItem: def.gearItem, gearStatus: "available" }
      : def?.fromThisScene && (def.gearStatus === "available" || def.gearStatus === "missing")
        ? { gearStatus: def.gearStatus }
        : {};
  const totalFor = attr => {
    try {
      const planned = resolveSkillCheck(actor.system, skillKey, check, {
        ability: attr,
        focus: defaultFocus,
        ...gearInput,
        ...(check.improvised ? { abilityOverride: true } : {})
      });
      if (planned && Number.isFinite(planned.total)) return planned.total;
    } catch {
      /* fall back to attribute total */
    }
    return skillTotalForAbility(actor.system, skillKey, attr)?.total;
  };
  if (dual) {
    return dual.choices.map(c => `${c.ability.toUpperCase()} ${signed(totalFor(c.ability) ?? 0)}`).join(" / ");
  }
  const attr = check.attributes?.[0] ?? skill?.ability ?? "int";
  return `${attr.toUpperCase()} ${signed(totalFor(attr) ?? 0)}`;
}

function gearBadgeFor(actor, skillKey, check, sceneMemory) {
  const stoneCold = stoneColdSkillPlan(actor.system, skillKey, check);
  const eff = stoneCold?.waived ? { ...check, tags: stoneCold.tagsAfter ?? [] } : check;
  const mark = gearMark(eff);
  if (!mark) return null;
  const def = skillGearDefault(eff, actor.items, { system: actor.system, sceneMemory });
  if (def.gearItem && def.quickCanRoll) {
    return { text: `${def.gearItem.name} ✓`, tone: "good" };
  }
  if (def.requiresLocationPrompt && def.gearItem) {
    const locName = def.gearItem.system?.kitLocation || loc`location`;
    return { text: loc`At ${locName}?`, tone: "warn" };
  }
  if (def.fromThisScene && def.gearStatus === "available") {
    return { text: loc`Have it · this scene`, tone: "good" };
  }
  if (def.fromThisScene && def.gearStatus === "missing") {
    return { text: def.only ? loc`Missing kit` : loc`No kit −4`, tone: "warn" };
  }
  if (def.only) return { text: mark.kit ? loc`Needs ${mark.kit}` : loc`Needs gear`, tone: "warn" };
  return { text: loc`Gear?`, tone: "muted" };
}

function groupChecks(checks, usual, actor, skillKey) {
  const owned = actor?.system?.skillTotals?.[skillKey]?.focus
    ? ownedFocusNames(actor.system, skillKey).map(f => f.toLowerCase())
    : [];
  const main = [];
  const combat = [];
  const responses = [];
  let improvised = null;
  for (const check of checks) {
    if (check.improvised) {
      improvised = check;
    } else if (check.role === "defender") {
      responses.push(check);
    } else if (check.role === "attacker" || check.combatAction || check.operatorKind) {
      combat.push(check);
    } else {
      main.push(check);
    }
  }
  if (usual) {
    const idx = main.findIndex(c => c.id === usual.id);
    if (idx > 0) {
      const [item] = main.splice(idx, 1);
      main.unshift(item);
    }
  }
  if (skillKey === "science" && owned.length) {
    main.sort((a, b) => {
      const aOwned = owned.includes(
        a.name
          .replace(/\s+Check$/i, "")
          .trim()
          .toLowerCase()
      )
        ? 0
        : 1;
      const bOwned = owned.includes(
        b.name
          .replace(/\s+Check$/i, "")
          .trim()
          .toLowerCase()
      )
        ? 0
        : 1;
      return aOwned - bOwned;
    });
  }
  return { main, combat, responses, improvised };
}

function resolveThemeClass(anchor) {
  const themed = anchor?.closest?.(".theme-dark, .theme-light") ?? anchor?.ownerDocument?.body;
  if (themed?.classList?.contains("theme-dark")) return "theme-dark";
  if (themed?.classList?.contains("theme-light")) return "theme-light";
  return "";
}

function mountPopover(doc, className, anchor) {
  const panel = doc.createElement("div");
  panel.className = `spycraft2 ${className}`;
  const theme = resolveThemeClass(anchor);
  if (theme) panel.classList.add(theme);
  panel.popover = "auto";
  doc.body.append(panel);
  return panel;
}

function closeExistingPopover(doc, selector) {
  for (const el of [...doc.querySelectorAll(selector)]) {
    el.dataset.sc2Replaced = "1";
    try {
      el.hidePopover?.();
    } catch {
      /* already closed */
    }
    el.remove();
  }
}

/** Announce a completed quick skill roll to screen readers via the sheet's polite status line. */
export function announceSkillRollStatus(root, checkName, { secret = false } = {}) {
  const region = root?.querySelector?.(".sc2-skill-status");
  if (!region || !checkName) return;
  region.textContent = secret ? loc`${checkName} sent to the GC.` : loc`${checkName} rolled. Result in chat.`;
}

/** Re-anchor an open skill menu or micro-popover after an ApplicationV2 sheet re-render. */
export function reanchorSkillPopover(app) {
  const session = activeSessions.get(app);
  if (!session || !session.panel?.isConnected) return;
  const root = app?.element;
  if (!root) return;
  const firstVisible = selector => {
    const matches = [...root.querySelectorAll(selector)];
    return matches.find(el => el.getClientRects?.().length > 0) ?? matches[0] ?? null;
  };
  const anchor =
    session.kind === "micro"
      ? (firstVisible(`[data-action="rollSkill"][data-skill="${session.skillKey}"]`) ??
        firstVisible(`[data-action="openSkillMenu"][data-skill="${session.skillKey}"]`))
      : (firstVisible(`[data-action="openSkillMenu"][data-skill="${session.skillKey}"]`) ??
        firstVisible(`[data-action="rollSkill"][data-skill="${session.skillKey}"]`));
  if (!anchor) {
    session.panel.dataset.sc2Replaced = "1";
    try {
      session.panel.hidePopover?.();
    } catch {
      /* ignored */
    }
    session.panel.remove();
    activeSessions.delete(app);
    session.cancel?.();
    return;
  }
  session.anchor = anchor;
  if (session.kind === "menu") anchor.setAttribute?.("aria-expanded", "true");
  place(session.panel, anchor);
  if (session.scrollTop && session.panel.scrollTop !== session.scrollTop) {
    session.panel.scrollTop = session.scrollTop;
  }
}

/** Close and tear down any popover owned by an ApplicationV2 when the sheet closes. */
export function closeSkillPopoverForApp(app) {
  const session = activeSessions.get(app);
  if (!session) return;
  try {
    session.panel?.hidePopover?.();
  } catch {
    /* ignored */
  }
  session.panel?.remove?.();
  activeSessions.delete(app);
  session.cancel?.();
}

/**
 * Open the shared top-layer sub-check menu anchored to a skill chip's chevron (or right-clicked skill button).
 */
export function openSkillCheckMenu({ app = null, actor, skillKey, anchor, onSelect }) {
  if (!actor || !skillKey || !anchor) return null;
  const doc = anchor.ownerDocument ?? globalThis.document;
  const skill = actor.system?.skillTotals?.[skillKey];
  if (!doc?.body || !skill) return null;

  // Toggle closed if the same trigger is already open (or just light-dismissed on pointerup right before click).
  const prior = app ? activeSessions.get(app) : null;
  if (prior?.kind === "menu" && prior.skillKey === skillKey && prior.panel?.matches?.(":popover-open")) {
    prior.panel.hidePopover();
    return null;
  }
  const dismissed = recentLightDismiss.get(anchor);
  if (dismissed && dismissed.skillKey === skillKey && Date.now() - dismissed.at < LIGHT_DISMISS_TOGGLE_MS) {
    recentLightDismiss.delete(anchor);
    return null;
  }
  closeExistingPopover(doc, ".sc2-skill-menu, .sc2-skill-micro");

  const checks = actorSkillChecks(actor, skillKey);
  const usual = usualCheckForSkill(actor.system, skillKey, checks);
  const sceneId = sceneIdOf(actor);
  const sceneMemory = getSceneGearMemory(actor.uuid, sceneId);
  const { main, combat, responses, improvised } = groupChecks(checks, usual, actor, skillKey);
  const swapped = readSetting("skipRollDialogs", false) === true;

  const panel = mountPopover(doc, "sc2-skill-menu", anchor);
  panel.setAttribute("role", "menu");
  panel.setAttribute("aria-label", loc`${skill.name} checks`);
  panel.dataset.skill = skillKey;

  let selectedItem = false;
  let escaped = false;
  const rows = [];
  const session = { kind: "menu", skillKey, panel, anchor, scrollTop: 0 };

  const triggerSelection = (check, quick, event) => {
    selectedItem = true;
    try {
      panel.hidePopover?.();
    } catch {
      /* ignored */
    }
    onSelect?.({ check, quick, event, anchor: session.anchor });
  };

  const addSection = (title, list) => {
    if (!list.length) return;
    const heading = doc.createElement("div");
    heading.className = "sc2-skill-menu-heading";
    heading.setAttribute("role", "presentation");
    heading.textContent = title;
    panel.append(heading);
    for (const check of list) {
      const row = doc.createElement("div");
      row.className = "sc2-skill-menu-row";
      row.setAttribute("role", "none");

      const primary = doc.createElement("button");
      primary.type = "button";
      primary.className = "sc2-skill-menu-item";
      primary.setAttribute("role", "menuitem");
      primary.dataset.check = check.id;
      primary.draggable = true;

      const labelWrap = doc.createElement("span");
      labelWrap.className = "sc2-skill-menu-name";
      labelWrap.textContent = check.name;
      primary.append(labelWrap);

      const meta = doc.createElement("span");
      meta.className = "sc2-skill-menu-meta";
      const totalText = checkTotalLabel(actor, skillKey, check, sceneMemory);
      const totalSpan = doc.createElement("b");
      totalSpan.className = "sc2-skill-menu-total";
      totalSpan.textContent = totalText;
      meta.append(totalSpan);

      if (usual && check.id === usual.id) {
        const chip = doc.createElement("span");
        chip.className = "sc2-chip sc2-menu-badge";
        chip.textContent = loc`Usual`;
        meta.append(chip);
      }
      if (/Secret/i.test(check.mode ?? "") || /Passive/i.test(check.mode ?? "")) {
        const modeChip = doc.createElement("span");
        modeChip.className = "sc2-chip sc2-menu-badge";
        modeChip.textContent = check.mode;
        meta.append(modeChip);
      }
      const gearBadge = gearBadgeFor(actor, skillKey, check, sceneMemory);
      if (gearBadge) {
        const gChip = doc.createElement("span");
        gChip.className = `sc2-chip sc2-menu-badge sc2-menu-badge-${gearBadge.tone}`;
        gChip.textContent = gearBadge.text;
        meta.append(gChip);
      }
      if (skillKey === "science" && !check.improvised) {
        const owned = ownedFocusNames(actor.system, "science").map(n => n.toLowerCase());
        const baseName = check.name
          .replace(/\s+Check$/i, "")
          .trim()
          .toLowerCase();
        if (!owned.includes(baseName)) {
          const halfChip = doc.createElement("span");
          halfChip.className = "sc2-chip sc2-menu-badge sc2-menu-badge-muted";
          halfChip.textContent = loc`Half ranks`;
          meta.append(halfChip);
        }
      }
      primary.append(meta);
      primary.setAttribute(
        "aria-label",
        `${check.name} ${totalText}${swapped ? ` — ${loc`Click: roll now; Shift-click: options`}` : ` — ${loc`Click: options; Shift-click: roll now`}`}`
      );
      primary.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        triggerSelection(check, skipDialog(event), event);
      });
      primary.addEventListener("dragstart", event => {
        const payload = {
          type: SKILL_DRAG,
          actorUuid: actor.uuid,
          skill: skillKey,
          check: check.id,
          name: `${skill.name}: ${check.name}`
        };
        event.dataTransfer?.setData("text/plain", JSON.stringify(payload));
      });

      const alt = doc.createElement("button");
      alt.type = "button";
      alt.className = "sc2-skill-menu-alt";
      alt.setAttribute("tabindex", "-1");
      alt.dataset.sc2Display = "icon";
      const altQuick = !swapped;
      const altLabel = altQuick
        ? loc`Roll ${check.name} now with standard options`
        : loc`Open options for ${check.name}`;
      alt.setAttribute("aria-label", altLabel);
      alt.dataset.tooltip = altLabel;
      const icon = doc.createElement("i");
      icon.className = altQuick ? "fa-solid fa-dice-d20" : "fa-solid fa-sliders";
      icon.setAttribute("aria-hidden", "true");
      alt.append(icon);
      alt.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        triggerSelection(check, altQuick, event);
      });

      row.append(primary, alt);
      panel.append(row);
      rows.push({ primary, alt, check });
    }
  };

  addSection(loc`Checks`, main);
  addSection(loc`Combat actions`, combat);
  addSection(loc`Responses`, responses);

  if (improvised) {
    const sep = doc.createElement("hr");
    sep.className = "sc2-skill-menu-sep";
    sep.setAttribute("role", "separator");
    panel.append(sep);

    const row = doc.createElement("div");
    row.className = "sc2-skill-menu-row";
    row.setAttribute("role", "none");
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "sc2-skill-menu-item sc2-skill-menu-improvised";
    btn.setAttribute("role", "menuitem");
    btn.dataset.check = improvised.id;
    btn.textContent = loc`General / improvised…`;
    btn.setAttribute("aria-label", loc`General / improvised ${skill.name} check (any attribute)`);
    btn.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      // Improvised opens the dialog so the player can pick any of the 6 attributes and an optional label.
      triggerSelection(improvised, false, event);
    });
    row.append(btn);
    panel.append(row);
    rows.push({ primary: btn, alt: null, check: improvised });
  }

  const footer = doc.createElement("p");
  footer.className = "hint sc2-skill-menu-footer";
  footer.textContent = swapped
    ? loc`Click: roll now with standard options · Shift-click or sliders: options`
    : loc`Click: open options · Shift-click or die: roll now with standard options`;
  panel.append(footer);

  panel.addEventListener("keydown", event => {
    const idx = rows.findIndex(r => r.primary === doc.activeElement || r.alt === doc.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      escaped = true;
      panel.hidePopover?.();
      session.anchor?.focus?.({ preventScroll: true });
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      const target = doc.activeElement;
      const row = rows[idx];
      if (!row) return;
      if (target === row.alt) {
        triggerSelection(row.check, !swapped, event);
      } else if (row.check.improvised) {
        triggerSelection(row.check, false, event);
      } else {
        triggerSelection(row.check, skipDialog(event), event);
      }
      return;
    }
    if (!rows.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      event.stopPropagation();
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? rows.length - 1
            : event.key === "ArrowDown"
              ? (idx + 1 + rows.length) % rows.length
              : (idx - 1 + rows.length) % rows.length;
      rows[next].primary.focus({ preventScroll: true });
      rows[next].primary.scrollIntoView?.({ block: "nearest" });
      return;
    }
    if (event.key === "ArrowRight" && idx >= 0 && rows[idx].alt) {
      event.preventDefault();
      event.stopPropagation();
      rows[idx].alt.focus({ preventScroll: true });
      rows[idx].alt.scrollIntoView?.({ block: "nearest" });
      return;
    }
    if (event.key === "ArrowLeft" && idx >= 0 && doc.activeElement === rows[idx].alt) {
      event.preventDefault();
      event.stopPropagation();
      rows[idx].primary.focus({ preventScroll: true });
      rows[idx].primary.scrollIntoView?.({ block: "nearest" });
    }
  });

  if (app) activeSessions.set(app, session);
  panel.addEventListener("scroll", () => {
    session.scrollTop = panel.scrollTop;
  });
  panel.addEventListener("beforetoggle", event => {
    if (event.newState === "closed" && !selectedItem && !escaped && !panel.dataset.sc2Replaced && session.anchor) {
      recentLightDismiss.set(session.anchor, { skillKey, at: Date.now() });
    }
  });
  panel.addEventListener("toggle", event => {
    const liveAnchor = session.anchor;
    if (event.newState === "open") {
      liveAnchor?.setAttribute?.("aria-expanded", "true");
      place(panel, liveAnchor);
      rows[0]?.primary?.focus?.({ preventScroll: true });
    } else {
      liveAnchor?.setAttribute?.("aria-expanded", "false");
      if (app && activeSessions.get(app) === session) activeSessions.delete(app);
      if (!selectedItem && !escaped && !panel.dataset.sc2Replaced && liveAnchor) {
        recentLightDismiss.set(liveAnchor, { skillKey, at: Date.now() });
      }
      const active = doc.activeElement;
      const focusWasLost = !active || active === doc.body || panel.contains(active);
      panel.remove();
      // Restore focus only when it was inside this menu or fell back to body (never steal outside input focus).
      if (
        focusWasLost &&
        !panel.dataset.sc2Replaced &&
        !active?.closest?.(".sc2-skill-menu, .sc2-skill-micro, dialog, .sc2-dialog")
      ) {
        liveAnchor?.focus?.({ preventScroll: true });
      }
    }
  });

  try {
    panel.showPopover({ source: session.anchor });
  } catch {
    panel.showPopover();
  }
  session.anchor?.setAttribute?.("aria-expanded", "true");
  place(panel, session.anchor);
  rows[0]?.primary?.focus?.({ preventScroll: true });
  return panel;
}

/**
 * Open a compact 1-question in-place micro-popover when a single consequential fact is unresolved on quick roll.
 * Answering immediately completes the roll. Focus lands on the question heading (never an answer button) and
 * held-down Enter (`event.repeat`) is ignored to prevent accidental submissions.
 */
export function openSkillMicroQuestion({ app = null, actor, skillKey, defaults, anchor, onAnswer, onOpenDialog }) {
  const q = defaults?.microQuestion;
  const check = defaults?.check;
  if (!actor || !q || !check || !anchor) return null;
  const doc = anchor.ownerDocument ?? globalThis.document;
  if (!doc?.body) return null;

  closeExistingPopover(doc, ".sc2-skill-menu, .sc2-skill-micro");
  const panel = mountPopover(doc, "sc2-skill-micro", anchor);
  const titleId = `sc2-micro-q-${Math.random().toString(36).slice(2, 8)}`;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "false");
  panel.setAttribute("aria-labelledby", titleId);

  const heading = doc.createElement("p");
  heading.id = titleId;
  heading.className = "sc2-skill-micro-title";
  heading.tabIndex = -1;
  panel.append(heading);

  const actions = doc.createElement("div");
  actions.className = "sc2-skill-micro-actions";
  panel.append(actions);

  const sceneId = sceneIdOf(actor);
  const baseRow = skillTotalForAbility(actor.system, skillKey, defaults.ability);
  const baseTotal = baseRow?.total ?? 0;
  const previewTotal = (patch = {}) => {
    try {
      const gearItem = Object.hasOwn(patch, "gearItem")
        ? patch.gearItem
          ? (actor.items?.get?.(patch.gearItem) ??
            [...(actor.items ?? [])].find(i => (i.id ?? i._id) === patch.gearItem) ??
            null)
          : null
        : (defaults.gear?.gearItem ?? null);
      const plan = resolveSkillCheck(actor.system, skillKey, check, {
        ability: patch.ability ?? defaults.ability,
        focus: Object.hasOwn(patch, "focus") ? patch.focus : (defaults.focus ?? ""),
        gearStatus: patch.gearStatus ?? defaults.gear?.gearStatus ?? "available",
        gearStatuses: patch.gearStatuses ?? defaults.gear?.gearStatuses ?? null,
        gearItem,
        kitAtLocation: patch.kitAtLocation === true,
        overrideRuleBlocks: patch.overrideRuleBlocks === true
      });
      if (Number.isFinite(plan?.total)) return plan.total;
    } catch {
      /* fall back to base attribute total */
    }
    return baseTotal;
  };

  let answered = false;
  let resolvePromise = null;
  const done = new Promise(resolve => {
    resolvePromise = resolve;
  });
  let settled = false;
  const settle = value => {
    if (settled) return;
    settled = true;
    resolvePromise(value);
  };
  const finish = patch => {
    answered = true;
    try {
      panel.hidePopover?.();
    } catch {
      /* ignored */
    }
    Promise.resolve(onAnswer?.(patch)).then(settle, () => settle(null));
  };

  const addButton = (label, onClick, { extraClass = "" } = {}) => {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = `sc2-action${extraClass ? ` ${extraClass}` : ""}`;
    btn.textContent = label;
    btn.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      onClick();
    });
    actions.append(btn);
    return btn;
  };

  const mergeGearStatus = (reqKey, status) => ({
    ...(defaults.gear?.gearStatuses ?? {}),
    [reqKey]: status
  });

  if (q.kind === "gear") {
    heading.textContent = loc`Do you have ${q.requirement} this scene?`;
    const haveStatuses = mergeGearStatus(q.requirementKey, "available");
    const missStatuses = mergeGearStatus(q.requirementKey, "missing");
    addButton(
      loc`Have it: roll ${signed(previewTotal({ gearStatus: "available", gearStatuses: haveStatuses }))}`,
      () => {
        if (!q.consumable) rememberSceneGear(actor.uuid, sceneId, q.requirement, "available");
        finish({
          gearStatus: "available",
          gearStatuses: haveStatuses,
          gearFromThisScene: !q.consumable,
          gearConfirmed: true
        });
      }
    );
    if (q.only) {
      addButton(loc`Missing: record automatic failure`, () => {
        if (!q.consumable) rememberSceneGear(actor.uuid, sceneId, q.requirement, "missing");
        finish({
          gearStatus: "missing",
          gearStatuses: missStatuses,
          gearFromThisScene: !q.consumable,
          gearConfirmed: true
        });
      });
      addButton(
        loc`Roll anyway: ${signed(previewTotal({ gearStatus: "missing", gearStatuses: missStatuses, overrideRuleBlocks: true }))}`,
        () => {
          finish({
            gearStatus: "missing",
            gearStatuses: missStatuses,
            gearConfirmed: true,
            overrideRuleBlocks: true
          });
        },
        { extraClass: "sc2-quiet-action" }
      );
    } else {
      addButton(
        loc`No kit: roll ${signed(previewTotal({ gearStatus: "missing", gearStatuses: missStatuses }))}`,
        () => {
          if (!q.consumable) rememberSceneGear(actor.uuid, sceneId, q.requirement, "missing");
          finish({
            gearStatus: "missing",
            gearStatuses: missStatuses,
            gearFromThisScene: !q.consumable,
            gearConfirmed: true
          });
        }
      );
    }
  } else if (q.kind === "gearLocation") {
    const locName = q.kitLocation || loc`its location`;
    const atLocStatuses = mergeGearStatus(q.requirementKey, "available");
    const notHereStatuses = mergeGearStatus(q.requirementKey, "missing");
    heading.textContent = loc`Use ${q.itemName || q.requirement} at ${locName}?`;
    addButton(
      loc`At ${locName}: roll ${signed(previewTotal({ gearStatus: "available", gearStatuses: atLocStatuses, gearItem: q.itemId, kitAtLocation: true }))}`,
      () => {
        finish({
          gearStatus: "available",
          gearStatuses: atLocStatuses,
          gearItem: q.itemId,
          kitAtLocation: true,
          gearConfirmed: true
        });
      }
    );
    if (q.only) {
      addButton(loc`Not here: record automatic failure`, () => {
        finish({
          gearStatus: "missing",
          gearStatuses: notHereStatuses,
          gearConfirmed: true
        });
      });
      addButton(
        loc`Roll anyway: ${signed(previewTotal({ gearStatus: "missing", gearStatuses: notHereStatuses, gearItem: "", overrideRuleBlocks: true }))}`,
        () => {
          finish({
            gearStatus: "missing",
            gearStatuses: notHereStatuses,
            gearConfirmed: true,
            overrideRuleBlocks: true
          });
        },
        { extraClass: "sc2-quiet-action" }
      );
    } else {
      addButton(
        loc`Not here: roll ${signed(previewTotal({ gearStatus: "missing", gearStatuses: notHereStatuses, gearItem: "" }))}`,
        () => {
          finish({
            gearStatus: "missing",
            gearStatuses: notHereStatuses,
            gearConfirmed: true
          });
        }
      );
    }
  } else if (q.kind === "dualAbility") {
    heading.textContent = q.question;
    for (const choice of q.choices ?? []) {
      const choiceTotal = previewTotal({ ability: choice.ability });
      addButton(loc`${choice.label} · ${choice.ability.toUpperCase()} ${signed(choiceTotal)}`, () => {
        finish({ ability: choice.ability });
      });
    }
  } else if (q.kind === "focus") {
    heading.textContent = q.question;
    for (const focusName of q.ownedFocuses ?? []) {
      addButton(loc`${focusName}: roll ${signed(previewTotal({ focus: focusName }))}`, () => {
        finish({ focus: focusName, focusAnswered: true });
      });
    }
    addButton(loc`None of mine: roll ${signed(previewTotal({ focus: "" }))} (half ranks)`, () => {
      finish({ focus: "", focusAnswered: true });
    });
  } else if (q.kind === "mode") {
    heading.textContent = q.question;
    for (const choice of q.choices ?? []) {
      addButton(choice.label, () => {
        finish({ customMode: choice.mode });
      });
    }
  } else if (q.kind === "variableError") {
    heading.textContent = q.question;
    const row = doc.createElement("div");
    row.className = "sc2-skill-micro-input-row";
    const input = doc.createElement("input");
    input.type = "number";
    input.min = "0";
    input.max = "19";
    input.step = "1";
    input.placeholder = q.sourceLabel;
    input.setAttribute("aria-label", q.sourceLabel);
    const submitVarError = () => {
      const val = Number(input.value);
      if (!Number.isFinite(val) || input.value.trim() === "") {
        input.focus();
        return;
      }
      finish({ baseErrorOverride: Math.min(19, Math.max(0, Math.trunc(val))) });
    };
    input.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) submitVarError();
    });
    const go = doc.createElement("button");
    go.type = "button";
    go.className = "sc2-action";
    go.textContent = loc`Roll ${signed(previewTotal())}`;
    go.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      submitVarError();
    });
    row.append(input, go);
    actions.append(row);
    addButton(loc`Use error 1 (table ruling)`, () => finish({ baseErrorOverride: 1 }), {
      extraClass: "sc2-quiet-action"
    });
    addButton(loc`Roll now — error pending`, () => finish({ baseErrorOverride: "pending" }), {
      extraClass: "sc2-quiet-action"
    });
  } else if (q.kind === "opponent") {
    heading.textContent = q.question;
    for (const target of q.targets ?? []) {
      addButton(loc`${target.name}: roll ${signed(previewTotal())}`, () => {
        finish({ selectedOpponent: target, opponentAnswered: true });
      });
    }
    addButton(
      loc`Roll now, name opponent later`,
      () => {
        finish({ opponentDeferred: true, opponentAnswered: true });
      },
      { extraClass: "sc2-quiet-action" }
    );
  }

  const more = doc.createElement("button");
  more.type = "button";
  more.className = "sc2-quiet-action sc2-skill-micro-more";
  more.textContent = loc`More options…`;
  more.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    answered = true;
    panel.hidePopover?.();
    Promise.resolve(onOpenDialog?.()).then(settle, () => settle(null));
  });
  panel.append(more);

  const session = { kind: "micro", skillKey, panel, anchor, cancel: () => settle(null) };
  if (app) activeSessions.set(app, session);

  panel.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      panel.hidePopover?.();
      session.anchor?.focus?.({ preventScroll: true });
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.stopPropagation();
      if (event.repeat) event.preventDefault();
    }
  });

  panel.addEventListener("toggle", event => {
    const liveAnchor = session.anchor;
    if (event.newState === "open") {
      place(panel, liveAnchor);
      // Focus the question heading, never an answer button, so a held keypress cannot accidentally answer.
      heading.focus({ preventScroll: true });
    } else {
      if (app && activeSessions.get(app) === session) activeSessions.delete(app);
      const active = doc.activeElement;
      const focusWasLost = !active || active === doc.body || panel.contains(active);
      panel.remove();
      if (!answered) {
        if (
          focusWasLost &&
          !panel.dataset.sc2Replaced &&
          !active?.closest?.(".sc2-skill-menu, .sc2-skill-micro, dialog, .sc2-dialog")
        ) {
          liveAnchor?.focus?.({ preventScroll: true });
        }
        settle(null);
      }
    }
  });

  try {
    panel.showPopover({ source: session.anchor });
  } catch {
    panel.showPopover();
  }
  place(panel, session.anchor);
  heading.focus({ preventScroll: true });
  return done;
}
