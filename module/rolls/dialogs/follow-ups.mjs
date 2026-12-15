/**
 * The short dialogs a roll opens when one fact is still missing: reach geometry, mortar and launcher circumstances,
 * the CQB damage distance and the Killer Instinct range. Each is a dialog of its own in the roll pipeline, so a
 * rule can add a line to one with a `dialog` contributor, or correct what was entered with a `read` contributor.
 */
import { rollPipeline } from "../../rules/roll-pipeline.mjs";
import { enteredDistance } from "../../rules/cqb.mjs";
import { loc } from "../../i18n.mjs";
import { renderRollDialog, loadRollDialogTemplate } from "../dialog-templates.mjs";

/** dialog id → { title(context), validate? }. Their fields are in templates/rolls/follow-up-options.hbs (#248). */
export const FOLLOW_UP_DIALOGS = {
  reachGeometry: { title: () => loc`Reach weapon — target geometry` },
  mortarDamage: { title: () => loc`Mortar damage circumstances` },
  launcherDamage: { title: () => loc`Launcher damage circumstances` },
  cqbDamageDistance: {
    title: () => loc`CQB damage target distance`,
    // An empty distance keeps the dialog open on its field, not closed with nothing rolled.
    validate: values =>
      values.distanceFeet === "" || !(Number(values.distanceFeet) >= 0)
        ? { reason: loc`Enter the target's distance in feet.`, field: "distanceFeet" }
        : null
  },
  killerInstinct: { title: () => loc`Killer Instinct range` }
};

/** What the template shows for follow-up `id`, from the acting character, the weapon and the roll options. */
export function followUpContext(id, { actor, item, options } = {}) {
  const mount = item?.system?.mountRequirement,
    known = options?.knownDistanceFeet,
    hasKnown = known !== null && known !== undefined && Number.isFinite(Number(known));
  return {
    is: { [id]: true },
    cqbRange: actor?.system?.cqbRange ?? 30,
    underbarrel: id === "launcherDamage" && ["underbarrel", "optionalUnderbarrel"].includes(mount),
    underbarrelRequired: id === "launcherDamage" && mount === "underbarrel",
    tripodOrVehicle: id === "launcherDamage" && mount === "tripodOrVehicle",
    knownDistance: hasKnown ? Number(known) : "",
    distanceFromMap:
      id === "cqbDamageDistance" && known !== null && known !== undefined && Boolean(options?.knownDistanceFromMap),
    distanceFromLastAttack:
      id === "cqbDamageDistance" && known !== null && known !== undefined && !options?.knownDistanceFromMap
  };
}

for (const id of Object.keys(FOLLOW_UP_DIALOGS)) {
  rollPipeline.register({
    id: `${id}Dialog`,
    dialogs: [id],
    layout: (context, pieces) => renderRollDialog(id, followUpContext(id, context), pieces)
  });
}

rollPipeline.register({
  id: "cqbDamageDistanceInput",
  dialogs: ["cqbDamageDistance"],
  read: (context, input) => ({ distanceFeet: enteredDistance(input.distanceFeet) })
});

/**
 * Ask for the missing fact. Returns what was entered after the dialog's `read` contributors, or null when closed.
 * @param {object} dialogs  the dialog service (module/apps/dialog-theme.mjs)
 * @param {string} id       a key of FOLLOW_UP_DIALOGS
 * @param {object} context  what the parts need: the acting character, the weapon, the roll options
 */
export async function askFollowUp(dialogs, id, context = {}) {
  const spec = FOLLOW_UP_DIALOGS[id];
  if (!spec) throw new Error(`Unknown follow-up dialog "${id}".`);
  await loadRollDialogTemplate(id);
  const input = await dialogs.input({
    window: { title: spec.title(context) },
    rejectClose: false,
    ...(spec.validate ? { validate: spec.validate } : {}),
    content: rollPipeline.dialog({ dialog: id, ...context })
  });
  return input ? rollPipeline.read({ dialog: id, ...context }, input) : null;
}
