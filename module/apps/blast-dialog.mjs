import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { esc } from "../html.mjs";
import { loc } from "../i18n.mjs";

/** Multiple scene tokens for one shared actor require a position choice, rather than overwriting it with the last ring. */
export function measuredBlastActors(caught = []) {
  const measured = new Map();
  for (const row of caught ?? []) {
    if (!row.actor) continue;
    const prior = measured.get(row.actor.uuid);
    measured.set(
      row.actor.uuid,
      prior ? { ...prior, ambiguous: true, positions: [...prior.positions, row] } : { ...row, positions: [row] }
    );
  }
  return measured;
}

export function blastTargetRows(actors, measured, increment) {
  return actors
    .map((actor, index) => {
      const measuredRow = measured.get(actor.uuid),
        row = measuredRow?.ambiguous ? null : measuredRow,
        blocked = row?.behindWall === true;
      const name = esc(actor.isOwner ? actor.name : loc`${characterName(actor)} (sent to the GC)`);
      const positions = measuredRow?.ambiguous
        ? `<p class="hint">${loc`Multiple tokens share this character. Enter the position once:`} ${measuredRow.positions.map(position => esc(loc`${position.name}: ${position.ring * increment} ft.`)).join("; ")}</p>`
        : "";
      const wall = blocked ? `<small>${loc`Map: intervening wall`}</small>` : "";
      const feet = `<input type="number" name="feet${index}" aria-label="${esc(loc`${characterName(actor)}: feet from Ground Zero`)}" min="0" step="any" value="${row ? row.ring * increment : ""}" class="w-2" />`;
      const route = fieldsMarkup([
        {
          select: `route${index}`,
          label: loc`Direct path`,
          selected: blocked ? "blocked" : "clear",
          options: [
            ["clear", loc`No blocking cover`],
            ["blocked", loc`Cover stopped blast`],
            ["breached", loc`Cover failed Damage save`]
          ]
        },
        {
          details: loc`Cover evidence`,
          fields: [{ text: `coverNote${index}`, label: loc`Cover and save result`, maxlength: 2048 }]
        }
      ]);
      return [
        `<tr><td><label><input type="checkbox" name="hit${index}"${row && !blocked ? " checked" : ""} /> ${name}</label>`,
        `${positions}${wall}</td>`,
        `<td>${feet}</td><td>${row ? row.damage : ""}</td><td>${route}</td></tr>`
      ].join("");
    })
    .join("");
}

export function blastGeometryFields() {
  return fieldsMarkup([
    raw(
      `<label>${loc`Blast shape`} <select name="shape"><option value="circle">${loc`Circle`}</option><option value="cone">${loc`90-degree cone`}</option></select></label>`
    ),
    raw(
      `<label>${loc`Increments the space cuts off`} <input name="containedIncrements" type="number" min="0" max="20" step="1" value="0" class="w-2" /></label>`
    ),
    raw(
      `<label>${loc`Constitution of a character covering it`} <input name="smothered" type="number" min="0" max="60" step="1" value="0" class="w-2" /></label>`
    ),
    {
      check: "routeConfirmed",
      label: loc`The GC confirms the selected targets are inside the shape, with direct paths and all character or scenery cover accounted for`,
      agreed: true
    },
    raw(`<p class="hint">`),
    raw(
      loc`Blast travels in straight lines and stops at cover that passes its Damage save. A confined space adds 2d6 per increment cut off; a character smothering it removes their Constitution first (p.343). Each character then saves.`
    ),
    raw(`</p>`)
  ]);
}
