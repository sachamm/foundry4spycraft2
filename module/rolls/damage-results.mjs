import { loc } from "../i18n.mjs";
import { appliedDamageEntries } from "../rules/damage-application.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { canRevealHiddenTargetTo, fillTargetNameSlot } from "../rules/target-visibility.mjs";
import { resultHiddenFrom } from "./card-visibility.mjs";

/**
 * What applying a damage card did, above its rolled total: one summary per target followed by its report.
 * Everything is text. Older entries without a summary keep their report when one is available.
 */
export function renderDamageResults(check, html, user = globalThis.game?.user) {
  if (check?.checkKind !== "damage" || html.querySelector?.(".sc2-damage-results")) return;
  const entries = appliedDamageEntries(check).filter(
    entry => entry?.summary || (Array.isArray(entry?.report) && entry.report.length)
  );
  if (!entries.length) return;
  const doc = html.ownerDocument ?? document;
  const section = doc.createElement("section");
  section.className = "spycraft2 sc2-damage-results";
  section.setAttribute("aria-label", loc`Damage applied`);
  for (const entry of entries) {
    let revealedName = "";
    if (entry.targetNameHidden && entry.targetUuid) {
      try {
        const target = globalThis.fromUuidSync?.(entry.targetUuid) ?? null;
        if (target && canRevealHiddenTargetTo(target, { user })) revealedName = characterName(target);
      } catch {
        revealedName = "";
      }
    }
    if (typeof entry.summary === "string" && entry.summary) {
      const headline = doc.createElement("p");
      const strong = doc.createElement("strong");
      const summaryText =
        revealedName && entry.summaryTemplate
          ? fillTargetNameSlot(entry.summaryTemplate, revealedName, entry.summary)
          : entry.summary;
      strong.textContent = summaryText.slice(0, 400);
      headline.append(strong);
      section.append(headline);
    }
    const templates = Array.isArray(entry.reportTemplates) ? entry.reportTemplates : [];
    const lines = Array.isArray(entry.report) ? entry.report : [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (typeof line !== "string" || !line) continue;
      const p = doc.createElement("p");
      const lineText = revealedName && templates[i] ? fillTargetNameSlot(templates[i], revealedName, line) : line;
      p.textContent = lineText.slice(0, 400);
      section.append(p);
    }
  }
  const content = html.querySelector(".message-content") ?? html;
  content.prepend(section);
}

/**
 * Once the cover review has settled what gets through, a damage card's headline says it beside the rolled total, so
 * the number the eye lands on is the one applied. `outcomeOf` reads the review from the card's attack. A roll kept
 * from this viewer shows "?" there and gains nothing.
 */
export function renderAfterCover(message, html, outcomeOf, user = globalThis.game?.user) {
  const check = message.flags?.spycraft2;
  if (check?.checkKind !== "damage" || resultHiddenFrom(message, user)) return;
  const outcome = outcomeOf(message),
    total = html?.querySelector?.(".dice-total");
  if (!outcome?.settled || !total || total.querySelector(".sc2-after-cover")) return;
  const rolled = Math.max(
    0,
    Math.trunc(Number(Number.isFinite(check.effectiveTotal) ? check.effectiveTotal : message.rolls?.[0]?.total) || 0)
  );
  if (outcome.amount === rolled) return;
  const note = (total.ownerDocument ?? document).createElement("span");
  note.className = "sc2-after-cover";
  note.textContent = loc` → ${outcome.amount} after cover`;
  total.append(note);
}
