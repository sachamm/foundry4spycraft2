/**
 * Heavy async actor workflow mixins loaded on demand (bundled into `lazy-ui.mjs` in release builds, or
 * dynamically imported directly by Node unit tests via `runtime-loader.mjs`).
 */
import { ActorRolls } from "./rolls.mjs";
import { ActorSkillRolls } from "./skill-rolls.mjs";
import { ActorAttackRolls } from "./attack-rolls.mjs";
import { ActorOutcomes } from "./outcomes.mjs";
import { ActorConditions } from "./conditions.mjs";
import { ActorActionDice } from "./action-dice.mjs";
import { ActorAbilities } from "./abilities.mjs";
import { ActorGear } from "./gear.mjs";

const MIXINS = [
  ActorGear,
  ActorAbilities,
  ActorActionDice,
  ActorConditions,
  ActorOutcomes,
  ActorAttackRolls,
  ActorSkillRolls,
  ActorRolls
];

const installedTargets = new WeakSet();

/** Install all async roll/action/condition/gear/ability mixin methods onto `ActorClass.prototype`. */
export function installActorRuntimeMixins(ActorClass) {
  if (!ActorClass || installedTargets.has(ActorClass)) return;
  installedTargets.add(ActorClass);
  let Carrier = class {};
  for (const mixin of MIXINS) Carrier = mixin(Carrier);
  // Walk the mixin prototype chain bottom-to-top so outer mixins win on any shared name, matching class inheritance.
  const chain = [];
  for (let proto = Carrier.prototype; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
    chain.push(proto);
  }
  chain.reverse();
  for (const proto of chain) {
    for (const key of Reflect.ownKeys(proto)) {
      if (key === "constructor") continue;
      // Preserve SpycraftActor's own non-proxy methods/getters (original subclass precedence over mixins).
      const existing = Object.getOwnPropertyDescriptor(ActorClass.prototype, key);
      if (existing && !existing.value?._sc2ActorMixinLazy) continue;
      const desc = Object.getOwnPropertyDescriptor(proto, key);
      if (desc) Object.defineProperty(ActorClass.prototype, key, desc);
    }
  }
}
