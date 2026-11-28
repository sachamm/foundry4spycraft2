/** The Called Shot's Initiative Count cost on the attack card (see module/rules/called-shot.mjs). */
import { shiftCount } from "./dueling.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";

rollPipeline.register({
  id: "calledShotControl",
  kinds: ["attack"],
  order: 9769,
  chatControls({ message, check, actor }) {
    const called = check.attackContext?.calledShot;
    if (!called || check.superseded || check.calledShotCount || !actor?.isOwner) return null;
    return [
      {
        label: loc`Called Shot: Initiative Count −${called.countCost}`,
        run: () => shiftCount(message, actor, -called.countCost, "calledShotCount", "Called Shot")
      }
    ];
  }
});

// The Count cost is part of the Called Shot: it is recorded once the attack card is posted, not left to a later press.
// A player's goes to the GC to record, as the button's would. The button stays for a card where this did not run.
globalThis.Hooks?.on?.("createChatMessage", async message => {
  const check = message?.flags?.spycraft2,
    called = check?.attackContext?.calledShot;
  if (!called?.countCost || check.superseded || check.calledShotCount || !check.countContext?.triggerId) return;
  if (message.author && message.author.id !== globalThis.game?.user?.id) return;
  const actor = globalThis.fromUuidSync?.(check.actorUuid ?? "");
  if (!actor?.isOwner) return;
  try {
    await shiftCount(message, actor, -called.countCost, "calledShotCount", loc`Called Shot`);
  } catch (error) {
    console.warn("spycraft2 | Called Shot Count cost not recorded", error);
  }
});

// Aim taken from the Your turn strip lasts while the aimer stays put and keeps the same target (p.352): the first
// aimed attack names the target, and a move by the aimer ends it.
globalThis.Hooks?.on?.("createChatMessage", async message => {
  const check = message?.flags?.spycraft2;
  if (check?.checkKind !== "attack" || !check.attackContext?.aimed) return;
  if (message.author && message.author.id !== globalThis.game?.user?.id) return;
  const actor = globalThis.fromUuidSync?.(check.actorUuid ?? "");
  const aim = actor?.getFlag?.("spycraft2", "aim"),
    target = check.attackResolution?.targetUuid || check.attackContext?.targetActorUuid || "";
  if (!aim || !actor.isOwner || !target || aim.targetUuid) return;
  await actor.setFlag("spycraft2", "aim", { ...aim, targetUuid: target }).catch(() => null);
});
globalThis.Hooks?.on?.("updateToken", (token, changed, _options, userId) => {
  if (userId !== globalThis.game?.user?.id || !("x" in (changed ?? {}) || "y" in (changed ?? {}))) return;
  const actor = token.actor;
  if (actor?.isOwner && actor.getFlag?.("spycraft2", "aim")) actor.unsetFlag("spycraft2", "aim").catch(() => null);
});
