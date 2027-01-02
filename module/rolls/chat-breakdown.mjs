/**
 * The breakdown tooltip on a roll card: hovering (or focusing) the formula and total lists the die, each part of
 * the bonus and the total they reach, so nobody has to ask where "+7" came from. The card itself stays as short as
 * it was (style guide 7.5); the parts were recorded when the roll was made (`breakdown` on the check record).
 */
import { loc } from "../i18n.mjs";
import { tipHtml, tipLines } from "../handlebars-helpers.mjs";
import { checkBreakdown } from "../rules/bonus-breakdown.mjs";
import { getNpcPrivateRollEvidence } from "../rules/skill-audit.mjs";

const escape = text =>
  String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** The tooltip's rows for a check record, or null when the card has nothing to explain. */
export function breakdownTipRows(check) {
  const effectiveCheck =
    !check?.breakdown && check?.npcPrivateKey && globalThis.game?.user?.isGM
      ? { ...check, breakdown: getNpcPrivateRollEvidence(check.npcPrivateKey)?.breakdown ?? check.breakdown }
      : check;
  const breakdown = checkBreakdown(effectiveCheck);
  if (!breakdown) return null;
  const rows = breakdown.rows.map(row => [row.label, row.value]);
  if (breakdown.damage) return [...rows, [loc`Damage bonus`, breakdown.total, "total"]];
  const fixed = (check.checkMethod ?? "roll") !== "roll";
  return [
    [fixed ? loc`Taken` : loc`Die`, breakdown.die, "plain"],
    ...rows,
    [loc`Total`, breakdown.total, "plain total"]
  ];
}

/**
 * Whether this viewer is shown the parts. An agent's are open to the table, as its formula is. An NPC's stay with
 * whoever may open that NPC: an open NPC roll tells the players the result, not what the NPC is made of (7.2).
 */
export function mayExplain(message, check, user = globalThis.game?.user) {
  if (message.isContentVisible === false || (message.blind && !user?.isGM)) return false;
  if (user?.isGM || message.isAuthor) return true;
  let actor;
  try {
    actor = check?.actorUuid ? globalThis.fromUuidSync?.(check.actorUuid) : null;
  } catch {
    actor = null;
  }
  return !!actor && (actor.isOwner === true || actor.type === "agent");
}

const signedValue = value => {
  if (!Number.isFinite(value) || value === 0) return "";
  return value > 0 ? `+${value}` : `−${Math.abs(value)}`;
};

/**
 * Viewer-safe provenance modifier pills for compact chat cards (W3.2(c)).
 * Strictly `mayExplain()`-gated so hidden NPC bonuses and GC-private modifiers never render for non-GC players.
 */
export function visibleModifierPills(message, check, user = globalThis.game?.user) {
  if (!check || !mayExplain(message, check, user)) return [];
  const raw =
    Array.isArray(check.modifiers) && check.modifiers.length
      ? check.modifiers
      : Array.isArray(check.attackContext?.modifiers) && check.attackContext.modifiers.length
        ? check.attackContext.modifiers
        : [];
  if (!raw.length) return [];
  const isGM = user?.isGM === true;
  const pills = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.included === false || entry.droppedDuplicate === true) continue;
    if (!isGM && (entry.hidden === true || entry.private === true || entry.gcOnly === true || entry.recipient === "gc"))
      continue;
    const label = String(entry.label ?? "").trim();
    if (!label) continue;
    const numeric =
      entry.value != null && entry.value !== "" && Number.isFinite(Number(entry.value)) ? Number(entry.value) : null;
    const valueText = numeric !== null ? signedValue(numeric) : "";
    const text = valueText ? `${label} ${valueText}` : label;
    const source = String(entry.source ?? entry.sourceKind ?? "").trim();
    const reason = String(entry.reason ?? "").trim();
    const extra = [source, reason].filter(Boolean).join(" · ");
    pills.push({
      id: String(entry.id ?? label),
      label,
      value: numeric,
      valueText,
      source,
      text,
      tooltip: extra ? `${text} · ${extra}` : ""
    });
  }
  return pills;
}

/** Put the breakdown on a rendered roll card (the `renderChatMessageHTML` hook). */
export function renderCheckBreakdown(message, html, user = globalThis.game?.user) {
  const check = message.flags?.spycraft2;
  const result = html?.querySelector?.(".message-content .dice-result");
  if (!check || !result || result.dataset.sc2Breakdown || !mayExplain(message, check, user)) return;
  const rows = breakdownTipRows(check);
  if (!rows) return;
  const lines = tipLines(rows);
  const text = lines.map(line => line.text).join(" · ");
  result.dataset.sc2Breakdown = "true";
  result.dataset.tooltip = text;
  result.dataset.tooltipHtml = tipHtml(lines, escape);
  // Reachable by keyboard, and read out after the formula and total.
  result.tabIndex = 0;
  result.setAttribute("aria-description", text);
}
