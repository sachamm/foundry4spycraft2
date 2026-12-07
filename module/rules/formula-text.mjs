/**
 * The card's dice formula as a player writes it: "4d4" rather than the "max(1, 4d4 + (0))" the roll was built from.
 * The full formula stays in the tooltip.
 */
export function tidyFormulaText(formula = "") {
  let text = String(formula).trim();
  const floor = /^max\(\s*1\s*,\s*(.*)\)$/.exec(text);
  if (floor) text = floor[1];
  return text
    .replace(/\s*\+\s*\(\s*0\s*\)/g, "")
    .replace(/\(\s*([+-]?\d+)\s*\)/g, "$1")
    .replace(/\+\s*-/g, "- ")
    .replace(/\s+/g, " ")
    .trim();
}
