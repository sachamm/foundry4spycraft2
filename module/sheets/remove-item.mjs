import { loc } from "../i18n.mjs";

/**
 * The one question a sheet asks before an owned item is removed. Foundry's own dialog keeps its deletion callback
 * and document guards; the sheet supplies the sentence, which names the item and what holds it, and the button names.
 * @param {Item|null|undefined} item
 * @returns {Promise<Item|false|null>|null} The deleted item, or false or null when it is kept.
 */
export function removeSheetItem(item) {
  if (!item) return null;
  const weapon = item.type === "weapon";
  const question =
    item.actor?.type === "vehicle"
      ? loc`Remove ${item.name} from this vehicle?`
      : loc`Remove ${item.name} from this character?`;
  return item.deleteDialog({
    classes: ["spycraft2", "sc2-dialog"],
    window: { title: loc`Remove ${item.name}` },
    content: `<p>${foundry.utils.escapeHTML(question)}</p>`,
    yes: { label: weapon ? loc`Remove weapon` : loc`Remove item`, default: false },
    no: { label: weapon ? loc`Keep weapon` : loc`Keep item`, default: true },
    rejectClose: false
  });
}
