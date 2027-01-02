/**
 * Lightweight client setting for Shift-click / quick-roll inversion so startup does not pull
 * `remembered-choices.mjs` (or `modifier-pills.mjs` / `map.mjs`) into the eager bundle.
 */
import { readSetting } from "../settings.mjs";
import { locKey } from "../i18n.mjs";

export function registerFastPathSetting() {
  game.settings.register("spycraft2", "skipRollDialogs", {
    name: locKey`Roll without the dialog by default`,
    hint: locKey`Off: a click opens the roll dialog and Shift-click rolls straight away with your last choices. On: the other way round.`,
    scope: "client",
    config: true,
    type: Boolean,
    default: false
  });
}

export function skipDialog(event) {
  const swapped = readSetting("skipRollDialogs", false) === true;
  return (event?.shiftKey === true) !== swapped;
}
