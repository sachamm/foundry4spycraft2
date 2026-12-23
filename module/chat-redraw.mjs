/**
 * Draw a chat card again only where a chat log already shows it.
 *
 * Foundry's `ui.chat.updateMessage` posts a message that its log has not drawn: before the next drawn message, or at
 * the bottom of the log. A log draws only the newest `CONFIG.ChatMessage.batchSize` messages when it opens, so drawing
 * an older card again after a reload would put it back in the log out of order. A hook that draws cards again because
 * something they read has changed uses this instead, whatever the age of the cards it finds.
 *
 * `ChatMessage#logged` is Foundry's own "a chat log has drawn this" mark. The sidebar log and its pop-out share it, so
 * each log's own element settles where the card is. The sidebar log passes its redraw on to an open pop-out, which
 * would post a card the pop-out has not drawn: such a card waits for the next time its log is drawn.
 */
const shows = (log, message) => !!log?.element?.querySelector?.(`.message[data-message-id="${message.id}"]`);
const failed = error => console.warn("spycraft2 | A chat card could not be drawn again.", error);

export function redrawDrawnCard(message, options) {
  const chat = globalThis.ui?.chat;
  if (!message?.logged || !chat?.updateMessage) return Promise.resolve();
  const popout = chat.popout?.rendered ? chat.popout : null;
  const inChat = shows(chat, message),
    inPopout = !!popout && shows(popout, message);
  const log = inChat && (!popout || inPopout) ? chat : !inChat && inPopout ? popout : null;
  if (!log) return Promise.resolve();
  try {
    return Promise.resolve(log.updateMessage(message, options)).catch(failed);
  } catch (error) {
    failed(error);
    return Promise.resolve();
  }
}
