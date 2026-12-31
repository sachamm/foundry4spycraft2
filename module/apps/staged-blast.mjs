import { beginMapPick, guardPick } from "./map-picker.mjs";
import {
  blastCaught,
  boxOf,
  coverCheckTokens,
  diagonalRule,
  drawBlast,
  wallCheck,
  targetedToken,
  mapAvailable
} from "./map.mjs";
import { sealGCAdjudicationSecret, readGCAdjudicationSecret } from "./gc/client-secrets.mjs";
import { DEVIATION_DIRECTIONS } from "../rules/condition-movement.mjs";
import { blastAttack, groundZero, previousMove, freezeBlast, blastTypes } from "../rules/staged-blast.mjs";
import { blastExposurePlan } from "../rules/blast-exposure.mjs";
import { currentCampaignRules } from "../rules/gc/campaign.mjs";
import { gcAsk, gcOptions } from "./gc/ui.mjs";
import { formValues } from "./dialog-theme.mjs";
import { ownerDecision } from "./blast-choice.mjs";
import {
  assertWriter,
  assertCurrentBlast,
  exits,
  openBlast,
  resolveToken,
  rollLocal,
  settleTarget,
  staleBlastPlan,
  undoBlast
} from "./blast-settlement.mjs";
import { loc } from "../i18n.mjs";
import { esc } from "../html.mjs";
import { Refusal, refuse } from "../error-notices.mjs";
import { sameValues } from "../rules/equal.mjs";

const select = (name, label, options, selected) =>
  `<label>${label} <select name="${name}">${gcOptions(options, selected)}</select></label>`;
const number = (name, label, value, limits = "") =>
  `<label>${label} <input type="number" name="${name}" value="${esc(value)}" required ${limits}></label>`;
const tick = (name, label, checked) =>
  `<label><input type="checkbox" name="${name}" ${checked ? "checked" : ""}> ${label}</label>`;
const centre = b => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const pair = (x, y) => `${x}, ${y}`;
const pos = (d, g) => pair(Math.round(d.x / g.square), Math.round(d.y / g.square));
const types = () => [
  ["explosive", loc`Explosive`],
  ["bang", loc`Bang`],
  ["flash", loc`Flash`],
  ["flashBang", loc`Flash and bang`],
  ["gas", loc`Gas cloud`]
];
function sources(size) {
  const items = [];
  for (const t of canvas.tokens.placeables) {
    const doc = t.document;
    items.push({
      label: t.name,
      x: Math.floor(doc.x / size),
      y: Math.floor(doc.y / size),
      elevation: doc.elevation ?? 0,
      uuid: doc.uuid
    });
  }
  for (const region of canvas.scene.regions ?? []) {
    const shape = Array.from(region.shapes ?? [])[0],
      p = region.object?.bounds?.center;
    const x = shape?.x ?? p?.x,
      y = shape?.y ?? p?.y;
    if (Number.isFinite(x) && Number.isFinite(y))
      items.push({
        label: region.name,
        x: Math.floor(x / size),
        y: Math.floor(y / size),
        elevation: region.elevation?.bottom ?? 0,
        uuid: region.uuid,
        direction: shape?.direction ?? shape?.rotation
      });
  }
  return items;
}
function measure(g) {
  const { originBox: b, square, size } = g;
  const scale = size / square;
  const source = {
    document: {
      x: b.x * scale,
      y: b.y * scale,
      width: b.width / square,
      height: b.height / square,
      elevation: b.elevation
    }
  };
  return (
    blastCaught(g.smothererUuid ? Math.max(1, g.effective) : g.effective, g.increment, {
      ...g,
      includeUnseen: true,
      includeHidden: true
    }) ?? []
  )
    .filter(r => ["agent", "npc"].includes(r.actor?.type) || (g.type === "explosive" && r.actor?.type === "vehicle"))
    .map(r => {
      const token = canvas.tokens.placeables.find(t => t.id === r.id),
        box = boxOf(token);
      const cover = coverCheckTokens(source, token),
        sight = wallCheck(centre(b), centre(box), "sight");
      const barrier = r.behindWall || cover.grade === 4;
      return {
        name: r.name,
        tokenUuid: r.tokenUuid,
        uuid: r.actor.uuid,
        vehicle: r.actor.type === "vehicle",
        box,
        ring: r.ring,
        damage: r.tokenUuid === g.smothererUuid ? g.maximum : g.effective ? r.damage : 0,
        barrier,
        unknown: cover.status !== "known" || r.wallStatus !== "known",
        grade: cover.grade ?? 0,
        lineOfSight: sight.blocked === false,
        hidden: !!token.document.hidden,
        moved: previousMove(token.document.combatant?.flags?.spycraft2?.movement?.blastMove, game.combat)
      };
    });
}
function previewDialog(draw, items = []) {
  const preview = {};
  let stopPicking;
  const close = () => {
    stopPicking?.();
    stopPicking = null;
    preview.drawing?.destroy();
    preview.drawing = null;
  };
  return {
    render: (event, app) => {
      close();
      const root = app?.element ?? event.target,
        form = root.querySelector("form") ?? root.closest("form") ?? root;
      const redraw = () => {
        try {
          const g = draw(formValues(form));
          const markers = measure(g)
            .filter(r => r.barrier || r.grade || r.unknown)
            .map(r => ({ box: r.box, blocked: r.barrier }));
          drawBlast(null, g.effective, g.increment, { ...g, preview, markers });
        } catch {
          preview.drawing?.destroy();
          preview.drawing = null;
        }
      };
      root.addEventListener("change", event => {
        if (event.target.name === "source") {
          const item = items[event.target.value];
          if (item)
            for (const key of ["x", "y", "elevation", "direction"])
              if (item[key] != null) form.elements.namedItem(key).value = item[key];
        }
        redraw();
      });
      root.addEventListener("input", redraw);
      if (form.elements?.namedItem("source") && canvas.stage) {
        const stage = canvas.stage;
        const pick = guardPick(
          event => {
            if (event.button !== 0 || !event.shiftKey) return;
            const point = event.getLocalPosition(stage);
            form.elements.namedItem("source").value = "";
            for (const key of ["x", "y"])
              form.elements.namedItem(key).value = Math.floor(point[key] / canvas.grid.size);
            redraw();
          },
          error => {
            close();
            throw error;
          }
        );
        stage.on("pointerdowncapture", pick);
        const hook = Hooks.on("canvasTearDown", close);
        const endPick = beginMapPick();
        stopPicking = () => {
          endPick();
          Hooks.off("canvasTearDown", hook);
          stage.off("pointerdowncapture", pick);
        };
      }
      redraw();
    },
    close
  };
}
async function place(message, { rolled, increment, profile, attackKind, weaponProficiency }) {
  const check = message.flags.spycraft2,
    size = canvas.grid.size,
    square = canvas.grid.distance ?? 5;
  const rect = canvas.dimensions.sceneRect;
  const span = Math.ceil(increment / square);
  if (!Number.isSafeInteger(span) || span < 1 || span > Math.ceil(Math.max(rect.width, rect.height) / size))
    throw new Refusal(loc`Check the blast increment and scene scale before placing Ground Zero.`);
  const attackCard = check.sourceAttack?.uuid ? fromUuidSync(check.sourceAttack.uuid) : null;
  const attackFlags = attackCard?.flags?.spycraft2;
  const context = attackFlags?.attackContext;
  const range =
    context?.rangeIncrement > 0 && context.distanceFeet > 0
      ? Math.min(10, Math.ceil(context.distanceFeet / context.rangeIncrement))
      : 1;
  const total = attackFlags?.effectiveTotal ?? attackCard?.rolls?.[0]?.total;
  const items = sources(size),
    initial = items.find(i => i.uuid === targetedToken()?.document.uuid);
  const base = {
    rolled,
    increment,
    attackKind,
    weaponProficiency,
    armorPiercing: profile.armorPiercing ?? 0,
    armorPiercingAll: !!profile.armorPiercingAll,
    size,
    square,
    diagonal: diagonalRule(),
    scene: canvas.scene.uuid
  };
  const geometry = v => {
    const g = {
      ...base,
      x: Number(v.x),
      y: Number(v.y),
      elevation: Number(v.elevation),
      shape: v.shape,
      direction: Number(v.direction),
      type: v.type,
      source: items[v.source]?.uuid ?? "",
      effective: rolled,
      offsetX: 0,
      offsetY: 0,
      attack: { dx: 0, dy: 0 }
    };
    return { ...g, originBox: groundZero(g) };
  };
  const dialog = previewDialog(geometry, items);
  const v = await gcAsk(
    loc`Place Ground Zero`,
    [
      select(
        "source",
        loc`Place on`,
        [["", loc`Map square`], ...items.map((s, i) => [i, s.label])],
        initial ? items.indexOf(initial) : ""
      ),
      number("x", loc`Column`, initial?.x ?? 0),
      number("y", loc`Row`, initial?.y ?? 0),
      number("elevation", loc`Elevation in feet`, initial?.elevation ?? 0),
      select("shape", loc`Shape`, [
        ["circle", loc`Circle`],
        ["cone", loc`90-degree cone`]
      ]),
      number("direction", loc`Degrees clockwise from east`, 0),
      select("type", loc`Effect`, types(), profile.type),
      number("attack", loc`Attack total against Defense 15`, total ?? ""),
      number("range", loc`Range increment`, range, 'min="1" max="10"'),
      number("cut", loc`Increments lost to containment`, 0, 'min="0" max="20"'),
      tick("breach", loc`Enclosure breached`, false),
      select("body", loc`Smothering character`, [
        ["", loc`None`],
        ...canvas.tokens.placeables
          .filter(t => ["agent", "npc"].includes(t.actor?.type))
          .map(t => [t.document.uuid, t.name])
      ]),
      number("con", loc`Smothering Constitution`, 0, 'min="0" max="60"'),
      `<p class="hint">${loc`Shift-click a square or enter coordinates starting at 0. Red marks blocking cover. Gold marks partial or unmeasured cover.`}</p>`
    ].join(""),
    loc`Check attack`,
    { dialog }
  ).finally(dialog.close);
  if (!v) return;
  const g = geometry(v);
  const key = { operationId: `blast-placement:${message.id}` };
  const prior = (await readGCAdjudicationSecret(key)).payload;
  g.attack =
    prior?.attack.total === Number(v.attack) && prior.attack.range === Number(v.range)
      ? prior.attack
      : await blastAttack(Number(v.attack), Number(v.range), rollLocal);
  g.containedIncrements = Number(v.cut);
  g.containedBreached = !!v.breach;
  g.containedBonus =
    prior?.cut === g.containedIncrements && prior.breach === !!v.breach
      ? prior.bonus
      : !v.breach && g.containedIncrements && !currentCampaignRules().effects.noContainedBlastBonus
        ? await rollLocal(`${2 * g.containedIncrements}d6`)
        : 0;
  await sealGCAdjudicationSecret(key.operationId, {
    attack: g.attack,
    cut: g.containedIncrements,
    breach: g.containedBreached,
    bonus: g.containedBonus
  });
  g.smothererUuid = v.body;
  g.smothered = v.body ? Number(v.con) : 0;
  g.maximum = rolled;
  if (v.body) {
    if (!g.smothered || !message.rolls?.[0]?.formula)
      throw new Refusal(loc`Check the smothering character, Constitution and damage dice.`);
    g.maximum = Math.max(
      rolled,
      (await new Roll(message.rolls[0].formula, message.rolls[0].data).evaluate({ maximize: true })).total
    );
  }
  g.effective = blastExposurePlan(rolled, [{ uuid: "origin", distanceFeet: 0 }], increment, g).effectiveDamage;
  const offsets = [];
  for (let y = 0; y < span; y++) for (let x = 0; x < span; x++) offsets.push({ offsetX: x, offsetY: y });
  const labels = offsets.map(o => pair(o.offsetX, o.offsetY));
  const attacker = check.actorUuid ? fromUuidSync(check.actorUuid) : null;
  const chosen = g.attack.hit && span > 1 ? await ownerDecision(attacker, labels, true) : undefined;
  if (chosen === null) throw new Refusal(loc`Wait for the attacker to choose Ground Zero.`);
  const shift = input => {
    const next = { ...g, ...offsets[chosen ?? Number(input.offset ?? 0)] };
    return { ...next, originBox: groundZero(next) };
  };
  const a = g.attack;
  const answer = await gcAsk(
    loc`Confirm Ground Zero`,
    `<p>${a.hit ? loc`Hit against Defense 15.` : loc`Miss. Direction ${a.direction} on 1d8, distance ${a.distance} on ${a.die}.`} ${loc`Landing square ${pair(g.x + a.dx, g.y + a.dy)}. Ground Zero damage ${g.effective}.`}</p>` +
      (span > 1 && chosen === undefined
        ? select(
            "offset",
            a.hit ? loc`Attacker's offset` : loc`GC's offset`,
            labels.map((s, i) => [i, s])
          )
        : ""),
    loc`Review exposure`,
    { dialog: previewDialog(shift) }
  );
  if (!answer) return;
  if (g.type === "gas") {
    const { combatReferenceDialog } = await import("./gc/combat.mjs");
    await combatReferenceDialog("gas");
    return;
  }
  return shift(answer);
}

function decisions(g, rows, input) {
  return rows.map((row, i) => {
    const included = !!input[`include${i}`],
      route = input[`route${i}`],
      grade = Number(input[`grade${i}`] ?? row.grade);
    return {
      ...row,
      included,
      route,
      grade,
      coverNote: input[`note${i}`] ?? "",
      lineOfSight: !!input[`sight${i}`],
      moved: input[`move${i}`] ?? row.moved,
      cannotMove: !!input[`fixed${i}`]
    };
  });
}
function rowFields(g, r, i, resume) {
  const destination = r.choices.length
    ? select(
        `exit${i}`,
        loc`Escape square`,
        r.choices.map((d, j) => [j, pos(d, g)])
      )
    : resume && g.type === "explosive" && !r.vehicle && !r.cannotMove
      ? tick(`trapped${i}`, loc`No exit remains. Recheck the save using the original dice and the cover ruling.`, false)
      : "";
  const title = `<legend>${esc(r.name)} · ${r.ring} · ${r.damage}</legend>`;
  const fields = resume
    ? ""
    : tick(`include${i}`, loc`Include`, !r.barrier && !r.unknown) +
      select(
        `route${i}`,
        loc`Direct path`,
        [
          ["clear", loc`Clear`],
          ["blocked", loc`Stopped by cover`],
          ["breached", loc`Cover failed Damage save`]
        ],
        r.barrier || r.unknown ? "blocked" : "clear"
      ) +
      `<label>${loc`Cover and save result`}<input name="note${i}" maxlength="2048"></label>` +
      (g.type.startsWith("flash") ? tick(`sight${i}`, loc`Line of sight`, r.lineOfSight) : "") +
      (g.type === "explosive" && !r.vehicle
        ? select(
            `grade${i}`,
            loc`Cover`,
            ["0", "¼", "½", "¾", "1"].map((s, j) => [j, s]),
            r.grade
          ) +
          select(
            `move${i}`,
            loc`Previous Count movement. Remove the bonus for movement toward the blast.`,
            [
              ["none", loc`None`],
              ["half", loc`Half action (+4)`],
              ["full", loc`Full action (+8)`]
            ],
            r.moved
          ) +
          tick(`fixed${i}`, loc`Cannot move`, false)
        : "");
  return `<fieldset>${title}${fields}${destination}</fieldset>`;
}

const active = new Set();
export async function stagedBlast(message, facts) {
  assertWriter();
  if (active.has(message.id)) return;
  active.add(message.id);
  try {
    if (!mapAvailable()) throw new Refusal(loc`Open the scene and enable map measurement.`);
    const resume = !!message.flags.spycraft2.stagedBlast;
    let session = resume ? await openBlast(message) : null;
    const g = resume ? session.data.frozen : await place(message, facts);
    if (!g) return;
    if (g.scene !== canvas.scene.uuid) throw new Refusal(loc`Review the scene and the original damage card.`);
    const rows = structuredClone(resume ? g.targets : measure(g));
    if (!rows.length) throw new Refusal(loc`No characters are in the footprint.`);
    const entries = session ? (await session.journal.readAll()).entries : {};
    for (const [id, entry] of Object.entries(entries))
      if (entry.state === "declined" && !entry.receipts?.length) delete entries[id];
    const undo = [["", loc`Resolve ready targets`]];
    const html = rows
      .map((r, i) => {
        const entry = entries[`target-${i}`];
        if (entry || (resume && !r.damage)) {
          if (entry?.state === "complete") undo.push([String(i), loc`Undo ${r.name}`]);
          const plan = session.data.plans[`target-${i}`]?.plan;
          const summary = plan?.saves.map(s => `${s.key} ${s.total ?? "—"} / ${s.dc}`).join(", ") ?? "";
          const pending = entry?.state === "complete" && plan?.secondary.length && !session.data.reviewed?.[i];
          const followup = pending
            ? plan.secondary
                .map(
                  s => esc(s.injury ? loc`Critical injury` : (s.outcome ?? s.failureOutcome ?? s.key)) + " " + esc(s.dc)
                )
                .join(", ")
            : "";
          if (pending) {
            undo.push(
              [`sheet-${i}`, loc`Open ${r.name} to resolve the pending effect`],
              [`review-${i}`, loc`Confirm ${r.name}'s effect was resolved on the sheet`]
            );
          }
          return `<p>${esc(r.name)} · ${esc(pending ? loc`Pending effect` : (entry?.state ?? loc`Excluded`))} · ${esc(summary)} ${followup}</p>`;
        }
        try {
          r.choices = g.type === "explosive" && !r.cannotMove ? exits(g, r) : [];
        } catch (error) {
          if (!resume) throw error;
          r.choices = [];
          return `<p>${esc(r.name)} · ${loc`Target unavailable`}</p>`;
        }
        const replan = resume && staleBlastPlan(session.data.plans[`target-${i}`], r, g);
        return (
          rowFields(g, r, i, resume) +
          (replan
            ? tick(`replan${i}`, loc`Recalculate for ${esc(r.name)} with current health and the original rolls`, false)
            : "")
        );
      })
      .join("");
    if (undo.length > 1) undo.push(["all", loc`Undo batch in reverse order`]);
    const input = await gcAsk(
      loc`Blast exposure`,
      `<p>${loc`Review ring and damage for each target. Player decisions are requested separately.`}</p>${html}` +
        (undo.length > 1 ? select("undo", loc`Action`, undo) : ""),
      undo.length > 1 ? loc`Confirm` : loc`Resolve ready targets`,
      {
        dialog: { position: { width: 760 } },
        validate: v => {
          if (resume) return;
          try {
            freezeBlast(g, decisions(g, rows, v));
          } catch (e) {
            return e.message;
          }
        }
      }
    );
    if (!input) return;
    if (typeof input.undo === "string" && input.undo.includes("-")) {
      const [action, index] = input.undo.split("-");
      const actor = resolveToken(rows[index]).actor;
      if (action === "sheet") return actor.sheet.render(true);
      if (action === "review") {
        session.data.reviewed ??= {};
        session.data.reviewed[index] = { by: game.user.id, at: Date.now() };
        return session.persist();
      }
    }
    if (input.undo) return undoBlast(session, input.undo === "all" ? null : Number(input.undo));
    assertCurrentBlast(message, g);
    if (!resume) {
      const flags = message.flags.spycraft2;
      if (flags.stagedBlast)
        throw new Refusal(
          loc`The original blast result or increment changed during review. Review the card before applying it.`
        );
      const current = measure(g);
      if (g.type === "explosive" && rows.some(r => Boolean(r.choices.length) !== Boolean(exits(g, r).length)))
        throw new Refusal(loc`Escape availability changed. Review the blast again before resolving targets.`);
      if (
        !sameValues(
          current,
          rows.map(({ choices, ...r }) => r)
        )
      )
        throw new Refusal(loc`The footprint changed. Review it again.`);
      const frozen = freezeBlast(
        g,
        decisions(g, rows, input).map(({ choices, ...r }) => ({ ...r, critical: facts.criticalFor?.(r.uuid) ?? null }))
      );
      if (
        g.smothererUuid &&
        !frozen.targets.some(r => r.tokenUuid === g.smothererUuid && !r.vehicle && r.damage && r.ring === 0)
      )
        throw new Refusal(loc`Include the smothering character at Ground Zero.`);
      session = await openBlast(message, frozen);
    }
    const pending = [];
    let count = 0,
      paused = 0;
    for (const [i, row] of session.data.frozen.targets.entries()) {
      if (!row.damage || entries[`target-${i}`]) continue;
      let actor;
      try {
        actor = resolveToken(row).actor;
      } catch {
        paused++;
        continue;
      }
      const choices = rows[i].choices;
      const resolve = async () => {
        // Never project the GC's occupancy or collision results onto the owner's choices.
        const labels = g.type === "explosive" ? DEVIATION_DIRECTIONS : [loc`No movement`];
        const affected = blastTypes(g.type, {
          deaf: actor.statuses?.has("deaf"),
          blind: actor.statuses?.has("blind"),
          lineOfSight: row.lineOfSight
        });
        const selection =
          !row.vehicle && !row.hidden && !resolveToken(row).document.hidden && affected.length
            ? await ownerDecision(actor, labels)
            : undefined;
        if (selection === null) {
          paused++;
          return;
        }
        try {
          const destination =
            selection === undefined
              ? choices[Number(input[`exit${i}`] ?? 0)]
              : preferredExit(row.box, choices, selection);
          const trapped = resume ? !!input[`trapped${i}`] : !choices.length;
          await settleTarget(session, i, destination, trapped, !!input[`replan${i}`]);
          count++;
        } catch (error) {
          paused++;
          refuse(error.message);
        }
      };
      if (actor.hasPlayerOwner) pending.push(resolve);
      else await resolve();
    }
    for (const decide of pending) await decide();
    ui.notifications.info(
      loc`Blast resolved for ${count}. Waiting for review or an owner: ${paused}. Reopen the blast for saves and Undo.`
    );
  } finally {
    active.delete(message.id);
  }
}

function preferredExit(box, choices, index) {
  const angle = (index * Math.PI) / 4;
  const score = d =>
    ((d.x - box.x) * Math.sin(angle) - (d.y - box.y) * Math.cos(angle)) / Math.hypot(d.x - box.x, d.y - box.y);
  return choices.reduce((best, d) => (!best || score(d) > score(best) ? d : best), null);
}
