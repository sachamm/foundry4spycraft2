/**
 * Keeps the system's chat cards short. The header names the speaker by code name (or the short part of the name)
 * and says what was rolled in one line; the rule notes that followed that line move into a closed "Details"
 * disclosure at the foot of the card, with the reminder of what the system does and what the table decides.
 * Nothing is dropped: the full name is the sender's tooltip and every note is one click away.
 */
import { loc } from "../i18n.mjs";
import { resolutionGuide } from "./resolution-text.mjs";
import { spendProfile } from "../rules/gc/npc-state.mjs";
import { resultHiddenFrom } from "./card-visibility.mjs";
import { visibleModifierPills, mayExplain } from "./chat-breakdown.mjs";
import { isHiddenCombatant } from "../rules/target-visibility.mjs";

const CHECK_KINDS = new Set(["attack", "skill", "ability", "save", "knowledge", "damage"]);
const MAX_MODIFIER_PILLS = 3;
const SPEND_CLOSE_IDS = new Set([
  "quickBoostControl",
  "boostControl",
  "generousControl",
  "confirmControl",
  "finishControl"
]);
const MAX_CHIP_NAME_LENGTH = 16;
const GRAPHEME_SEGMENTER =
  typeof Intl?.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

function compactNameLabel(name, max = MAX_CHIP_NAME_LENGTH) {
  const text = typeof name === "string" ? name.trim() : "";
  const chars = GRAPHEME_SEGMENTER ? [...GRAPHEME_SEGMENTER.segment(text)].map(s => s.segment) : [...text];
  if (chars.length <= max) return text;
  return `${chars
    .slice(0, max - 1)
    .join("")
    .trimEnd()}…`;
}

/** Keep compact row button labels readable without clipping while preserving full text as accessible name & tooltip. */
function compactSpendButtonLabel(btn) {
  if (!btn || btn.dataset?.sc2CompactLabel) return;
  const full = btn.textContent.trim();
  if (!full) return;
  const id = btn.dataset?.rollControl;
  let compact = btn.dataset?.compactLabel;
  if (id === "boostControl" && !btn.classList.contains("sc2-split-more")) compact = loc`Spend dice…`;
  if (id === "generousControl") compact = loc`Teammate die`;
  if (id === "confirmControl") compact ??= loc`Confirm`;
  if (!compact || compact === full) return;
  btn.dataset.sc2CompactLabel = "true";
  const reason = btn.dataset.tooltip || full;
  if (id === "confirmControl" && btn.disabled) {
    btn.disabled = false;
    btn.setAttribute("aria-disabled", "true");
    btn.setAttribute("aria-label", reason);
    btn.dataset.tooltip = reason;
    const block = event => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    // Guard in capture phase on the row so earlier or ancestor listeners cannot fire on an aria-disabled button.
    btn.parentElement?.addEventListener?.(
      "click",
      event => {
        if (event.target === btn || btn.contains?.(event.target)) block(event);
      },
      true
    );
    btn.addEventListener?.("click", block, true);
    btn.addEventListener?.("keydown", event => {
      if (event.key === "Enter" || event.key === " ") block(event);
    });
  } else {
    if (!btn.getAttribute("aria-label")) btn.setAttribute("aria-label", full);
    if (!btn.dataset.tooltip) btn.dataset.tooltip = full;
  }
  btn.textContent = compact;
}

/** Shorten long target names on the primary Resolve button while preserving the full accessible name and tooltip. */
function compactPrimaryResolveLabel(btn) {
  if (!btn || btn.dataset?.sc2CompactLabel || btn.dataset?.rollControl !== "attackResolutionControl") return;
  const full = btn.textContent.trim();
  const match = full.match(/^Resolve against (.+)$/);
  if (!match) return;
  const short = compactNameLabel(shortSpeakerName(match[1]));
  const compact = loc`Resolve against ${short}`;
  if (!short || compact === full) return;
  btn.dataset.sc2CompactLabel = "true";
  if (!btn.getAttribute("aria-label")) btn.setAttribute("aria-label", full);
  if (!btn.dataset.tooltip) btn.dataset.tooltip = full;
  btn.textContent = compact;
}

/**
 * The name to show on a card: the actor's code name when it has one, otherwise the name without the role or
 * grade a token name adds ("Luka Petrov — Soldier 1 (Close protection)" shows "Luka Petrov").
 */
export function shortSpeakerName(fullName, codename) {
  const code = typeof codename === "string" ? codename.trim() : "";
  if (code) return code;
  const name = typeof fullName === "string" ? fullName.trim() : "";
  const short = name.split(/\s+[—–]\s+|\s+\(/)[0].trim();
  return short || name;
}

function speakerActor(message) {
  const speaker = message.speaker ?? {};
  try {
    const token = speaker.token && speaker.scene ? game.scenes?.get(speaker.scene)?.tokens?.get(speaker.token) : null;
    return token?.actor ?? (speaker.actor ? game.actors?.get(speaker.actor) : null) ?? null;
  } catch {
    return null;
  }
}

function shortenSender(message, html) {
  const sender = html.querySelector?.(".message-header .message-sender");
  if (!sender || sender.dataset.sc2Short) return;
  const full = sender.textContent.trim();
  const short = shortSpeakerName(full, speakerActor(message)?.system?.codename);
  sender.dataset.sc2Short = "true";
  if (!short || short === full) return;
  sender.textContent = short;
  sender.dataset.tooltip = full;
  sender.setAttribute("aria-label", full);
}

/** Move everything after the flavor's first line break into `target`, as one paragraph per line. */
function takeFlavorNotes(flavor, target) {
  const nodes = [...flavor.childNodes];
  const split = nodes.findIndex(node => node.nodeName === "BR");
  if (split < 0) return 0;
  const doc = flavor.ownerDocument;
  let line = doc.createElement("p"),
    count = 0;
  const flush = () => {
    if (line.textContent.trim()) {
      target.append(line);
      count++;
    }
    line = doc.createElement("p");
  };
  for (const node of nodes.slice(split)) {
    if (node.nodeName === "BR") {
      node.remove();
      flush();
    } else line.append(node);
  }
  flush();
  return count;
}

function guideLines(kind, doc) {
  const descriptions = resolutionGuide(kind);
  return [
    [loc`System:`, descriptions.automatic],
    [loc`You / GC:`, descriptions.manual]
  ].map(([label, text]) => {
    const p = doc.createElement("p"),
      strong = doc.createElement("strong");
    strong.textContent = label + " ";
    p.append(strong, doc.createTextNode(text));
    return p;
  });
}

/**
 * Resolve a card speaker or target token on the currently viewed canvas scene only when the canvas is ready and the
 * token is visible to the current viewer (`noCanvas`-safe and recipient-visibility-gated).
 */
export function resolveVisibleCardToken({ sceneId = "", tokenId = "", tokenUuid = "", actorUuid = "" } = {}) {
  const canvasRef = globalThis.canvas;
  if (!canvasRef?.ready || !canvasRef.scene) return null;
  const scene = canvasRef.scene;
  const tokens =
    typeof scene.tokens?.values === "function"
      ? [...scene.tokens.values()]
      : Array.isArray(scene.tokens)
        ? scene.tokens
        : [];
  let doc = null;
  if (tokenUuid) {
    doc = tokens.find(t => t?.uuid === tokenUuid) ?? null;
  } else if (tokenId) {
    if (sceneId && scene.id && sceneId !== scene.id) return null;
    doc = scene.tokens?.get?.(tokenId) ?? tokens.find(t => (t?.id ?? t?._id) === tokenId) ?? null;
  } else if (actorUuid) {
    const matches = tokens.filter(t => t?.actor?.uuid === actorUuid);
    if (matches.length === 1) doc = matches[0];
  }
  if (!doc) return null;
  const obj = doc.object ?? null;
  if (!obj) return null;
  const isGM = globalThis.game?.user?.isGM === true;
  if (!isGM) {
    if (doc.hidden === true || isHiddenCombatant(doc.actor)) return null;
    const visionLimited = (canvasRef.visibility?.tokenVision ?? scene.tokenVision) === true;
    if (visionLimited ? obj.visible !== true : obj.visible === false) return null;
  }
  return obj;
}

/** Wire hover highlight and click-to-pan on a chat card chip, re-checking canvas readiness and visibility on each event. */
export function wireCardTokenLink(element, ref) {
  if (!element || element.dataset?.sc2TokenLink || !resolveVisibleCardToken(ref)) return false;
  let hoveredToken = null;
  const hover = on => {
    const EventCtor = element.ownerDocument?.defaultView?.PointerEvent ?? globalThis.PointerEvent ?? Event;
    if (!on) {
      if (!hoveredToken) return;
      const prior = hoveredToken;
      hoveredToken = null;
      try {
        prior._onHoverOut?.(new EventCtor("pointerleave"));
      } catch {
        /* a token mid-redraw */
      }
      return;
    }
    const token = resolveVisibleCardToken(ref);
    if (!token) return;
    try {
      token._onHoverIn?.(new EventCtor("pointerenter"), { hoverOutOthers: true });
      hoveredToken = token;
    } catch {
      /* a token mid-redraw */
    }
  };
  const pan = () => {
    const token = resolveVisibleCardToken(ref);
    if (!token?.center) return;
    globalThis.canvas?.animatePan?.({ x: token.center.x, y: token.center.y, duration: 250 });
  };
  element.dataset.sc2TokenLink = "true";
  element.classList?.add?.("sc2-card-token-link");
  if (!["BUTTON", "A"].includes(element.tagName)) {
    if (element.tabIndex < 0) element.tabIndex = 0;
    if (!element.getAttribute?.("role")) element.setAttribute?.("role", "button");
  }
  element.addEventListener?.("pointerenter", () => hover(true));
  element.addEventListener?.("pointerleave", () => hover(false));
  element.addEventListener?.("click", event => {
    event?.preventDefault?.();
    pan();
  });
  if (!["BUTTON", "A"].includes(element.tagName)) {
    element.addEventListener?.("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      pan();
    });
  }
  return true;
}

function canDisplayTokenName(token) {
  if (globalThis.game?.user?.isGM || token?.actor?.isOwner) return true;
  const display = token?.document?.displayName;
  if (display === undefined || display === null) return true;
  const modes = globalThis.CONST?.TOKEN_DISPLAY_MODES ?? {};
  const publicModes = new Set([modes.HOVER ?? 30, modes.ALWAYS ?? 50]);
  return publicModes.has(display);
}

function wireSpeakerAndTargetLinks(message, html, check) {
  const speaker = message.speaker ?? {};
  const sender = html.querySelector?.(".message-header .message-sender");
  if (sender) {
    wireCardTokenLink(sender, {
      sceneId: speaker.scene ?? "",
      tokenId: speaker.token ?? "",
      actorUuid: speaker.actor ? `Actor.${speaker.actor}` : ""
    });
  }
  if (resultHiddenFrom(message)) return;
  const targetRef = {
    tokenUuid:
      check.attackContext?.target?.tokenUuid || check.targetTokenUuid || check.attackResolution?.targetTokenUuid || "",
    actorUuid:
      check.attackResolution?.targetUuid ||
      check.declaredTargetUuid ||
      check.attackContext?.targetActorUuid ||
      check.sourceAttack?.targetUuid ||
      ""
  };
  if (!targetRef.tokenUuid && !targetRef.actorUuid) return;
  const targetToken = resolveVisibleCardToken(targetRef);
  if (!targetToken) return;
  const header = html.querySelector?.(".message-header");
  if (!header || header.querySelector?.(".sc2-card-target-chip")) return;
  const doc = header.ownerDocument;
  const chip = doc.createElement("button");
  chip.type = "button";
  chip.className = "sc2-card-target-chip";
  const targetName = canDisplayTokenName(targetToken)
    ? shortSpeakerName(targetToken.document?.name ?? targetToken.name ?? "", targetToken.actor?.system?.codename)
    : loc`Target`;
  if (!targetName) return;
  const chipName = compactNameLabel(targetName);
  chip.textContent = loc`→ ${chipName}`;
  const locateLabel = loc`Locate ${targetName} on the map`;
  chip.setAttribute("aria-label", locateLabel);
  if (chipName !== targetName) chip.dataset.tooltip = locateLabel;
  if (wireCardTokenLink(chip, targetRef)) {
    const flavor = header.querySelector?.(".flavor-text");
    if (flavor) header.insertBefore(chip, flavor);
    else header.append(chip);
  }
}

/** Shorten a rendered system card (the `renderChatMessageHTML` hook). Runs after the buttons are added. */
export function compactChatCard(message, html) {
  const check = message.flags?.spycraft2;
  if (!check || !html?.querySelector) return;
  shortenSender(message, html);
  wireSpeakerAndTargetLinks(message, html, check);
  if (!CHECK_KINDS.has(check.checkKind)) return;
  const content = html.querySelector(".message-content");
  // A boosted result shows its new total where the dice total stands, with the roll's own total beside it, so the
  // card and its Apply button give the same number. A roll kept from this viewer (blind, or whispered to others)
  // keeps both: Foundry draws "?" there, and nothing here may put a number or a label beside it.
  const total = content?.querySelector?.(".dice-total"),
    rolledTotal = message.rolls?.[0]?.total,
    effective = check.effectiveTotal,
    secret = resultHiddenFrom(message);
  if (
    !secret &&
    total &&
    !total.dataset.sc2Effective &&
    Number.isFinite(effective) &&
    Number.isFinite(rolledTotal) &&
    effective !== rolledTotal
  ) {
    total.dataset.sc2Effective = "true";
    total.textContent = String(effective);
    const was = total.ownerDocument.createElement("small");
    was.className = "sc2-rolled-total";
    was.textContent = ` ${loc`(rolled ${rolledTotal})`}`;
    total.append(was);
  }
  if (!secret && check.checkKind === "damage" && total && !total.dataset.sc2DamageBasis) {
    total.dataset.sc2DamageBasis = "true";
    const basis = total.ownerDocument.createElement("small");
    basis.className = "sc2-rolled-total";
    basis.textContent = ` ${loc`rolled before defenses`}`;
    total.append(basis);
  }
  if (!content || content.querySelector(":scope > .sc2-card-details")) return;
  const doc = content.ownerDocument;
  const primary = [...html.querySelectorAll('button.sc2-primary-action, button[data-inline-cover-target="true"]')];
  const inlineCover = html.querySelector(".sc2-inline-cover");
  const hasPrimaryResolve = Boolean(
    inlineCover || html.querySelector('button.sc2-primary-action[data-roll-control="attackResolutionControl"]')
  );
  const secondaryResolveDialog = hasPrimaryResolve ? html.querySelector('button[data-roll-key="resolveDialog"]') : null;
  if (primary.length || inlineCover) {
    const leading = doc.createElement("div");
    leading.className = `spycraft2 roll-controls sc2-leading-controls${inlineCover ? " sc2-has-inline-cover" : ""}`;
    if (inlineCover) leading.append(inlineCover);
    for (const btn of primary) compactPrimaryResolveLabel(btn);
    leading.append(...primary);
    content.append(leading);
  }
  const details = doc.createElement("details");
  details.className = "spycraft2 sc2-card-details";
  const summary = doc.createElement("summary");
  summary.textContent = loc`Details`;
  const body = doc.createElement("div");
  body.className = "sc2-card-notes";
  if (secondaryResolveDialog) {
    const extraRow = doc.createElement("div");
    extraRow.className = "spycraft2 roll-controls sc2-details-controls";
    extraRow.append(secondaryResolveDialog);
    body.append(extraRow);
  }
  for (const row of html.querySelectorAll(".roll-controls")) if (!row.children.length) row.remove();
  // Keep Spend, Teammate die, Confirm, and Closing controls on a compact row even when extra controls appear.
  for (const row of html.querySelectorAll(".roll-controls:not(.sc2-leading-controls):not(.sc2-details-controls)")) {
    const buttons = [...row.children].filter(el => el.tagName === "BUTTON");
    if (
      buttons.length >= 2 &&
      buttons.length === row.children.length &&
      buttons.some(btn => SPEND_CLOSE_IDS.has(btn.dataset?.rollControl))
    ) {
      row.classList.add("sc2-spend-close-row");
      for (const btn of buttons) {
        if (SPEND_CLOSE_IDS.has(btn.dataset?.rollControl)) btn.dataset.sc2SpendClose = "true";
        compactSpendButtonLabel(btn);
      }
      if (buttons.length >= 4) row.classList.add("sc2-spend-close-tight");
    }
  }
  // Uncollapsed rule-exception callout (never hidden inside Details; always word + icon, never color alone).
  const overrides = check.rollAudit?.ruleOverrides?.length
    ? check.rollAudit.ruleOverrides
    : Array.isArray(check.ruleOverrides) && check.ruleOverrides.length
      ? check.ruleOverrides.map(label => ({ label: String(label) }))
      : [];
  if (!secret && overrides.length && !content.querySelector(".sc2-override-note")) {
    const callout = doc.createElement("div");
    callout.className = "spycraft2 sc2-override-note";
    callout.setAttribute("role", "note");
    const icon = doc.createElement("i");
    icon.className = "fa-solid fa-triangle-exclamation";
    icon.setAttribute("aria-hidden", "true");
    const label = doc.createElement("strong");
    label.textContent = loc`Rolled with table exception: `;
    const text = doc.createTextNode(overrides.map(item => item.label || String(item)).join(" "));
    callout.append(icon, doc.createTextNode(" "), label, text);
    const leadingEl = content.querySelector(".sc2-leading-controls");
    if (leadingEl) leadingEl.before(callout);
    else content.append(callout);
  }
  // Compact audit provenance pills for skill rolls (custom attribute, improvised, half ranks, quick roll).
  const audit = check.rollAudit;
  if (!secret && audit && !content.querySelector(".sc2-audit-strip")) {
    const auditChips = [];
    for (const d of audit.discretions ?? []) {
      if (d?.label) auditChips.push({ text: d.label, warn: d.code === "custom-ability" });
    }
    if (audit.missingFocus && mayExplain(message, check, globalThis.game?.user)) {
      auditChips.push({ text: loc`Half ranks — no focus`, warn: true });
    }
    if (audit.errorPending) {
      auditChips.push({ text: loc`Error pending`, warn: true });
    }
    if (audit.quick && mayExplain(message, check, globalThis.game?.user)) {
      const quickNote = audit.quickAssumptions?.length
        ? loc`Quick: ${audit.quickAssumptions.join(", ")}`
        : loc`Quick roll · standard options`;
      auditChips.push({ text: quickNote, warn: false });
    }
    if (auditChips.length) {
      const strip = doc.createElement("div");
      strip.className = "spycraft2 sc2-audit-strip";
      strip.setAttribute("role", "list");
      strip.setAttribute("aria-label", loc`Check summary`);
      for (const item of auditChips) {
        const chip = doc.createElement("span");
        chip.className = `sc2-modifier-pill${item.warn ? " sc2-audit-warn" : ""}`;
        chip.setAttribute("role", "listitem");
        chip.textContent = item.text;
        strip.append(chip);
      }
      const guideBox = content.querySelector(".sc2-result-guide");
      const modStrip = content.querySelector(".sc2-modifier-strip");
      if (modStrip) modStrip.after(strip);
      else if (guideBox) guideBox.after(strip);
      else content.prepend(strip);
    }
    if (mayExplain(message, check, globalThis.game?.user)) {
      const lines = [];
      if (audit.quickAssumptions?.length) lines.push(loc`Defaults used: ${audit.quickAssumptions.join("; ")}.`);
      if (audit.gear?.length) {
        lines.push(loc`Gear: ${audit.gear.map(g => `${g.requirement} (${g.itemName || g.status})`).join(", ")}.`);
      }
      if (audit.baseErrorSource) lines.push(loc`Base error: ${audit.baseErrorSource}.`);
      if (lines.length) {
        const p = doc.createElement("p");
        p.className = "sc2-audit-log";
        p.textContent = lines.join(" ");
        body.append(p);
      }
    }
  }
  const flavor = html.querySelector(".message-header .flavor-text");
  const notes = flavor ? takeFlavorNotes(flavor, body) : 0;
  // Render W1.4 modifiers[] as one 1-row capped strip of 13px provenance pills (+ "+N more" expanding Details),
  // strictly mayExplain()-gated so hidden NPC bonuses stay private.
  const pills = visibleModifierPills(message, check, globalThis.game?.user);
  let hasFullModifiers = false;
  if (pills.length && !content.querySelector(".sc2-modifier-strip")) {
    const strip = doc.createElement("div");
    strip.className = "spycraft2 sc2-modifier-strip";
    strip.setAttribute("role", "list");
    strip.setAttribute("aria-label", loc`Modifiers`);
    const pillEls = [];
    const initialCap = pills.length > MAX_MODIFIER_PILLS ? MAX_MODIFIER_PILLS : pills.length;
    for (let i = 0; i < initialCap; i++) {
      const pill = pills[i];
      const chip = doc.createElement("span");
      chip.className = "sc2-modifier-pill";
      chip.setAttribute("role", "listitem");
      chip.textContent = pill.text;
      if (pill.tooltip) {
        chip.dataset.tooltip = pill.tooltip;
        chip.setAttribute("aria-label", pill.tooltip);
      }
      pillEls.push(chip);
      strip.append(chip);
    }
    const more = doc.createElement("button");
    more.type = "button";
    more.className = "sc2-modifier-more";
    more.setAttribute("aria-expanded", "false");
    more.dataset.tooltip = loc`Show all modifiers in Details`;
    const updateMore = shownCount => {
      const hidden = pills.length - shownCount;
      if (hidden > 0) {
        more.textContent = loc`+${hidden} more`;
        more.setAttribute("aria-label", loc`Show ${hidden} more modifiers in Details`);
        if (!more.parentNode) strip.append(more);
      } else if (more.parentNode) {
        more.remove();
      }
    };
    const guideBox = content.querySelector(".sc2-result-guide");
    if (guideBox) guideBox.after(strip);
    else content.prepend(strip);
    updateMore(pillEls.length);
    // In a real browser layout, trim trailing pills until neither the strip nor any individual pill overflows,
    // keeping at least one visible pill so a lone long modifier never collapses to 0 pills + "+1 more".
    const trimOverflow = () => {
      if (!(strip.clientWidth > 0)) return false;
      const overflows = () =>
        strip.scrollWidth > strip.clientWidth + 1 || pillEls.some(el => el.scrollWidth > el.clientWidth + 1);
      while (pillEls.length > 1 && overflows()) {
        pillEls.pop().remove();
        updateMore(pillEls.length);
      }
      return true;
    };
    if (!trimOverflow()) {
      doc.defaultView?.requestAnimationFrame?.(() => trimOverflow());
    }
    more.addEventListener?.("click", () => {
      details.open = true;
      more.setAttribute("aria-expanded", "true");
      details.querySelector("summary")?.focus?.();
    });
    details.addEventListener?.("toggle", () => {
      more.setAttribute("aria-expanded", details.open ? "true" : "false");
    });
    const fullList = doc.createElement("ul");
    fullList.className = "sc2-card-modifiers-full";
    for (const pill of pills) {
      const li = doc.createElement("li");
      li.textContent = pill.tooltip || pill.text;
      fullList.append(li);
    }
    body.prepend(fullList);
    hasFullModifiers = true;
  }
  const actor = speakerActor(message);
  let threatAllowed = check.actionDiceAllowed !== false;
  if (actor?.type === "npc" && actor.isOwner) {
    try {
      const profile = spendProfile(actor);
      threatAllowed &&=
        profile.type === "special" || (check.checkKind === "attack" ? profile.treacherous : profile.prodigy);
    } catch {
      /* An incomplete NPC keeps its existing public notes. */
    }
  }
  // Keep outcome words in sight; the full explanation remains in closed Details, including on an error.
  const marks =
    check.criticalFailure || check.criticalSuccess
      ? []
      : [
          ...(body.querySelector(".spycraft2-error")
            ? [
                {
                  label: loc`Error`,
                  bad: true,
                  tip:
                    check.checkKind === "attack"
                      ? loc`The die landed in the error range: if the attack misses, the other side may spend an action die to make it a critical miss.`
                      : loc`The die landed in the error range: if the check fails, the other side may spend an action die to make it a critical failure.`
                }
              ]
            : []),
          ...(body.querySelector(".spycraft2-threat") && threatAllowed
            ? [
                {
                  label: loc`Threat`,
                  bad: false,
                  tip:
                    check.checkKind === "attack"
                      ? check.attackResolution?.hit === false
                        ? loc`The die landed in the threat range, but the attack missed: no critical hit.`
                        : loc`The die landed in the threat range: if the attack hits, an action die makes it a critical hit.`
                      : loc`The die landed in the threat range: if the check succeeds, an action die makes it a critical success.`
                }
              ]
            : [])
        ];
  if (flavor && marks.length && !flavor.querySelector(".sc2-card-mark")) {
    for (const { label, bad, tip } of marks) {
      const badge = doc.createElement("b");
      badge.className = `sc2-card-mark ${bad ? "spycraft2-error" : "spycraft2-threat"}`;
      badge.textContent = label;
      if (tip) {
        badge.dataset.tooltip = tip;
        badge.tabIndex = 0;
        badge.setAttribute("aria-label", `${label}. ${tip}`);
      }
      flavor.append(doc.createTextNode(" "), badge);
    }
  }
  details.append(summary, body);
  const guide = doc.createElement("div");
  guide.className = "sc2-card-guide";
  const kind = ["attack", "damage"].includes(check.checkKind) ? check.checkKind : "check";
  guide.append(...guideLines(kind, doc));
  details.append(guide);
  if (!notes && !hasFullModifiers && !secondaryResolveDialog && !body.children.length) body.remove();
  content.append(details);
}
