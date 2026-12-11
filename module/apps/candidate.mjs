import { Refusal } from "../error-notices.mjs";
import { optionsMarkup, raw } from "./dialog-kit.mjs";
import { ruleName } from "../rules/rule-name.mjs";
import { featAcquisitionLevel } from "../rules/career-zero.mjs";
import { CANDIDATE_KEYS, CANDIDATE_CHOICES, reviewedCandidateBasis } from "../rules/candidate.mjs";
import { loc } from "../i18n.mjs";
/** An explicit correction of missing/imported acquisition history, never a later free re-choice. */
export async function reviewCandidate(item, options = {}) {
  if (
    !game.user?.isGM ||
    !item.isOwner ||
    item.type !== "feat" ||
    ruleName(item) !== "Candidate" ||
    item.parent?.type !== "agent"
  )
    throw new Refusal(loc`Only an owning GC can correct Candidate attribute history.`);
  if (featAcquisitionLevel(item.system) !== 1)
    throw new Refusal(loc`Candidate must have been acquired at the first career level.`);
  const before = JSON.stringify([
    item.name,
    item.system.choice,
    item.system.candidateBasis,
    item.system.acquiredAtLevel
  ]);
  let input = options;
  if (!Object.keys(input).length) {
    input = await foundry.applications.api.DialogV2.input({
      window: { title: loc`Review Candidate first-level attributes` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Use the original first-level scores before Candidate. This fixes acquisition history; later raises, temporary bonuses and damage allow no new choice.`
          },
          raw(
            CANDIDATE_KEYS.map(
              key =>
                `<label>${key.toUpperCase()} <input name="${key}" type="number" step="1" required value="${Number.isSafeInteger(item.system.candidateBasis?.scores?.[key]) ? item.system.candidateBasis.scores[key] : ""}" /></label>`
            ).join("")
          ),
          {
            select: "choice",
            label: loc`Original selected pair`,
            optionsHtml: raw(
              Object.entries(CANDIDATE_CHOICES)
                .map(
                  ([key, label]) =>
                    `<option value="${key}"${key === item.system.choice ? " selected" : ""}>${label}</option>`
                )
                .join("")
            )
          },
          { text: "reason", label: loc`Original source / reason for correction`, maxlength: 1000, required: true },
          {
            check: "confirmed",
            label: loc`These are the original scores and selection; I confirm this history correction`
          }
        ]
      })
    });
    if (!input) return null;
  }
  if (
    !game.user?.isGM ||
    !item.isOwner ||
    JSON.stringify([item.name, item.system.choice, item.system.candidateBasis, item.system.acquiredAtLevel]) !== before
  )
    throw new Refusal(loc`Candidate history or ownership changed during review.`);
  const scores = Object.fromEntries(
      CANDIDATE_KEYS.map(key => [
        key,
        typeof input[key] === "number"
          ? input[key]
          : typeof input[key] === "string" && input[key].trim()
            ? Number(input[key])
            : NaN
      ])
    ),
    basis = reviewedCandidateBasis(scores, input.choice, input);
  return item.update({
    "system.choice": input.choice,
    "system.candidateBasis": { ...basis, reviewedBy: game.user.id, reviewedAt: game.time?.worldTime ?? 0 }
  });
}
