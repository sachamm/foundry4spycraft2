import { loc } from "../i18n.mjs";

/** The removal questions open now, by item, each with its dialog once Foundry has drawn it. */
const openQuestions = new Map();

/**
 * The one question a sheet asks before an owned item is removed. Foundry's own dialog keeps its deletion callback
 * and document guards; the sheet supplies the sentence, which names the item and what holds it, and the button names.
 * While an item's question is open, a further press on any of its remove buttons brings that question to the front
 * and asks nothing more, so a quick second click cannot delete twice. The question is forgotten however it ends.
 * @param {Item|null|undefined} item
 * @returns {Promise<Item|false|null>|null} The deleted item, or false or null when it is kept or already asked.
 */
export function removeSheetItem(item) {
  if (!item) return null;
  const key = item.uuid ?? item.id ?? item;
  const open = openQuestions.get(key);
  if (open) {
    const dialog = open.dialog;
    // A question not drawn yet comes up in front by itself.
    if (dialog)
      Promise.resolve()
        .then(() => dialog.maximize?.())
        .then(() => dialog.bringToFront?.())
        .catch(() => {});
    return Promise.resolve(null);
  }
  const weapon = item.type === "weapon";
  const sentence =
    item.actor?.type === "vehicle"
      ? loc`Remove ${item.name} from this vehicle?`
      : loc`Remove ${item.name} from this character?`;
  const question = {};
  openQuestions.set(key, question);
  let asked;
  try {
    asked = item.deleteDialog({
      classes: ["spycraft2", "sc2-dialog"],
      window: { title: loc`Remove ${item.name}` },
      content: `<p>${foundry.utils.escapeHTML(sentence)}</p>`,
      yes: { label: weapon ? loc`Remove weapon` : loc`Remove item`, default: false },
      no: { label: weapon ? loc`Keep weapon` : loc`Keep item`, default: true },
      rejectClose: false,
      render: (event, dialog) => (question.dialog = dialog)
    });
  } catch (error) {
    openQuestions.delete(key);
    throw error;
  }
  return Promise.resolve(asked).finally(() => {
    if (openQuestions.get(key) === question) openQuestions.delete(key);
  });
}
