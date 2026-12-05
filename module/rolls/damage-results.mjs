import { loc } from "../i18n.mjs";
import { appliedDamageEntries } from "../rules/damage-application.mjs";

/**
 * What applying a damage card did, above its rolled total: one summary per target followed by its report.
 * Everything is text. Older entries without a summary keep their report when one is available.
 */
export function renderDamageResults(check, html) {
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
    if (typeof entry.summary === "string" && entry.summary) {
      const headline = doc.createElement("p");
      const strong = doc.createElement("strong");
      strong.textContent = entry.summary.slice(0, 400);
      headline.append(strong);
      section.append(headline);
    }
    for (const line of Array.isArray(entry.report) ? entry.report : []) {
      if (typeof line !== "string" || !line) continue;
      const p = doc.createElement("p");
      p.textContent = line.slice(0, 400);
      section.append(p);
    }
  }
  const content = html.querySelector(".message-content") ?? html;
  content.prepend(section);
}
