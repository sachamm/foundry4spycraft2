import { optionsMarkup, raw } from "./dialog-kit.mjs";
import { refuseOrThrow } from "../error-notices.mjs";
import { numericalAdvantagePlan } from "../rules/numerical-advantage.mjs";
import { loc } from "../i18n.mjs";
const values = c => (typeof c?.values === "function" ? [...c.values()] : Array.isArray(c) ? c : []);
const readable = a => a && ["agent", "npc"].includes(a.type) && (a.visible || a.isOwner || game.user.isGM);
const runningCombat = () => (game.combat?.started ? game.combat : null);
export function numericalAdvantageCandidates(actor) {
  const rows = [],
    represented = new Set(),
    combat = runningCombat(),
    combatants = values(combat?.combatants),
    scene = combat?.scene ?? globalThis.canvas?.scene ?? game.scenes?.active,
    reference =
      (actor.token?.uuid && combatants.find(c => c.token?.uuid === actor.token.uuid)) ??
      combatants.find(c => c.actor?.uuid === actor.uuid),
    disposition = reference?.token?.disposition,
    participants = new Map(combatants.filter(c => c.token?.uuid).map(c => [c.token.uuid, c]));
  for (const t of values(scene?.tokens)) {
    const participant = participants.get(t.uuid),
      eligible = participant && !participant.defeated && (!participant.hidden || game.user.isGM),
      same =
        eligible &&
        (t.uuid === reference?.token?.uuid || ([1, -1].includes(disposition) && t.disposition === disposition)),
      enemy = eligible && [1, -1].includes(disposition) && t.disposition === -disposition;
    if (!t.actor || (t.hidden && !game.user.isGM) || (participant?.hidden && !game.user.isGM) || !readable(t.actor))
      continue;
    rows.push({
      uuid: t.uuid,
      actorUuid: t.actor.uuid,
      name: t.name ?? t.actor.name,
      defaultOwn: same ? 1 : 0,
      defaultEnemy: enemy ? 1 : 0
    });
    represented.add(t.actor.uuid);
  }
  for (const a of values(game.actors))
    if (a.uuid && readable(a) && !represented.has(a.uuid)) rows.push({ uuid: a.uuid, actorUuid: a.uuid, name: a.name });
  let own = false;
  return rows.map((r, i) => ({
    ...r,
    key: String(i),
    defaultOwn: combat ? (r.defaultOwn ?? 0) : !own && r.actorUuid === actor.uuid ? ((own = true), 1) : 0,
    defaultEnemy: combat ? (r.defaultEnemy ?? 0) : 0,
    defaultTeam: (combat ? r.uuid === reference?.token?.uuid : r.actorUuid === actor.uuid) ? "your-team" : ""
  }));
}
const number = v => (typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN);
export async function checkNumericalAdvantage(actor) {
  if (actor.type !== "agent" || !actor.isOwner) return null;
  const candidates = numericalAdvantageCandidates(actor),
    esc = foundry.utils.escapeHTML;
  const cell = (name, label, attrs = "") => `<td><input name="${name}" aria-label="${esc(label)}"${attrs} /></td>`;
  const row = (side, c) =>
    [
      `<tr data-side="${side}" data-character="${esc(c.actorUuid)}">`,
      `<td>${esc(c.name)}</td>`,
      cell(
        `${side}Count__${c.key}`,
        loc`${c.name}: physical count`,
        ` type="number" min="0" step="1" value="${side === "own" ? c.defaultOwn : c.defaultEnemy}"`
      ),
      cell(
        `${side}Team__${c.key}`,
        loc`${c.name}: teammate group`,
        ` value="${side === "own" && c.defaultOwn ? esc(c.defaultTeam) : ""}"`
      ),
      cell(`${side}Base__${c.key}`, loc`${c.name}: already counts as`, ` type="number" min="1" step="1" value="1"`),
      cell(`${side}Source__${c.key}`, loc`${c.name}: other counting ability`),
      "</tr>"
    ].join("");
  const headings = [
    loc`Character / group`,
    loc`Physical count`,
    loc`Teammate group`,
    loc`Already counts as`,
    loc`Other counting ability`
  ];
  const table = (side, title) =>
    [
      `<fieldset><legend>${title}</legend><table class="sc2-numerical-roster">`,
      `<thead><tr>${headings.map(heading => `<th>${heading}</th>`).join("")}</tr></thead>`,
      `<tbody>${candidates.map(c => row(side, c)).join("")}</tbody>`,
      "</table></fieldset>"
    ].join("");
  const combatNote = runningCombat()
    ? loc`Counts come from the combat, by token disposition; neutral tokens start at zero. Check them and set teammate groups yourself. Players may not see hidden combatants, so the GC checks the full list.`
    : loc`No combat is running. Enter the roster manually.`;
  const input = await foundry.applications.api.DialogV2.input({
    window: { title: loc`Check numerical advantage` },
    position: { width: 820 },
    rejectClose: false,
    content: optionsMarkup({
      fields: [
        raw(`<p>${esc(combatNote)}</p>`),
        {
          note: loc`Enter the characters actually present; a group can share one Actor. Give teammates the same group label: allies in other groups don't share Tactical Advantage. A count of 0 with a label marks a remote helper.`
        },
        raw(table("own", loc`Your side`)),
        raw(table("enemy", loc`Opposition`)),
        {
          check: "rosterConfirmed",
          label: loc`The GC confirms physical counts, opposing sides, teammate relationships and other counting sources`,
          agreed: true
        }
      ]
    })
  });
  if (!input) return null;
  if (!actor.isOwner) throw new Error(loc`You must own the character.`);
  try {
    if (input.rosterConfirmed !== true)
      throw new Error(loc`The GC must confirm the roster and counting circumstances.`);
    const lookup = new Map(candidates.map(c => [c.key, c])),
      side = async prefix => {
        const rows = [];
        for (const [field, value] of Object.entries(input).filter(([k]) => k.startsWith(prefix + "Count__"))) {
          const key = field.slice((prefix + "Count__").length),
            count = number(value),
            team = input[prefix + "Team__" + key] ?? "",
            base = number(input[prefix + "Base__" + key]),
            source = input[prefix + "Source__" + key] ?? "";
          if (!Number.isSafeInteger(count) || count < 0) throw new Error(loc`Use a nonnegative whole physical count.`);
          if (!count && !String(team).trim()) continue;
          const c = lookup.get(key);
          if (!c) throw new Error(loc`A declared roster character is no longer available. Confirm the roster again.`);
          const doc = await fromUuid(c.uuid),
            current = doc?.documentName === "Token" ? doc.actor : doc;
          if (
            !readable(current) ||
            current.uuid !== c.actorUuid ||
            (doc?.documentName === "Token" && doc.hidden && !game.user.isGM)
          )
            throw new Error(loc`A declared roster character changed or became unavailable. Confirm the roster again.`);
          rows.push({
            id: c.uuid,
            name: doc?.documentName === "Token" ? doc.name : current.name,
            characters: count,
            team,
            countsAs: base,
            countingSource: source,
            tacticalAdvantage: current.system.activeFeatNames?.includes("Tactical Advantage") === true
          });
        }
        return rows;
      };
    const own = await side("own"),
      opposition = await side("enemy"),
      plan = numericalAdvantagePlan({ own, opposition, rosterConfirmed: true });
    const details = (side, name) =>
      `<p><b>${loc`${name}: ${side.physical} physical / ${side.effective} counted characters.`}</b></p>${side.rows
        .filter(r => r.characters || (r.tacticalAdvantage && r.team))
        .map(
          r =>
            `<p>${esc(r.name)}: ${r.characters} × ${r.perCharacter} = ${r.effective}${r.team ? `; teammate group ${esc(r.team)}` : ""}${r.tacticalApplies ? "; Tactical Advantage" : ""}${r.countsAs > 1 ? `; ${esc(r.countingSource)}` : ""}.</p>`
        )
        .join("")}`;
    await foundry.applications.api.DialogV2.input({
      window: { title: loc`Numerical advantage — result` },
      position: { width: 720 },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          raw(details(plan.own, "Your side")),
          raw(details(plan.opposition, "Opposition")),
          {
            note: loc`At least 2-to-1: ${plan.twoToOne ? "yes" : "no"}; at least 3-to-1: ${plan.threeToOne ? "yes" : "no"}. ${plan.opponentsPresent ? "" : loc`Both sides need opposing characters to evaluate combat thresholds.`}`
          },
          raw(plan.notes.map(n => `<p>${esc(n)}</p>`).join(""))
        ]
      })
    });
    return plan;
  } catch (error) {
    return refuseOrThrow(error);
  }
}
