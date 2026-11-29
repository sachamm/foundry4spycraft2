/** The Called Shot's Initiative Count cost on the attack card (see module/rules/called-shot.mjs). */
import { shiftCount } from "./dueling.mjs";
import { countClaims } from "../documents/actor/count-shifts.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
import { gcAvailable } from "./gc-relay.mjs";
import { distanceFeet } from "../rules/map.mjs";

/** Attack cards whose Called Shot Count cost this client has already sent. */
const sentCalledShots = new Set();

rollPipeline.register({
  id: "calledShotControl",
  kinds: ["attack"],
  order: 9769,
  chatControls({ message, check, actor }) {
    const called = check.attackContext?.calledShot;
    if (!called || check.superseded || check.calledShotCount || !actor?.isOwner) return null;
    // A player's Count change is recorded by the GC: with none connected, the button says so rather than do nothing.
    const away = !gcAvailable();
    // Once sent (by the attack card itself or a press), a second press would ask the GC twice.
    const key = `${check.countContext?.triggerId}-calledShotCount`;
    // A claim only reserved has not reached the Count yet (a write failed part way): the button stays to finish it.
    const claim = countClaims(actor)[key];
    if (sentCalledShots.has(message.id) || (claim && claim.state !== "reserved"))
      return [
        {
          label: loc`Called Shot: Initiative Count −${called.countCost}`,
          disabled: loc`Already sent to the GC.`,
          run: () => null
        }
      ];
    return [
      {
        label: loc`Called Shot: Initiative Count −${called.countCost}`,
        ...(away ? { disabled: loc`No GC is connected to set the Count change. Press this once the GC joins.` } : {}),
        run: () => {
          sentCalledShots.add(message.id);
          // A review cancelled, or nothing sent, leaves the button to press again.
          const reopen = () => {
            sentCalledShots.delete(message.id);
            globalThis.ui?.chat?.updateMessage?.(message);
          };
          return shiftCount(message, actor, -called.countCost, "calledShotCount", "Called Shot").then(
            result => {
              if (!result) reopen();
              return result;
            },
            error => {
              reopen();
              throw error;
            }
          );
        }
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
  // With no GC to record it, the player hears so at once; the card's button records it once the GC joins.
  if (!gcAvailable()) {
    globalThis.ui?.notifications?.info?.(
      loc`No GC is connected, so the Called Shot’s Count −${called.countCost} has not been set yet. Press its button on the card once the GC joins.`
    );
    return;
  }
  sentCalledShots.add(message.id);
  globalThis.ui?.chat?.updateMessage?.(message);
  try {
    await shiftCount(message, actor, -called.countCost, "calledShotCount", loc`Called Shot`);
  } catch (error) {
    console.warn("spycraft2 | Called Shot Count cost not recorded", error);
    // Not sent after all: the button is offered again.
    sentCalledShots.delete(message.id);
    globalThis.ui?.chat?.updateMessage?.(message);
  }
});

/*
 * An untrained attack drops the attacker's Initiative Count by 4 (p.328). It is queued as the Called Shot's cost is:
 * when the card posts if a GC is connected, else from a button on the card once one joins.
 */
const UNTRAINED_COUNT = 4;
const sentUntrained = new Set();
const untrainedDue = (check, actor) =>
  check?.checkKind === "attack" &&
  check.attackContext?.trained === false &&
  !check.superseded &&
  !check.untrainedCount &&
  !!actor?.isOwner &&
  !!actor.participatingCombat?.started;

rollPipeline.register({
  id: "untrainedCountControl",
  kinds: ["attack"],
  order: 9768,
  chatControls({ message, check, actor }) {
    if (!untrainedDue(check, actor)) return null;
    const key = `${check.countContext?.triggerId}-untrainedCount`;
    const claim = countClaims(actor)[key];
    const label = loc`Untrained: Initiative Count −${UNTRAINED_COUNT}`;
    if (sentUntrained.has(message.id) || (claim && claim.state !== "reserved"))
      return [{ label, disabled: loc`Already sent to the GC.`, run: () => null }];
    return [
      {
        label,
        ...(gcAvailable()
          ? {}
          : { disabled: loc`No GC is connected to set the Count change. Press this once the GC joins.` }),
        run: () => {
          sentUntrained.add(message.id);
          const reopen = () => {
            sentUntrained.delete(message.id);
            globalThis.ui?.chat?.updateMessage?.(message);
          };
          return shiftCount(message, actor, -UNTRAINED_COUNT, "untrainedCount", loc`Untrained attack`).then(
            result => {
              if (!result) reopen();
              return result;
            },
            error => {
              reopen();
              throw error;
            }
          );
        }
      }
    ];
  }
});

globalThis.Hooks?.on?.("createChatMessage", async message => {
  const check = message?.flags?.spycraft2;
  if (check?.checkKind !== "attack" || check.attackContext?.trained !== false || !check.countContext?.triggerId) return;
  if (message.author && message.author.id !== globalThis.game?.user?.id) return;
  const actor = globalThis.fromUuidSync?.(check.actorUuid ?? "");
  if (!untrainedDue(check, actor)) return;
  if (!gcAvailable()) {
    globalThis.ui?.notifications?.info?.(
      loc`No GC is connected, so the untrained attack’s Count −${UNTRAINED_COUNT} has not been set yet. Press its button on the card once the GC joins.`
    );
    return;
  }
  sentUntrained.add(message.id);
  globalThis.ui?.chat?.updateMessage?.(message);
  try {
    await shiftCount(message, actor, -UNTRAINED_COUNT, "untrainedCount", loc`Untrained attack`);
  } catch (error) {
    console.warn("spycraft2 | Untrained attack Count cost not recorded", error);
    sentUntrained.delete(message.id);
    globalThis.ui?.chat?.updateMessage?.(message);
  }
});

// Aim taken from the Your turn strip lasts while its target moves no more than 5 ft. (p.356): the first
// aimed attack names the target.
globalThis.Hooks?.on?.("createChatMessage", async message => {
  const check = message?.flags?.spycraft2;
  if (check?.checkKind !== "attack" || !check.attackContext?.aimed) return;
  if (message.author && message.author.id !== globalThis.game?.user?.id) return;
  const actor = globalThis.fromUuidSync?.(check.actorUuid ?? "");
  const aim = actor?.getFlag?.("spycraft2", "aim"),
    target = check.attackResolution?.targetUuid || check.attackContext?.targetActorUuid || "";
  if (!aim || !actor.isOwner || !target || aim.targetUuid) return;
  const token = globalThis.fromUuidSync?.(target)?.getActiveTokens?.()?.[0]?.document;
  await actor
    .setFlag("spycraft2", "aim", {
      ...aim,
      targetUuid: target,
      targetAt: token ? { uuid: token.uuid, x: token.x, y: token.y, elevation: Number(token.elevation) || 0 } : null
    })
    .catch(() => null);
});
// The target moving more than 5 ft. from where it stood ends the Aim (p.356).
globalThis.Hooks?.on?.("updateToken", (token, changed) => {
  const moved = token.actor?.uuid;
  if (!moved || !["x", "y", "elevation"].some(key => key in (changed ?? {}))) return;
  const grid = token.parent?.grid ?? globalThis.canvas?.grid;
  const size = grid?.size || 100,
    feet = grid?.distance || 5;
  // World actors and the scene's unlinked token actors, whose Aim is kept on the token's own actor.
  const actors = new Map(
    [...(globalThis.game?.actors ?? []), ...[...(token.parent?.tokens ?? [])].map(t => t.actor)]
      .filter(Boolean)
      .map(a => [a.uuid, a])
  );
  for (const actor of actors.values()) {
    const aim = actor.isOwner ? actor.getFlag?.("spycraft2", "aim") : null;
    if (!aim?.targetAt || aim.targetUuid !== moved) continue;
    // The aimed token itself: another token of the same linked actor moving leaves the Aim alone.
    if (aim.targetAt.uuid && aim.targetAt.uuid !== token.uuid) continue;
    // One client writes: a player who owns the aimer, or the GC when none is connected.
    if (globalThis.game.user.isGM && actor.hasPlayerOwner && actor.activeOwner && !actor.activeOwner.isGM) continue;
    // Counted in squares as the scene counts a diagonal step, as the map's other measurements are.
    const box = at => ({
      x: (at.x / size) * feet,
      y: (at.y / size) * feet,
      width: feet,
      height: feet,
      elevation: Number(at.elevation) || 0
    });
    const rule = grid?.diagonals,
      modes = globalThis.CONST?.GRID_DIAGONALS ?? {};
    const diagonal =
      rule === undefined
        ? "equal"
        : [modes.ALTERNATING_1, modes.ALTERNATING_2].includes(rule)
          ? "alternating"
          : [modes.EXACT, modes.APPROXIMATE].includes(rule)
            ? "exact"
            : "equal";
    // Where the token is going, not where an animated move still draws it.
    const to = {
      x: changed.x ?? token._source?.x ?? token.x,
      y: changed.y ?? token._source?.y ?? token.y,
      elevation: changed.elevation ?? token._source?.elevation ?? token.elevation
    };
    const distance = distanceFeet(box(aim.targetAt), box(to), { square: feet, diagonal });
    if (distance <= 5) continue;
    actor.unsetFlag("spycraft2", "aim").catch(() => null);
    globalThis.ui?.notifications?.info?.(
      loc`${actor.name}'s Aim at ${token.name} has ended: the target moved more than 5 ft. (p.356).`
    );
  }
});
// The aimer moving does not end Aim (p.356): only the target moving more than 5 ft. does.

// Card buttons that wait on a GC (a player's Count change) say so while none is connected: a GC joining or leaving
// redraws the system's cards drawn in the log, so those buttons follow at once.
globalThis.Hooks?.on?.("userConnected", user => {
  if (!user?.isGM || globalThis.game?.user?.isGM) return;
  const drawn = new Set(
    [...(globalThis.document?.querySelectorAll?.(".chat-message[data-message-id]") ?? [])].map(
      node => node.dataset.messageId
    )
  );
  for (const id of drawn) {
    const message = globalThis.game?.messages?.get?.(id);
    const card = message?.flags?.spycraft2;
    if (
      (card?.calledShotCount === undefined && card?.attackContext?.calledShot) ||
      (card?.aimCountPending && !card.aimCount) ||
      // An untrained attack's Count −4 waits for a GC too: its button comes alive now.
      (card?.attackContext?.trained === false && !card.untrainedCount) ||
      // A damage card waiting on the GC to apply it offers its apply step again.
      card?.checkKind === "damage"
    )
      globalThis.ui?.chat?.updateMessage?.(message);
  }
});
