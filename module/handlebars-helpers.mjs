/**
 * The system's own Handlebars helpers. spycraft2.mjs registers them at init; the template test registers the same
 * functions on its own Handlebars, so a template that compiles there uses the helpers the sheets do.
 */

// A missing value shows a dash rather than "NaN". A negative number takes a true minus sign (U+2212), as the style
// guide asks (UX1-12); the text is for reading only, never parsed back into a formula.
export const signed = n =>
  !Number.isFinite(Number(n)) ? "—" : Number(n) >= 0 ? `+${Number(n)}` : `\u2212${Math.abs(Number(n))}`;

/**
 * The lines of a breakdown tooltip. A row is `[label, value]`, shown with a sign ("DEX +2"); a third entry changes
 * that: "plain" prints the value without a sign ("Base 12"), "total" marks the closing line, which is set in bold,
 * and "plain total" does both. A row without a value prints its label alone.
 * @param {Array<[string, number?, string?]>} rows
 * @returns {Array<{text: string, total: boolean}>}
 */
export function tipLines(rows) {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter(Array.isArray)
    .map(([label, value, kind]) => ({
      text: `${label ?? ""} ${value === undefined || value === null ? "" : /plain/.test(kind) ? value : signed(value)}`.trim(),
      total: /total/.test(kind)
    }))
    .filter(line => line.text);
}

/** The same lines as markup, one per line. `esc` escapes text for HTML. */
export const tipHtml = (lines, esc) =>
  lines.map(line => (line.total ? `<strong>${esc(line.text)}</strong>` : esc(line.text))).join("<br>");

/** @param {typeof Handlebars} handlebars */
export function registerSystemHelpers(handlebars) {
  handlebars.registerHelper("sc2signed", signed);
  handlebars.registerHelper("sc2eq", (a, b) => a == b); // loose on purpose: templates compare numbers with strings
  // A short fixed list of options written in the template: {{sc2options current "value" "Label.Key" "value2" "Label.Key2"}}.
  handlebars.registerHelper("sc2options", (selected, ...rest) => {
    rest.pop(); // Handlebars' options object
    const localize = key => handlebars.helpers.localize?.(key, { hash: {} }) ?? key;
    let html = "";
    for (let i = 0; i + 1 < rest.length; i += 2) {
      const value = String(rest[i]),
        chosen = value === String(selected ?? "");
      html += `<option value="${handlebars.escapeExpression(value)}"${chosen ? " selected" : ""}>${handlebars.escapeExpression(localize(rest[i + 1]))}</option>`;
    }
    return new handlebars.SafeString(html);
  });
  handlebars.registerHelper("sc2lt", (a, b) => Number(a) < Number(b));
  // A roll dialog template's slot for rule modules' pieces (module/rolls/dialog-templates.mjs): every piece whose
  // position is at least `from` and below `to` (no limit when `to` is left out), in order. The pieces are markup the
  // contributors built and escaped.
  handlebars.registerHelper("sc2slot", (from, ...rest) => {
    const options = rest.pop(),
      to = rest.length ? Number(rest[0]) : Infinity;
    const pieces = options?.data?.root?.pieces ?? [];
    return new handlebars.SafeString(
      pieces
        .filter(piece => piece.at >= Number(from) && piece.at < to)
        .map(piece => piece.html)
        .join("")
    );
  });
  // Tooltip attributes for a breakdown: plain text plus an HTML version with one row per line.
  // With `focus=true`, also adds `tabindex="0"` when the tooltip is non-empty so empty tips are not tab stops.
  handlebars.registerHelper("sc2tip", (rows, options) => {
    const lines = tipLines(rows);
    if (!lines.length) return "";
    const esc = handlebars.escapeExpression;
    const tabindex = options?.hash?.focus ? 'tabindex="0" ' : "";
    return new handlebars.SafeString(
      `${tabindex}data-tooltip="${esc(lines.map(line => line.text).join(" · "))}" data-tooltip-html="${esc(tipHtml(lines, esc))}"`
    );
  });
  // Tooltip attributes for a pick's rules summary, from ruleTip() in module/sheets/rule-tips.mjs.
  handlebars.registerHelper("sc2ruletip", tip => {
    if (!tip?.text) return "";
    const esc = handlebars.escapeExpression;
    return new handlebars.SafeString(`data-tooltip="${esc(tip.text)}" data-tooltip-html="${esc(tip.html)}"`);
  });
}
