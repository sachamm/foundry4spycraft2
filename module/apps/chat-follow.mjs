/**
 * The chat log follows a card that needs this user. Foundry keeps the log at the bottom only while it already is
 * there, and a press on an older card (Resolve, Roll damage) pulls that card back into view: the card the press made,
 * or one that waits on this user (an attack on their agent), then arrives below the fold with no cue.
 */

/** When the last card for this user arrived. */
let followedAt = 0;
const FOLLOW_MS = 10000;

const toBottom = () => {
  globalThis.ui?.chat?.scrollBottom?.();
  globalThis.ui?.chat?.popout?.scrollBottom?.();
};

/** Whether a new card is this user's own, whispered to them, or aimed at a character they play. */
export function concernsUser(message, user = globalThis.game?.user) {
  if (!message || !user) return false;
  if (message.author?.id === user.id || message.isAuthor) return true;
  if (message.whisper?.length) return message.whisper.includes(user.id);
  if (user.isGM) return false;
  const check = message.flags?.spycraft2 ?? {};
  const uuids = [
    check.attackResolution?.targetUuid,
    check.attackContext?.targetActorUuid,
    check.sourceAttack?.targetUuid,
    check.targetUuid
  ].filter(uuid => typeof uuid === "string" && uuid);
  return uuids.some(uuid => {
    try {
      const target = globalThis.fromUuidSync?.(uuid);
      return !!(target?.actor ?? target)?.isOwner;
    } catch {
      return false;
    }
  });
}

/**
 * Bring a control of a chat card into view, unless a card for this user has just arrived: then the log goes to the
 * bottom, where that card is. Anything outside the chat log is scrolled to as usual.
 */
export function settleChatScroll(element, options = { block: "nearest" }) {
  if (element?.closest?.("#chat, .chat-log") && Date.now() - followedAt < FOLLOW_MS) return void toBottom();
  element?.scrollIntoView?.(options);
}

/** Whether a change to a card records damage applied to a character this user plays, or on this user's own card. */
export function appliedToUser(message, changed, user = globalThis.game?.user) {
  const applied = changed?.flags?.spycraft2?.damageAppliedBy;
  if (!applied || typeof applied !== "object" || !user) return false;
  // An undo removes entries (a "-=" key or a null value): nothing new to read at the bottom.
  const entries = Object.entries(applied)
    .filter(([key, entry]) => !key.startsWith("-=") && entry)
    .map(([, entry]) => entry);
  if (!entries.length) return false;
  if (message?.author?.id === user.id) return true;
  if (user.isGM) return false;
  return entries.some(entry => {
    try {
      const target = typeof entry?.targetUuid === "string" ? globalThis.fromUuidSync?.(entry.targetUuid) : null;
      return !!(target?.actor ?? target)?.isOwner;
    } catch {
      return false;
    }
  });
}

export function installChatFollow() {
  const follow = () => {
    followedAt = Date.now();
    // Once now, and again after the card and any redraw of its neighbours have settled.
    for (const wait of [60, 400, 1200]) setTimeout(toBottom, wait);
  };
  globalThis.Hooks?.on?.("createChatMessage", message => {
    if (concernsUser(message)) follow();
  });
  // Damage the GC applies is written onto the damage card, not posted as a new one: the card grows downwards, so
  // its outcome (what got through, a save, a death) is followed too when it is the newest card in the log.
  globalThis.Hooks?.on?.("updateChatMessage", (message, changed) => {
    const newest = globalThis.game?.messages?.contents?.at?.(-1);
    if (newest?.id === message?.id && appliedToUser(message, changed)) follow();
  });
}
