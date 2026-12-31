import { beginMapPick, guardPick } from "./map-picker.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
import { COVER_GRADES } from "../rules/cover.mjs";
import { numberedName } from "../rules/token-numbers.mjs";
import { actorToken, coverCheck } from "./map.mjs";
import { tokenSeen } from "./sight.mjs";
import { strafeHits } from "../rules/combat-actions.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { optionsMarkup } from "./dialog-kit.mjs";

export function validChain(origin, cells) {
  return (
    cells.length > 0 &&
    cells.every(({ i, j }, k) => {
      if (!Number.isInteger(i) || !Number.isInteger(j)) return false;
      const dx = j - origin.j,
        dy = i - origin.i;
      if (!dx && !dy) return false;
      const prev = cells[k - 1];
      if (prev && Math.max(Math.abs(prev.i - i), Math.abs(prev.j - j)) !== 1) return false;
      return !cells.slice(0, k).some(p => {
        const x = p.j - origin.j,
          y = p.i - origin.i;
        return x * dy === y * dx && x * dx + y * dy > 0;
      });
    })
  );
}

export function overlaps(token, rect, size) {
  return (
    token.x < rect.x + size &&
    token.y < rect.y + size &&
    token.x + token.width * size > rect.x &&
    token.y + token.height * size > rect.y
  );
}

export function squareFacts(token, offset, maximum) {
  if (!Number.isFinite(maximum) || maximum <= 0)
    throw new Refusal(loc`Set this weapon’s range increment and category before placing fire on the map.`);
  const { grid, dimensions } = canvas;
  const corner = grid.getTopLeftPoint(offset),
    center = grid.getCenterPoint(offset);
  const distance = grid.measurePath([token.center, center]).distance;
  if (
    !Number.isFinite(distance) ||
    !(distance <= maximum) ||
    !dimensions.sceneRect.contains(center.x, center.y) ||
    globalThis.CONFIG?.Canvas?.polygonBackends?.sight?.testCollision(token.center, center, {
      type: "sight",
      mode: "any"
    }) !== false
  )
    throw new Refusal(loc`Choose a square in range with a clear line of fire.`);
  return { corner, center, distance };
}

// Capture the gesture before Foundry can start moving a token. Keyboard users can
// place each square with Space and commit with Enter.
let cancelPicker;
export async function pickSquares(token, count) {
  cancelPicker?.();
  if (!token || !Number.isSafeInteger(count) || count < 1 || canvas.grid.type !== 1 || canvas.grid.distance !== 5)
    throw new Refusal(loc`Choose a shooter on a map with 5 ft. squares and enter the square count.`);
  const { grid, stage } = canvas,
    view = canvas.app.canvas ?? canvas.app.view;
  const origin = grid.getOffset(token.center);
  const ink = stage.addChild(new globalThis.PIXI.Graphics());
  const cells = [];
  let cursor = { ...origin },
    dragging = false;
  ui.notifications.info(
    loc`Drag across ${count} ${countNoun(count, loc`square`, loc`squares`)}, or use arrow keys and Space. Enter confirms. Escape cancels.`
  );
  return new Promise((resolve, reject) => {
    const abort = new AbortController();
    let hook;
    const endPick = beginMapPick();
    const finish = (result, error) => {
      if (abort.signal.aborted) return;
      endPick();
      cancelPicker = null;
      abort.abort();
      try {
        Hooks.off("canvasTearDown", hook);
        ink.destroy();
        if (error) reject(error);
        else resolve(result);
      } catch (cleanupError) {
        reject(cleanupError);
      }
    };
    cancelPicker = () => finish(null);
    const fail = error => finish(null, error);
    function paint() {
      ink.clear();
      for (const c of [...cells, cursor]) {
        const p = grid.getTopLeftPoint(c);
        ink
          .lineStyle(3, 0xffffff)
          .beginFill(0x007788, c === cursor ? 0.15 : 0.45)
          .drawRect(p.x, p.y, grid.size, grid.size)
          .endFill();
      }
    }
    function append() {
      const last = cells.at(-1);
      if (last?.i === cursor.i && last.j === cursor.j) return;
      cells.push({ ...cursor });
    }
    function accept() {
      if (cells.length === count && validChain(origin, cells)) return finish(cells);
      cells.length = 0;
      paint();
      ui.notifications.warn(loc`Choose ${count} adjacent squares without gaps, repeats or squares behind each other.`);
    }
    function pointer(e) {
      if (e.type === "pointermove" && !dragging) return;
      if (e.type === "pointermove" && dragging && e.buttons === 0) return finish(null);
      if (e.type === "pointerdown" && e.button !== 0) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === "pointerdown") {
        dragging = true;
        view.setPointerCapture(e.pointerId);
        cells.length = 0;
      }
      if (!dragging) return;
      const r = view.getBoundingClientRect();
      cursor = grid.getOffset(
        stage.toLocal({
          x: ((e.clientX - r.left) * canvas.app.screen.width) / r.width,
          y: ((e.clientY - r.top) * canvas.app.screen.height) / r.height
        })
      );
      append();
      paint();
      if (e.type === "pointerup") {
        dragging = false;
        accept();
      }
    }
    function key(e) {
      if (!["Escape", "Enter", " ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Backspace"].includes(e.key))
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") return finish(null);
      if (e.key === "Enter") return accept();
      if (e.key === " ") append();
      if (e.key === "Backspace") cells.pop();
      cursor.i += Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp");
      cursor.j += Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft");
      paint();
    }
    try {
      hook = Hooks.on("canvasTearDown", cancelPicker);
      const opts = { capture: true, signal: abort.signal };
      for (const name of ["pointerdown", "pointermove", "pointerup"])
        view.addEventListener(name, guardPick(pointer, fail), opts);
      view.addEventListener(
        "lostpointercapture",
        () => {
          if (dragging) finish(null);
        },
        opts
      );
      view.addEventListener("pointercancel", () => finish(null), opts);
      window.addEventListener("keydown", guardPick(key, fail), opts);
      window.addEventListener(
        "blur",
        event => {
          if (event.target === window) finish(null);
        },
        { signal: abort.signal }
      );
      paint();
    } catch (error) {
      fail(error);
    }
  });
}

export async function prepareStrafe(actor, item, options) {
  const token = actorToken(actor);
  if (!token) return options;
  const preview = actor.weaponAttack(item, options);
  if (preview.fireAction?.blocked) throw new Refusal(preview.fireAction.reason);
  if (!Number.isFinite(preview.maximumRange) || preview.maximumRange <= 0)
    throw new Refusal(loc`Set this weapon’s range increment and category before placing fire on the map.`);
  const cells = await pickSquares(token, preview.fireAction?.squares);
  if (!cells) return null;
  const inspect = () =>
    cells.map(offset => {
      const { corner, distance } = squareFacts(token, offset, preview.maximumRange);
      const targets = canvas.tokens.placeables
        .filter(
          t =>
            t.actor &&
            t !== token &&
            !t.document.hidden &&
            t.document.disposition !== -2 &&
            t.document.level === token.document.level &&
            t.document.elevation === token.document.elevation &&
            tokenSeen(t) &&
            overlaps(t.document, corner, canvas.grid.size)
        )
        .map(t => t.document.uuid);
      return { offset, distance, targets };
    });
  const chain = inspect();
  return {
    ...options,
    aimed: false,
    targetActorUuid: "",
    characterTarget: null,
    distanceFeet: Math.max(...chain.map(c => c.distance)),
    strafeChain: chain,
    validateAttackContext: async () => {
      await options.validateAttackContext?.();
      if (
        actorToken(actor) !== token ||
        !validChain(canvas.grid.getOffset(token.center), cells) ||
        JSON.stringify(inspect()) !== JSON.stringify(chain)
      )
        throw new Refusal(loc`The firing path changed. Choose the squares again.`);
    }
  };
}

export function strafeRows(chain, total, step, operationId, defense) {
  let hitIndex = 0;
  return chain.flatMap(({ offset, targets }, squareIndex) =>
    targets.map(targetTokenUuid => {
      const defenses = Array(squareIndex + 1).fill(defense(targetTokenUuid, squareIndex));
      const { hit } = strafeHits(total, defenses, { step })[squareIndex];
      return { operationId, squareIndex, offset, targetTokenUuid, hitIndex: hit ? ++hitIndex : null };
    })
  );
}

const resolving = new Set();
export async function resolveStrafe(message) {
  const check = message.flags.spycraft2,
    actor = fromUuidSync(check.actorUuid),
    weapon = fromUuidSync(check.weaponUuid);
  if (
    !actor?.isOwner ||
    weapon?.parent?.uuid !== actor.uuid ||
    check.superseded ||
    resolving.has(message.uuid) ||
    message.isContentVisible === false ||
    message.visible === false ||
    check.criticalFailure
  )
    return;
  resolving.add(message.uuid);
  try {
    const target = id => {
      const token = fromUuidSync(id);
      if (!token?.object || !tokenSeen(token.object) || !token.actor)
        throw new Refusal(loc`A target is unavailable. Ask the GC to review the attack.`);
      return token;
    };
    let result = check.strafeResult;
    if (!result) {
      const { defenseOf, resolveCoverPlan } = await import("./damage-application.mjs");
      const ids = [...new Set(check.attackContext.strafeChain.flatMap(s => s.targets))];
      const facts = id => {
        const t = target(id);
        const defense = defenseOf(t.actor, message.flags.spycraft2.weaponProficiency, {
          laser: message.flags.spycraft2.attackContext.damageType === "laser"
        });
        if (!Number.isFinite(defense)) throw new Refusal(loc`Ask the GC to review the target's Defense.`);
        const cover = coverCheck(actor, t.actor, { tokenId: message.speaker?.token, targetTokenUuid: id });
        return { actorUuid: t.actor.uuid, defense, grade: cover.grade, map: cover.id };
      };
      const snapshot = () => {
        const fresh = message.flags.spycraft2;
        return JSON.stringify([
          fresh.effectiveTotal,
          fresh.attackContext.strafeStep,
          fresh.attackContext.strafeChain,
          ids.map(facts)
        ]);
      };
      const initial = snapshot();
      const reviewed = [];
      const validate = () => {
        if (
          message.flags.spycraft2.superseded ||
          message.flags.spycraft2.strafeResult ||
          reviewed.some(({ read, value }) => read() !== value) ||
          snapshot() !== initial
        )
          throw new Refusal(loc`The attack or a target changed. Review the Strafe again.`);
      };
      const grades = new Map();
      for (const id of ids) {
        const { grade } = facts(id);
        const token = target(id);
        const chain = check.attackContext.strafeChain;
        const square = chain.findIndex(s => s.targets.includes(id));
        const occupants = chain[square].targets;
        const name = game.user.isGM
          ? numberedName(token.name, token)
          : occupants.length > 1
            ? loc`${token.name} (target ${occupants.indexOf(id) + 1})`
            : token.name;
        const review = await systemDialog.input({
          window: { title: loc`Strafe cover` },
          rejectClose: false,
          content: optionsMarkup({
            intro:
              grade == null
                ? loc`The map could not measure cover. Confirm the grade with the GC.`
                : loc`Confirm the cover measured from the map.`,
            fields: [
              {
                select: "cover",
                label: loc`Square ${square + 1} — cover for ${name}`,
                options: COVER_GRADES.map((name, i) => [String(i), name]),
                selected: grade ?? 0
              }
            ]
          })
        });
        if (!review) return;
        validate();
        if (!/^[0-4]$/.test(String(review.cover))) throw new Refusal(loc`Choose a cover grade.`);
        grades.set(id, Number(review.cover));
      }
      const hits = strafeRows(
        check.attackContext.strafeChain,
        check.effectiveTotal,
        check.attackContext.strafeStep,
        message.uuid,
        (id, index) => {
          const read = () => {
            const { plan } = resolveCoverPlan({
              sceneryCover: grades.get(id),
              ranged: true,
              attacker: actor,
              attackerWeapon: weapon,
              target: target(id).actor,
              distanceFeet: check.attackContext.strafeChain[index].distance
            });
            if (plan.requiresPenetration)
              throw new Refusal(loc`Ask the GC to resolve total cover before rolling Strafe damage.`);
            return plan.defenseBonus;
          };
          const value = read();
          reviewed.push({ read, value });
          return facts(id).defense + value;
        }
      ).filter(row => row.hitIndex);
      if (check.successConfirmed !== hits.length > 0 && typeof actor.confirmCheckOutcome === "function")
        await actor.confirmCheckOutcome(message, { succeeded: hits.length > 0 });
      validate();
      if (!hits.length) {
        if (message.flags.spycraft2.successConfirmed !== false) return;
        await message.update({
          "flags.spycraft2.strafeResult": { total: check.effectiveTotal, hits: [], criticalHit: null }
        });
        ui.notifications.info(loc`The Strafe missed every target.`);
        return;
      }
      if (message.flags.spycraft2.successConfirmed !== true) return;
      if (
        message.flags.spycraft2.threatConfirmed &&
        !message.flags.spycraft2.criticalSuccess &&
        !message.flags.spycraft2.criticalDeclined
      ) {
        ui.notifications.info(loc`Decide the critical hit before rolling Strafe damage.`);
        return;
      }
      const critical = message.flags.spycraft2.criticalSuccess === true;
      const choice = await systemDialog.input({
        window: { title: loc`Strafe damage` },
        rejectClose: false,
        content: optionsMarkup({
          intro: loc`Roll damage for ${hits.length} ${countNoun(hits.length, loc`hit`, loc`hits`)}. Each hit uses the weapon's standard damage.`,
          fields: critical
            ? [
                {
                  select: "hit",
                  label: loc`Critical hit`,
                  options: hits.map(h => [
                    String(h.hitIndex),
                    loc`Square ${h.squareIndex + 1} — ${target(h.targetTokenUuid).name}`
                  ])
                }
              ]
            : []
        })
      });
      if (!choice) return;
      const criticalHit = critical ? Number(choice.hit) : null;
      if (critical && !hits.some(h => h.hitIndex === criticalHit)) return;
      if (
        message.flags.spycraft2.strafeResult ||
        message.flags.spycraft2.superseded ||
        critical !== (message.flags.spycraft2.criticalSuccess === true)
      )
        return;
      validate();
      result = {
        total: message.flags.spycraft2.effectiveTotal,
        hits: hits.map(h => ({ ...h, targetUuid: target(h.targetTokenUuid).actor.uuid })),
        criticalHit
      };
      await message.update({ "flags.spycraft2.strafeResult": result });
    }
    for (const hit of result.hits) {
      if (
        [...game.messages].some(m => {
          const s = m.flags?.spycraft2?.sourceAttack;
          return s?.uuid === message.uuid && s.hitIndex === hit.hitIndex;
        })
      )
        continue;
      const targetUuid = target(hit.targetTokenUuid).actor.uuid;
      if (targetUuid !== hit.targetUuid)
        throw new Refusal(loc`The Strafe target changed. Ask the GC to review the attack.`);
      if (
        !(await actor.rollDamage(weapon, {
          distanceFeet: check.attackContext.strafeChain[hit.squareIndex].distance,
          targetActorUuid: targetUuid,
          disallowSneakAttack: true,
          includeSneakAttack: false,
          sourceAttack: { ...hit, uuid: message.uuid, targetUuid, ranged: true }
        }))
      )
        break;
    }
  } finally {
    resolving.delete(message.uuid);
  }
}
