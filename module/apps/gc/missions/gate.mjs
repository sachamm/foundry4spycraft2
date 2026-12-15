/**
 * The switch for the new missions code (docs/design/gc-console.md; tracking issue #474).
 *
 * Everything the redesign adds stays out of reach until the hidden world setting `spycraft2.missionsNext` is true:
 * a hook added for it returns at once when `missionsNextEnabled()` is false, and no window or menu reaches the new
 * code. The setting has no row in Configure Settings and defaults to false, so today's console is unchanged. Only
 * the switch-over (#491) turns it on and then removes it.
 */
const SYSTEM = "spycraft2";
const SETTING = "missionsNext";

/** Register the hidden switch. Called once in `init`. */
export function registerMissionsGate() {
  game.settings.register(SYSTEM, SETTING, { scope: "world", config: false, type: Boolean, default: false });
}

/** True only when the new missions code is switched on in this world. Safe before settings exist and in Node. */
export function missionsNextEnabled() {
  try {
    return globalThis.game?.settings?.get(SYSTEM, SETTING) === true;
  } catch {
    return false;
  }
}
