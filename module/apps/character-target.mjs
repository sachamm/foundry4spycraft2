import { Refusal } from "../error-notices.mjs";
import { characterTargetPlan, characterTargetsEqual } from "../rules/character-target.mjs";
import { finesseMeleeWeapon } from "../rules/finesse.mjs";
import { loc } from "../i18n.mjs";
import { tokenNumber } from "./token-labels.mjs";
import { opponentsFirst } from "./target-order.mjs";
import { isSpecialCharacter } from "../rules/campaign-rules.mjs";
import { actorOutOfFight, actorDamageFinished } from "../rules/condition-context.mjs";
import { formDialog, raw as rawHtml, fieldsMarkup, raw } from "./dialog-kit.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { HALF_ACTIONS_PER_TURN, actionBudget } from "../rules/action-budget.mjs";
const canRead = a =>
  !!a &&
  (a.isOwner === true ||
    globalThis.game?.user?.isGM === true ||
    a.testUserPermission?.(game.user, "OBSERVER") === true);
const values = c => (typeof c?.values === "function" ? [...c.values()] : Array.isArray(c) ? c : []);
const defeatedActors = () =>
  new Set(
    [game.combat, ...values(game.combats)]
      .filter(c => c?.started)
      .flatMap(c => (c.turns ?? []).filter(t => t.isDefeated).map(t => t.actor?.uuid))
  );
const data = a => ({
  uuid: a.uuid,
  type: a.type,
  // A villain is special, and so is a standard NPC or animal promoted for this mission (p.398).
  npcType: a.type !== "npc" ? a.system.npcType : isSpecialCharacter(a.system) ? "special" : a.system.npcType,
  createdTime: a._stats?.createdTime ?? null
});
export const cleaveTargetRequired = (actor, weapon) =>
  finesseMeleeWeapon(weapon) &&
  ["Cleave Mastery", "Cleave Supremacy"].some(name => actor.system.activeFeatNames?.includes(name));
export function attackCharacterTargetChoices() {
  const actors = new Map();
  const defeated = defeatedActors();
  const up = a => !actorDamageFinished(a) && (!defeated.has(a?.uuid) || actorOutOfFight(a));
  for (const token of values(game.user?.targets))
    if (["agent", "npc"].includes(token.actor?.type) && canRead(token.actor)) actors.set(token.actor.uuid, token.actor);
  for (const c of values(game.combats))
    for (const t of c.turns ?? [])
      if (["agent", "npc"].includes(t.actor?.type) && canRead(t.actor) && up(t.actor))
        actors.set(t.actor.uuid, t.actor);
  for (const a of values(game.actors))
    if (["agent", "npc"].includes(a.type) && canRead(a) && up(a)) actors.set(a.uuid, a);
  return [...actors.values()].sort((a, b) => Number(actorOutOfFight(a)) - Number(actorOutOfFight(b)));
}
export function characterTargetContent(actor, input = {}, { fixedTargetUuid, fixedTargetName } = {}) {
  if (!actor?.system?.activeFeatNames?.some(n => ["Cleave Mastery", "Cleave Supremacy"].includes(n))) return "";
  const esc = foundry.utils.escapeHTML,
    selected =
      input.targetActorUuid ??
      (values(game.user?.targets).length === 1 ? values(game.user.targets)[0].actor?.uuid : "") ??
      "";
  const fixed = fixedTargetUuid !== undefined,
    chosen = attackCharacterTargetChoices().find(a => a.uuid === fixedTargetUuid),
    picker = fixed
      ? `<input name="targetActorUuid" type="hidden" value="${esc(fixedTargetUuid)}" /><p>${loc`Original opponent: ${esc(chosen?.name ?? fixedTargetName ?? "The attacking opponent")}`}</p>`
      : `<label>${loc`Target`} <select name="targetActorUuid"><option value="">${loc`Unrecorded target`}</option>${attackCharacterTargetChoices()
          .map(
            a =>
              `<option value="${esc(a.uuid)}"${a.uuid === selected ? " selected" : ""}>${esc(actorOutOfFight(a) ? loc`${a.name} (down)` : a.name)}</option>`
          )
          .join("")}</select></label>`;
  return fieldsMarkup([
    raw(`<fieldset class="spycraft2-character-target"><legend>`),
    raw(loc`Target for Cleave bonuses`),
    raw(`</legend>`),
    {
      note: loc`Melee threat and critical-cost benefits need a standard character, read from an observed sheet; else enter the GC's call (Object / non-character for things).`
    },
    raw(picker),
    {
      select: "targetCharacterType",
      label: loc`GC classification for unrecorded target, animal or object`,
      blank: loc`Use the selected sheet`,
      selected: input.targetCharacterType,
      options: [
        ["standard", loc`Standard character`],
        ["special", loc`Special character`],
        ["object", loc`Object / non-character`]
      ]
    },
    raw(
      `<label>${loc`Unrecorded target name`} <input name="targetName" maxlength="200" value="${esc(fixedTargetName ?? input.targetName ?? "")}"${fixed ? " readonly" : ""} /></label>`
    ),
    raw(`</fieldset>`)
  ]);
}
async function resolve(input) {
  const uuid = input.targetActorUuid ?? "";
  if (typeof uuid !== "string") throw new Refusal(loc`Choose the target.`);
  if (!uuid) return characterTargetPlan(null, input);
  const a = await fromUuid(uuid);
  if (
    a?.documentName !== "Actor" ||
    !["agent", "npc"].includes(a.type) ||
    !canRead(a) ||
    !attackCharacterTargetChoices().some(t => t.uuid === a.uuid)
  )
    throw new Refusal(
      loc`The selected target is no longer an observed character. Confirm its current source or use the GC’s unrecorded-target classification.`
    );
  return characterTargetPlan(data(a), input);
}
export async function completeCharacterTarget(
  actor,
  weapon,
  input = {},
  { prompt = true, fixedTargetUuid, fixedTargetName } = {}
) {
  if (!cleaveTargetRequired(actor, weapon)) return input;
  let raw = { ...input };
  const fixed = () => {
    if (fixedTargetUuid !== undefined) raw.targetActorUuid = fixedTargetUuid;
    if (fixedTargetName !== undefined) raw.targetName = fixedTargetName;
  };
  fixed();
  try {
    const target = await resolve(raw);
    if (raw.characterTarget && !characterTargetsEqual(raw.characterTarget, target))
      throw new Refusal(loc`The prepared character target changed. Confirm its current source again.`);
    return {
      ...raw,
      ...(target.source === "actor" && target.npcType === "animal" && target.characterType !== "object"
        ? { targetAnimal: true }
        : {}),
      characterTarget: target
    };
  } catch (error) {
    if (error.code !== "NEED_CHARACTER_TARGET" || !prompt) throw error;
  }
  const answer = await formDialog({
    title: loc`Cleave character target`,
    fields: [rawHtml(characterTargetContent(actor, raw, { fixedTargetUuid, fixedTargetName }))]
  });
  if (!answer) return null;
  raw = { ...raw, ...answer };
  fixed();
  const target = await resolve(raw);
  return {
    ...raw,
    ...(target.source === "actor" && target.npcType === "animal" && target.characterType !== "object"
      ? { targetAnimal: true }
      : {}),
    characterTarget: target
  };
}
export async function validateCharacterTarget(target) {
  if (!target || target.source !== "actor") return;
  const fresh = await resolve({
    targetActorUuid: target.actorUuid,
    targetCharacterType: target.gcCharacterType,
    targetName: ""
  });
  if (!characterTargetsEqual(fresh, target))
    throw new Refusal(loc`The target classification changed during the attack. Confirm it again.`);
}

export function knownCharacterTargetInput(uuid, input = {}, characterType = "") {
  const observed = attackCharacterTargetChoices().some(a => a.uuid === uuid);
  return {
    ...input,
    targetActorUuid: observed ? uuid : "",
    ...(characterType ? { targetCharacterType: characterType } : {}),
    targetName: input.targetName || (observed ? "" : `Target ${uuid}`)
  };
}

/**
 * Who an ordinary attack can name as its target: the targeted token, then the tokens in view on the scene and the
 * combatants. People with no token there are listed only when nobody else can be chosen. The attacker is left out.
 * A token the user can see is listed by its token name even when its sheet cannot be opened.
 * @returns {{uuid: string, name: string}[]}
 */
export function observedAttackTargetChoices(actor) {
  const rows = new Map(),
    isGM = globalThis.game?.user?.isGM === true;
  const defeated = defeatedActors();
  const add = (a, name, token = null, explicit = false) => {
    if (!a || !["agent", "npc"].includes(a.type) || a.uuid === actor?.uuid || rows.has(a.uuid)) return;
    if (!explicit && (actorDamageFinished(a) || (defeated.has(a.uuid) && !actorOutOfFight(a)))) return;
    rows.set(a.uuid, {
      uuid: a.uuid,
      name: name || a.name || "",
      number: tokenNumber(token ?? a),
      down: actorOutOfFight(a)
    });
  };
  for (const token of values(game.user?.targets))
    add(token.actor, token.name ?? token.document?.name, token.document ?? token, true);
  for (const token of values(globalThis.canvas?.scene?.tokens)) {
    const inView = isGM || (token.hidden !== true && token.object?.visible !== false);
    if (inView || canRead(token.actor)) add(token.actor, token.name, token);
  }
  for (const c of values(game.combats))
    for (const t of c.turns ?? [])
      if (isGM || t.hidden !== true || canRead(t.actor)) add(t.actor, t.token?.name ?? t.name, t.token);
  if (!rows.size) for (const a of values(game.actors)) if (canRead(a)) add(a, a.name);
  // Identical tokens are numbered so they can be told apart.
  const totals = new Map(),
    seen = new Map();
  for (const row of rows.values()) totals.set(row.name, (totals.get(row.name) ?? 0) + 1);
  const choices = opponentsFirst([...rows.values()], actor, row => globalThis.fromUuidSync?.(row.uuid)).sort(
    (a, b) => Number(a.down) - Number(b.down)
  );
  return choices.map(({ number, down, ...row }) => {
    const marked = name => (down ? loc`${name} (down)` : name);
    // The token's own number, as the tracker and Console show it, even when only one of its name is in this list;
    // list order only when there is no token.
    if (number && !row.name.endsWith(` ${number}`)) return { ...row, name: marked(`${row.name} ${number}`) };
    if (totals.get(row.name) < 2) return { ...row, name: marked(row.name) };
    if (number) return { ...row, name: `${row.name} ${number}` };
    const n = (seen.get(row.name) ?? 0) + 1;
    seen.set(row.name, n);
    return { ...row, name: marked(`${row.name} #${n}`) };
  });
}

/** Optional actual target for attacks that do not require Cleave classification. */
export function observedAttackTargetContent(actor, input = {}) {
  const esc = foundry.utils.escapeHTML,
    targets = observedAttackTargetChoices(actor),
    targeted = values(game.user?.targets),
    selected = input.targetActorUuid ?? (targeted.length === 1 ? targeted[0].actor?.uuid : "") ?? "";
  // In a tracked fight with nothing targeted, Foundry's own way to target is named once; the roll is never held for it.
  const tip =
    !targeted.length && globalThis.game?.combat?.started === true
      ? `<p class="hint" data-sc2-target-tip>${loc`Tip: hover a token on the map and press T to target it, or roll untargeted.`}</p>`
      : "";
  return `<label>${loc`Opponent (optional; kept on the attack card)`} <select name="targetActorUuid"><option value="">${loc`No target on the map`}</option>${targets.map(a => `<option value="${esc(a.uuid)}"${a.uuid === selected ? " selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>${tip}`;
}

/**
 * Said before the roll, not after it: on its own turn, a character with no half actions left is told so in the attack
 * dialog. The GC may still roll (a correction, say); a player's sheet button is already refused.
 */
export function spentOutLine(actor) {
  try {
    const combat = globalThis.game?.combat,
      acting = combat?.started ? combat.combatant : null;
    if (!acting || acting.actor?.uuid !== actor?.uuid) return "";
    // As the Console counts it: the turn's half actions, one more for a Press this round, less those used.
    const fluid = acting.flags?.spycraft2?.fluid,
      pressed = fluid?.round === combat.round && fluid.pressed ? 1 : 0,
      used = actionBudget(acting.flags?.spycraft2?.actions, { round: combat.round }).used;
    if (HALF_ACTIONS_PER_TURN + pressed - used > 0) return "";
    return `<p class="hint sc2-spent-out" role="status">${loc`No half actions left this turn: end the turn unless the GC allows this attack.`}</p>`;
  } catch {
    return "";
  }
}

// The attack dialog's target fields: a named character when Cleave needs one, otherwise the observed target.
rollPipeline.register({
  id: "attackTargetContent",
  dialogs: ["attack"],
  dialog: ({ actor, item, options }) => [
    ...[spentOutLine(actor)].filter(Boolean).map(html => ({ at: 29, html })),
    {
      at: 30,
      html: cleaveTargetRequired(actor, item.system)
        ? characterTargetContent(actor, options)
        : observedAttackTargetContent(actor, options)
    }
  ]
});
