/**
 * Gunslinger’s Eye, p.182: as a free action, the character sizes up another character, learning their ranged attack
 * bonus, Initiative bonus and number of Ranged Combat feats; the target may spend 1 action die per detail to keep it
 * hidden (the GC asks). Uses per session: the character’s Ranged Combat feats. The same character can be sized up
 * once per mission.
 *
 * A player's request goes to the GC's client, which reads the target and lets the GC keep details hidden; only the
 * rest comes back to be whispered (module/apps/gunslinger.mjs).
 */
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";

// The tree is stored as its key ("rangedCombat"); older data used its name.
const rangedFeats = system =>
  new Set(
    (system?.activeFeatSelections ?? [])
      .filter(
        f =>
          String(f?.tree ?? "")
            .replace(/\s+/g, "")
            .toLowerCase() === "rangedcombat"
      )
      .map(f => f.name)
  ).size;

export function gunslingerSpec(system) {
  return system?.activeFeatNames?.includes("Gunslinger's Eye")
    ? {
        id: "gunslingersEye",
        name: loc`Gunslinger’s Eye`,
        period: "session",
        limit: rangedFeats(system),
        workflow: "gunslingersEye"
      }
    : null;
}

/** The three details, in the order the note gives them. */
export const GUNSLINGER_DETAILS = ["rangedAttack", "initiative", "rangedFeats"];

/** Refuses a target already sized up this mission. Reads nothing of the target but its uuid and name. */
export function gunslingerAllowed(target, { history = {}, mission = "initial" } = {}) {
  if (!target?.uuid) throw new Refusal(loc`Choose a character to size up.`);
  if ((history[mission] ?? []).includes(target.uuid))
    throw new Refusal(loc`${target.name} was already sized up this mission.`);
}

/** What the character learns, or an error if this target was already sized up this mission. */
export function gunslingerReading(target, { history = {}, mission = "initial" } = {}) {
  gunslingerAllowed(target, { history, mission });
  const s = target.system ?? {};
  return {
    rangedAttack: s.attack?.ranged ?? null,
    initiative: s.initiative?.total ?? null,
    rangedFeats: rangedFeats(s)
  };
}

/** The reading with the details the GC keeps hidden taken out, as it is sent to the player. */
export const gunslingerShown = (reading, hidden = []) => {
  const kept = GUNSLINGER_DETAILS.filter(key => hidden.includes(key));
  return {
    ...Object.fromEntries(GUNSLINGER_DETAILS.map(key => [key, kept.includes(key) ? null : (reading[key] ?? null)])),
    hidden: kept
  };
};

export function gunslingerNote(target, r) {
  const hidden = new Set(Array.isArray(r.hidden) ? r.hidden : []),
    show = (key, value) => (hidden.has(key) ? loc`hidden` : (value ?? "?"));
  const details = loc`ranged attack bonus ${show("rangedAttack", r.rangedAttack)}, Initiative bonus ${show("initiative", r.initiative)}, ${show("rangedFeats", r.rangedFeats)} Ranged Combat feats`;
  return hidden.size
    ? loc`Gunslinger's Eye on ${target.name}: ${details}. The target paid 1 action die for each hidden detail (p.182).`
    : loc`Gunslinger's Eye on ${target.name}: ${details} (p.182).`;
}
