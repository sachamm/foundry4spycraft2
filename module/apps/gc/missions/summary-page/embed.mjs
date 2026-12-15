/**
 * The Mission summary's embed card (design 6.12): three lines, for GCs, with no button. Core checks no permission
 * for an embed, so a player reading one gets the one line a player may read.
 */
import { summaryFacts, withAnchors } from "./context.mjs";
import { SUMMARY_TEMPLATES } from "./sheet.mjs";
import { missionEmbedView } from "./view.mjs";

/** The template context of a page's card. */
export function embedContext(page) {
  const { record, world } = summaryFacts(page);
  const card = missionEmbedView(record, world);
  return { journalId: page?.parent?.id ?? "", card: withAnchors(card) };
}

/** `toEmbed` for the type: the card as one element, which core wraps with its caption and cite. */
export async function summaryEmbed(page) {
  const { renderTemplate, loadTemplates } = globalThis.foundry.applications.handlebars;
  await loadTemplates([SUMMARY_TEMPLATES.line]);
  const html = await renderTemplate(SUMMARY_TEMPLATES.embed, embedContext(page));
  return globalThis.foundry.utils.parseHTML(html);
}
