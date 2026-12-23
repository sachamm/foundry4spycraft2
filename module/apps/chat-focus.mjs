/**
 * A player's own roll brings the Chat tab forward (docs/design/player-experience.md §6.1): the result and its Boost
 * button are on the card, and a sidebar left on Actors or folded away hides both. A client setting turns it off.
 */
import { locKey } from "../i18n.mjs";
import { readSetting } from "../settings.mjs";

export const CHAT_FOCUS_SETTING = "focusChatOnRoll";

/** Register the player's setting. Call during `init`. */
export function registerChatFocusSetting() {
  game.settings.register("spycraft2", CHAT_FOCUS_SETTING, {
    name: locKey`Show Chat when I roll`,
    hint: locKey`On: rolling for your character opens the Chat tab, so the result and its next step are in view. Off: the sidebar stays where it is.`,
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });
}

/** Whether a new message is a roll this user just made for a character. */
export function isOwnCharacterRoll(message, userId, user = globalThis.game?.user) {
  if (!message || !user || user.isGM || userId !== user.id) return false;
  const check = message.flags?.spycraft2;
  return !!check?.actorUuid && !!check.checkKind && (message.rolls?.length ?? 0) > 0;
}

/**
 * Bring the Chat tab forward for a roll this player made. Returns whether the sidebar was touched.
 * A popped-out chat log already shows the card, so the sidebar is left alone.
 */
export function focusChatForRoll(
  message,
  userId,
  { user = globalThis.game?.user, ui = globalThis.ui, enabled = readSetting(CHAT_FOCUS_SETTING, true) !== false } = {}
) {
  if (!enabled || !isOwnCharacterRoll(message, userId, user)) return false;
  const sidebar = ui?.sidebar;
  if (!sidebar || ui?.chat?.popout?.rendered) return false;
  if (sidebar.expanded === false) sidebar.toggleExpanded?.(true);
  sidebar.changeTab?.("chat", "primary");
  return true;
}

export function installChatFocus() {
  Hooks.on("createChatMessage", (message, _options, userId) => {
    focusChatForRoll(message, userId);
  });
}
