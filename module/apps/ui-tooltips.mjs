import { loc } from "../i18n.mjs";
import { BUTTON_ICONS } from "./ui-button-catalog.mjs";
import { verbIcon } from "./ui-verb-icons.mjs";
import { controlPages, pageReference, withReference } from "../rules/references.mjs";

let cachedFields = null;
let cachedFieldsLang = null;
const fields = () => {
  const lang = globalThis.game?.i18n?.lang ?? "";
  if (cachedFields && cachedFieldsLang === lang) return cachedFields;
  cachedFieldsLang = lang;
  return (cachedFields = {
    attackAction: loc`Attack action`,
    distanceFeet: loc`Distance (ft)`,
    modifier: loc`Modifier`,
    bonus: loc`Bonus / penalty`,
    dc: loc`DC`,
    targetActorUuid: loc`Target`,
    targetUuid: loc`Target`,
    weaponId: loc`Weapon`,
    aimed: loc`Aim already taken`,
    braced: loc`Brace already taken`,
    stableSurface: loc`Bracing surface`,
    fireMode: loc`Fire mode`,
    rollMode: loc`Roll visibility`,
    checkMethod: loc`Check method`,
    search: loc`Search`,
    qualifiedOnly: loc`Qualified only`,
    name: loc`Name`,
    "system.codename": loc`Code name`,
    "system.biography": loc`Biography`,
    "system.description": loc`Description`,
    "system.quantity": loc`Quantity`,
    "system.equipped": loc`Equipped`,
    "system.carried": loc`Carried`,
    "system.reserve": loc`Reserve gear`,
    "system.damage": loc`Damage`,
    "system.shotsLoaded": loc`Loaded ammo`,
    "system.shotsSpare": loc`Spare ammo`,
    "system.vitality.value": loc`Vitality now`,
    "system.wounds.value": loc`Wounds now`,
    "system.actionDice.value": loc`Action dice`,
    "system.caliber": loc`Caliber`,
    "system.pickCount": loc`Gear picks`,
    "system.weight": loc`Weight`,
    "system.source": loc`Source`,
    "system.qualities": loc`Qualities`,
    "system.error": loc`Error range`,
    "system.threat": loc`Threat range`,
    "system.damageReduction": loc`Damage reduction`,
    "flags.spycraft2.nonLethal.stress": loc`Stress`,
    "flags.spycraft2.nonLethal.subdual": loc`Subdual`
  });
};

let cachedActions = null;
let cachedActionsLang = null;
const actions = () => {
  const lang = globalThis.game?.i18n?.lang ?? "";
  if (cachedActions && cachedActionsLang === lang) return cachedActions;
  cachedActionsLang = lang;
  return (cachedActions = {
    editImage: loc`Change image`,
    rollAttack: loc`Attack`,
    rollDamage: loc`Damage`,
    itemDelete: loc`Remove item`,
    toggleEditMode: loc`Edit character`,
    syncGrants: loc`Refresh grants`,
    startMission: loc`Start mission`,
    endMission: loc`End mission`,
    clearMission: loc`Clear mission`,
    healActionDice: loc`Heal with action dice (outside combat)`,
    settlePendingDamageSave: loc`Settle damage save`,
    reviewActorRules: loc`Review rules`,
    finishControl: loc`Resolve`,
    confirmControl: loc`Confirm`,
    boostControl: loc`Boost`,
    rerollControl: loc`Reroll`,
    clockAdvance: loc`Adjust time`,
    advance: loc`Adjust time`,
    clockDate: loc`Set date`,
    setDate: loc`Set date`,
    clockOpen: loc`Clock`,
    quickTimer: loc`Start timer`,
    extendTimer: loc`Extend timer`,
    deleteTimer: loc`Delete timer`,
    sessionDice: loc`Starting action dice`,
    caliberIncrease: loc`+1 Caliber`,
    awardStanding: loc`Award Rep / NW`,
    recordInfraction: loc`Record exposure`,
    gcDice: loc`GC dice`,
    dramaticOn: loc`Dramatic scene`,
    dramaticOff: loc`Standard scene`,
    doubleInitiative: loc`NPC init. ×2`,
    combatReference: loc`Combat ref.`,
    surprise: loc`Surprise rd`,
    fluidEvent: loc`Fluid init.`,
    sceneAdvance: loc`+1 scene`,
    npcEnable: loc`NPC mode`,
    npcPackages: loc`NPC packages`,
    npcPackageBands: loc`Package bands`,
    initializeResources: loc`Starting resources`,
    restoreRules: loc`Restore rules`,
    reviewRules: loc`Review rules`,
    setupTask: loc`Continue setup`,
    spendActionDie: loc`Spend action die`,
    itemEdit: loc`Edit item`,
    itemChat: loc`Share item`,
    manageAnalysisTasks: loc`Analysis tasks`,
    securityDevice: loc`Security device`,
    hazards: loc`Hazards`,
    possessions: loc`Random gear`,
    seasonQualities: loc`Campaign qualities`,
    rollInitiative: loc`Roll init.`
  });
};

const CONTROL =
  '[title], [data-tooltip], button, a[href], a[data-action], a[data-tab], a[data-roll-control], input:not([type="hidden"]), select, textarea, prose-mirror, summary, [role="button"], [role="tab"], [data-edit]';
/** Marks hover help this pass wrote, as opposed to help a template or a rule breakdown supplied. */
const GENERATED = "data-sc2-tip-generated";
const SCOPE = ".spycraft2, .spycraft2-roll-options, [data-sc2-tooltip-scope]";
const HELP_ICON = '[role="img"][tabindex="0"][data-tooltip], [role="img"][tabindex="0"][data-tooltip-html]';
const clean = text =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 350);

const IGNORED_TEXT_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA", "BUTTON", "PROSE-MIRROR"]);

function textWithoutControls(element) {
  if (!element) return "";
  let out = "";
  const walk = node => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) {
        out += child.nodeValue;
      } else if (child.nodeType === 1) {
        if (
          IGNORED_TEXT_TAGS.has(child.tagName) ||
          child.classList?.contains("hint") ||
          child.classList?.contains("notes")
        )
          continue;
        walk(child);
      }
    }
  };
  walk(element);
  return clean(out);
}

function labelFor(control, tableHeaders = null) {
  const explicit = control.getAttribute("aria-label");
  if (explicit) return clean(explicit);
  const labels = Array.from(control.labels ?? [])
    .map(textWithoutControls)
    .filter(Boolean);
  if (labels.length) return labels.join("; ");
  const label = textWithoutControls(control.closest("label"));
  if (label) return label;
  const group = control.closest(".form-group, .form-field, .field");
  const groupLabel = textWithoutControls(group?.querySelector("label"));
  if (groupLabel) return groupLabel;
  const tag = control.tagName;
  if (
    (tag === "BUTTON" ||
      tag === "A" ||
      tag === "SUMMARY" ||
      control.getAttribute("role") === "button" ||
      control.getAttribute("role") === "tab") &&
    clean(control.textContent)
  )
    return clean(control.textContent);
  const cell = control.closest("td");
  if (cell) {
    const table = cell.closest("table");
    let cols = table && tableHeaders ? tableHeaders.get(table) : null;
    if (table && !cols) {
      const cells = table.querySelector("thead tr")?.children;
      cols = cells ? Array.from(cells, textWithoutControls) : [];
      tableHeaders?.set(table, cols);
    }
    const column = cols
      ? (cols[cell.cellIndex] ?? "")
      : textWithoutControls(table?.querySelector("thead tr")?.children[cell.cellIndex]);
    // Row headings often contain a roll button; its text still identifies the field's skill or ability.
    const row = clean(cell.parentElement?.querySelector("th, td:first-child")?.textContent);
    if (column) return row ? `${row}: ${column}` : column;
  }
  if (
    tag === "INPUT" &&
    (control.type === "button" || control.type === "submit" || control.type === "reset") &&
    clean(control.value)
  )
    return clean(control.value);
  const placeholder = clean(control.getAttribute("placeholder"));
  if (placeholder) return placeholder;
  // Older compact forms sometimes omit a label; use the field's readable last segment.
  const name =
    control.getAttribute("name") ??
    control.dataset.action ??
    control.dataset.tab ??
    control.dataset.edit ??
    control.id ??
    "";
  const last =
    name
      .split(".")
      .filter(part => part && !/^\d+$/.test(part))
      .at(-1) ?? "";
  return clean(last.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " "));
}

/** Compact wording for Foundry tooltips and accessible field guidance. */
export function compactTooltip(text = "") {
  // Foundry localizes these keys; never abbreviate a key itself.
  if (/^[A-Z][\w-]*(?:\.[\w-]+)+$/.test(text)) return text;
  return clean(text)
    .replace(/^(?:Use|Enter|Choose an option for|Select this option:)\s+/i, "")
    .replace(/^Expand or collapse\s+/i, "")
    .replace(/^Show the (.+) section\.?$/i, "$1")
    .replace(/\s*Follow any prompts to review the details before confirming\.?/gi, "")
    .replace(/\brounds?\b/gi, "rd")
    .replace(/\bminutes?\b/gi, "min")
    .replace(/\bhours?\b/gi, "hr")
    .replace(/\bseconds?\b/gi, "sec")
    .replace(/\binitiative\b/gi, "init.")
    .replace(/\breputation\b/gi, "Rep")
    .replace(/\bnet worth\b/gi, "NW")
    .replace(/\.{1,3}$/, "")
    .trim();
}

export function tooltipText({ name = "", action = "", label = "", type = "", min, max }) {
  const readable = action.replace(/Controls?$/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
  let text = compactTooltip(fields()[name] ?? actions()[action] ?? label ?? readable);
  if (!text) text = compactTooltip(readable);
  if (
    type === "number" &&
    min !== undefined &&
    min !== null &&
    min !== "" &&
    max !== undefined &&
    max !== null &&
    max !== ""
  )
    text += ` (${min}–${max})`;
  return withReference(text, controlPages({ action }));
}

/** Preserve authored mechanics and HTML breakdowns; add only a verified citation for this rule control. */
export function referenceTooltip(control) {
  const pages = controlPages(control.dataset ?? {}),
    reference = pageReference(pages);
  if (!reference) return;
  let text = control.getAttribute("data-tooltip") ?? control.getAttribute("title") ?? labelFor(control);
  if (/^SPYCRAFT\.[\w.]+$/.test(text)) text = globalThis.game?.i18n?.localize?.(text) ?? text;
  if (text) control.setAttribute("data-tooltip", withReference(text, pages));
  const html = control.getAttribute("data-tooltip-html");
  if (html && !html.includes(reference)) control.setAttribute("data-tooltip-html", `${html}<br>${reference}`);
}

export function buttonIconKind(action = "", label = "", data = {}) {
  if (["clockStep", "step"].includes(action)) {
    const seconds = Number(data.seconds);
    const pair = [6, 60, 600, 3600, 28800, 86400].indexOf(Math.abs(seconds));
    if (pair >= 0) return { sheet: "time", index: pair * 2 + (seconds < 0 ? 1 : 0), grid: 4 };
  }
  const clocks = { clockAdvance: 12, advance: 12, clockDate: 13, setDate: 13, clockOpen: 14, quickTimer: 15 };
  if (Object.hasOwn(clocks, action)) return { sheet: "time", index: clocks[action], grid: 4 };
  const variant =
    action === "entry"
      ? data.change
      : action === "missionReport"
        ? data.planned
        : action === "groupInitiative"
          ? data.single
          : undefined;
  const key = variant !== undefined && BUTTON_ICONS[`${action}:${variant}`] ? `${action}:${variant}` : action;
  const match = BUTTON_ICONS[key] ?? BUTTON_ICONS[label.toLowerCase()];
  if (!match) return null;
  return { sheet: match[0], index: match[1], grid: 8 };
}

/** How a control presents its action: "icon" (pictogram only), "both" (pictogram and label) or "text". */
const DISPLAYS = ["icon", "both", "text"];
// These actions are labelled with a name or a number from the sheet, which must stay readable.
const DATA_ACTIONS = new Set([
  "rollSkill",
  "rollAbility",
  "rollSave",
  "rollKnowledge",
  "rollAttack",
  "rollDamage",
  "itemEdit",
  "openCompanion",
  "skillLevel",
  "setupTask"
]);

export function buttonDisplay(control) {
  const own = control.dataset?.sc2Display;
  if (DISPLAYS.includes(own)) return own;
  if (DATA_ACTIONS.has(control.dataset?.action)) return "text";
  const inherited = control.closest?.("[data-sc2-display]")?.dataset.sc2Display;
  return DISPLAYS.includes(inherited) ? inherited : "both";
}

function enhanceButtonIcon(control, label) {
  if (!label) return;
  const tag = control.tagName;
  const role = control.getAttribute("role");
  const actionAttr = control.dataset?.action;
  if (
    !(
      tag === "BUTTON" ||
      (tag === "A" && (actionAttr !== undefined || control.hasAttribute("data-roll-control"))) ||
      role === "button"
    ) ||
    // Stat blocks and tab navigation carry information beyond their action name.
    control.classList?.contains("stat") ||
    control.classList?.contains("header-control") ||
    role === "tab" ||
    actionAttr === "tab"
  )
    return;
  // Names and numbers are data; only action words are replaced or joined by a pictogram.
  const mode = buttonDisplay(control);
  if (mode === "text") return;
  const action = control.dataset.action ?? control.dataset.rollControl ?? "";
  // Common verbs use a single-colour glyph. Painted artwork is an illustration a region opts into.
  const glyph = verbIcon(action, control.dataset);
  const wantsArt = !!control.closest("[data-sc2-art]");
  const art = wantsArt || (!glyph && mode === "icon") ? buttonIconKind(action, label, control.dataset) : null;
  if (!glyph && !art) return;
  if (art) {
    const { sheet, index, grid } = art;
    control.dataset.sc2Icon = `${sheet}:${index}`;
    // The stylesheet maps each atlas to its image, so the address resolves beside the stylesheet.
    control.dataset.sc2Sheet = String(sheet);
    control.style.setProperty("--sc2-icon-grid", `${grid * 100}%`);
    control.style.setProperty("--sc2-icon-x", `${((index % grid) * 100) / (grid - 1)}%`);
    control.style.setProperty("--sc2-icon-y", `${(Math.floor(index / grid) * 100) / (grid - 1)}%`);
  } else {
    control.dataset.sc2Icon = glyph;
    control.dataset.sc2Sheet = "glyph";
  }
  control.dataset.sc2Mode = mode;
  if (!control.classList.contains("sc2-icon-button")) {
    const content = control.ownerDocument.createElement("span");
    content.className = "sc2-button-content";
    // The control's accessible name comes from aria-label in every mode.
    content.setAttribute("aria-hidden", "true");
    content.append(...control.childNodes);
    const icon = control.ownerDocument.createElement("span");
    icon.className = "sc2-button-icon";
    icon.setAttribute("aria-hidden", "true");
    control.append(icon, content);
    control.classList.add("sc2-icon-button");
  }
  const icon = control.querySelector(":scope > .sc2-button-icon");
  if (icon) icon.className = art ? "sc2-button-icon" : `sc2-button-icon fa-solid ${glyph}`;
}

// A details summary takes focus too: left out, a dialog with a folded section would wrap Tab before reaching it.
const FOCUSABLE =
  'summary, button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The controls Tab can reach inside an element, in order: enabled and actually shown. */
export function focusableIn(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter(
    element => !element.closest("[hidden], [inert]") && (element.getClientRects?.().length ?? 1) > 0
  );
}

/** Keep Tab inside a dialog: past the last control it wraps to the first, and Shift+Tab the other way. */
export function trapFocus(dialog, event) {
  const controls = focusableIn(dialog);
  if (!controls.length) return;
  const first = controls[0],
    last = controls.at(-1),
    active = dialog.ownerDocument?.activeElement;
  const inside = controls.includes(active);
  if (event.shiftKey && (active === first || !inside)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !inside)) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * Keyboard support for action links and image pickers, keeping Foundry's delegated handlers. The system's own
 * templates and dialogs author buttons (tools/test-templates.mjs, tools/test-dialog-markup.mjs), so this is a safety
 * net for markup from elsewhere.
 */
export function enhanceActionAccessibility(root) {
  if (!root?.querySelectorAll) return;
  const scope = root.closest?.(".application, [data-sc2-tooltip-scope]") ?? root.closest?.(SCOPE) ?? root;
  const setAttrIfChanged = (el, name, value) => {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  };
  const syncTabs = () => {
    const navs = scope.querySelectorAll("nav.sheet-tabs");
    if (!navs.length) return;
    const allPanels = [...scope.querySelectorAll(".tab[data-tab]")];
    const panelByKey = new Map();
    for (const p of allPanels) {
      const key = `${p.dataset.group ?? ""}\0${p.dataset.tab ?? ""}`;
      if (!panelByKey.has(key)) panelByKey.set(key, p);
    }
    for (const nav of navs) {
      const tabs = [...nav.querySelectorAll('[data-action="tab"]')];
      if (!tabs.length) continue;
      setAttrIfChanged(nav, "role", "tablist");
      setAttrIfChanged(nav, "aria-label", loc`Sheet sections`);
      const selected = tabs.find(tab => tab.classList.contains("active")) ?? tabs[0];
      for (const [index, tab] of tabs.entries()) {
        setAttrIfChanged(tab, "role", "tab");
        setAttrIfChanged(tab, "tabindex", tab === selected ? "0" : "-1");
        setAttrIfChanged(tab, "aria-selected", String(tab === selected));
        tab.id ||= `${scope.id || "sc2"}-${tab.dataset.group || "primary"}-tab-${index}`;
        const panel = panelByKey.get(`${tab.dataset.group ?? ""}\0${tab.dataset.tab ?? ""}`);
        if (panel) {
          panel.id ||= `${tab.id}-panel`;
          setAttrIfChanged(tab, "aria-controls", panel.id);
          setAttrIfChanged(panel, "role", "tabpanel");
          setAttrIfChanged(panel, "aria-labelledby", tab.id);
          setAttrIfChanged(panel, "aria-hidden", String(tab !== selected));
        }
      }
    }
  };
  const isSingleControl =
    root !== scope &&
    root.matches?.("button, input, select, textarea, a, img") &&
    !root.matches?.('[data-tab], [data-action="tab"], [role="tab"]');
  if (!isSingleControl || scope.dataset?.sc2TabsSynced !== "1") {
    syncTabs();
    if (scope.dataset) scope.dataset.sc2TabsSynced = "1";
  }
  const selector = "a[data-action]:not([href]), a[data-roll-control]:not([href]), img[data-edit]";
  for (const control of [...(root.matches?.(selector) ? [root] : []), ...root.querySelectorAll(selector)]) {
    if (control.dataset.action === "tab") continue;
    setAttrIfChanged(control, "role", "button");
    setAttrIfChanged(control, "tabindex", "0");
    if (control.matches("img[data-edit]") && !control.hasAttribute("aria-label"))
      control.setAttribute("aria-label", loc`Change image`);
  }
  if (scope.dataset.sc2Keyboard) return;
  scope.dataset.sc2Keyboard = "true";
  let pending = false;
  scope.addEventListener("click", () => {
    if (pending) return;
    pending = true;
    const update = () => {
      pending = false;
      if (scope.isConnected !== false) syncTabs();
    };
    const raf = scope.ownerDocument?.defaultView?.requestAnimationFrame ?? globalThis.requestAnimationFrame;
    if (typeof raf === "function") raf(update);
    else queueMicrotask(update);
  });
  scope.addEventListener("keydown", event => {
    if (event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey) {
      // Foundry binds Tab to cycling views whenever focus is not in a text field, so a focused sheet tab, link or
      // card button would swallow it. Inside the system's own windows Tab moves focus, as in any page.
      event.stopPropagation();
      if (scope.matches?.("dialog, .dialog")) trapFocus(scope, event);
      return;
    }
    const control = event.target.closest?.('[role="tab"], a[role="button"], img[role="button"]');
    if (!control || !scope.contains(control) || event.altKey || event.ctrlKey || event.metaKey) return;
    if (control.getAttribute("aria-disabled") === "true" || control.disabled) return;
    if (control.getAttribute("role") === "tab") {
      const tabs = [...control.closest('[role="tablist"]').querySelectorAll('[role="tab"]')];
      const index = tabs.indexOf(control);
      const next = {
        ArrowRight: (index + 1) % tabs.length,
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1
      }[event.key];
      if (next !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        tabs[next].click();
        tabs[next].focus();
        syncTabs();
        if (scope.dataset) scope.dataset.sc2TabsSynced = "1";
        return;
      }
    }
    if (["Enter", " "].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) control.click();
    }
  });
}

export function enhanceTooltips(root) {
  if (!root?.querySelectorAll) return;
  const isSingleControl = root.matches?.(CONTROL) && !root.querySelector?.(CONTROL);
  enhanceActionAccessibility(root);
  const controls = isSingleControl
    ? [root]
    : [...(root.matches?.(CONTROL) ? [root] : []), ...root.querySelectorAll(CONTROL)];
  const tableHeaders = controls.length > 4 ? new WeakMap() : null;
  for (const control of controls) {
    const sig = `${control.getAttribute("name") ?? ""}\0${control.dataset?.action ?? ""}\0${control.dataset?.rollControl ?? ""}\0${control.getAttribute("title") ?? ""}\0${control.getAttribute("data-tooltip") ?? ""}\0${control.getAttribute("data-tooltip-html") ?? ""}`;
    if (control.dataset?.sc2TipDone === "1" && control._sc2TipSig === sig) continue;
    const tag = control.tagName;
    const isInput = tag === "INPUT";
    const inputType = isInput ? control.type : "";
    const isFormField =
      (isInput && inputType !== "hidden") || tag === "SELECT" || tag === "TEXTAREA" || tag === "PROSE-MIRROR";
    const isActionButton =
      tag === "BUTTON" ||
      (tag === "A" && (control.hasAttribute("data-action") || control.hasAttribute("data-roll-control"))) ||
      control.getAttribute("role") === "button";
    const isButtonLike =
      isActionButton || (isInput && (inputType === "button" || inputType === "submit" || inputType === "reset"));
    // Capture the action name while text is still present, before replacing it with an icon.
    // Name controls even when they already have authored tooltips.
    const label = labelFor(control, tableHeaders);
    // Tooltips do not name form controls. Preserve real labels; supply a name only where one is missing.
    if (
      isFormField &&
      !control.hasAttribute("aria-label") &&
      !control.hasAttribute("aria-labelledby") &&
      (tag === "SELECT" || ![...(control.labels ?? [])].some(l => textWithoutControls(l))) &&
      label
    )
      control.setAttribute("aria-label", label);
    if (isButtonLike && !clean(control.getAttribute("aria-label")) && !control.hasAttribute("aria-labelledby") && label)
      control.setAttribute("aria-label", label);
    if (isActionButton) enhanceButtonIcon(control, label);
    // Help written in a template is the source of truth. The catalogue fills in only where none was written, and
    // only text this pass produced is shortened or replaced on a later pass.
    const authored =
      (control.hasAttribute("data-tooltip") || control.hasAttribute("title")) && !control.hasAttribute(GENERATED);
    if (!authored && isActionButton && !control.hasAttribute("data-tooltip-html")) {
      const text = tooltipText({ action: control.dataset.action ?? control.dataset.rollControl ?? "", label });
      // A tooltip that only repeats or shortens the words on the button says nothing: only a button shown as a
      // bare icon gets its name this way.
      if (text && !repeatsVisibleLabel(control, text)) {
        control.setAttribute("data-tooltip", text);
        control.setAttribute(GENERATED, "");
        control.removeAttribute("title");
        // The button's accessible name already identifies its action.
        control.removeAttribute("aria-description");
      }
    }
    if (!authored && !control.hasAttribute("data-tooltip-html")) {
      for (const attr of ["title", "data-tooltip", "aria-description"]) {
        if (control.hasAttribute(attr)) control.setAttribute(attr, compactTooltip(control.getAttribute(attr)));
      }
    }
    referenceTooltip(control);
    // Foundry owns hover help; a native title would show a second tooltip.
    if (control.hasAttribute("title")) {
      if (!control.hasAttribute("data-tooltip") && !control.hasAttribute("data-tooltip-html"))
        control.setAttribute("data-tooltip", control.getAttribute("title"));
      control.removeAttribute("title");
    }
    // Preserve authored help and calculated rule breakdowns.
    const stampDone = () => {
      if (control.dataset) control.dataset.sc2TipDone = "1";
      control._sc2TipSig = `${control.getAttribute("name") ?? ""}\0${control.dataset?.action ?? ""}\0${control.dataset?.rollControl ?? ""}\0${control.getAttribute("title") ?? ""}\0${control.getAttribute("data-tooltip") ?? ""}\0${control.getAttribute("data-tooltip-html") ?? ""}`;
    };
    if (
      control.hasAttribute("title") ||
      control.hasAttribute("data-tooltip") ||
      control.hasAttribute("data-tooltip-html")
    ) {
      stampDone();
      continue;
    }
    const group = control.closest(".form-group, .form-field, .field");
    const hint = clean(group?.querySelector(".hint, .notes, .form-hint")?.textContent);
    const text = tooltipText({
      name: control.getAttribute("name") ?? "",
      action:
        control.dataset.action ??
        control.dataset.rollControl ??
        (control.hasAttribute("data-tab") || control.getAttribute("role") === "tab"
          ? "tab"
          : control.hasAttribute("data-edit")
            ? "editImage"
            : tag === "A" && control.hasAttribute("href")
              ? "openLink"
              : ""),
      label,
      tag,
      type: control.getAttribute("type") ?? "",
      hint,
      min: control.getAttribute("min"),
      max: control.getAttribute("max"),
      step: control.getAttribute("step")
    });
    if (!text) {
      stampDone();
      continue;
    }
    // A section's heading is its own name: a tooltip or description made from its words (title and note run
    // together) says nothing new.
    if (tag === "SUMMARY") {
      stampDone();
      continue;
    }
    // Nor does help that only repeats the words a button or tab already shows.
    if (
      isInput || tag === "SELECT" || tag === "TEXTAREA"
        ? bare(text) === bare(label)
        : repeatsVisibleLabel(control, text)
    ) {
      stampDone();
      continue;
    }
    control.setAttribute("data-tooltip", text);
    control.setAttribute(GENERATED, "");
    referenceTooltip(control);
    // Field guidance remains available to assistive technology without a native hover popup.
    if (!control.hasAttribute("aria-description")) control.setAttribute("aria-description", text);
    stampDone();
  }
}

/** Letters and digits only, lower case: "Surprise rd" and "Surprise round" start alike. */
const bare = text =>
  clean(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** Whether help text only repeats the words a button already shows (whole, or shortened word by word). */
export function repeatsVisibleLabel(control, text) {
  if (buttonDisplay(control) === "icon") return false;
  const shown = bare(control.querySelector?.(".sc2-button-content")?.textContent ?? control.textContent);
  const help = bare(text);
  if (!shown || !help) return false;
  if (shown === help || shown.includes(help)) return true;
  // An abbreviation: every word of the help is the start of a word on the button ("init" for "initiative").
  const words = shown.split(" ");
  return help.split(" ").every(part => words.some(word => word.startsWith(part) || part.startsWith(word)));
}

/** Hover help goes away when its control is pressed, so it never sits over what the press opened or redrew. */
export function dismissTooltipOnPress(root = globalThis.document, { signal } = {}) {
  const opts = signal ? { capture: true, passive: true, signal } : { capture: true, passive: true };
  root?.addEventListener?.(
    "click",
    event => {
      const control = event.target?.closest?.("[data-tooltip], [data-tooltip-html]");
      if (!control) return;
      // The pressed control raises no help again until the pointer has left it: the pointer resting there after the
      // press would otherwise bring the help back over whatever the press opened.
      pressedControl = control;
      pressedKey = controlKey(control);
      globalThis.game?.tooltip?.deactivate?.();
    },
    opts
  );
  const left = event => {
    // Leaving the control or any part of it counts; moving between its own parts does not.
    if (!pressedControl || !pressedControl.contains?.(event.target)) return;
    if (event.relatedTarget && pressedControl.contains?.(event.relatedTarget)) return;
    pressedControl = null;
    pressedKey = "";
  };
  root?.addEventListener?.("pointerout", left, opts);
  root?.addEventListener?.("focusout", left, opts);
}

/** The control last pressed, which holds no help until the pointer leaves it. */
let pressedControl = null;
/** What the pressed control is, so its copy in a redrawn window is known as the same control. */
let pressedKey = "";

/** A control's window, action and help text: the same in a redraw's copy of it. */
function controlKey(control) {
  const own = control?.closest?.(".application, .app")?.id ?? "";
  const data = control?.dataset ?? {};
  const row = control?.closest?.("[data-uuid], [data-item-id], [data-index]"),
    identity = row?.dataset?.uuid ?? row?.dataset?.itemId ?? row?.dataset?.index ?? "";
  return [
    own,
    identity,
    data.action ?? "",
    data.tooltip ?? data.tooltipHtml ?? "",
    control?.textContent?.trim() ?? ""
  ].join("|");
}

/**
 * Whether help raised for a control may stand: the pointer is over it or a keyboard user's focus is on it, and no other
 * window covers it. Tracked per owning document so detached windows never clobber the main window.
 */
const heldByDoc = new WeakMap();
const clearKeyboardFns = new Set();
let fallbackHelpStands = () => true;
const helpStands = anchor => {
  const doc = anchor?.ownerDocument;
  const check = doc ? heldByDoc.get(doc) : null;
  return check ? check(anchor) : fallbackHelpStands(anchor);
};

let staleTooltipHooksInstalled = false;
function installStaleTooltipGlobalHooks() {
  if (staleTooltipHooksInstalled || !globalThis.Hooks?.on) return;
  staleTooltipHooksInstalled = true;
  const tooltip = () => globalThis.game?.tooltip;
  const onRender = () => {
    for (const clear of clearKeyboardFns) clear();
    tooltip()?.deactivate?.();
  };
  // A window that opens takes the help away: it was about a control the new window may now cover.
  globalThis.Hooks.on("renderApplicationV2", onRender);
  // So does any drawing of a window of the older application class, and any window that closes: its controls are
  // gone or redrawn.
  globalThis.Hooks.on("renderApplication", onRender);
  // Only help on a control of the closing window, or on one no longer on the page, goes with it.
  for (const hook of ["closeApplicationV2", "closeApplication"])
    globalThis.Hooks.on(hook, app => {
      const anchor = tooltip()?.element;
      if (!anchor) return;
      const element = app?.element?.[0] ?? app?.element;
      if (anchor.isConnected === false || element?.contains?.(anchor)) tooltip().deactivate?.();
    });
}

/** Whether help raised for this control waits: it was just pressed and the pointer has not left it. */
export function suppressedAfterPress(anchor) {
  if (!pressedControl || !anchor) return false;
  // The press redrew the window (the pointer still resting where it was): the new copy of the control is still the
  // pressed one, and raises no help until the pointer leaves it.
  if (pressedControl.isConnected === false) {
    if (!anchor.isConnected || controlKey(anchor) !== pressedKey) return false;
    pressedControl = anchor;
  }
  return pressedControl === anchor || !!pressedControl.contains?.(anchor) || !!anchor.contains?.(pressedControl);
}

/**
 * Hover help never outlives its control: it goes when the pointer or the focus leaves the control, and when the
 * control is redrawn or deleted from under it.
 */
const tooltipWatchers = new Map();
let tooltipManagerWrapped = false;

function syncTooltipWatchers(activeAnchor) {
  for (const watcher of tooltipWatchers.values()) {
    const activeHere =
      !!activeAnchor && (!watcher.doc || !activeAnchor.ownerDocument || activeAnchor.ownerDocument === watcher.doc);
    watcher.setActive(activeHere);
  }
}

export function dismissStaleTooltips(doc = globalThis.document, { signal } = {}) {
  const tooltip = () => globalThis.game?.tooltip;
  const win = doc?.defaultView ?? globalThis.window;
  const opts = signal ? { capture: true, passive: true, signal } : { capture: true, passive: true };
  const leaving = event => {
    const anchor = tooltip()?.element;
    if (!anchor || !event.target?.contains?.(anchor)) return;
    // Into the control's own parts, or onto the help itself (a locked tooltip can be read and scrolled), it stays.
    if (event.relatedTarget && anchor.contains?.(event.relatedTarget)) return;
    if (event.relatedTarget?.closest?.("#tooltip, .locked-tooltip")) return;
    tooltip().deactivate?.();
  };
  doc?.addEventListener?.("pointerout", leaving, opts);
  doc?.addEventListener?.("focusout", leaving, opts);
  // Help whose control was redrawn away, or that a redraw's focus restore raised while the pointer is elsewhere, goes.
  // Help stays while the pointer is over its control or keyboard focus is on it.
  // Focus holds help only for a keyboard user: focus a script put back after a click (a step press, a redraw) must
  // not keep help standing over the window that click opened.
  let keyboard = false;
  const clearKeyboard = () => (keyboard = false);
  clearKeyboardFns.add(clearKeyboard);
  doc?.addEventListener?.("keydown", () => (keyboard = true), opts);
  doc?.addEventListener?.("pointerdown", clearKeyboard, opts);
  // A control another window now covers holds no help either: the help would sit over that window.
  const covered = anchor => {
    const box = anchor.getBoundingClientRect?.();
    if (!box || !box.width || !box.height || typeof doc?.elementFromPoint !== "function") return false;
    const top = doc.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    if (!top || anchor.contains(top) || top.closest?.("#tooltip, .locked-tooltip")) return false;
    const own = anchor.closest?.(".application, .app, #interface");
    return !own?.contains?.(top);
  };
  const held = anchor => {
    try {
      // The same exception as on leaving: help the pointer is reading stays.
      if (doc?.querySelector?.("#tooltip:hover, .locked-tooltip:hover")) return true;
      if (covered(anchor)) return false;
      if (anchor.matches(":hover")) return true;
      return keyboard && (anchor.matches(":focus-visible") || !!anchor.querySelector?.(":focus-visible"));
    } catch {
      return true;
    }
  };
  // Leaving the window (another tab, another program) takes the help with it: nothing is pointing at it any more.
  doc?.addEventListener?.(
    "visibilitychange",
    () => {
      if (doc.visibilityState === "hidden") tooltip()?.deactivate?.();
    },
    signal ? { signal } : undefined
  );
  win?.addEventListener?.("blur", () => tooltip()?.deactivate?.(), signal ? { signal } : undefined);
  installStaleTooltipGlobalHooks();
  // Changing a sheet's tab or section hides the control the help was about.
  doc?.addEventListener?.(
    "click",
    event => {
      if (event.target?.closest?.("[data-tab], [data-action='tab'], .sheet-tabs a, nav.tabs a"))
        tooltip()?.deactivate?.();
    },
    opts
  );
  // A scroll moves the control out from under its help; help being read (the pointer on it) stays.
  doc?.addEventListener?.(
    "scroll",
    event => {
      const anchor = tooltip()?.element;
      if (!anchor || !event.target?.contains?.(anchor)) return;
      if (doc.querySelector?.("#tooltip:hover, .locked-tooltip:hover")) return;
      tooltip().deactivate?.();
    },
    opts
  );
  if (doc) heldByDoc.set(doc, held);
  else fallbackHelpStands = held;
  const Observer =
    typeof win?.MutationObserver === "function" && win.MutationObserver.prototype?.observe
      ? win.MutationObserver
      : globalThis.MutationObserver;
  let observer = null;
  let observing = false;
  if (Observer && doc?.body) {
    const candidate = new Observer(() => {
      if (tooltip()?.element?.isConnected === false) tooltip().deactivate?.();
    });
    if (typeof candidate?.observe === "function") observer = candidate;
  }
  const setInt = win?.setInterval?.bind(win) ?? setInterval;
  const clearInt = win?.clearInterval?.bind(win) ?? clearInterval;
  const checkStale = () => {
    const anchor = tooltip()?.element;
    if (!anchor) return;
    if (doc && anchor.ownerDocument && anchor.ownerDocument !== doc) return;
    const shown = tooltip()._sc2Shown;
    // Help text taken off the control (null) differs from what was raised, as changed text does.
    const text = anchor.dataset ? (anchor.dataset.tooltip ?? anchor.dataset.tooltipHtml ?? null) : undefined;
    if (
      anchor.isConnected === false ||
      (typeof anchor.matches === "function" && !held(anchor)) ||
      (typeof shown === "string" && text !== undefined && shown !== text)
    )
      tooltip().deactivate?.();
  };
  let intervalId = null;
  const setActive = active => {
    if (active) {
      if (observer && !observing && doc?.body) {
        observer.observe(doc.body, { childList: true, subtree: true });
        observing = true;
      }
      if (intervalId === null) intervalId = setInt(checkStale, 400);
    } else {
      if (observer && observing) {
        observer.disconnect();
        observing = false;
      }
      if (intervalId !== null) {
        clearInt(intervalId);
        intervalId = null;
      }
    }
  };
  const watcher = { doc, setActive };
  const watcherKey = doc ?? Symbol("doc");
  tooltipWatchers.set(watcherKey, watcher);
  // Start active if tooltip manager is not wrapped (standalone tests) or if a tooltip is currently shown.
  if (!tooltipManagerWrapped || tooltip()?.element) setActive(true);
  signal?.addEventListener?.(
    "abort",
    () => {
      setActive(false);
      tooltipWatchers.delete(watcherKey);
      clearKeyboardFns.delete(clearKeyboard);
      if (doc) heldByDoc.delete(doc);
    },
    { once: true }
  );
  return intervalId;
}

/**
 * Dismissed hover help is hidden at once. Foundry fades it out, and a fade that does not run (the page in the
 * background) leaves it standing over other windows; showing it again lifts the hiding.
 */
export function hideDismissedTooltips(manager = globalThis.game?.tooltip) {
  if (!manager || manager._sc2Hiding) return false;
  manager._sc2Hiding = true;
  tooltipManagerWrapped = true;
  syncTooltipWatchers(manager.element ?? null);
  const panel = anchor =>
    manager.tooltip ??
    anchor?.ownerDocument?.getElementById?.("tooltip") ??
    globalThis.document?.getElementById?.("tooltip");
  const { activate, deactivate } = manager;
  if (typeof activate !== "function" || typeof deactivate !== "function") return false;
  manager.activate = function (...args) {
    if (suppressedAfterPress(args[0])) return undefined;
    // Help whose raise was queued before a window opened over its control, or that focus moved by a script raised,
    // never appears: nothing is pointing at that control any more.
    if (args[0]?.isConnected === false) return undefined;
    if (typeof args[0]?.matches === "function" && !helpStands(args[0])) return undefined;
    const result = activate.apply(this, args);
    // The help as it was raised: a control whose help text changes under it (a fixed warning) drops the old one.
    const anchor = args[0];
    manager._sc2Shown = anchor?.dataset ? (anchor.dataset.tooltip ?? anchor.dataset.tooltipHtml ?? null) : null;
    syncTooltipWatchers(manager.element ?? anchor);
    // Lifted after Foundry's own work, which may dismiss the last help first.
    const element = panel(anchor);
    if (element?.style) element.style.visibility = "";
    return result;
  };
  manager.deactivate = function (...args) {
    const anchor = manager.element;
    const result = deactivate.apply(this, args);
    syncTooltipWatchers(null);
    const element = panel(anchor);
    if (element?.style) element.style.visibility = "hidden";
    return result;
  };
  return true;
}

/**
 * The part elements a partial redraw replaced, when the whole window was not drawn again and they all lie inside the
 * tooltip scope; otherwise null, and the whole window is walked.
 */
export function renderedParts(app, options = {}) {
  if (options.isFirstRender || !Array.isArray(options.parts) || !options.parts.length) return null;
  const all = app.parts && typeof app.parts === "object" ? app.parts : null;
  if (!all) return null;
  const names = Object.keys(all);
  if (names.every(name => options.parts.includes(name))) return null;
  const parts = options.parts.map(name => all[name]);
  return parts.every(part => part?.closest?.(SCOPE)) ? parts : null;
}

const tooltipDocs = new WeakMap();

/** Install per-document tooltip enhancement and stale-tooltip dismissal once per document, released on close. */
export function installTooltipDocument(doc = globalThis.document) {
  if (!doc?.addEventListener || tooltipDocs.has(doc)) return false;
  const win = doc.defaultView ?? globalThis;
  const Controller =
    typeof win?.AbortController === "function" && win.AbortController.prototype?.abort
      ? win.AbortController
      : AbortController;
  const controller = new Controller();
  tooltipDocs.set(doc, controller);
  const cleanup = () => {
    if (globalThis.game?.tooltip?.element?.ownerDocument === doc) globalThis.game.tooltip.deactivate?.();
    controller.abort();
    tooltipDocs.delete(doc);
  };
  if (doc !== globalThis.document && win?.addEventListener) {
    win.addEventListener("pagehide", cleanup, { once: true, signal: controller.signal });
  }
  dismissTooltipOnPress(doc, { signal: controller.signal });
  dismissStaleTooltips(doc, { signal: controller.signal });
  // Capture newly inserted controls before Foundry's delegated tooltip listener handles hover/focus.
  const prepare = event => {
    const control = event.target?.closest?.(CONTROL);
    if (control && (control.dataset?.sc2TipDone !== "1" || control.hasAttribute("title")) && control.closest(SCOPE))
      enhanceTooltips(control);
  };
  const onFocusIn = event => {
    prepare(event);
    // Foundry 14's TooltipManager listens for pointerenter/pointerleave only: raise help icons on keyboard focus
    // (:focus-visible) inside system windows.
    const icon = event.target?.closest?.(HELP_ICON);
    if (!icon || !icon.closest?.(SCOPE)) return;
    if (!icon.matches?.(":focus-visible") || !helpStands(icon)) return;
    const tip = globalThis.game?.tooltip;
    if (!tip?.activate) return;
    const options = icon.dataset?.tooltipHtml
      ? { html: icon.dataset.tooltipHtml }
      : { text: icon.dataset?.tooltip ?? "" };
    if (!options.text && !options.html) return;
    tip.activate(icon, options);
  };
  doc.addEventListener("pointerover", prepare, { capture: true, signal: controller.signal });
  doc.addEventListener("focusin", onFocusIn, { capture: true, signal: controller.signal });
  // Let Escape hide a focused help icon's tooltip without also closing the sheet.
  doc.addEventListener(
    "keydown",
    event => {
      if (event.key !== "Escape") return;
      const tip = globalThis.game?.tooltip;
      const anchor = tip?.element;
      if (!anchor || anchor.ownerDocument !== doc) return;
      if (!anchor.matches?.(HELP_ICON) || !anchor.closest?.(SCOPE)) return;
      tip.deactivate?.();
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    { capture: true, signal: controller.signal }
  );
  return true;
}

export function installUITooltipHooks() {
  globalThis.Hooks?.once?.("ready", () => hideDismissedTooltips());
  installTooltipDocument(globalThis.document);
  const render = (app, options = {}) => {
    const element = app.element;
    if (element?.ownerDocument) installTooltipDocument(element.ownerDocument);
    if (!(element?.matches?.(SCOPE) || element?.querySelector?.(SCOPE))) return;
    // A redraw of some parts (a sheet's skills tab after an edit) walks only those parts, not every tab again.
    const parts = renderedParts(app, options);
    if (parts) {
      parts.forEach(enhanceTooltips);
      return;
    }
    if (element.matches(SCOPE)) enhanceTooltips(element);
    else element.querySelectorAll(SCOPE).forEach(enhanceTooltips);
  };
  // Foundry calls the render hook once for each class in an application's chain, so this one also covers dialogs.
  // A window drawn, redrawn or closed also takes away any hover help left over it from the control that opened it.
  const dismiss = () => globalThis.game?.tooltip?.deactivate?.();
  Hooks.on("renderApplicationV2", (app, _element, _context, options) => {
    dismiss();
    render(app, options);
  });
  Hooks.on("closeApplicationV2", dismiss);
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (html?.ownerDocument) installTooltipDocument(html.ownerDocument);
    if (!message.flags?.spycraft2) return;
    html.setAttribute("data-sc2-tooltip-scope", "");
    html.classList.add("sc2-card");
    enhanceTooltips(html);
  });
}
