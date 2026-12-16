/**
 * The XP report card's HTML (GC Console plan v18, 19.2), as a pure function so the tests load it without Foundry.
 * report-card.mjs gathers the parts and posts it.
 */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";

const number = value => Number(value).toLocaleString("en-US");
const money = value => `$${Math.abs(value).toLocaleString("en-US")}`;
const signed = value => (value >= 0 ? `+${value}` : `${value}`);

/**
 * `parts`: `{ name, threatLevel, caliber, rows: [{ group, label, xp, ignored }], total, setByGC, rulesTotal,
 * warnings, characters: [html], standing: { reputation, netWorth }, agents: [{ id, name }] }`. The `characters`
 * lines are HTML the caller escaped; every other text is escaped here.
 */
export function xpReportContent(parts) {
  const rows = parts.rows ?? [];
  const groups = [...new Set(rows.map(row => row.group))];
  const table = groups
    .map(
      group =>
        `<b>${esc(group)}</b><br>${rows
          .filter(row => row.group === group)
          .map(row => `${esc(row.label)}${row.ignored ? esc(loc` (ignored: half)`) : ""}: ${signed(row.xp)}`)
          .join("<br>")}`
    )
    .join("<br>");
  const base = parts.setByGC
    ? loc`Base reward: ${number(parts.total)} (set by GC; by the rules ${number(parts.rulesTotal)})`
    : loc`Base reward: ${number(parts.total)}`;
  const buttons = (parts.agents ?? [])
    .map(
      agent =>
        `<button type="button" data-sc2-settle="${esc(agent.id)}">${esc(loc`Settle ${agent.name}'s XP`)}</button>`
    )
    .join("");
  const warnings = parts.warnings ?? [];
  return [
    `<div class="spycraft2 sc2-mission-report">`,
    `<p><b>${esc(loc`Earned mission XP: ${parts.name || loc`mission`}`)}</b> ${esc(loc`(Threat Level ${parts.threatLevel}, Caliber ${parts.caliber})`)}</p>`,
    `<p>${table || esc(loc`No XP earned yet.`)}</p>`,
    `<p><b>${esc(base)}</b>${warnings.length ? `<br><span class="bad">${warnings.map(esc).join("<br>")}</span>` : ""}</p>`,
    `<p><b>${esc(loc`Per character`)}</b> (p.440)<br>${(parts.characters ?? []).join("<br>")}</p>`,
    `<p>${esc(loc`Standing: Reputation ${signed(parts.standing?.reputation ?? 0)} or Net Worth +${money(parts.standing?.netWorth ?? 0)} each.`)}</p>`,
    buttons ? `<div class="roll-controls sc2-mission-report-settle">${buttons}</div>` : "",
    `</div>`
  ].join("");
}
