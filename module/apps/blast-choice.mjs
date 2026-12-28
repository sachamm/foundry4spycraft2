import { gcAsk, gcOptions } from "./gc/ui.mjs";
import { loc } from "../i18n.mjs";
import { esc } from "../html.mjs";

export const blastQuery = "spycraft2.blastChoice";
export async function answerBlastChoice({ actorUuid, choices, shift }, { user } = {}) {
  if (!user?.isGM || !Array.isArray(choices) || !choices.length) return null;
  const actor = globalThis.fromUuidSync?.(actorUuid);
  if (!actor?.isOwner) return null;
  const result = await gcAsk(
    shift ? loc`Shift Ground Zero` : loc`Resolve blast saves`,
    `<p>${esc(actor.name)}</p><label>${shift ? loc`Origin square within Ground Zero` : loc`Preferred escape direction if movement is possible`}
 <select name="choice">${gcOptions(choices.map((label, i) => [i, label]))}</select></label>`,
    shift ? loc`Place` : loc`Roll saves`
  );
  return result ? Number(result.choice) : null;
}

export async function ownerDecision(actor, choices, shift = false) {
  if (!actor?.hasPlayerOwner) return undefined;
  const owner = [...game.users].find(u => !u.isGM && u.active && actor.testUserPermission(u, "OWNER"));
  if (!owner?.query) return undefined;
  try {
    const index = await owner.query(blastQuery, { actorUuid: actor.uuid, choices, shift }, { timeout: 60000 });
    return Number.isInteger(index) && index >= 0 && index < choices.length && actor.testUserPermission(owner, "OWNER")
      ? index
      : null;
  } catch {
    return null;
  }
}
