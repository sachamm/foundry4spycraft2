/**
 * Measuring from the scene: the roll dialogs open with the distance, adjacency and flanking the tokens show, and a
 * blast lists who it reaches. Everything measured is a starting value the player can change; with no scene, no
 * token for the character or no single target, the dialogs open as they always did.
 */
import { readSetting } from "../settings.mjs";
import { actorOutOfFight } from "../rules/condition-context.mjs";
import { refuse } from "../error-notices.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import {
  COVER,
  adjacent,
  blastRings,
  blastTargets,
  inLineOfFire,
  coverGrade,
  coverPoints,
  distanceFeet,
  flanking,
  tokenBox,
  withinReach
} from "../rules/map.mjs";
import { blastIncrementFeet } from "../rules/combat-actions.mjs";
import { currentCampaignRules } from "../rules/gc/campaign.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { numberedName } from "./token-labels.mjs";
import { readiedRangedWeapons } from "../rules/readied-weapons.mjs";
import { cqbRangedWeapon } from "../rules/cqb.mjs";
import { tokenSeen } from "./sight.mjs";

const SETTING = "mapMeasure";

/** Register the client setting that turns map measurement off. Call during `init`. */
export function registerMapSettings() {
  game.settings.register("spycraft2", SETTING, {
    name: "SPYCRAFT.Settings.MapMeasure.Name",
    hint: "SPYCRAFT.Settings.MapMeasure.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });
}

function enabled() {
  return readSetting(SETTING, true) !== false;
}

/** Whether there is a scene to measure on. */
export function mapAvailable() {
  return enabled() && !!globalThis.canvas?.ready && !!canvas.scene && canvas.grid?.size > 0;
}

const gridFacts = () => ({
  size: canvas.grid.size,
  distance: canvas.grid.distance ?? canvas.scene.grid?.distance ?? 5
});
const boxOf = token =>
  tokenBox(
    {
      x: token.document.x,
      y: token.document.y,
      width: token.document.width,
      height: token.document.height,
      elevation: token.document.elevation
    },
    gridFacts()
  );

/** How the scene counts diagonal steps, as the measuring rules name it. */
function diagonalRule() {
  const rule = canvas.grid?.diagonals,
    modes = globalThis.CONST?.GRID_DIAGONALS ?? {};
  if ([modes.ALTERNATING_1, modes.ALTERNATING_2].includes(rule)) return "alternating";
  if ([modes.EXACT, modes.APPROXIMATE].includes(rule)) return "exact";
  return "equal";
}

/** The character's token on this scene: one the user controls if there is one, otherwise the first. */
export function actorToken(actor) {
  if (!mapAvailable() || !actor) return null;
  const tokens = actor.getActiveTokens?.(true) ?? [];
  return tokens.find(token => token.controlled) ?? tokens[0] ?? null;
}

/** The one token the user has targeted, or null when there is none or more than one. */
export function targetedToken() {
  const targets = [...(game.user?.targets ?? [])];
  return targets.length === 1 ? targets[0] : null;
}

/** Whether a wall of this kind stands between two points given in feet. Unknown (no walls layer) counts as clear. */
function wallBetween(from, to, type) {
  try {
    const feet = gridFacts().size / gridFacts().distance,
      a = { x: from.x * feet, y: from.y * feet },
      b = { x: to.x * feet, y: to.y * feet };
    const backend = CONFIG.Canvas?.polygonBackends?.[type];
    return backend?.testCollision ? !!backend.testCollision(a, b, { type, mode: "any" }) : false;
  } catch {
    return false;
  }
}
const sightBlocked = (from, to) => wallBetween(from, to, "sight");
const boxCentre = box => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
const tokenUnable = token => actorOutOfFight(token.actor) || token.document?.combatant?.isDefeated === true;

/** Whether this character's token stands next to an opponent still able to fight, on the scene shown. */
export function besideOpponent(actor) {
  try {
    const own = actorToken(actor);
    if (!own) return false;
    const box = boxOf(own);
    return (globalThis.canvas?.tokens?.placeables ?? []).some(
      token =>
        token !== own &&
        !token.document.hidden &&
        token.document.disposition * own.document.disposition < 0 &&
        !tokenUnable(token) &&
        adjacent(box, boxOf(token)) &&
        // A wall between the two stops the threat, as it stops the move.
        !wallBetween(boxCentre(box), boxCentre(boxOf(token)), "move")
    );
  } catch {
    return false;
  }
}

/** Select the two tokens without changing targets; honor the attack card's speaker token. */
function tokensBetween(attackerActor, targetActor, tokenId) {
  if (!mapAvailable() || !attackerActor || !targetActor) return null;
  const tokens = attackerActor.getActiveTokens?.(true) ?? [];
  const attacker = tokens.find(token => token.id === tokenId) ?? actorToken(attackerActor),
    targets = targetActor.getActiveTokens?.(true) ?? [],
    target = targets.find(token => game.user?.targets?.has?.(token)) ?? targets[0];
  if (!attacker || !target || attacker === target) return null;
  return { attacker, target };
}

/** Wall cover as a grade 0–4, or null when this scene cannot provide a measurement (p.345). */
export function coverBetween(attackerActor, targetActor, { tokenId = null } = {}) {
  const pair = tokensBetween(attackerActor, targetActor, tokenId);
  if (!pair) return null;
  const { attacker, target } = pair;
  const a = boxOf(attacker),
    centre = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  return coverGrade(coverPoints(boxOf(target)).filter(point => sightBlocked(centre, point)).length);
}

/** Adjacency to this attacker's speaker token, without changing the player's targets. */
export function adjacentBetween(attackerActor, targetActor, { tokenId = null } = {}) {
  const pair = tokensBetween(attackerActor, targetActor, tokenId);
  return pair ? adjacent(boxOf(pair.attacker), boxOf(pair.target)) : null;
}

/**
 * What the scene shows about an attack by this character on the targeted token.
 * A player is told nothing about a token they cannot see now: a target out of sight is not measured, and others out
 * of sight are left out of the flanking partners, the line of fire and the melee around the two.
 * @returns {object|null} null when it cannot be measured
 */
export function measureAttack(actor, { melee = false, reachFeet = 5 } = {}, chosen = null) {
  const attacker = actorToken(actor),
    target = chosen ?? targetedToken();
  if (!attacker || !target || attacker === target || !tokenSeen(target)) return null;
  const a = boxOf(attacker),
    t = boxOf(target),
    square = gridFacts().distance;
  const centre = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  const isAdjacent = adjacent(a, t),
    distance = distanceFeet(a, t, { square, diagonal: diagonalRule() });
  // Flanking partners: tokens on the attacker's side, near enough to the target, standing opposite the attacker.
  const cqb = actor.system?.cqbRange ?? 30;
  const partners = canvas.tokens.placeables.filter(token => {
    if (token === attacker || token === target || token.document.hidden || !tokenSeen(token)) return false;
    if (token.document.disposition !== attacker.document.disposition) return false;
    if (tokenUnable(token)) return false;
    const box = boxOf(token);
    // Each partner flanks from its own CQB Range, not the attacker's (p.341).
    const partnerCqb = token.actor?.system?.cqbRange ?? 30;
    return (
      distanceFeet(box, t, { square }) <= partnerCqb && flanking(a, box, t) && flanksFrom(token.actor, adjacent(box, t))
    );
  });
  const blocked = coverPoints(t).filter(point => sightBlocked(centre, point)).length,
    cover = coverGrade(blocked);
  // Other characters standing between the two: the GC rules on the cover they give.
  const between = isAdjacent
    ? []
    : inLineOfFire(
        a,
        t,
        canvas.tokens.placeables
          .filter(token => token !== attacker && token !== target && !token.document.hidden && tokenSeen(token))
          .filter(token => !token.actor?.statuses?.has?.("dead") && !token.actor?.statuses?.has?.("prone"))
          .map(token => ({ id: token.id, name: numberedName(token.name, token.document), box: boxOf(token) }))
      );
  return {
    attackerName: numberedName(attacker.name, attacker.document),
    targetName: numberedName(target.name, target.document),
    targetActorUuid: target.actor?.uuid ?? "",
    distanceFeet: distance,
    melee,
    // CQB Basics waives the penalty for shooting out of melee, CQB Mastery the one for shooting into it (pp.180–181).
    cqbBasics: actor?.system?.activeFeatNames?.includes?.("CQB Basics") === true,
    cqbMastery: actor?.system?.activeFeatNames?.includes?.("CQB Mastery") === true,
    ...(melee ? { reachFeet, withinReach: withinReach(a, t, reachFeet) } : {}),
    adjacent: isAdjacent,
    // The target's posture, from its token's conditions: it changes a ranged attack from beyond adjacency (p.340).
    // A token on another side is an opponent; next to one, the attacker is in melee.
    targetOpponent: target.document?.disposition !== attacker.document?.disposition,
    // In melee: next to any opponent on the scene, whichever one this attack is aimed at.
    engaged: canvas.tokens.placeables.some(
      token =>
        token !== attacker &&
        !token.document.hidden &&
        tokenSeen(token) &&
        // A friendly and a hostile token are opponents; a neutral one is not.
        token.document.disposition * attacker.document.disposition < 0 &&
        !tokenUnable(token) &&
        adjacent(a, boxOf(token))
    ),
    // The target is in melee when an opponent of its own stands next to it, the attacker included (p.328).
    targetEngaged: canvas.tokens.placeables.some(
      token =>
        token !== target &&
        !token.document.hidden &&
        tokenSeen(token) &&
        token.document.disposition * target.document.disposition < 0 &&
        !tokenUnable(token) &&
        adjacent(boxOf(token), t)
    ),
    targetProne: ["prone"].some(id => target.actor?.statuses?.has?.(id)),
    targetCrouched: ["crouched", "crouching"].some(id => target.actor?.statuses?.has?.(id)),
    // A melee attacker flanks only from within Reach; a ranged one from within CQB Range (p.341).
    // A ranged attacker flanks only from beyond adjacency (p.341).
    flanked: (melee ? withinReach(a, t, reachFeet) : distance <= cqb && !isAdjacent) && partners.length > 0,
    flankers: partners.map(token => numberedName(token.name, token.document)),
    cover,
    coverId: COVER[cover].id,
    inLine: between.map(row => row.name)
  };
}

/**
 * Whether a partner can flank from where it stands (p.341): next to the target only unarmed or with a readied melee
 * weapon, and from further off only with a readied ranged weapon. A partner with no weapons at all is unarmed.
 */
function flanksFrom(actor, isAdjacent) {
  const items = [...(actor?.items ?? [])];
  let ranged;
  try {
    ranged = readiedRangedWeapons(actor?.system, items);
  } catch {
    // Weapons that cannot be read prove nothing: the partner is not counted, and the GC can tick flanking by hand.
    return false;
  }
  // Any melee weapon in hand counts, whether or not a feat recognises its family.
  const melee = items.some(
    item =>
      item.type === "weapon" &&
      item.system?.equipped === true &&
      item.system?.carried !== false &&
      !cqbRangedWeapon(item.system ?? {})
  );
  return isAdjacent ? melee || ranged.length === 0 : ranged.length > 0;
}

/**
 * How far the targeted token stands from this character's token, against the Reach of a melee attack (p.327).
 * Null when the scene cannot say: no map, no token, or not exactly one other token targeted.
 * @param {Actor} actor
 * @param {number} reachFeet  the attack's Reach in feet (5 for a Medium character, more with RCH or Dueling Basics)
 */
export function meleeReach(actor, reachFeet = 5, targetActorUuid = "") {
  const attacker = actorToken(actor),
    // A target chosen in a dialog is measured instead of the map's: its token on this scene.
    // The map's own target comes first when it is that actor: a linked actor can have several tokens on the scene.
    mapTarget = targetedToken(),
    named = targetActorUuid
      ? mapTarget?.actor?.uuid === targetActorUuid
        ? mapTarget
        : (globalThis.canvas?.tokens?.placeables ?? []).find(token => token.actor?.uuid === targetActorUuid)
      : null,
    target = targetActorUuid ? named : mapTarget;
  // A player is not told how far off a token out of their sight stands.
  return target && !tokenSeen(target) ? null : meleeReachBetween(attacker, target, reachFeet);
}

/** Measure two explicit tokens without changing the user's selection or targets. */
export function meleeReachBetween(attacker, target, reachFeet = 5) {
  if (!mapAvailable() || !attacker || !target || attacker === target) return null;
  if (
    [attacker, target].some(token => ["x", "y", "width", "height"].some(key => !Number.isFinite(token.document?.[key])))
  )
    return null;
  const a = boxOf(attacker),
    t = boxOf(target);
  return {
    targetName: numberedName(target.name, target.document),
    distanceFeet: distanceFeet(a, t, { square: gridFacts().distance, diagonal: diagonalRule() }),
    reachFeet,
    within: withinReach(a, t, reachFeet)
  };
}

const COVER_LABEL = {
  none: () => loc`no cover from walls`,
  quarter: () => loc`one-quarter cover from walls (+2 Defense)`,
  half: () => loc`one-half cover from walls (+4 Defense)`,
  threeQuarters: () => loc`three-quarters cover from walls (+6 Defense)`,
  total: () => loc`total cover from walls (+8 Defense, and the attack must get through it)`
};

/** The shooting-around-melee parts of the map line, with the penalty the roll will apply. */
function meleeShotNotes(m) {
  if (m.melee) return [];
  const penalty = count =>
    count
      ? loc`−${4 * count} attack, +${2 * count} error range on a ranged attack`
      : loc`no penalty with your CQB feats`;
  const out = m.engaged && !m.cqbBasics ? 1 : 0,
    into = m.targetEngaged && !m.cqbMastery ? 1 : 0;
  if (m.engaged && m.targetEngaged && m.adjacent && m.targetOpponent !== false)
    return [loc`you and ${m.targetName} are in melee with each other (${penalty(out + into)})`];
  return [
    ...(m.engaged ? [loc`you are in melee (${penalty(out)})`] : []),
    ...(m.targetEngaged ? [loc`${m.targetName} is in melee (${penalty(into)})`] : [])
  ];
}

/** One line saying what was measured. */
export function measurementLine(m) {
  return [
    loc`From the map: ${m.distanceFeet} ft. to ${m.targetName}`,
    m.adjacent ? loc`adjacent` : loc`not adjacent`,
    m.flanked ? loc`flanking with ${m.flankers.join(", ")}` : loc`not flanking`,
    COVER_LABEL[m.coverId](),
    ...(m.melee ? [m.withinReach ? loc`within Reach ${m.reachFeet} ft.` : loc`beyond Reach ${m.reachFeet} ft.`] : []),
    // Shooting in or into melee costs −4 attack and +2 error range each (p.328): said here, not only in a fold.
    // Shooting the opponent one is in melee with takes both (p.328). The figures are the ones the roll will apply,
    // with the CQB feats' waivers taken off.
    ...meleeShotNotes(m),
    ...(m.inLine?.length
      ? [loc`in the line of fire: ${m.inLine.join(", ")} (the GC rules on cover from characters)`]
      : [])
  ].join("; ");
}

/**
 * Put what was measured into an open roll dialog: the distance, the flanking and adjacency boxes and the target.
 * Fields the dialog does not have are skipped; fields already filled in are left alone.
 */
export function applyMeasurement(element, m, { overwriteDistance = false } = {}) {
  if (!element || !m) return false;
  const form = element.querySelector?.("form") ?? element;
  const field = name => form.querySelector?.(`[name="${name}"]`);
  const distance = field("distanceFeet");
  // A fresh target uses its current map distance. Later manual corrections stay until another target is chosen.
  if (distance && (overwriteDistance || distance.value === "" || distance.dataset?.sc2Measured === distance.value)) {
    distance.value = String(m.distanceFeet);
    if (distance.dataset) distance.dataset.sc2Measured = distance.value;
  }
  // A posture box the map ticked follows the target; one ticked by hand stays.
  for (const [name, on] of [
    ["targetFlanked", m.flanked === true],
    ["targetProneNonAdjacent", m.targetProne === true && !m.adjacent],
    ["targetCrouchedNonAdjacent", m.targetCrouched === true && !m.adjacent],
    ["targetOpponentConfirmed", m.targetOpponent === true],
    ["firingOutOfMelee", m.engaged === true],
    ["firingIntoMelee", m.targetEngaged === true]
  ]) {
    const box = field(name);
    if (!box || (box.checked && box.dataset?.sc2Measured !== "true")) continue;
    const changed = box.checked !== on;
    box.checked = on;
    if (box.dataset) box.dataset.sc2Measured = on ? "true" : "";
    // Counts and summaries listening on the form update as they would for a tick made by hand.
    if (changed) box.dispatchEvent?.(new Event("change", { bubbles: true }));
  }
  const reach = field("reachAdjacency");
  // Like the distance, an adjacency the map filled in follows the target; one chosen by hand stays.
  if (reach && (!reach.value || reach.dataset?.sc2Measured === reach.value)) {
    reach.value = m.adjacent ? "adjacent" : "nonadjacent";
    if (reach.dataset) reach.dataset.sc2Measured = reach.value;
  }
  const target = field("targetActorUuid");
  if (target && m.targetActorUuid && [...(target.options ?? [])].some(option => option.value === m.targetActorUuid))
    target.value = m.targetActorUuid;
  const holder = form.querySelector?.(".spycraft2-roll-options") ?? form;
  if (holder?.prepend && globalThis.document) {
    form.querySelector?.(".spycraft2-map-measure")?.remove();
    const note = document.createElement("p");
    note.className = "spycraft2-map-measure hint";
    note.textContent = `${measurementLine(m).replace(/\.$/, "")}. ${loc`Change anything the map has wrong.`}`;
    holder.prepend(note);
  }
  return true;
}

/** Take back what the map filled in for a target that is no longer chosen; anything set by hand stays. */
export function clearMeasurement(element) {
  const form = element?.querySelector?.("form") ?? element;
  if (!form?.querySelector) return false;
  form.querySelector(".spycraft2-map-measure")?.remove();
  for (const control of form.querySelectorAll("[data-sc2-measured]")) {
    const measured = control.dataset.sc2Measured;
    if (!measured) continue;
    if (control.type === "checkbox") {
      if (measured === "true") control.checked = false;
    } else if (control.value === measured) control.value = "";
    control.dataset.sc2Measured = "";
    // Counts and summaries listening on the form update as they would for a change made by hand.
    control.dispatchEvent?.(new Event("change", { bubbles: true }));
  }
  return true;
}

/**
 * The opponent an attack in a fight most likely means when none is marked: the only standing combatant of the other
 * side next to this character, the only one standing at all, or, with nobody adjacent, the one clearly nearest.
 * For a player, only opponents whose tokens they can see now count: nobody out of sight is suggested or measured.
 * @returns {string|null} that character's uuid
 */
export function soleOpponent(actor, combat = globalThis.game?.combat) {
  if (!combat?.started) return null;
  const own = [...combat.combatants].find(row => row.actor?.uuid === actor?.uuid);
  const side = own?.token?.disposition;
  if (!own || !Number.isFinite(side) || side === 0) return null;
  const standing = [...combat.combatants].filter(
    row =>
      row !== own &&
      row.actor &&
      !row.defeated &&
      !row.isDefeated &&
      row.hidden !== true &&
      tokenSeen(row.token) &&
      // Down but not yet marked defeated in the tracker: never suggested, still there for a deliberate pick.
      !["unconscious", "dead"].some(status => row.actor.statuses?.has?.(status)) &&
      Number.isFinite(row.token?.disposition) &&
      Math.sign(row.token.disposition) === -Math.sign(side)
  );
  const grid = { size: globalThis.canvas?.grid?.size, distance: globalThis.canvas?.grid?.distance };
  // Next to each other on the map and on the same level: one floor up is not adjacent.
  const near = row => {
    try {
      return adjacent(tokenBox(own.token, grid), tokenBox(row.token, grid));
    } catch {
      return false;
    }
  };
  const beside = standing.filter(near);
  if (beside.length) return beside.length === 1 ? (beside[0].actor?.uuid ?? null) : null;
  if (standing.length === 1) return standing[0].actor?.uuid ?? null;
  // Nobody adjacent: the one opponent clearly nearest, when no other stands as close.
  const measured = standing
    .map(row => {
      try {
        // Measured as the attack dialog measures: the scene's square and its diagonal rule.
        return {
          row,
          feet: distanceFeet(tokenBox(own.token, grid), tokenBox(row.token, grid), {
            square: grid.distance,
            diagonal: diagonalRule()
          })
        };
      } catch {
        return null;
      }
    })
    .filter(entry => entry && Number.isFinite(entry.feet))
    .sort((a, b) => a.feet - b.feet);
  if (measured.length !== standing.length || !measured.length) return null;
  return measured.length === 1 || measured[0].feet < measured[1].feet ? (measured[0].row.actor?.uuid ?? null) : null;
}

/** A dialog `render` callback that fills in what the scene shows for this character's attack. */
export function measureInto(actor, reach = {}) {
  return (event, dialog) => {
    const element = dialog?.element ?? event?.target;
    const select = element?.querySelector?.('[name="targetActorUuid"]');
    const showUnknown = () => {
      if (!reach.melee || !element?.querySelector || element.querySelector(".spycraft2-map-measure")) return;
      const doc = element.ownerDocument ?? globalThis.document;
      if (!doc) return;
      const note = doc.createElement("p");
      note.className = "spycraft2-map-measure hint";
      note.textContent = game.user?.isGM
        ? loc`Map distance and Reach are unavailable. Choose a target with a token to measure from the map, or enter the distance.`
        : loc`Map distance and Reach are unavailable. Choose a target with a token, or confirm the distance with the GC.`;
      (element.querySelector(".spycraft2-roll-options") ?? element).prepend(note);
    };
    try {
      const picked = select?.value ? globalThis.fromUuidSync?.(select.value) : null;
      const token = picked?.token?.object ?? picked?.getActiveTokens?.()?.[0] ?? null;
      const measurement = measureAttack(actor, reach, token);
      if (measurement) applyMeasurement(element, measurement, { overwriteDistance: true });
      else showUnknown();
    } catch (error) {
      console.warn("Field Agent's Handbook | The map could not be measured for this roll.", error);
    }
    // A target picked from the list is measured too, not only one targeted on the map.
    select?.addEventListener?.("change", () => {
      try {
        const picked = select.value ? globalThis.fromUuidSync?.(select.value) : null,
          token = picked?.token?.object ?? picked?.getActiveTokens?.()?.[0] ?? null;
        const measurement = token ? measureAttack(actor, reach, token) : null;
        if (measurement) applyMeasurement(element, measurement, { overwriteDistance: true });
        else {
          clearMeasurement(element);
          showUnknown();
        }
      } catch (error) {
        console.warn("Field Agent's Handbook | The map could not be measured for this roll.", error);
      }
    });
    // No target marked on the map: in a fight, the one opponent it can only be is chosen, so the map's modifiers are
    // not skipped by an attack that names nobody. The list still changes it.
    try {
      const only = !globalThis.game?.user?.targets?.size && select && !select.value ? soleOpponent(actor) : null;
      if (only && [...select.options].some(option => option.value === only)) {
        select.value = only;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        // Say the target was chosen for them, where the map's line already is or in its place.
        const note = element.querySelector?.(".spycraft2-map-measure") ?? document.createElement("p");
        if (!note.isConnected) {
          note.className = "spycraft2-map-measure hint";
          (element.querySelector?.(".spycraft2-roll-options") ?? element.querySelector?.("form") ?? element).prepend(
            note
          );
        }
        note.textContent = `${loc`Target suggested from the map.`} ${note.textContent}`.trim();
      }
    } catch (error) {
      console.warn("Field Agent's Handbook | No target could be suggested for this roll.", error);
    }
  };
}

/* -------------------------------------------- */
/*  Blast                                        */
/* -------------------------------------------- */

/**
 * Everyone a blast of this size reaches around the one targeted token, nearest first, each with its token's actor.
 * Null when there is no scene to measure on or no single token is targeted.
 */
export function blastCaught(total, increment) {
  if (!mapAvailable() || !Number.isFinite(total)) return null;
  const zero = targetedToken();
  if (!zero) return null;
  const tokens = canvas.tokens.placeables.filter(token => !token.document.hidden),
    origin = boxOf(zero);
  return blastTargets(
    origin,
    tokens.map(token => ({ id: token.id, name: numberedName(token.name, token.document), box: boxOf(token) })),
    total,
    increment
  ).map(row => {
    const token = tokens.find(entry => entry.id === row.id);
    return {
      ...row,
      actor: token?.actor ?? null,
      // A wall that stops movement between Ground Zero and the character: cover the blast must get through.
      behindWall: !!token && token !== zero && wallBetween(boxCentre(origin), boxCentre(boxOf(token)), "move")
    };
  });
}

/** Outline a blast's rings on this user's view for a few seconds, and ping Ground Zero for everyone. */
export function drawBlast(zero, total, increment, { seconds = 8 } = {}) {
  try {
    const rings = blastRings(total);
    if (!rings || !globalThis.PIXI || !canvas.interface) return false;
    const { size, distance } = gridFacts(),
      pixels = size / distance,
      centre = zero.center ?? { x: zero.document.x + (zero.w ?? size) / 2, y: zero.document.y + (zero.h ?? size) / 2 },
      half = (Math.max(zero.document.width, zero.document.height) * size) / 2;
    const drawing = new globalThis.PIXI.Graphics();
    for (let ring = 0; ring < rings; ring++) {
      const reach = half + ring * Math.max(5, increment) * pixels;
      drawing.lineStyle(3, 0xff5a1f, Math.max(0.25, 0.9 - ring * 0.15));
      // Rings follow the grid: a blast reaches whole squares, so each ring is a square outline.
      drawing.drawRect(centre.x - reach, centre.y - reach, reach * 2, reach * 2);
    }
    canvas.interface.addChild(drawing);
    setTimeout(() => {
      try {
        drawing.destroy();
      } catch {
        /* the scene changed first */
      }
    }, seconds * 1000);
    canvas.ping?.(centre);
    return true;
  } catch (error) {
    console.warn("Field Agent's Handbook | The blast could not be drawn.", error);
    return false;
  }
}

/** List everyone a rolled blast reaches around the targeted token, and outline its reach on the scene. */
export async function blastOnMap(message) {
  const check = message.flags?.spycraft2,
    total = check?.effectiveTotal ?? message.rolls?.[0]?.total;
  if (!mapAvailable() || !Number.isFinite(total)) return null;
  const zero = targetedToken();
  if (!zero) return refuse(loc`Target the one token standing at Ground Zero, then try again.`);
  const increment = blastIncrementFeet(check.weaponQualities, currentCampaignRules().effects),
    caught = blastCaught(total, increment) ?? [];
  drawBlast(zero, total, increment);
  const esc = foundry.utils.escapeHTML;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: fromUuidSync(check.actorUuid) }),
    content: [
      loc`Blast of ${total} at ${esc(zero.name)}, increment ${increment} ft.:`,
      `<ul>${caught
        .map(
          row =>
            `<li>${row.ring === 0 ? loc`${esc(row.name)} — Ground Zero: ${row.damage}` : loc`${esc(row.name)} — ${row.ring} ${countNoun(row.ring, loc`increment`, loc`increments`)} out: ${row.damage}`}${row.behindWall ? ` <i>${loc`(behind a wall)`}</i>` : ""}</li>`
        )
        .join("")}</ul>`,
      loc`The map marks walls in the way. Confirm the shape, straight paths and all cover when applying damage; a path through cover needs its failed Damage save (p.343).`
    ]
      .map(line => (line.startsWith("<ul>") ? line : `<p>${line}</p>`))
      .join("")
  });
  return caught;
}

rollPipeline.register({
  id: "blastMapControl",
  kinds: ["damage"],
  order: 9770,
  chatControls({ message, check }) {
    if (!/\bBLS\b/.test(check.weaponQualities ?? "") || !mapAvailable()) return null;
    return [{ label: loc`Blast: who is caught on the map`, run: () => blastOnMap(message) }];
  }
});
