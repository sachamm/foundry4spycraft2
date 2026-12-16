/**
 * Wrap-up's named operations and effects, bound to the world (GC Console plan 4.2, 6.9, 6.10): `end`, `resume`,
 * `file`, `undoFile`, `wontSettle` and `undoWontSettle`, built from the pure plans in `../../plans/`, and the
 * converging effects their `then` lists name. Importing this file registers them; nothing runs while the hidden
 * `missionsNext` setting is off, because `missionOp` answers "off".
 *
 * Effects (each safe to run twice):
 *   afterActionPage { journalId }        one empty, GC-only text page, last, found by its page flag (4.9)
 *   hideShownPages  { journalId, pageIds } File's hide tick, the pages it named (ownership.mjs)
 *   reopenSettlements { periodKey, uuids, before? }   Resume: a settled agent takes awards again and settles the difference
 * `fileMaps` is registered by maps.mjs.
 */
import { loc } from "../../../../../i18n.mjs";
import { AFTER_ACTION_FLAG } from "../../copies.mjs";
import { registerMissionEffect, registerMissionOp } from "../../ops.mjs";
import { ensureOptions, hideShownPages } from "../../ownership.mjs";
import { END_OPS } from "../../plans/end.mjs";
import { FILE_OPS } from "../../plans/file.mjs";
import { SETTLE_OPS, rewardKey, settlementPeriod } from "../../plans/settle.mjs";

/** The mission usage period running now, which a record without its own `periodKey` settles under. */
export const runningPeriod = () => {
  try {
    return String(game.settings.get("spycraft2", "usagePeriods")?.mission ?? "initial");
  } catch {
    return "initial";
  }
};

/** A mission journal's After-action notes page, or null. */
export const afterActionPage = journal =>
  journal?.pages?.find(page => page.flags?.spycraft2?.[AFTER_ACTION_FLAG] === true) ?? null;

for (const [name, def] of Object.entries({ ...END_OPS, ...FILE_OPS, ...SETTLE_OPS })) registerMissionOp(name, def);

registerMissionEffect("afterActionPage", async ({ journalId }) => {
  const journal = game.journal?.get(journalId);
  if (!journal || afterActionPage(journal)) return;
  const last = Math.max(0, ...journal.pages.map(page => Number(page.sort) || 0));
  await journal.createEmbeddedDocuments(
    "JournalEntryPage",
    [
      {
        name: loc`After-action notes`,
        type: "text",
        sort: last + CONST.SORT_INTEGER_DENSITY,
        ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE },
        flags: { spycraft2: { [AFTER_ACTION_FLAG]: true } }
      }
    ],
    ensureOptions()
  );
});

registerMissionEffect("hideShownPages", async ({ journalId, pageIds }) => {
  const journal = game.journal?.get(journalId);
  if (journal) await hideShownPages(journal, { pageIds });
});

registerMissionEffect("reopenSettlements", async ({ periodKey, uuids, before = null }) => {
  const key = rewardKey(settlementPeriod({ periodKey }, runningPeriod()));
  for (const uuid of uuids ?? []) {
    const actor = await fromUuid(uuid);
    const reward = actor?.system?.missionXPRewards?.[key];
    // A reward settled after Resume (a replay after a new settlement) is a new one and stays as it is. Accepted
    // limit: one settled between Resume's record write and this effect also stays; Settle again in Wrap-up fixes it.
    const newer = Number.isFinite(before) && Number.isFinite(reward?.at) && reward.at > before;
    if (reward && !reward.reopened && !newer) await actor.update({ [`system.missionXPRewards.${key}.reopened`]: true });
  }
});
