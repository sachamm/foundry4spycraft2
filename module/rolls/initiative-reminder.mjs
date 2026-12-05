/** The roll control on an owned pre-combat Initiative reminder card. */
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { queueInitiative } from "../services/combat-queue.mjs";
import { refuse } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";

rollPipeline.register({
  id: "initiativeReminder",
  kinds: ["note"],
  order: 9800,
  chatControls({ check, actor, message }) {
    const reminder = check.initiativeReminder;
    if (!reminder || !actor?.isOwner) return null;
    const combat = [...(globalThis.game?.combats ?? [])].find(c => c.uuid === reminder.combatUuid);
    const entry = [...(combat?.combatants ?? [])].find(
      c => c.id === reminder.combatantId && c.actor?.uuid === actor.uuid
    );
    if (!entry?.isOwner || entry.isDefeated) return null;
    if (Number.isFinite(entry.initiative))
      return [
        {
          label: loc`Initiative Count ${entry.initiative}`,
          disabled: loc`Initiative is already rolled.`,
          run: () => null
        }
      ];
    return [
      {
        label: loc`Roll Initiative`,
        placement: "card",
        emphasis: "primary",
        run: () =>
          queueInitiative(async () => {
            const current = [...(combat.combatants ?? [])].find(c => c.id === entry.id && c.actor?.uuid === actor.uuid);
            if (![...(globalThis.game?.combats ?? [])].includes(combat))
              return refuse(loc`The original combat is no longer available. Review the tracker.`);
            if (!current?.isOwner || current.isDefeated || Number.isFinite(current.initiative))
              return refuse(loc`This Initiative is already rolled or the combatant changed. Review the tracker.`);
            await combat.rollInitiative([current.id]);
            globalThis.ui?.chat?.updateMessage?.(message);
            return true;
          })
      }
    ];
  }
});
