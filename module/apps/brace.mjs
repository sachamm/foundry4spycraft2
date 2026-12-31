import { loc } from "../i18n.mjs";
import { trackedBrace } from "../rolls/tracked-brace.mjs";
import { cqbRangedWeapon } from "../rules/cqb.mjs";
import { actorUnableToAct } from "../rules/condition-context.mjs";
import { weaponErrorState } from "../rules/weapon-use.mjs";
import { halfActionsLeft } from "./gc/combat.mjs";

export function braceControl(actor, item) {
  if (!item?.system?.equipped || item.system.carried === false || !cqbRangedWeapon(item.system)) return null;
  const combat = actor.participatingCombat;
  const taken = !!trackedBrace(actor, item);
  const unavailable =
    weaponErrorState(item.system)?.reason ||
    (!combat?.started && loc`Enter combat first.`) ||
    (combat.combatant?.actor?.uuid !== actor.uuid && loc`Brace is taken on your own turn.`) ||
    (actorUnableToAct(actor) && loc`This character cannot act now.`) ||
    (!globalThis.game?.user?.isGM && halfActionsLeft(combat.combatant) < 1 && loc`No half actions left this turn.`) ||
    "";
  return { id: item.id, label: loc`Brace`, ariaLabel: loc`Brace with ${item.name} (half action)`, taken, unavailable };
}
