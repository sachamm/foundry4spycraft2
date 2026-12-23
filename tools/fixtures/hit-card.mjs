/**
 * An attack card with its hit recorded, for tests of the card's damage step: the character of
 * final-attack-actor.mjs with bare fists, an opponent, the card as Resolve leaves it (a hit on that opponent, not
 * yet finished) and the buttons the card then shows. Damage rolls go through the real Actor.rollDamage; what it
 * hands to rollCheck is the posted card's record, and every damage roll totals 5.
 */
import { finalAttackActor } from "./final-attack-actor.mjs";
import { rollPipeline } from "../../module/rules/roll-pipeline.mjs";
import "../../module/apps/damage-application.mjs";
import "../../module/apps/combat-actions.mjs";
import "../../module/apps/kick.mjs";
import "../../module/apps/wrestling.mjs";
import "../../module/apps/opportunist.mjs";
import "../../module/apps/dueling-basics.mjs";

export function hitCard(attackContext = {}, { feats = [], check = {}, recorded = true, armed = false } = {}) {
  const { a, w, messages } = finalAttackActor(feats);
  const fists = {
    id: "fists",
    uuid: "Actor.feint.Item.fists",
    name: "Fists",
    type: "weapon",
    system: { proficiency: "unarmed", damage: "1d4", qualities: "", equipped: true, carried: true, quantity: 1 }
  };
  a.items.push(fists);
  a.name = "Attacker";
  const post = a.rollCheck;
  a.rollCheck = async (...args) => {
    const posted = await post(...args);
    posted.flags.spycraft2.effectiveTotal = 5;
    return posted;
  };
  const weapon = armed ? w : fists;
  const target = {
    documentName: "Actor",
    uuid: "Actor.target",
    id: "target",
    type: "npc",
    name: "Target",
    statuses: new Set(),
    system: { wounds: { value: 10 }, vitality: { value: 10 }, conditionContext: {} }
  };
  const attack = {
    id: "hit",
    uuid: "ChatMessage.hit",
    isAuthor: true,
    flags: {
      spycraft2: {
        checkKind: "attack",
        actorUuid: a.uuid,
        weaponUuid: weapon.uuid,
        rawTotal: 20,
        effectiveTotal: 20,
        successConfirmed: true,
        attackContext: { targetActorUuid: target.uuid, ...attackContext },
        ...(recorded
          ? {
              attackResolution: {
                targetUuid: target.uuid,
                targetName: target.name,
                hit: true,
                hits: 1,
                total: 20,
                defense: 12
              }
            }
          : {}),
        ...check
      }
    },
    async update(patch) {
      for (const [path, value] of Object.entries(patch)) {
        const keys = path.split(".");
        let o = this;
        for (const key of keys.slice(0, -1)) o = o[key] ??= {};
        o[keys.at(-1)] = value;
      }
      return this;
    }
  };
  messages.push(attack);
  const known = globalThis.fromUuidSync;
  globalThis.fromUuidSync = id => (id === target.uuid ? target : known(id));
  globalThis.fromUuid = async id => globalThis.fromUuidSync(id);
  const notes = [];
  globalThis.ChatMessage.create = async data => {
    notes.push(data.content);
    return { id: "note" + notes.length, ...data };
  };
  const controls = () =>
    rollPipeline.chatControls({
      message: attack,
      check: attack.flags.spycraft2,
      actor: a,
      user: game.user,
      checkKind: "attack"
    }) ?? [];
  return {
    a,
    weapon,
    target,
    attack,
    messages,
    notes,
    controls,
    /** The link a damage roll carries to this hit, as the card's damage step and the sheet pass it. */
    link: { uuid: attack.uuid, targetUuid: target.uuid, ranged: false },
    /** The roll options this attack's own rule gives every damage roll that answers the hit. */
    ruleOptions: () =>
      rollPipeline.hitDamage({ checkKind: "attack", message: attack, check: attack.flags.spycraft2, actor: a })
        ?.options ?? null,
    /** The buttons that roll damage, as [label, emphasis, key]. */
    damageButtons: () =>
      controls()
        .filter(c => /damage/i.test(c.label) && !/review/i.test(c.label))
        .map(c => [c.label, c.emphasis ?? "", c.key ?? ""]),
    /** Presses the card's damage step (the highlighted button the damage key finds) and returns the damage card. */
    async rollStep() {
      const step = controls().find(c => c.key === "rollDamage");
      if (!step) throw new Error("The card offers no damage step.");
      const before = messages.length;
      await step.run();
      return messages.slice(before).find(m => m.flags?.spycraft2?.checkKind === "damage") ?? null;
    }
  };
}
