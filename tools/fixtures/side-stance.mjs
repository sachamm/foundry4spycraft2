import { makeFatigueActor } from "./fatigue-actor.mjs";
import { clock, sword, prep } from "./feint.mjs";
import { combatStanceProof } from "../../module/rules/combat-stance.mjs";
import { rollEvidence } from "../../module/rules/outcomes.mjs";
import { escapeHTML } from "../lib/fake-foundry.mjs";
foundry.utils.escapeHTML = escapeHTML;
export const controls = { draw: async () => {}, mode: "normal" };
let sequence = 0;
globalThis.ChatMessage = { getSpeaker: () => ({}) };
function receipt(id, c) {
  const m = { id, uuid: "ChatMessage." + id, flags: { spycraft2: c } };
  game.messages.push(m);
  return m;
}
globalThis.Roll = class {
  constructor(_f, data) {
    this.total = 12 + (data.total ?? 0);
    this.dice = [{ total: 12 }];
  }
  async evaluate() {
    await controls.draw();
    return this;
  }
  async toMessage(d) {
    if (controls.mode === "before") throw Error("posting failed");
    const m = receipt("attack" + ++sequence, d.flags.spycraft2);
    if (controls.mode === "after") throw Error("response lost");
    return m;
  }
};
export function actor() {
  const a = makeFatigueActor();
  a.uuid = "Actor.feint";
  a.name = "Fencer";
  a.documentName = "Actor";
  a.flags = {};
  a.getRollData = () => ({});
  a.items = [sword({ qualities: "FIN", damage: "1d6", error: 1, threat: 20, range: 0 })];
  a.items.get = id => a.items.find(i => i.id === id);
  a.system = prep(
    {
      ...a.system,
      activeFeatNames: ["Fencing Basics"],
      combatStance: { version: 1, key: "side", id: "side1", enteredAt: 0 }
    },
    a.items
  );
  a.clock = clock();
  a.mentalLeapCombatContext = () => ({ ...a.clock });
  a.update = async patch => {
    for (const [k, v] of Object.entries(patch)) a.system[k.replace("system.", "")] = structuredClone(v);
    return a;
  };
  game.messages = [];
  game.combat = { id: a.clock.id, started: true, combatants: [{ actor: a }] };
  game.combats = [game.combat];
  game.actors = [
    a,
    { uuid: "Actor.target", documentName: "Actor", type: "agent", isOwner: true, name: "Target", system: {} },
    { uuid: "Actor.other", documentName: "Actor", type: "agent", isOwner: true, name: "Other", system: {} }
  ];
  controls.draw = async () => {};
  controls.mode = "normal";
  return a;
}
export function source(a, id = "source", targetUuid = "Actor.target", stance = combatStanceProof(a.system)) {
  const x = {
      actorUuid: a.uuid,
      checkKind: "skill",
      skillKey: "sleightOfHand",
      checkId: "feint",
      checkMethod: "roll",
      resolved: true,
      successConfirmed: true,
      rawTotal: 20,
      effectiveTotal: 20,
      naturalDie: 12,
      rollData: { total: 8 },
      feint: { version: 3, role: "attacker", opponentUuid: targetUuid, combatStance: structuredClone(stance) }
    },
    y = {
      ...x,
      actorUuid: targetUuid,
      skillKey: "notice",
      checkId: "resist-feint",
      successConfirmed: false,
      rawTotal: 10,
      effectiveTotal: 10,
      naturalDie: 4,
      feint: { version: 3, role: "defender", opponentUuid: a.uuid, combatStance: { version: 1, stance: null } }
    },
    am = receipt(id, x),
    dm = receipt(id + "Defender", y),
    s = {
      version: 1,
      sideBenefitVersion: 1,
      attackerWon: true,
      winnerUuid: a.uuid,
      attackerUuid: a.uuid,
      defenderUuid: targetUuid,
      loserUuid: targetUuid,
      sourceMessage: am.uuid,
      defenderMessage: dm.uuid,
      sourceEvidence: [rollEvidence(x), rollEvidence(y)]
    };
  x.feintSettlement = structuredClone(s);
  y.feintSettlement = structuredClone(s);
  return { s, feint: x.feint };
}
export const opts = targetActorUuid => ({
  attackAction: "standard",
  targetActorUuid: targetActorUuid ?? "Actor.target"
});

const values = c => (typeof c?.values === "function" ? [...c.values()] : Array.isArray(c) ? c : []);
globalThis.fromUuidSync = id =>
  values(game.messages).find(m => m.uuid === id) ??
  values(game.actors).find(a => a.uuid === id) ??
  values(game.actors)
    .flatMap(a => values(a.items))
    .find(i => i.uuid === id) ??
  null;
globalThis.fromUuid = async id => fromUuidSync(id);
