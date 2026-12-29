import { loc } from "../i18n.mjs";

/** Conditions this system adds to the token HUD: [id, label, icon]. Labels are read once the language is known. */
export const SYSTEM_STATUSES = [
  ["shaken-1", () => loc`Shaken I`],
  ["shaken-2", () => loc`Shaken II`],
  ["shaken-3", () => loc`Shaken III`],
  ["shaken-4", () => loc`Shaken IV`],
  ["sleep", () => loc`Sleeping`],
  ["drunk", () => loc`Drunk`],
  ["crouched", () => loc`Crouched`],
  ["mute", () => loc`Mute`],
  ["held", () => loc`Held`],
  ["pinned", () => loc`Pinned`],
  ["baffled", () => loc`Baffled`],
  ["incompetent", () => loc`Incompetent`],
  ["prone", () => loc`Prone`],
  ["sprawled", () => loc`Sprawled`],
  ["blind", () => loc`Blinded`],
  ["deaf", () => loc`Deafened`],
  ["entangled", () => loc`Entangled`],
  ["nauseated", () => loc`Nauseated`],
  ["sickened", () => loc`Sickened`],
  ["fatigued", () => loc`Fatigued`],
  ["exhausted", () => loc`Exhausted`],
  ["enraged", () => loc`Enraged`],
  ["unconscious", () => loc`Unconscious`],
  ["flat-footed", () => loc`Flat-footed`],
  ["stunned", () => loc`Stunned`],
  ["dazed", () => loc`Dazed`],
  ["helpless", () => loc`Helpless`],
  ["vulnerable", () => loc`Vulnerable`],
  ["paralyzed", () => loc`Paralyzed`],
  ["dying", () => loc`Dying`],
  ["bleeding", () => loc`Bleeding`],
  ["fixated", () => loc`Fixated`],
  ["frightened", () => loc`Frightened`],
  ["terrified", () => loc`Terrified`],
  ["frenzied", () => loc`Frenzied`],
  ["hidden", () => loc`Hidden`],
  ["reeling", () => loc`Reeling`, "icons/svg/daze.svg"]
];

/** Legacy status IDs accepted alongside canonical system status IDs. */
export const CONDITION_STATUS_ALIASES = Object.freeze({
  stunned: Object.freeze(["stun"]),
  paralyzed: Object.freeze(["paralysis"])
});

const LEGACY_CONDITION_STATUS_IDS = Object.freeze({
  stun: "stunned",
  paralysis: "paralyzed"
});

/** Map a legacy status ID (such as `stun` or `paralysis`) to its canonical registered ID. */
export const normalizeConditionStatusId = id => LEGACY_CONDITION_STATUS_IDS[id] ?? id;

/** Foundry core special statuses preserved alongside the system's own conditions. */
export const CORE_SPECIAL_STATUS_DEFAULTS = Object.freeze([
  { id: "dead", name: "EFFECT.StatusDead", img: "icons/svg/skull.svg" },
  { id: "invisible", name: "EFFECT.StatusInvisible", img: "icons/svg/invisible.svg" }
]);

/** Build CONFIG.statusEffects from the system's condition list and Foundry's special statuses. */
export function buildSystemStatusEffects(coreStatuses = [], coreSpecial = new Set()) {
  const ours = [
    ...SYSTEM_STATUSES.map(([id, , img]) => ({ id, name: id, img })),
    { id: "bound", img: "icons/svg/net.svg" }
  ];
  return [
    ...ours.map(({ id, name, img }) => ({
      ...coreStatuses.find(effect => effect.id === id),
      id,
      name: name ?? "SPYCRAFT.Condition.Bound",
      img: img ?? coreStatuses.find(effect => effect.id === id)?.img ?? "icons/svg/downgrade.svg"
    })),
    ...coreStatuses.filter(effect => coreSpecial.has(effect.id) && !ours.some(entry => entry.id === effect.id))
  ];
}
