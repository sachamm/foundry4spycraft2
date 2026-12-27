import { characterName } from "../rules/token-numbers.mjs";
import { classFeatureLevels } from "../rules/class-features.mjs";
import { refuse, refuseOrThrow, Refusal } from "../error-notices.mjs";
import {
  whirlingDefenseContent,
  whirlingDefensePreview,
  validateWhirlingDefensePreview,
  validateWhirlingIncomingIdentity
} from "./whirling-stance.mjs";
import { validateGuardDefenseProof } from "../rules/guard.mjs";
import { validateGreatSwordDefenseProof } from "../rules/great-sword-defense.mjs";
import { ghostCoverContent, ghostCoverPreview, validateGhostCoverPreview } from "./ghost-cover.mjs";
import { terrainCoverContent } from "./terrain-cover.mjs";
import { COVER_GRADES, precisionTakedownGrade } from "../rules/cover.mjs";
import { cqbRangedWeapon } from "../rules/cqb.mjs";
import { weaponUnavailable } from "../rules/gear.mjs";
import { incomingDefensePlan } from "../rules/defense.mjs";
import { combatStanceState } from "../rules/combat-stance.mjs";
import { hordeCoverFloor } from "../rules/team-feats.mjs";
import { activeAnticipations } from "./combat-options.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { announce } from "../announcements.mjs";
import { formDialog, raw, formValues, fieldsMarkup, optionsMarkup } from "./dialog-kit.mjs";

const rangedSourceFacts = ({ attacker, weapon }) =>
  JSON.stringify({
    feats: attacker.system.activeFeatNames ?? [],
    cqbRange: attacker.system.cqbRange ?? 30,
    classes: classFeatureLevels(attacker.system) ?? {},
    weapon: weapon.system
  });
const canReadSource = (actor, user = globalThis.game?.user) =>
  actor?.isOwner === true || user?.isGM === true || actor?.testUserPermission?.(user, "OBSERVER") === true;

/**
 * Evaluate whether 1-click `Send Defense N` is eligible for an incoming attack (W3.1(b)).
 *
 * Eligible ONLY when `incomingDefensePlan()` resolves with zero refusal AND zero open defender-side
 * conditional inputs. Hidden attacker-side feats (such as an unreadable attacker's CQB Supremacy,
 * Sharpshooter Basics, Precision Takedown, or unseen stance) NEVER hide `Send Defense N` — they are
 * applied privately on the GC client (§1.3).
 */
export function quickDefensePlan(
  actor,
  known = {},
  { actors = globalThis.game?.actors, user = globalThis.game?.user } = {}
) {
  if (actor?.type !== "agent" || !actor.isOwner) {
    return {
      eligible: false,
      refusal: loc`Only the target's owner can send Defense for this agent.`,
      openInputs: [],
      plan: null,
      assumptions: null
    };
  }
  const system = actor.system ?? {};
  const feats = system.activeFeatNames ?? [];
  const openInputs = [];
  const addInput = (id, label) => {
    if (!openInputs.some(entry => entry.id === id)) openInputs.push({ id, label });
  };

  const laser = known.damageType === "laser" || known.laser === true || known.laserAttack === true;
  const coverStatus = known.coverStatus ?? (Number.isSafeInteger(known.sceneryCover) ? "known" : "unknown");
  const sceneryCover = Number.isSafeInteger(known.sceneryCover) ? Math.max(0, Math.min(4, known.sceneryCover)) : 0;
  const personalCover = Number.isSafeInteger(known.personalCover) ? Math.max(0, Math.min(4, known.personalCover)) : 0;

  if (coverStatus === "unknown") addInput("unknownCover", loc`Map cover`);
  if (personalCover > 0 || known.personalCoverPossible === true) addInput("personalCover", loc`Personal cover`);
  if (combatStanceState(system)?.key) addInput("stance", loc`Stance`);
  if (activeAnticipations(actor).length > 0) addInput("anticipate", loc`Anticipate`);
  if (system.duelingBasics?.opponentUuid && feats.includes("Dueling Basics")) addInput("dueling", loc`Dueling Basics`);
  if (feats.includes("Whirling Stance")) addInput("whirling", loc`Whirling Stance`);
  if (known.humanShieldPossible === true || Number(known.humanShieldDefense) > 0) {
    addInput("humanShield", loc`Human shield`);
  }
  if (
    known.homeTurfCover === true ||
    known.partialSubmersionCover === true ||
    known.underwater === true ||
    feats.includes("Home Turf") ||
    feats.includes("Aquatic Training")
  ) {
    addInput("terrainCover", loc`Home Turf or submersion cover`);
  }
  if (system.weaponSpecialist?.abilities?.includes("Foibles")) addInput("foibles", loc`Foibles`);
  if (known.securityDevice === true || known.securityDevicePossible === true) {
    addInput("securityDevice", loc`Security device`);
  }
  if (laser) addInput("laserDamage", loc`Laser damage`);

  // Only inspect readable/observed actors so hidden attacker-side feats NEVER leak or hide Send Defense N (§1.3).
  const readableActors = [...(actors ?? [])].filter(candidate => canReadSource(candidate, user));
  const readableAttacker = candidate =>
    known.attackerUuid ? candidate.uuid === known.attackerUuid : candidate !== actor;
  if (
    known.ghostCoverPossible === true ||
    readableActors.some(
      a =>
        readableAttacker(a) &&
        (a.system?.activeFeatNames?.includes("Ghost") || (classFeatureLevels(a.system ?? {})?.ghost ?? 0) > 0)
    )
  ) {
    addInput("ghost", loc`Ghost`);
  }
  if (
    readableActors.some(
      a =>
        a !== actor && readableAttacker(a) && ["circling", "shifting"].includes(combatStanceState(a.system ?? {})?.key)
    )
  ) {
    addInput("circlingStance", loc`Circling or Shifting Stance`);
  }
  if (
    known.hordeBasicsAvailable === true ||
    readableActors.some(a => a.system?.activeFeatNames?.includes("Horde Basics"))
  ) {
    addInput("hordeBasics", loc`Horde Basics`);
  }

  let plan = null;
  let refusal = "";
  try {
    plan = incomingDefensePlan(system, {
      ...(typeof known.flatFootedAtAttack === "boolean" ? { flatFootedAtAttack: known.flatFootedAtAttack } : {}),
      flatFooted: known.flatFooted === true,
      invisibleAttacker: known.invisibleAttacker === true,
      flanked: known.flanked === true,
      securityDevice: known.securityDevice === true,
      adjacent: known.adjacent === true,
      withinMeleeRange: known.withinMeleeRange === true,
      ranged: known.ranged === true,
      damageType: laser ? "laser" : "",
      laser,
      weaponProficiency: known.weaponProficiency ?? "",
      attackerProficiency: known.attackerProficiency ?? "",
      sensoryDefenseBonus: Number.isSafeInteger(known.sensoryDefenseBonus) ? known.sensoryDefenseBonus : 0,
      cover: { personalCover, sceneryCover }
    });
  } catch (error) {
    refusal = String(error?.message ?? error);
  }

  const assumptions = {
    flatFootedAtAttack: typeof known.flatFootedAtAttack === "boolean" ? known.flatFootedAtAttack : null,
    ranged: known.ranged === true,
    adjacent: known.adjacent === true,
    laser,
    personalCover,
    sceneryCover,
    coverStatus,
    sensoryDefenseBonus: Number.isSafeInteger(known.sensoryDefenseBonus) ? known.sensoryDefenseBonus : 0
  };

  return {
    eligible: !refusal && openInputs.length === 0 && Number.isSafeInteger(plan?.total),
    refusal,
    openInputs,
    plan,
    assumptions
  };
}

/** Short label listing the open defender-side conditional inputs (e.g. `Check: Anticipate?`). */
export function openDefenseInputPrompt(openInputs = []) {
  if (!openInputs.length) return "";
  const names = openInputs
    .slice(0, 2)
    .map(entry => entry.label)
    .join(", ");
  return openInputs.length > 2 ? loc`Check: ${names} +${openInputs.length - 2} more?` : loc`Check: ${names}?`;
}
/**
 * @param {Actor} actor
 * @param {object} [known]  what the attack card already says: { ranged, adjacent, flatFooted, distanceFeet }; these
 *                          start ticked or filled in and can still be changed
 */
export async function checkIncomingDefense(actor, known = {}) {
  if (actor?.type !== "agent" || !actor.isOwner) return null;
  known = { ...known, laserAttack: known.damageType === "laser" || known.laser === true };
  const participants = known.attackerName
    ? loc`${known.attackerName} → ${characterName(actor)}`
    : loc`Target: ${characterName(actor)}`;
  let opening = null;
  try {
    opening = incomingDefensePlan(actor.system, { ...known, cover: { sceneryCover: known.sceneryCover ?? 0 } });
  } catch {
    // Circumstances can still be reviewed; the final check reports any unprepared Defense.
  }
  const readableAttacker = candidate =>
    canReadSource(candidate) && (known.attackerUuid ? candidate.uuid === known.attackerUuid : candidate !== actor);
  // One box for laser damage: the plan reads it both as the damage type and as the dodge rule.
  const fields = {
    laserAttack: loc`This attack deals laser damage (dodge bonuses do not count)`,
    coupDeGraceException: loc`The GC confirms a character option permits Coup de Grace without helplessness`,
    ranged: loc`This is a ranged attack`,
    flatFooted: loc`The character is flat-footed against this attack`,
    invisibleAttacker: loc`The attacker is invisible to the character`,
    flanked: loc`The attackers otherwise meet the flanking requirements`,
    securityDevice: loc`The attack is made by a security device`,
    adjacent: loc`The attacker is adjacent`,
    withinMeleeRange: loc`The attacker is within Melee Range`
  };
  const esc = foundry.utils.escapeHTML,
    sources = new Map(),
    precisionSources = new Map();
  for (const attacker of game.actors ?? [])
    if (readableAttacker(attacker))
      if (["CQB Supremacy", "Sharpshooter Basics"].some(name => attacker.system?.activeFeatNames?.includes(name)))
        for (const weapon of attacker.items ?? [])
          if (weapon.type === "weapon" && cqbRangedWeapon(weapon.system) && !weaponUnavailable(weapon.system))
            sources.set(attacker.id + ":" + weapon.id, {
              attacker,
              weapon,
              facts: rangedSourceFacts({ attacker, weapon })
            });
  for (const attacker of game.actors ?? [])
    if (readableAttacker(attacker))
      if (precisionTakedownGrade(attacker.system)) precisionSources.set(attacker.id, attacker);
  const circlingSources = new Map();
  for (const attacker of game.actors ?? [])
    if (
      attacker !== actor &&
      readableAttacker(attacker) &&
      ["circling", "shifting"].includes(combatStanceState(attacker.system ?? {})?.key)
    )
      circlingSources.set(attacker.id, attacker);
  const circlingInput = circlingSources.size
    ? fieldsMarkup([
        raw(`<fieldset><legend>`),
        raw(loc`Circling or Shifting Stance attacker`),
        raw(`</legend>`),
        raw(
          `<label>${loc`Attacker in Circling Stance (Knife Basics) or Shifting Stance (Kicking Basics; optional)`} <select name="circlingAttacker"><option value="">${loc`No such attacker`}</option>${[...circlingSources].map(([id, a]) => `<option value="${esc(id)}">${esc(a.name)}</option>`).join("")}</select></label>`
        ),
        {
          check: "circlingUnoccupiedAdjacent",
          label: loc`The GC confirms at least 1 square adjacent to that attacker is unoccupied`
        },
        { check: "shiftingUnarmed", label: loc`Shifting Stance: this is an unarmed attack` },
        raw(`</fieldset>`)
      ])
    : "";
  const coverInput = fieldsMarkup([
    raw(`<fieldset><legend>`),
    raw(loc`Cover from this attacker`),
    raw(`</legend>`),
    {
      note: loc`Pick the best personal and scenery cover facing the attacker, after GC changes. Precision Takedown, CQB Supremacy and Sharpshooter Basics apply on their own.`
    },
    raw(
      Number.isSafeInteger(known.sceneryCover)
        ? `<p class="hint">${known.sceneryCover ? loc`Measured from the map: ${esc(COVER_GRADES[known.sceneryCover] ?? "")} cover from walls. Change it if the map has it wrong.` : loc`Measured from the map: no cover from walls.`}</p>`
        : ""
    ),
    raw(
      ["personal", "scenery"]
        .map(
          kind =>
            `<label>${loc`${kind === "personal" ? "Personal" : "Scenery"} cover`} <select name="${kind}Cover">${COVER_GRADES.map((label, i) => `<option value="${i}"${kind === "scenery" && i === known.sceneryCover ? " selected" : ""}>${esc(label)}</option>`).join("")}</select></label>`
        )
        .join("")
    ),
    raw(terrainCoverContent(actor.system)),
    raw(
      [...(game.actors ?? [])].some(a => a.system?.activeFeatNames?.includes("Horde Basics"))
        ? `<label>${loc`Horde Basics: this side’s advantage (raises personal cover)`} <select name="hordeAdvantage"><option value="">${loc`None or no Horde Basics on this side`}</option><option value="2">${loc`2-to-1: at least 1/4 personal cover`}</option><option value="3">${loc`3-to-1 or more: at least 1/2 personal cover`}</option></select></label>`
        : ""
    ),
    raw(
      sources.size
        ? `<label>${loc`Ranged attacker and weapon (CQB Supremacy / Sharpshooter Basics; optional)`} <select name="coverAttacker"><option value="">${loc`No automatic ranged-feat reduction`}</option>${[...sources].map(([id, { attacker, weapon }]) => `<option value="${esc(id)}">${esc(attacker.name)} — ${esc(weapon.name)}</option>`).join("")}</select></label>`
        : ""
    ),
    precisionSources.size && {
      select: "precisionAttacker",
      label: loc`Counter-Terrorist attacker (optional; automatic for the CQB attacker selected above)`,
      blank: loc`No additional attacker selection`,
      options: [...precisionSources].map(([id, a]) => [
        id,
        loc`${a.name} — Precision Takedown ${precisionTakedownGrade(a.system) === 2 ? "II" : "I"}`
      ])
    },
    raw(
      sources.size
        ? `<label>${loc`Target distance in feet for CQB Supremacy`} <input name="coverDistance" type="number" min="0" step="any"${Number.isFinite(known.distanceFeet) ? ` value="${known.distanceFeet}"` : ""} /></label>`
        : ""
    ),
    raw(
      sources.size || precisionSources.size
        ? `<label><input name="coverOpponent" type="checkbox" /> ${loc`This character is an opponent of the selected attacker`}</label>`
        : ""
    ),
    {
      number: "humanShieldDefense",
      label: loc`Remaining human-shield Defense bonus after cover-grade reductions`,
      min: 0,
      max: 8,
      step: 1,
      value: 0
    },
    {
      note: loc`Use 0 without a human shield. The GC decides what remains after grade reductions. Counter-Terrorist 4+ with Safe Attack halves only this part.`
    },
    raw(`</fieldset>`)
  ]);
  function readDefense(input) {
    let plan,
      ghostCover,
      whirling,
      rangedSource,
      targetSize,
      circlingSource = null;
    circlingSource = input.circlingAttacker ? circlingSources.get(input.circlingAttacker) : null;
    if (
      input.circlingAttacker &&
      (!circlingSource || !canReadSource(circlingSource) || game.actors.get(circlingSource.id) !== circlingSource)
    )
      throw new Refusal(loc`Choose a listed Circling Stance attacker.`);
    ghostCover = ghostCoverPreview(actor, input);
    whirling = whirlingDefensePreview(actor, input);
    const source = input.coverAttacker ? sources.get(input.coverAttacker) : null;
    if (input.coverAttacker && !source) throw new Refusal(loc`Choose a listed ranged-feat attacker and weapon.`);
    if (
      source &&
      (!canReadSource(source.attacker) ||
        game.actors.get(source.attacker.id) !== source.attacker ||
        source.facts !== rangedSourceFacts(source) ||
        source.attacker.items.get(source.weapon.id) !== source.weapon ||
        weaponUnavailable(source.weapon.system))
    )
      throw new Refusal(loc`The selected attacker or weapon changed. Open the preview again.`);
    rangedSource = source;
    targetSize = actor.system.sizeModifier;
    const precision = input.precisionAttacker ? precisionSources.get(input.precisionAttacker) : null;
    if (
      input.precisionAttacker &&
      (!precision ||
        !canReadSource(precision) ||
        game.actors.get(precision.id) !== precision ||
        !precisionTakedownGrade(precision.system))
    )
      throw new Refusal(loc`The selected Precision Takedown source changed. Open the preview again.`);
    if (source && precision && source.attacker !== precision)
      throw new Refusal(loc`Both cover reductions must belong to the same attacker.`);
    if (ghostCover && [source?.attacker, precision].some(a => a && a.uuid !== ghostCover.context.actorUuid))
      throw new Refusal(loc`The Ghost and cover-reduction declarations must name the same attacker.`);
    validateWhirlingIncomingIdentity(whirling, [source?.attacker.uuid, precision?.uuid, ghostCover?.context.actorUuid]);
    const grade = value => {
      if (value === undefined) return 0;
      if (!/^[0-4]$/.test(String(value))) throw new Refusal(loc`Choose a listed cover grade.`);
      return Number(value);
    };
    const distance =
      source && typeof input.coverDistance === "string" && input.coverDistance.trim()
        ? Number(input.coverDistance)
        : source && typeof input.coverDistance === "number"
          ? input.coverDistance
          : undefined;
    const shield =
      input.humanShieldDefense === undefined || input.humanShieldDefense === ""
        ? 0
        : typeof input.humanShieldDefense === "number"
          ? input.humanShieldDefense
          : typeof input.humanShieldDefense === "string" && /^[0-8]$/.test(input.humanShieldDefense)
            ? Number(input.humanShieldDefense)
            : NaN;
    const cover = {
      homeTurfCover: input.homeTurfCover ?? false,
      homeTurfCoverSource: input.homeTurfCoverSource ?? "scenery",
      partialSubmersionCover: input.partialSubmersionCover ?? false,
      humanShieldDefense: shield,
      personalCover: Math.max(grade(input.personalCover), hordeCoverFloor(input.hordeAdvantage)),
      sceneryCover: grade(input.sceneryCover),
      attackerSystem: source?.attacker.system,
      attackerWeapon: source?.weapon.system,
      precisionAttackerSystem: precision?.system,
      distanceFeet: distance,
      opponentConfirmed: input.coverOpponent === true
    };
    if (circlingSource && [source?.attacker, precision].some(a => a && a !== circlingSource))
      throw new Refusal(loc`The Circling Stance and cover-reduction declarations must name the same attacker.`);
    plan = incomingDefensePlan(actor.system, {
      flatFootedAtAttack: known.flatFootedAtAttack,
      damageType: input.laserAttack === true ? "laser" : "",
      weaponProficiency: input.weaponProficiency ?? "",
      fromDuelingOpponent: input.fromDuelingOpponent === true,
      anticipateDodge: Math.max(
        0,
        ...activeAnticipations(actor)
          .filter((record, index) => input[`anticipate_${index}`] === true)
          .map(record => record.dodge)
      ),
      cover,
      circling: circlingSource
        ? {
            attackerSystem: circlingSource.system,
            unoccupiedAdjacentConfirmed: input.circlingUnoccupiedAdjacent === true,
            unarmedConfirmed: input.shiftingUnarmed === true
          }
        : undefined,
      whirlingAttackerLevel: whirling.plan.attackerLevel,
      attackerProficiency:
        source?.weapon?.system?.proficiency || input.attackerProficiency || known.attackerProficiency || "",
      ...Object.fromEntries(Object.keys(fields).map(k => [k, input[k] === true])),
      laser: input.laserAttack === true,
      invisibleAttacker: input.invisibleAttacker === true || ghostCover?.invisible === true,
      coupDeGraceExceptionSource: input.coupDeGraceExceptionSource ?? ""
    });
    if (ghostCover) plan.ghostCover = ghostCover;
    return { plan, ghostCover, whirling, rangedSource, targetSize, circlingSource };
  }
  const input = await formDialog({
    title: loc`Incoming attack — Defense`,
    intro: loc`${participants}. Check Defense or adjust the circumstances below.`,
    ok: loc`Check Defense`,
    focusOk: true,
    dialog: {
      render: (event, app) => {
        const root = app?.element ?? event?.target;
        const form = root?.querySelector?.("form") ?? (root?.matches?.("form") ? root : null);
        const line = root?.querySelector?.("[data-defense-preview]");
        if (!form || !line) return;
        const update = () => {
          try {
            line.textContent = loc`Defense for this attack ${readDefense(formValues(form)).plan.total}`;
          } catch (error) {
            line.textContent = error.message;
          }
        };
        form.addEventListener("input", update);
        form.addEventListener("change", update);
        update();
      }
    },
    fields: [
      raw(
        `<p role="status" data-defense-preview>${Number.isFinite(opening?.total) ? loc`Defense for this attack ${opening.total}${known.sceneryCover ? loc` including cover from the map` : ""}` : ""}</p>`
      ),
      raw(`<input type="hidden" name="actorUuid" value="${esc(actor.uuid ?? "")}" />`),
      raw(
        actor.system.weaponSpecialist?.abilities?.includes("Foibles")
          ? `<label>${loc`Incoming weapon proficiency`} <select name="weaponProficiency"><option value="">${loc`Unknown (no Foibles bonus)`}</option>${Object.entries(
              CONFIG.SPYCRAFT.proficiencies
            )
              .map(
                ([key, value]) =>
                  `<option value="${key}"${key === known.weaponProficiency ? " selected" : ""}>${esc(value.label)}</option>`
              )
              .join("")}</select></label>`
          : ""
      ),
      // The measured value is in the preview; the full cover rules stay folded away.
      raw(`<details class="sc2-defense-cover"><summary>${loc`Cover`}</summary>${coverInput}</details>`),
      raw(circlingInput),
      raw(ghostCoverContent(actor)),
      raw(
        actor.system.duelingBasics?.opponentUuid && actor.system.activeFeatNames?.includes("Dueling Basics")
          ? `<label><input name="fromDuelingOpponent" type="checkbox" /> ${loc`Dueling Basics: this attack comes from ${esc(actor.system.duelingBasics.opponentName || "the chosen opponent")} (+2 dodge)`}</label>`
          : ""
      ),
      raw(
        activeAnticipations(actor)
          .map(
            (record, index) =>
              `<label><input name="anticipate_${index}" type="checkbox" /> ${loc`Anticipate: this attack comes from ${esc(record.opponentName)} (+${record.dodge} dodge${record.threatReduction ? loc`; their threat range −${record.threatReduction}` : ""})`}</label>`
          )
          .join("")
      ),
      raw(whirlingDefenseContent(actor)),
      // Weapon Specialist Foibles (p.50): the attacking weapon's proficiency, whatever the attacker's feats.
      actor.system.weaponSpecialist?.abilities?.includes("Foibles") &&
        actor.system.weaponSpecialist.proficiencies?.length && {
          select: "attackerProficiency",
          label: loc`Foibles: the attacking weapon's proficiency`,
          blank: loc`Another proficiency or unknown`,
          selected: known.attackerProficiency,
          options: actor.system.weaponSpecialist.proficiencies.map(key => [
            key,
            CONFIG.SPYCRAFT?.proficiencies?.[key]?.label ?? key
          ])
        },
      // The rarer circumstances stay folded. Those the card already set are counted on the fold's own line, so a
      // newcomer sees one line and not nine boxes, and nothing set is hidden without a word.
      raw(
        `<details class="sc2-defense-more"><summary>${loc`Other circumstances`}${
          Object.keys(fields).some(key => known[key] === true)
            ? ` <span class="hint">(${loc`${Object.keys(fields).filter(key => known[key] === true).length} already set from the attack`})</span>`
            : ""
        }</summary>${Object.entries(fields)
          .map(
            ([key, label]) =>
              `<label><input name="${key}" type="checkbox"${known[key] === true ? " checked" : ""} /> ${label}</label>`
          )
          .join(
            ""
          )}<label>${loc`Source of the Coup de Grace exception (if declared)`} <input type="text" name="coupDeGraceExceptionSource" /></label></details>`
      )
    ]
  });
  if (!input) return null;
  let plan, ghostCover, whirling, rangedSource, targetSize, circlingSource;
  try {
    ({ plan, ghostCover, whirling, rangedSource, targetSize, circlingSource } = readDefense(input));
  } catch (error) {
    return refuseOrThrow(error);
  }
  // A player's Defense reaches the attacker's card through the GC; with none connected the result says so up front.
  const noGC = !game.user?.isGM && !game.users?.activeGM;
  // Only what changes this Defense is listed: a factor at 0 or "no" says nothing the player needs.
  const signed = n => `${n >= 0 ? "+" : ""}${n}`,
    dodgeLost = plan.dodgeLost + plan.circling.dodgeReduction;
  const factors = [
    loc`DEX ${signed(plan.dexterity)}`,
    dodgeLost ? loc`dodge bonuses removed ${dodgeLost}` : "",
    plan.securityBonus ? loc`security-device bonus +${plan.securityBonus}` : "",
    plan.eyeOfStorm ? loc`adjacent Eye of the Storm bonus +${plan.eyeOfStorm}` : "",
    plan.uncanny.grade ? loc`Uncanny Dodge grade ${plan.uncanny.grade}` : "",
    plan.vulnerable ? loc`vulnerable` : "",
    plan.flatFooted ? loc`flat-footed` : "",
    plan.flanked ? loc`flanked` : "",
    plan.helpless ? loc`helpless` : ""
  ].filter(Boolean);
  const attackerParts = [
    plan.pinnedAttackerBonus ? loc`pinned target +${plan.pinnedAttackerBonus}` : "",
    plan.proneAttackerPenalty ? loc`prone target ${plan.proneAttackerPenalty}` : "",
    plan.crouchedAttackerPenalty ? loc`crouched target ${plan.crouchedAttackerPenalty}` : "",
    plan.blindedAttackerBonus ? loc`blinded target +${plan.blindedAttackerBonus}` : "",
    plan.helplessAttackerBonus ? loc`helpless target within Melee Range +${plan.helplessAttackerBonus}` : ""
  ].filter(Boolean);
  const factorLines = `<p>${factors.join("; ")}.</p>${
    plan.attackerBonus || attackerParts.length
      ? `<p>${loc`Attacker modifier ${signed(plan.attackerBonus)}`}${attackerParts.length ? ` (${attackerParts.join("; ")})` : ""}.</p>`
      : ""
  }${plan.coupDeGraceEligible ? `<p>${loc`Coup de Grace target eligible, subject to normal action requirements.`}</p>` : ""}${plan.sneakAttackImmune ? `<p>${loc`Known sneak attack immunity.`}</p>` : ""}${plan.armorMasteryRequiresHelpless ? `<p>${loc`Armor Mastery requires helplessness even when another option permits Coup de Grace.`}</p>` : ""}`;
  // Damage reduction and the rule notes do not change this Defense: they wait in a closed fold for the hit.
  const afterDefenseBody = `${
    plan.listedDR
      ? fieldsMarkup([
          {
            note: loc`Listed DR before armor piercing/type exceptions: melee weapons ${plan.listedDR.meleeWeapon}, unarmed ${plan.listedDR.unarmed}, non-grenade hurled weapons ${plan.listedDR.hurledWeapon}, other ranged weapons ${plan.listedDR.rangedWeapon}, other ${plan.listedDR.other}.`
          }
        ])
      : ""
  }${
    plan.stickyFingersDR
      ? fieldsMarkup([
          {
            note: loc`Sticky Fingers: the listed DR includes DR 5 against this adjacent opponent during Total Defense (p.187).`
          }
        ])
      : ""
  }${
    plan.coupDeGraceException
      ? fieldsMarkup([{ note: raw(loc`Declared exception: ${esc(plan.coupDeGraceExceptionSource)}.`) }])
      : ""
  }${plan.notes.map(n => `<p>${esc(n)}</p>`).join("")}`;
  const afterDefense = afterDefenseBody.trim()
    ? `<details class="sc2-defense-notes"><summary>${loc`If this attack hits: damage reduction and notes`}</summary>${afterDefenseBody}</details>`
    : "";
  const calculation = plan.breakdown.map(part => `${part.label} ${signed(part.value)}`).join("; ");
  const verdictText = Number.isFinite(known.attackTotal)
    ? ` · ${
        known.attackTotal < plan.total - (Number(plan.cover?.defenseBonus) || 0)
          ? loc`attack ${known.attackTotal}: miss`
          : plan.cover?.requiresPenetration
            ? loc`attack ${known.attackTotal}: total cover, so the shot hits the cover unless it gets through`
            : known.attackTotal >= plan.total
              ? loc`attack ${known.attackTotal}: hit`
              : plan.cover?.defenseBonus > 0 && known.attackTotal >= plan.total - plan.cover.defenseBonus
                ? loc`attack ${known.attackTotal}: hits the cover, not ${characterName(actor)}`
                : loc`attack ${known.attackTotal}: miss`
      }`
    : "";
  const attackVerdict = esc(verdictText);
  const coverSummary =
    !plan.cover.defenseBonus &&
    !plan.cover.reflexBonus &&
    !plan.cover.precisionReduction &&
    !plan.cover.supremacyReduction
      ? loc`Cover: ${plan.cover.label}.`
      : loc`Cover: ${plan.cover.label}, Defense +${plan.cover.defenseBonus}; ordinary Reflex bonus +${plan.cover.reflexBonus} against effects beyond the cover (apply separately to the save).${
          plan.cover.precisionReduction
            ? loc` Precision Takedown reduced attack cover by ${plan.cover.precisionReduction} ${countNoun(plan.cover.precisionReduction, loc`grade`, loc`grades`)}.`
            : ""
        }${plan.cover.supremacyReduction ? loc` CQB Supremacy reduced the attack cover by one quarter.` : ""}`;
  const breakdownBody = fieldsMarkup([
    ghostCover && {
      note: loc`Ghost attacker: ${ghostCover.context.actorName}; invisible to ${ghostCover.context.opponentName}: ${ghostCover.invisible ? "yes" : "no"}.`
    },
    ...(ghostCover ? ghostCover.notes.map(note => ({ note })) : []),
    { note: coverSummary },
    ...plan.cover.notes.map(note => ({ note })),
    raw(factorLines),
    (plan.foibles?.dodge || plan.foibles?.damageReduction) && {
      note: loc`Foibles: +${plan.foibles.dodge} dodge to Defense and DR 1/— more against this weapon (p.50).`
    },
    plan.gladiators && {
      note: loc`Gladiators: +${plan.gladiators} Defense against this ranged attack (p.407).`
    },
    raw(afterDefense)
  ]);
  // From an attack card, no result window opens: the figure goes to the card, and its line and a notice say how it
  // went (council UX2-07, XP1-24, XG3-11). The check screen before it already showed the breakdown.
  const shown = known.reportsToCard
    ? null
    : foundry.applications.api.DialogV2.input({
        window: { title: loc`Incoming attack — ${characterName(actor)}` },
        classes: ["sc2-outcome-dialog"],
        position: { width: 560 },
        ok: { label: loc`Close` },
        rejectClose: false,
        content: fieldsMarkup([
          raw(`<input type="hidden" name="actorUuid" value="${esc(actor.uuid ?? "")}" />`),
          raw(
            optionsMarkup({
              intro: participants,
              fields: [
                raw(
                  `<p><b data-tooltip="${esc(calculation)}" aria-description="${esc(calculation)}">${loc`Defense ${plan.total}`}</b>${attackVerdict}</p>`
                ),
                raw(
                  `<details class="sc2-defense-breakdown"><summary>${loc`Defense breakdown and rules`}</summary><p>${esc(calculation)} = ${plan.total}.</p><div class="hint">${breakdownBody}</div></details>`
                )
              ]
            })
          )
        ])
      });
  if (shown) Promise.resolve(shown).catch(error => console.error(error));
  // The verdict in words, for the card's line and the notice.
  if (known.reportsToCard && verdictText) plan.verdict = verdictText;
  try {
    if (
      rangedSource &&
      (!canReadSource(rangedSource.attacker) ||
        game.actors.get(rangedSource.attacker.id) !== rangedSource.attacker ||
        rangedSource.attacker.items.get(rangedSource.weapon.id) !== rangedSource.weapon ||
        weaponUnavailable(rangedSource.weapon.system) ||
        rangedSource.facts !== rangedSourceFacts(rangedSource) ||
        actor.system.sizeModifier !== targetSize)
    )
      throw new Refusal(
        loc`The ranged attacker, weapon, qualified feats or target Size changed. Reopen the incoming attack preview.`
      );
    if (
      circlingSource &&
      (!canReadSource(circlingSource) ||
        game.actors.get(circlingSource.id) !== circlingSource ||
        !["circling", "shifting"].includes(combatStanceState(circlingSource.system)?.key))
    )
      throw new Refusal(
        loc`The Circling Stance attacker changed or left the stance. Reopen the incoming attack preview.`
      );
    validateWhirlingDefensePreview(actor, input, whirling);
    validateGuardDefenseProof(actor.system, plan.guard, { ranged: input.ranged === true });
    validateGreatSwordDefenseProof(actor.system, plan.greatSword, { ranged: input.ranged === true });
    validateGhostCoverPreview(actor, input, ghostCover);
  } catch (error) {
    return refuse(error.message);
  }
  if (noGC && !known.reportsToCard) announce(loc`${characterName(actor)}: Defense ${plan.total}.`);
  return plan;
}
