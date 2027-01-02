/**
 * Weapons, skills, saves, attributes, Knowledge, damage and combat actions dragged from a character sheet to the
 * hotbar become macros that run them.
 * A macro clicked with Shift held rolls the other way round from the player's usual choice (see
 * module/apps/remembered-choices.mjs), the same as on the sheet.
 */
import { Refusal, refuse } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";
import { actingCombatantFor, triggeredReadied } from "../rules/action-budget.mjs";
import { actorUnableToAct } from "../rules/condition-context.mjs";
import { queueResources } from "../services/transactions.mjs";
import { markActionSpent } from "./gc/combat.mjs";
import { loadLazyUI } from "./gc/gm-loader.mjs";
import { skipDialog } from "./fast-path-setting.mjs";
import { combatStamp, endTurnArmed, giveUpNotice, resolveCombatant } from "./turn-guard.mjs";

export const SKILL_DRAG = "spycraft2.skill";
const SAVE_DRAG = "spycraft2.save";
const ABILITY_DRAG = "spycraft2.ability";
const KNOWLEDGE_DRAG = "spycraft2.knowledge";
const DAMAGE_DRAG = "spycraft2.damage";
const COMBAT_ACTION_DRAG = "spycraft2.combatAction";

const COMBAT_ACTIONS = {
  takeBrace: { label: () => loc`Brace`, img: "icons/svg/shield.svg" },
  takeAim: { label: () => loc`Aim`, img: "icons/svg/target.svg" },
  takeTotalDefense: { label: () => loc`Total Defense`, img: "icons/svg/shield.svg" },
  standUp: { label: () => loc`Stand up`, img: "icons/svg/up.svg" },
  dropProne: { label: () => loc`Drop prone`, img: "icons/svg/falling.svg" },
  readyAction: { label: () => loc`Ready action`, img: "icons/svg/clockwork.svg" },
  delayAction: { label: () => loc`Delay`, img: "icons/svg/hourglass.svg" },
  endTurn: { label: () => loc`End turn`, img: "icons/svg/check.svg" },
  reloadWeapon: { label: () => loc`Reload`, img: "icons/svg/ammo.svg" },
  boostDefense: { label: () => loc`Boost Defense`, img: "icons/svg/aura.svg" },
  rollInitiative: { label: () => loc`Initiative`, img: "icons/svg/combat.svg" },
  npcDamageSave: { label: () => loc`Damage save`, img: "icons/svg/shield.svg" }
};

const skillName = key => globalThis.CONFIG?.SPYCRAFT?.skills?.[key]?.name ?? "";
const localizeCfg = value =>
  typeof value === "string" && value ? (globalThis.game?.i18n?.localize?.(value) ?? value) : "";
const saveLabel = key => {
  const entry = globalThis.CONFIG?.SPYCRAFT?.saves?.[key];
  return localizeCfg(typeof entry === "string" ? entry : entry?.label);
};
const abilityLabel = key => localizeCfg(globalThis.CONFIG?.SPYCRAFT?.abilities?.[key]);

function ownerName(actorUuid) {
  try {
    return globalThis.fromUuidSync?.(actorUuid)?.name ?? "";
  } catch {
    return "";
  }
}

function safeFromUuidSync(uuid) {
  if (!uuid) return null;
  try {
    return globalThis.fromUuidSync?.(uuid) ?? null;
  } catch {
    return null;
  }
}

/** A macro's document, or null when it has gone (deleted, or on a scene that no longer holds its token). */
async function resolveMacroTarget(uuid) {
  if (!uuid) return null;
  try {
    return (await fromUuid(uuid)) ?? null;
  } catch {
    return null;
  }
}

function bindDrag(element, makePayload, { stop = false } = {}) {
  if (!element || element.dataset?.sc2Drag) return;
  element.dataset.sc2Drag = "1";
  element.draggable = true;
  element.addEventListener("dragstart", event => {
    if (stop) event.stopPropagation?.();
    const payload = makePayload();
    if (!payload) return;
    event.dataTransfer?.setData("text/plain", JSON.stringify(payload));
  });
}

const itemForElement = (actor, element) => {
  const id = element?.dataset?.itemId ?? element?.closest?.("[data-item-id]")?.dataset?.itemId;
  return id ? (actor?.items?.get?.(id) ?? null) : null;
};

/** Make weapons, skills, saves, attributes, Knowledge, damage and combat actions on a sheet draggable to the hotbar. */
export function enableHotbarDrag(root, actor) {
  if (!root?.querySelectorAll || !actor) return;
  for (const row of root.querySelectorAll(".sc2-weapon[data-item-id]")) {
    bindDrag(row, () => actor.items?.get?.(row.dataset.itemId)?.toDragData?.() ?? null);
  }
  for (const button of root.querySelectorAll('[data-action="rollAttack"][data-item-id]')) {
    bindDrag(button, () => actor.items?.get?.(button.dataset.itemId)?.toDragData?.() ?? null, { stop: true });
  }
  for (const button of root.querySelectorAll('[data-action="rollDamage"]')) {
    bindDrag(
      button,
      () => {
        const item = itemForElement(actor, button);
        if (!item || item.type !== "weapon") return null;
        return { type: DAMAGE_DRAG, itemUuid: item.uuid, actorUuid: actor.uuid, name: item.name };
      },
      { stop: true }
    );
  }
  for (const link of root.querySelectorAll(
    '[data-action="rollSkill"][data-skill], [data-action="rollNpcSkill"][data-skill]'
  )) {
    bindDrag(link, () => ({
      type: SKILL_DRAG,
      actorUuid: actor.uuid,
      skill: link.dataset.skill,
      ...(link.dataset.ability ? { ability: link.dataset.ability } : {}),
      // The skill's own name: a Play button's text also carries its bonus and error range.
      name: skillName(link.dataset.skill) || link.textContent.trim()
    }));
  }
  for (const button of root.querySelectorAll('[data-action="rollSave"][data-save]')) {
    bindDrag(button, () => ({
      type: SAVE_DRAG,
      actorUuid: actor.uuid,
      save: button.dataset.save,
      name: saveLabel(button.dataset.save) || button.textContent.trim()
    }));
  }
  for (const button of root.querySelectorAll('[data-action="rollAbility"][data-ability]')) {
    bindDrag(button, () => ({
      type: ABILITY_DRAG,
      actorUuid: actor.uuid,
      ability: button.dataset.ability,
      name: abilityLabel(button.dataset.ability) || button.textContent.trim()
    }));
  }
  for (const button of root.querySelectorAll('[data-action="rollKnowledge"]')) {
    bindDrag(button, () => ({
      type: KNOWLEDGE_DRAG,
      actorUuid: actor.uuid,
      name: loc`Knowledge`
    }));
  }
  for (const action of ["takeAim", "takeBrace"]) {
    for (const button of root.querySelectorAll(`[data-action="${action}"]`)) {
      bindDrag(
        button,
        () => {
          const item = itemForElement(actor, button);
          return {
            type: COMBAT_ACTION_DRAG,
            actorUuid: actor.uuid,
            action,
            ...(item?.type === "weapon" ? { itemUuid: item.uuid } : {}),
            name:
              item?.type === "weapon"
                ? action === "takeBrace"
                  ? loc`Brace (${item.name})`
                  : loc`Aim (${item.name})`
                : COMBAT_ACTIONS[action].label()
          };
        },
        { stop: true }
      );
    }
  }
  for (const button of root.querySelectorAll('[data-action="reloadWeapon"]')) {
    bindDrag(
      button,
      () => {
        const item = itemForElement(actor, button);
        if (!item || item.type !== "weapon") return null;
        return {
          type: COMBAT_ACTION_DRAG,
          actorUuid: actor.uuid,
          action: "reloadWeapon",
          itemUuid: item.uuid,
          name: loc`Reload (${item.name})`
        };
      },
      { stop: true }
    );
  }
  for (const [selector, action] of [
    ['[data-action="takeTotalDefense"]', "takeTotalDefense"],
    ['.tool-actions [data-action="setMovementCondition"][data-condition="standUp"]', "standUp"],
    ['.tool-actions [data-action="setMovementCondition"][data-condition="prone"]', "dropProne"],
    ['[data-action="readyAction"]', "readyAction"],
    ['[data-action="delayAction"]', "delayAction"],
    ['[data-action="endTurn"]', "endTurn"],
    ['[data-action="boostDefense"]', "boostDefense"],
    ['[data-action="rollInitiative"]', "rollInitiative"],
    ['[data-action="npcDamageSave"]', "npcDamageSave"]
  ]) {
    for (const button of root.querySelectorAll(selector)) {
      bindDrag(button, () => ({
        type: COMBAT_ACTION_DRAG,
        actorUuid: actor.uuid,
        action,
        name: COMBAT_ACTIONS[action].label()
      }));
    }
  }
}

function turnContext(actor, guardActorFn) {
  const combatant = resolveCombatant(actor);
  const stamp = combatStamp(actor, combatant);
  const combat = combatant?.parent ?? actor.participatingCombat ?? null;
  const effective = actingCombatantFor(combat);
  const ready = !!combatant && effective === combatant && triggeredReadied(combatant, combat);
  const offTurn = !!stamp && (!effective || stamp.combatantId !== effective.id || combatant?.id !== effective.id);
  const allowance = ready ? 1 : (stamp?.halfActionsLeft ?? 0);
  const validateTurn = () => {
    guardActorFn(actor, stamp);
    if (
      stamp &&
      (actingCombatantFor(combat) !== effective ||
        ready !== (effective === combatant && triggeredReadied(combatant, combat)))
    )
      throw new Refusal(loc`The fight changed. Choose again.`);
  };
  return { combatant, stamp, combat, effective, ready, offTurn, allowance, validateTurn };
}

function itemStillOwnedByActor(item, actor) {
  if (!item || !actor) return false;
  if (actor.items?.get) return actor.items.get(item.id) === item;
  return item.parent === actor;
}

function macroTarget(dataset = {}) {
  const target = {
    dataset,
    closest(selector) {
      if (selector === "[data-item-id]") return dataset.itemId ? target : null;
      return null;
    }
  };
  return target;
}

let hotbarHandlers = { hudActionsFor: null };

async function runCombatActionMacro(actor, { action, itemUuid }, event) {
  const { hudOperations, npcPlay } = await loadLazyUI();
  const { changePosture, commitHudStance, commitHudAttack, guardActor, postureChoices } = hudOperations;
  const isGM = globalThis.game?.user?.isGM === true;
  const ctx = turnContext(actor, guardActor);
  const { combatant, stamp, offTurn, allowance, validateTurn } = ctx;
  const checkStanding = () => {
    if (combatant?.isDefeated || actorUnableToAct(actor)) {
      refuse(loc`${actor.name} cannot act now.`);
      return false;
    }
    return true;
  };
  const checkTurn = () => {
    if (!isGM && offTurn) {
      refuse(loc`Wait for ${actor.name}’s turn.`);
      return false;
    }
    return true;
  };

  if (action === "npcDamageSave") {
    if (!isGM) return refuse(loc`Only the GC can use that action.`);
    const [{ npcIsSpecial }, { askNpcDamageSaveInput, damageSaveState }] = await Promise.all([
      import("../rules/gc/npc-state.mjs"),
      import("./gc/npc-damage-save.mjs")
    ]);
    const { npcDamageSaveWithUndo } = npcPlay;
    if (actor.type !== "npc" || npcIsSpecial(actor)) return refuse(loc`Choose a Standard NPC.`);
    const state = damageSaveState(actor);
    if (state.track.state !== "active") return refuse(loc`The damage track is inactive.`);
    const input = await askNpcDamageSaveInput(actor);
    if (!input) return null;
    return queueResources([actor], () => {
      guardActor(actor, stamp, true);
      if (npcIsSpecial(actor) || damageSaveState(actor).nextDC !== state.nextDC)
        throw new Refusal(loc`The damage track changed. Review the save.`);
      return npcDamageSaveWithUndo(actor, input);
    });
  }

  if (action === "standUp" || action === "dropProne") {
    if (!isGM && (!checkStanding() || !checkTurn())) return null;
    const targetId = action === "standUp" ? "standing" : "prone";
    const choice = postureChoices(actor, stamp).find(entry => entry.id === targetId);
    if (!choice) {
      if (isGM) return changePosture(actor, stamp, { id: targetId, label: COMBAT_ACTIONS[action].label() }, true);
      return refuse(loc`That posture change is no longer available.`);
    }
    return changePosture(actor, stamp, choice);
  }

  let item = null;
  if (itemUuid) {
    item = await resolveMacroTarget(itemUuid);
    if (!item || item.type !== "weapon" || !itemStillOwnedByActor(item, actor))
      return refuse(loc`That weapon is no longer on the sheet.`);
  }

  if (action === "reloadWeapon") {
    if (!item) return refuse(loc`That weapon is no longer on the sheet.`);
    if (!isGM) {
      if (!checkStanding() || !checkTurn()) return null;
      if (stamp && allowance < 1) return refuse(loc`No half actions left this turn.`);
    }
  } else if (action === "takeAim" || action === "takeBrace") {
    if (!stamp) return refuse(loc`Enter combat first.`);
    if (!checkStanding() || !checkTurn()) return null;
  } else if (action === "takeTotalDefense") {
    if (!stamp) return refuse(loc`Enter combat first.`);
    if (!checkStanding() || !checkTurn()) return null;
    if (!isGM && allowance < 2) return refuse(loc`Total Defense takes a full action, and less is left this turn.`);
  } else if (action === "readyAction") {
    if (!stamp) return refuse(loc`Enter combat first.`);
    if (!checkStanding() || !checkTurn()) return null;
    if (!isGM && allowance < 2) return refuse(loc`Ready takes a full action, and less is left this turn.`);
  } else if (action === "delayAction") {
    if (!stamp) return refuse(loc`Enter combat first.`);
    if (!checkStanding() || !checkTurn()) return null;
  } else if (action === "endTurn") {
    if (!stamp) return refuse(loc`Enter combat first.`);
    if (offTurn) return refuse(loc`Wait for ${actor.name}’s turn.`);
  }

  const hudActionsFor =
    typeof hotbarHandlers.hudActionsFor === "function"
      ? hotbarHandlers.hudActionsFor
      : (await loadLazyUI()).actorSheet?.hudActionsFor;
  if (typeof hudActionsFor !== "function") return refuse(loc`That combat action is not ready yet.`);
  const run = hudActionsFor(
    actor,
    combatant?.token ?? null,
    () => {},
    validateTurn,
    (cost, post) => commitHudAttack(actor, stamp, cost, post, validateTurn),
    async (state, key = "aim") => {
      const need = state.actionCost === "full" ? 2 : 1;
      if (!isGM || (stamp && allowance >= need)) {
        await commitHudStance(actor, stamp, state, validateTurn, key);
        return true;
      }
      // GC override when less time remains than the stance costs: validate the turn, set its flag as the sheet does,
      // and return false so invocation.actionPaid stays false and costsAction runs warnBeforeOverspend + markActionSpent.
      validateTurn();
      await actor.setFlag("spycraft2", key, state);
      return false;
    }
  );
  const target = item ? macroTarget({ itemId: item.id }) : macroTarget();
  if (action === "endTurn") {
    const wasArmed = endTurnArmed(ctx.combat, combatant, stamp.halfActionsLeft);
    const result = await run(action, event, target);
    if (!result && !wasArmed && endTurnArmed(ctx.combat, combatant, stamp.halfActionsLeft))
      ui.notifications.info(giveUpNotice(stamp.halfActionsLeft));
    return result;
  }
  return run(action, event, target);
}

/**
 * What a macro calls: roll a weapon's attack/damage, skill, save, attribute, Knowledge or combat action, honouring
 * Shift. A macro always acts for the character it was dragged from, re-checking ownership, source validity and turn
 * state every time it is used.
 */
export async function rollFromMacro(
  { kind = "", itemUuid, actorUuid, skill, check = "", focus = "", ability, save, action } = {},
  event = globalThis.event
) {
  const gone = () => refuse(loc`That character or item is no longer available on this scene.`);
  const notOwner = () => refuse(loc`You do not own that character.`);
  try {
    if (kind === "damage") {
      const item = await resolveMacroTarget(itemUuid),
        actor = item?.parent;
      if (!item || !actor || !itemStillOwnedByActor(item, actor)) return gone();
      if (!actor.isOwner) return notOwner();
      if (item.type !== "weapon") return refuse(loc`That item is no longer a weapon.`);
      if (actor.type === "npc") return await actor.rollDamage(item, skipDialog(event) ? { quick: true } : {});
      const { damageApplication } = await loadLazyUI();
      return await damageApplication.rollAgentWeaponDamage(actor, item, event);
    }
    if (kind === "save") {
      const actor = await resolveMacroTarget(actorUuid);
      if (!actor) return gone();
      if (!actor.isOwner) return notOwner();
      if (!save || !Object.hasOwn(globalThis.CONFIG?.SPYCRAFT?.saves ?? {}, save))
        return refuse(loc`That save is no longer available.`);
      return await actor.rollSave(save, { askContext: !skipDialog(event), askModifier: !skipDialog(event) });
    }
    if (kind === "ability") {
      const actor = await resolveMacroTarget(actorUuid);
      if (!actor) return gone();
      if (!actor.isOwner) return notOwner();
      if (!ability || !Object.hasOwn(globalThis.CONFIG?.SPYCRAFT?.abilities ?? {}, ability))
        return refuse(loc`That attribute is no longer available.`);
      return await actor.rollAbility(ability, { askContext: !skipDialog(event) });
    }
    if (kind === "knowledge") {
      const actor = await resolveMacroTarget(actorUuid);
      if (!actor) return gone();
      if (!actor.isOwner) return notOwner();
      if (actor.type !== "agent" || typeof actor.rollKnowledge !== "function")
        return refuse(loc`Knowledge checks are only available for agents.`);
      return await actor.rollKnowledge(skipDialog(event) ? { quick: true } : {});
    }
    if (kind === "combatAction") {
      if (!action || !Object.hasOwn(COMBAT_ACTIONS, action))
        return refuse(loc`That combat action is no longer available.`);
      const actor = await resolveMacroTarget(actorUuid);
      if (!actor) return gone();
      if (!actor.isOwner) return notOwner();
      return await runCombatActionMacro(actor, { action, itemUuid }, event);
    }
    if (itemUuid) {
      const item = await resolveMacroTarget(itemUuid),
        actor = item?.parent;
      if (!item || !actor || !itemStillOwnedByActor(item, actor)) return gone();
      if (!actor.isOwner) return notOwner();
      if (item.type !== "weapon") return item.sheet?.render(true);
      const lazyMod = await loadLazyUI();
      const { combatant, stamp, offTurn, allowance, validateTurn } = turnContext(
        actor,
        lazyMod.hudOperations.guardActor
      );
      if (combatant?.isDefeated || actorUnableToAct(actor)) return refuse(loc`${actor.name} cannot act now.`);
      const options = skipDialog(event)
        ? lazyMod.rememberedChoices.quickAttackOptions(actor, item)
        : { askContext: true };
      if (!stamp || offTurn) return await actor.rollAttack(item, options);
      // Existing weapon macros keep working when the declared cost exceeds what is left on the turn:
      // when enough remains, use the guarded commit; otherwise let the attack go through and mark/warn via markActionSpent.
      const commit = async (cost, post) => {
        const need = cost === "full" ? 2 : cost === "half" ? 1 : 0;
        if (!need) return post();
        if (allowance >= need) {
          return lazyMod.hudOperations.commitHudAttack(actor, stamp, cost, post, validateTurn);
        }
        validateTurn();
        const posted = await post();
        if (posted) {
          let stillSameTurn = true;
          try {
            validateTurn();
          } catch {
            stillSameTurn = false;
          }
          if (stillSameTurn) await markActionSpent(actor, cost, { label: loc`Attack` });
          else ui.notifications.warn(loc`The turn moved while the attack was posting; the new turn was not charged.`);
        }
        return posted;
      };
      return await actor.rollAttack(item, options, commit);
    }
    const actor = await resolveMacroTarget(actorUuid);
    if (!actor || !skill) return gone();
    if (!actor.isOwner) return notOwner();
    const npcHasSkill = Array.isArray(actor.system?.npcProfile?.skills)
      ? actor.system.npcProfile.skills.some(entry => entry?.key === skill)
      : false;
    if (
      globalThis.CONFIG?.SPYCRAFT?.skills &&
      !Object.hasOwn(globalThis.CONFIG.SPYCRAFT.skills, skill) &&
      !actor.system?.skillTotals?.[skill] &&
      !npcHasSkill
    )
      return refuse(loc`That skill is no longer available.`);
    if (actor.type === "npc") {
      const { npcPlay } = await loadLazyUI();
      const keyArg = check ? `${skill}/${check}` : skill;
      if (!check || skipDialog(event))
        return await npcPlay.rollNpcSkill(actor, { key: keyArg, ability: ability || "", modifier: 0 });
      return await npcPlay.rollNpcSkill(actor, null, { initialSkill: keyArg });
    }
    if (!check && !focus)
      return await actor.rollSkill(skill, ability || null, skipDialog(event) ? { quick: true } : {});
    return await actor.rollSkill(skill, ability || null, {
      source: "macro",
      ...(check ? { initialCheck: check, ...(skipDialog(event) ? { check } : {}) } : {}),
      ...(focus ? { focus } : {}),
      ...(skipDialog(event) ? { quick: true } : {})
    });
  } catch (error) {
    if (error instanceof Refusal) return refuse(error.message);
    throw error;
  }
}

async function makeMacro(name, img, args, slot) {
  const command = `game.spycraft2.rollFromMacro(${JSON.stringify(args)}, event);`;
  let macro = game.macros.find(entry => entry.command === command && entry.isOwner);
  macro ??= await Macro.create({ name, type: "script", img, command, flags: { spycraft2: { roll: args } } });
  return game.user.assignHotbarMacro(macro, slot);
}

/** The `hotbarDrop` hook: returns false when this system made the macro. */
export function onHotbarDrop(bar, data, slot) {
  if (data?.type === SKILL_DRAG) {
    if (!data.actorUuid || !data.skill) return true;
    const owner = ownerName(data.actorUuid);
    const label = data.check && data.name ? data.name : skillName(data.skill) || data.name || data.skill;
    makeMacro(
      owner ? `${owner}: ${label}` : label,
      "icons/svg/d20-black.svg",
      {
        actorUuid: data.actorUuid,
        skill: data.skill,
        ...(data.check ? { check: data.check } : {}),
        ...(data.focus ? { focus: data.focus } : {}),
        ...(data.ability ? { ability: data.ability } : {})
      },
      slot
    );
    return false;
  }
  if (data?.type === SAVE_DRAG) {
    if (!data.actorUuid || !data.save || !Object.hasOwn(globalThis.CONFIG?.SPYCRAFT?.saves ?? {}, data.save))
      return true;
    const owner = ownerName(data.actorUuid);
    const label = saveLabel(data.save) || data.name || data.save;
    makeMacro(
      owner ? `${owner}: ${label}` : label,
      "icons/svg/shield.svg",
      { kind: "save", actorUuid: data.actorUuid, save: data.save },
      slot
    );
    return false;
  }
  if (data?.type === ABILITY_DRAG) {
    if (!data.actorUuid || !data.ability || !Object.hasOwn(globalThis.CONFIG?.SPYCRAFT?.abilities ?? {}, data.ability))
      return true;
    const owner = ownerName(data.actorUuid);
    const label = abilityLabel(data.ability) || data.name || data.ability;
    makeMacro(
      owner ? `${owner}: ${label}` : label,
      "icons/svg/d20-black.svg",
      { kind: "ability", actorUuid: data.actorUuid, ability: data.ability },
      slot
    );
    return false;
  }
  if (data?.type === KNOWLEDGE_DRAG) {
    if (!data.actorUuid) return true;
    const owner = ownerName(data.actorUuid);
    const label = data.name || loc`Knowledge`;
    makeMacro(
      owner ? `${owner}: ${label}` : label,
      "icons/svg/book.svg",
      { kind: "knowledge", actorUuid: data.actorUuid },
      slot
    );
    return false;
  }
  if (data?.type === DAMAGE_DRAG) {
    if (!data.itemUuid) return true;
    const item = safeFromUuidSync(data.itemUuid);
    if (!item?.parent || item.parent.documentName !== "Actor" || item.type !== "weapon") return true;
    makeMacro(
      `${item.parent.name}: ${item.name} (${loc`Damage`})`,
      item.img || "icons/svg/sword.svg",
      { kind: "damage", itemUuid: item.uuid },
      slot
    );
    return false;
  }
  if (data?.type === COMBAT_ACTION_DRAG) {
    if (!data.actorUuid || !Object.hasOwn(COMBAT_ACTIONS, data.action)) return true;
    const spec = COMBAT_ACTIONS[data.action];
    const owner = ownerName(data.actorUuid);
    const label = data.name || spec.label();
    makeMacro(
      owner ? `${owner}: ${label}` : label,
      spec.img,
      {
        kind: "combatAction",
        actorUuid: data.actorUuid,
        action: data.action,
        ...(data.itemUuid ? { itemUuid: data.itemUuid } : {})
      },
      slot
    );
    return false;
  }
  // A GC Console tool: the macro presses that tool.
  if (data?.type === "spycraft2.gcTool" && typeof data.action === "string" && /^[A-Za-z]+$/.test(data.action)) {
    const command = `game.spycraft2.gc.run(${JSON.stringify(data.action)});`;
    (async () => {
      let macro = game.macros.find(entry => entry.command === command && entry.isOwner);
      macro ??= await Macro.create({
        name: data.name || data.action,
        type: "script",
        img: "icons/svg/item-bag.svg",
        command,
        flags: { spycraft2: { gcTool: data.action } }
      });
      return game.user.assignHotbarMacro(macro, slot);
    })();
    return false;
  }
  if (data?.type !== "Item" || !data.uuid) return true;
  const item = safeFromUuidSync(data.uuid);
  if (!item?.parent || item.parent.documentName !== "Actor" || item.type !== "weapon") return true;
  makeMacro(`${item.parent.name}: ${item.name}`, item.img, { itemUuid: item.uuid }, slot);
  return false;
}

export function installHotbar(handlers = {}) {
  hotbarHandlers = { ...hotbarHandlers, ...handlers };
  Hooks.on("hotbarDrop", onHotbarDrop);
}
