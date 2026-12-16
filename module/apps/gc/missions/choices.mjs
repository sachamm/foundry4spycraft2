/**
 * Ticks a GC changed in a console dialog, remembered on this client (GC Console plan v18, 19.3): "[ ] File it now"
 * in End mission, a quick-add line's kind, and the like. One client-scope setting, `missionChoices`, holds them all
 * as `{ [dialog]: { [key]: value } }`; it has no row in Configure Settings.
 *
 *   rememberedChoice(dialog, key, fallback)   the value kept for that dialog's key, else `fallback`
 *   rememberChoice(dialog, key, value)        keep it (a string, number or boolean); undefined forgets it
 *
 * Safe before the setting is registered and in Node: reading answers the fallback, keeping does nothing.
 */
const SYSTEM = "spycraft2";
export const CHOICES_SETTING = "missionChoices";

/** Register the setting. Called once in `init`. */
export function registerMissionChoices() {
  game.settings.register(SYSTEM, CHOICES_SETTING, { scope: "client", config: false, type: Object, default: {} });
}

function readAll() {
  try {
    const all = globalThis.game?.settings?.get(SYSTEM, CHOICES_SETTING);
    return all && typeof all === "object" ? all : {};
  } catch {
    return {};
  }
}

const keepable = value => ["string", "number", "boolean"].includes(typeof value);

/** The value this client kept for a dialog's key, or `fallback` when there is none of a plain type. */
export function rememberedChoice(dialog, key, fallback) {
  const value = readAll()[dialog]?.[key];
  return keepable(value) ? value : fallback;
}

/** Keep a dialog's choice on this client; `undefined` forgets it. Never throws. */
export async function rememberChoice(dialog, key, value) {
  if (!dialog || !key) return;
  const all = readAll(),
    current = all[dialog]?.[key];
  if (value === undefined ? current === undefined : !keepable(value) || current === value) return;
  const kept = { ...(all[dialog] ?? {}) };
  if (value === undefined) delete kept[key];
  else kept[key] = value;
  try {
    await globalThis.game?.settings?.set(SYSTEM, CHOICES_SETTING, { ...all, [dialog]: kept });
  } catch {
    // A choice that cannot be kept costs only a click next time.
  }
}
