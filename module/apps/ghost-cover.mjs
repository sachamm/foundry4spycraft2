import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { ghostCoverPlan, validateGhostCoverProof } from "../rules/ghost-cover.mjs";
import { loc } from "../i18n.mjs";
const actors = () => game.actors?.contents ?? [...(game.actors ?? [])];
const readable = a =>
  game.user?.isGM === true || a?.isOwner === true || a?.testUserPermission?.(game.user, "OBSERVER") === true;
const eligible = a =>
  a?.type === "agent" &&
  readable(a) &&
  a.system?.activeFeatNames?.some(n => n === "Ghost Mastery" || n === "Ghost Supremacy");
export function ghostCoverContent(opponent) {
  if (!actors().some(a => a !== opponent && eligible(a))) return "";
  const esc = foundry.utils.escapeHTML;
  return fieldsMarkup([
    raw(`<details><summary>`),
    raw(loc`Ghost attacker’s scenery cover (optional)`),
    raw(`</summary>`),
    {
      note: loc`Checks whether a hidden Ghost attacker is invisible to this character. Use the attacker's scenery cover (not personal cover), after GC adjustments and before any attack reductions.`
    },
    { check: "ghostCoverDeclared", label: loc`Check this Ghost attacker’s current invisibility` },
    raw(
      `<label>${loc`Ghost attacker`} <select name="ghostActorUuid"><option value="">${loc`Choose a character`}</option>${actors()
        .filter(a => a !== opponent && eligible(a))
        .map(a => `<option value="${esc(a.uuid)}">${esc(a.name)}</option>`)
        .join("")}</select></label>`
    ),
    { check: "ghostHidden", label: loc`The attacker is currently hidden from this character` },
    {
      select: "ghostSceneryCover",
      label: loc`Attacker’s scenery cover against this character`,
      optionsHtml: raw(
        ["None", "One-quarter", "Half", "Three-quarter", "Total"]
          .map((n, i) => `<option value="${i}">${n}</option>`)
          .join("")
      )
    },
    {
      number: "ghostVisibleMaterial",
      label: loc`Attacker covered by visible material (%)`,
      min: 0,
      max: 100,
      step: "any",
      value: 0
    },
    {
      number: "ghostDisturbingMovement",
      label: loc`Feet moved through a disturbing environment during the current uninterrupted use`,
      min: 0,
      step: "any",
      value: 0
    },
    {
      check: "ghostCoverConfirmed",
      label: loc`The GC confirms these current circumstances, including any required reestablishment after invisibility was lost`,
      agreed: true
    },
    {
      note: loc`This preview does not change hidden state, resolve the attack or automatically hide at round end. Hidden-attacker flanking, enemy unawareness and other targeting effects still need their normal declarations.`
    },
    raw(`</details>`)
  ]);
}
const numeric = v => (typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN);
export function ghostCoverPreview(opponent, input = {}) {
  if (input.ghostCoverDeclared === false || input.ghostCoverDeclared === undefined) return null;
  if (input.ghostCoverDeclared !== true) throw Error(loc`Declare whether to check the Ghost attacker’s cover.`);
  const source = actors().find(a => a.uuid === input.ghostActorUuid);
  if (source === opponent || !eligible(source))
    throw Error(loc`Choose a current readable, qualified Ghost attacker distinct from this character.`);
  const context = {
    declared: true,
    actorUuid: source.uuid,
    actorName: source.name,
    opponentActorUuid: opponent.uuid,
    opponentName: opponent.name,
    hiddenFromOpponent: input.ghostHidden ?? false,
    sceneryCover: numeric(input.ghostSceneryCover),
    visibleMaterialPercent: numeric(input.ghostVisibleMaterial),
    disturbingMovementFeet: numeric(input.ghostDisturbingMovement),
    confirmed: input.ghostCoverConfirmed ?? false
  };
  return ghostCoverPlan(source.system, context);
}
export function validateGhostCoverPreview(opponent, input, proof) {
  const current = ghostCoverPreview(opponent, input);
  if (!proof && !current) return;
  if (!proof || !current) throw Error(loc`The Ghost declaration changed. Open the preview again.`);
  const source = actors().find(a => a.uuid === current.context.actorUuid);
  validateGhostCoverProof(source.system, proof, current.context);
}
