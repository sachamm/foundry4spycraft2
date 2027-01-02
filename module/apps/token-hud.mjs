import { braceWeapon } from "../rolls/tracked-brace.mjs";
import { braceControl } from "./brace.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
import { sortedWeapons } from "../rules/item-order.mjs";
import { weaponErrorState } from "../rules/weapon-use.mjs";
import { cqbRangedWeapon } from "../rules/cqb.mjs";
import { aimActionCost, SUPPRESSIVE_FIRE, steelRainWeapon } from "../rules/combat-actions.mjs";
import { standUpPlan } from "../rules/combat-movement.mjs";
import { actorUnableToAct } from "../rules/condition-context.mjs";
import { npcIsSpecial } from "../rules/gc/npc-state.mjs";
import { queueResources } from "../services/transactions.mjs";
import { gcDiceStatus } from "../services/gc-dice.mjs";

import {
  button,
  drawer,
  node,
  place,
  mountPalette,
  mountOrderPalettes,
  refreshPalettes,
  registerFavorites,
  syncCompactDrawers
} from "./condition-palette.mjs";
import {
  canUse,
  changePosture,
  conditionName,
  guardActor,
  postureChoices,
  postures,
  commitHudAttack,
  commitHudStance
} from "./hud-operations.mjs";
import { combatStamp, resolveCombatant, endTurnArmed, giveUpLabel } from "./turn-guard.mjs";
import { actingCombatantFor, triggeredReadied } from "../rules/action-budget.mjs";
import { pressActorCard } from "./keybindings.mjs";
import { weaponAmmunition, weaponHasUnlimitedAmmunition } from "./ammunition-use.mjs";
import { finalWeaponReady } from "./final-attack.mjs";
import { gcAvailable } from "./gc-relay.mjs";
import { withUndo } from "./undo.mjs";
import { askNpcDamageSaveInput, damageSaveState } from "./gc/npc-damage-save.mjs";
import { npcDamageSaveWithUndo, rollNpcSkill } from "./gc/npc-play.mjs";
import { loadGM } from "./gc/gm-loader.mjs";
import { bindWeaponHover } from "./canvas-telemetry.mjs";
import { actorSkillChecks, openSkillCheckMenu } from "./skill-menu.mjs";
import { usualCheckForSkill, skillTotalForAbility } from "../rules/skill-defaults.mjs";

const primary = "button.sc2-primary-action[data-roll-control]";
const signed = n => (n >= 0 ? "+" + n : String(n));
const costLabel = cost => game.i18n.localize("SPYCRAFT.ActionTime." + cost);

/** Move keyboard focus back to the canvas element in the owning document. */
export function focusCanvas(doc = globalThis.document) {
  const board =
    doc?.getElementById?.("board") ?? globalThis.canvas?.app?.canvas ?? globalThis.canvas?.app?.view ?? null;
  if (!board || typeof board.focus !== "function") return false;
  if (!board.hasAttribute?.("tabindex")) board.tabIndex = -1;
  board.focus({ preventScroll: true });
  return true;
}

/** Visible, focusable buttons belonging directly to the HUD toolbar (excluding any open submenu drawer). */
function toolbarButtons(box) {
  return [...(box?.querySelectorAll?.("button") ?? [])].filter(
    b => !b.disabled && !b.hidden && !b.closest(".sc2-drawer") && !b.closest("[hidden]")
  );
}

/** Keep the HUD toolbar as one Tab stop with a single roving tabindex="0". */
export function syncHudToolbar(box, preferred = null) {
  const buttons = toolbarButtons(box);
  if (!buttons.length) return null;
  const active =
    (preferred && buttons.includes(preferred) ? preferred : null) ??
    (buttons.includes(box.ownerDocument?.activeElement) ? box.ownerDocument.activeElement : null) ??
    buttons.find(b => b.getAttribute("tabindex") === "0") ??
    buttons[0];
  for (const b of buttons) b.setAttribute("tabindex", b === active ? "0" : "-1");
  return active;
}

/** Focus the active button of the open Token HUD toolbar in the given document. */
export function focusTokenHudToolbar(doc = globalThis.document) {
  const box = doc?.querySelector?.(".sc2-token-actions") ?? null;
  if (!box) return false;
  const target = syncHudToolbar(box);
  if (!target) return false;
  target.focus({ preventScroll: true });
  return true;
}

// Foundry may have discarded the entire native subtree by renderTokenHUD.
function rememberHud(old) {
  const focused = old.ownerDocument.activeElement;
  if (!old.contains(focused)) return null;
  const inDrawer = !!focused.closest(".sc2-drawer");
  const key = b =>
    b.dataset.conditionId
      ? [b.dataset.conditionId, b.dataset.conditionAction].join("/")
      : b.getAttribute("aria-label") || b.textContent;
  const focus = key(focused);
  const menu =
    old.querySelector(".sc2-drawer:popover-open") &&
    old.querySelector('[data-hud-menu][aria-expanded="true"]')?.dataset.hudMenu;
  const search = old.querySelector('input[type="search"]')?.value;
  const values = [...old.querySelectorAll(".sc2-favorites select")].map(s => s.value);
  return box => {
    if (menu) box.querySelector('[data-hud-menu="' + menu + '"]:not([aria-disabled])')?.click();
    const input = box.querySelector('input[type="search"]');
    if (input && search) {
      input.value = search;
      input.dispatchEvent(new box.ownerDocument.defaultView.Event("input"));
    }
    if (values.length) {
      box.querySelector("[data-edit-favorites]")?.click();
      box.querySelectorAll(".sc2-favorites select").forEach((s, i) => (s.value = values[i]));
    }
    if (focus) {
      const container = inDrawer ? box.querySelector(".sc2-drawer") : box;
      [...(container?.querySelectorAll("button,input,select") ?? [])]
        .find(b => key(b) === focus)
        ?.focus({ preventScroll: true });
    }
  };
}
function renderHud(app, root, handlers, current, redraw, palette) {
  root.querySelector(".sc2-token-actions")?.remove();
  const token = app.document,
    actor = token?.actor;
  const valid = () =>
    current() && app.document === token && token.actor === actor && root.isConnected && !token.object?.destroyed;
  if (!canUse(actor) || game.settings.get("core", "noCanvas") || !valid()) return;
  const stamp = combatStamp(actor),
    combat = actor.participatingCombat;
  const acting = resolveCombatant(actor, { token });
  const effective = actingCombatantFor(combat),
    ready = effective === acting && triggeredReadied(acting, combat);
  const allowance = ready ? 1 : stamp?.halfActionsLeft;
  const off = stamp && (stamp.combatantId !== effective?.id || acting?.id !== effective?.id);
  const checkTurn = () => {
    if (
      actingCombatantFor(combat) !== effective ||
      ready !== (effective === acting && triggeredReadied(acting, combat))
    )
      throw new Refusal(loc`The fight changed. Choose again.`);
  };
  const unavailable = actorUnableToAct(actor)
    ? loc`This character cannot act now.`
    : off
      ? loc`Wait for this token’s turn.`
      : "";
  const short = cost =>
    unavailable ||
    (stamp && allowance < (cost === "full" ? 2 : cost === "half" ? 1 : 0) ? loc`Too few half actions remain.` : "");
  // Resource lock items can redraw the HUD between activation and payment. Recheck the binding and turn.
  const check = (gc = false) => {
    if (!palette.valid()) throw new Refusal(loc`Reopen the HUD for this token.`);
    guardActor(actor, stamp, gc);
    checkTurn();
  };
  const refresh = () => {
    if (valid()) redraw();
  };
  const validateTurn = () => {
    if (token.actor !== actor || token.object?.destroyed) throw new Refusal(loc`Reopen the HUD for this token.`);
    guardActor(actor, stamp);
    checkTurn();
  };
  const run = handlers.hudActionsFor(
    actor,
    token,
    refresh,
    validateTurn,
    (cost, post) => commitHudAttack(actor, stamp, cost, post, validateTurn),
    (state, key) => commitHudStance(actor, stamp, state, validateTurn, key)
  );
  const box = node(root, "div", "", "spycraft2 sc2-hud-tools sc2-token-actions");
  box.setAttribute("role", "toolbar");
  box.setAttribute("aria-label", loc`Token actions`);
  box.popover = "manual";
  box.addEventListener("click", e => e.stopPropagation());
  box.addEventListener("sc2toolbar", () => syncHudToolbar(box));
  box.addEventListener("focusin", e => {
    if (e.target?.tagName === "BUTTON" && !e.target.closest(".sc2-drawer")) syncHudToolbar(box, e.target);
  });
  box.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      const openDrawer = box.querySelector(".sc2-drawer:popover-open");
      if (openDrawer) {
        const anchor = box.querySelector('[data-hud-menu][aria-expanded="true"]');
        openDrawer.hidePopover?.();
        anchor?.focus?.({ preventScroll: true });
        return;
      }
      app.close?.();
      focusCanvas(box.ownerDocument);
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || e.target?.closest?.(".sc2-drawer")) return;
    const buttons = toolbarButtons(box);
    if (!buttons.length) return;
    const current = buttons.indexOf(e.target);
    if (current < 0) return;
    const nextIndex = {
      ArrowRight: (current + 1) % buttons.length,
      ArrowDown: (current + 1) % buttons.length,
      ArrowLeft: (current - 1 + buttons.length) % buttons.length,
      ArrowUp: (current - 1 + buttons.length) % buttons.length,
      Home: 0,
      End: buttons.length - 1
    }[e.key];
    if (nextIndex === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    const target = buttons[nextIndex];
    syncHudToolbar(box, target);
    target.focus({ preventScroll: true });
  });
  function control(parent, label, work, reason = "", cost = "", gc = false) {
    const b = button(
      parent,
      label,
      async (e, b) => {
        if (!valid()) throw new Refusal(loc`Reopen the HUD for this token.`);
        check(gc);
        if (cost && short(cost)) throw new Refusal(short(cost));
        await work(e, b);
      },
      reason || (cost && short(cost))
    );
    if (cost) b.dataset.sc2Cost = costLabel(cost);
    return b;
  }
  const weapons = sortedWeapons(actor.items).filter(w => w.system.carried !== false);
  const best =
    weapons.find(w => w.system.equipped && actor.weaponAttack(w)?.trained !== false) ??
    weapons.find(w => w.system.equipped) ??
    weapons[0];
  const ammo = best && weaponAmmunition(best);
  const posture = standUpPlan(actor).fromPostures.map(conditionName).join(", ") || loc`Standing`;
  node(
    box,
    "div",
    [
      best?.name,
      ammo && loc`Ammo ${ammo.loaded}/${ammo.capacity}`,
      stamp && loc`Half actions left ${allowance}`,
      posture
    ]
      .filter(Boolean)
      .join(" · "),
    "sc2-hud-line"
  );
  function weaponButton(parent, w, main = false) {
    const attack = w && actor.weaponAttack(w);
    const cost = "half";
    const reason = !w
      ? loc`No weapon carried.`
      : weaponErrorState(w.system)?.reason ||
        (attack?.trained === false && attack.trainedOnly?.trainedOnly ? loc`Training required.` : "");
    const label = main ? loc`Attack` : w.name;
    const b = control(
      parent,
      attack ? label + " " + signed(attack.total) : label,
      (e, b) => {
        if (actor.items.get(w.id) !== w) throw new Refusal(loc`The weapon changed. Choose again.`);
        return run("rollAttack", e, b);
      },
      reason,
      cost
    );
    if (w) b.dataset.itemId = w.id;
  }
  weaponButton(box, best, true);
  const suppressiveWeapons = weapons.filter(
    w => w.system.equipped === true && (actor.weaponAttack(w)?.firearm || steelRainWeapon(actor.system, w.system))
  );
  const suppressiveReason = w =>
    unavailable ||
    (!stamp ? loc`Enter combat first.` : "") ||
    short("full") ||
    (!gcAvailable() ? loc`A GC must be connected to place Suppressive Fire.` : "") ||
    weaponErrorState(w.system)?.reason ||
    (!finalWeaponReady(w) ? loc`Weapon must be ready (not in reserve).` : "") ||
    (!weaponHasUnlimitedAmmunition(w) && !((weaponAmmunition(w)?.loaded ?? 0) >= SUPPRESSIVE_FIRE.shots)
      ? loc`Needs at least ${SUPPRESSIVE_FIRE.shots} shots loaded.`
      : "");
  function suppressiveButton(parent, w) {
    const label = suppressiveWeapons.length > 1 ? loc`Suppressive Fire — ${w.name}` : loc`Suppressive Fire`;
    const b = control(
      parent,
      label,
      async (e, b) => {
        if (actor.items.get(w.id) !== w) throw new Refusal(loc`The weapon changed. Choose again.`);
        const reason = suppressiveReason(w);
        if (reason) throw new Refusal(reason);
        parent.hidePopover?.();
        await app.close?.();
        return run("suppressiveFire", e, b);
      },
      suppressiveReason(w),
      "full"
    );
    b.dataset.hudAction = "suppressiveFire";
    b.dataset.itemId = w.id;
  }
  const more = control(
    box,
    "▾",
    (_, b) =>
      drawer(b, p => {
        weapons.forEach(w => weaponButton(p, w));
        suppressiveWeapons.forEach(w => suppressiveButton(p, w));
      }),
    weapons.length ? "" : loc`No weapon carried.`
  );
  more.setAttribute("aria-label", loc`Choose a weapon`);
  more.dataset.hudMenu = "weapons";
  const ranged =
    weapons.find(w => w.system.equipped && cqbRangedWeapon(w.system) && w === best) ??
    weapons.find(w => w.system.equipped && cqbRangedWeapon(w.system));
  const aimCost = ranged ? aimActionCost(actor.weaponAttack(ranged)) : "";
  const aim = control(
    box,
    loc`Aim`,
    (e, b) => {
      if (
        actor.items.get(ranged.id) !== ranged ||
        !ranged.system.equipped ||
        aimActionCost(actor.weaponAttack(ranged)) !== aimCost
      )
        throw new Refusal(loc`The Aim cost or weapon changed.`);
      return run("takeAim", e, b);
    },
    ranged
      ? weaponErrorState(ranged.system)?.reason || handlers.aimUnavailable(actor, combat, aimCost)
      : loc`Equip a ranged weapon first.`,
    aimCost
  );
  if (ranged) aim.dataset.itemId = ranged.id;
  const bracingWeapon = braceWeapon(actor, ranged)
    ? ranged
    : weapons.find(w => w.system.equipped && braceWeapon(actor, w));
  const view = braceControl(actor, bracingWeapon);
  const brace = control(
    box,
    loc`Brace`,
    (e, b) => {
      if (!bracingWeapon || actor.items.get(bracingWeapon.id) !== bracingWeapon)
        throw new Refusal(loc`The weapon changed. Choose again.`);
      return run("takeBrace", e, b);
    },
    view ? view.unavailable : loc`Equip a firearm or heavy weapon first.`,
    "half"
  );
  brace.dataset.hudAction = "takeBrace";
  brace.setAttribute("aria-pressed", String(view?.taken ?? false));
  if (view) brace.dataset.itemId = view.id;
  const move = control(
    box,
    loc`Move ▾`,
    (_, b) =>
      drawer(b, p => {
        for (const [id, mode] of Object.entries(CONFIG.Token.movement.actions)) {
          if (!id.startsWith("spycraft") || id === "spycraftFree") continue;
          const choice = control(p, game.i18n.localize(mode.label), () => {
            p.hidePopover();
            b.focus({ preventScroll: true });
            return queueResources([actor], async () => {
              check();
              await token.update({ movementAction: id });
            });
          });
          choice.setAttribute("aria-pressed", String(token.movementAction === id));
        }
      }),
    unavailable
  );
  move.dataset.hudMenu = "move";
  const skillButton = (parent, key, skill) => {
    const checks = actorSkillChecks(actor, key);
    const usual = usualCheckForSkill(actor.system, key, checks);
    const attr = usual?.attributes?.[0] ?? skill.ability;
    const row = skillTotalForAbility(actor.system, key, attr);
    const label = Number.isFinite(row?.total) ? `${skill.name} ${signed(row.total)}` : skill.name;
    const item = control(parent, label, (e, b) => run("rollSkill", e, b), unavailable);
    item.dataset.skill = key;
    item.dataset.source = "hud";
    item.addEventListener("contextmenu", event => {
      event.preventDefault();
      event.stopPropagation();
      openSkillCheckMenu({
        actor,
        skillKey: key,
        anchor: item,
        onSelect: async ({ check: pickedCheck, quick }) => {
          try {
            if (!valid()) throw new Refusal(loc`Reopen the HUD for this token.`);
            check();
            if (unavailable) throw new Refusal(unavailable);
            item.dataset.check = pickedCheck.id;
            item.dataset.quick = String(Boolean(quick));
            item.dataset.source = "hud";
            try {
              return await run("rollSkill", { shiftKey: Boolean(quick) }, item);
            } finally {
              delete item.dataset.check;
              delete item.dataset.quick;
            }
          } catch (err) {
            if (err instanceof Refusal) {
              ui.notifications.warn(err.message);
              return null;
            }
            throw err;
          }
        }
      });
    });
  };
  for (const key of actor.getFlag?.("spycraft2", "playSkills") ?? []) {
    const skill = actor.system.skillTotals?.[key];
    if (skill) skillButton(box, key, skill);
  }
  const skills = control(
    box,
    loc`Skill…`,
    (_, b) => {
      if (actor.type === "npc")
        return rollNpcSkill(actor).then(async result => {
          if (result && ready && triggeredReadied(acting, combat)) {
            validateTurn();
            await acting.update({ "flags.spycraft2.readiedTriggered.used": true });
          }
          return result;
        });
      return drawer(b, p => {
        for (const [key, skill] of Object.entries(actor.system.skillTotals ?? {})) {
          skillButton(p, key, skill);
        }
      });
    },
    unavailable
  );
  if (actor.type !== "npc") skills.dataset.hudMenu = "skills";
  control(
    box,
    loc`Total Defense`,
    (e, b) =>
      actor.type === "npc"
        ? queueResources([actor], async () => {
            check();
            await token.update({ movementAction: "spycraftTotalDefense" });
            ui.notifications.info(loc`Drag the token to commit Total Defense movement.`);
          })
        : withUndo([actor], loc`Total Defense`, () => run("takeTotalDefense", e, b)),
    !stamp ? loc`Enter combat first.` : "",
    "full"
  );
  const speaker = acting ?? { actor, tokenId: token.id };
  const next = control(box, loc`Next step`, e => pressActorCard(speaker, primary, { event: e }));
  const refreshNext = () => {
    const ready = pressActorCard(speaker, primary, { dry: true, quiet: true });
    if (ready) {
      next.removeAttribute("aria-disabled");
      next.removeAttribute("aria-description");
      delete next.dataset.tooltip;
    } else {
      next.setAttribute("aria-disabled", "true");
      next.setAttribute("aria-description", (next.dataset.tooltip = loc`No pending card for this token.`));
    }
  };
  refreshNext();
  box.addEventListener("sc2card", refreshNext);
  if (stamp)
    control(
      box,
      ready
        ? loc`Finish readied action`
        : endTurnArmed(combat, acting)
          ? giveUpLabel(stamp.halfActionsLeft)
          : loc`End turn`,
      (e, b) => run("endTurn", e, b),
      off ? loc`Wait for this token’s turn.` : ""
    );
  for (const choice of off ? [] : postureChoices(actor, stamp))
    control(box, choice.label, () => changePosture(actor, stamp, choice), "", choice.cost);
  if (game.user.isGM) {
    const override = control(
      box,
      loc`Set posture (no action)`,
      (_, b) =>
        drawer(b, p => {
          for (const id of ["standing", ...postures]) {
            const label = id === "standing" ? loc`Standing` : conditionName(id);
            control(p, label, () => changePosture(actor, stamp, { id, label }, true), "", "", true);
          }
        }),
      "",
      "",
      true
    );
    override.dataset.hudMenu = "override";
    if (actor.type === "npc") {
      if (npcIsSpecial(actor)) {
        const dice = gcDiceStatus();
        control(
          box,
          loc`Spend GC Die`,
          () =>
            loadGM().then(mod =>
              mod.spendGCDice({ preferActor: actor }, () => {
                check(true);
                if (!npcIsSpecial(actor)) throw new Refusal(loc`Choose a Special NPC.`);
              })
            ),
          dice.current && dice.value > 0 ? "" : loc`No GC dice available.`,
          "",
          true
        );
      } else {
        const state = damageSaveState(actor);
        control(
          box,
          loc`Damage Save (DC ${state.nextDC})`,
          async () => {
            if (npcIsSpecial(actor)) throw new Refusal(loc`Choose a Standard NPC.`);
            const input = await askNpcDamageSaveInput(actor);
            if (input)
              return queueResources([actor], () => {
                check(true);
                if (npcIsSpecial(actor) || damageSaveState(actor).nextDC !== state.nextDC)
                  throw new Refusal(loc`The damage track changed. Review the save.`);
                return npcDamageSaveWithUndo(actor, input);
              });
          },
          state.track.state === "active" ? "" : loc`The damage track is inactive.`,
          "",
          true
        );
      }
    }
  }
  mountPalette(box, actor, palette.valid, palette);
  syncHudToolbar(box);
  bindWeaponHover(box, actor, { token: token.object ?? token });
  box.showPopover();
  return box;
}

let renderCurrentTokenHud = null;
export function renderTokenHudNow(app, root) {
  return renderCurrentTokenHud?.(app, root);
}

export function installTokenHud(handlers) {
  registerFavorites();
  return installTokenHudRuntime(handlers);
}

export function installTokenHudRuntime(handlers) {
  let active = null;
  function close() {
    active?.listeners.abort();
    active?.box?.remove();
    active = null;
  }
  function render(app, root) {
    const doc = root.ownerDocument;
    const token = app.document,
      actor = token?.actor;
    const same = active?.app === app && active.token === token && active.actor === actor;
    const restore =
      same && (doc.activeElement === doc.body || active.box.contains(doc.activeElement)) ? active.restore : null;
    // A native redraw may occur between two writes to the same explicit selection.
    const palette = same
      ? active.palette
      : {
          valid: () =>
            active?.palette === palette && app.document === token && token.actor === actor && !token.object?.destroyed
        };
    close();
    const session = {
      app,
      root,
      token,
      actor,
      palette,
      listeners: new doc.defaultView.AbortController()
    };
    active = session;
    const box = renderHud(
      app,
      root,
      handlers,
      () => active === session,
      () => render(app, root),
      palette
    );
    if (!box) return close();
    session.box = box;
    const remember = () => {
      if (box.contains(doc.activeElement)) session.restore = rememberHud(box);
    };
    for (const event of ["focusin", "input", "change"]) box.addEventListener(event, remember);
    // A detached control also emits blur. Only discard focus for an intentional departure.
    box.addEventListener("focusout", () =>
      doc.defaultView.setTimeout(() => {
        if (box.isConnected && !box.contains(doc.activeElement)) session.restore = null;
      })
    );
    for (const event of ["focusin", "pointerdown"])
      doc.addEventListener(
        event,
        e => {
          if (!box.contains(e.target)) session.restore = null;
        },
        { capture: true, signal: session.listeners.signal }
      );
    restore?.(box);
    remember();
    place(box, root);
  }
  renderCurrentTokenHud = render;
  Hooks.on("renderTokenHUD", render);
  Hooks.on("closeTokenHUD", app => {
    if (active?.app === app) close();
  });
  Hooks.on("renderCombatTracker", (app, root) => mountOrderPalettes(root, app.viewed ?? game.combat));
  Hooks.on("controlToken", () => {
    if (active) {
      active.restore = null;
      active.palette.selection = null;
    }
    refreshPalettes();
  });
  for (const event of ["renderChatMessageHTML", "deleteChatMessage"]) {
    Hooks.on(event, () => {
      const box = active?.root.querySelector(".sc2-token-actions");
      const win = box?.ownerDocument.defaultView;
      win?.requestAnimationFrame(() => {
        if (box.isConnected) box.dispatchEvent(new win.Event("sc2card"));
      });
    });
  }
  Hooks.on("canvasPan", () => {
    const session = active;
    if (!session?.box?.isConnected || session.pendingPan) return;
    session.pendingPan = true;
    session.root.ownerDocument.defaultView.requestAnimationFrame(() => {
      session.pendingPan = false;
      if (active !== session || session.app.document !== session.token || !session.box.isConnected) return;
      place(session.box, session.root);
      const panel = session.box.querySelector(".sc2-drawer:popover-open");
      const anchor = session.box.querySelector('[data-hud-menu][aria-expanded="true"]');
      if (panel && anchor) place(panel, anchor);
    });
  });
  const refresh = doc => {
    syncCompactDrawers(globalThis.game?.combat, doc);
    if (!active?.root.isConnected) return;
    const actor = active.app.document?.actor;
    if (["Item", "ActiveEffect"].includes(doc?.documentName) && doc.parent !== actor) return;
    if (doc?.documentName === "Actor" && doc !== actor) return;
    render(active.app, active.root);
  };
  for (const event of [
    "targetToken",
    "updateCombat",
    "updateCombatant",
    "createCombatant",
    "deleteCombatant",
    "deleteCombat",
    "updateActor",
    "createItem",
    "deleteItem",
    "updateItem",
    "createActiveEffect",
    "deleteActiveEffect",
    "updateActiveEffect"
  ])
    Hooks.on(event, refresh);
}
