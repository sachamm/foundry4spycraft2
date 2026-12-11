import { optionsMarkup, raw } from "../dialog-kit.mjs";
import { characterName } from "../../rules/token-numbers.mjs";
/**
 * Ask players for a skill check from the GC side (B-125). The GC picks the agents and the skill; the chat card that
 * follows carries a roll button for each agent, shown to whoever owns that agent, which opens the agent's ordinary
 * skill roll. The DC stays with the GC: the card asks for the roll and the GC reads the totals.
 */
import { refuse } from "../../error-notices.mjs";
import { systemDialog } from "../dialog-theme.mjs";
import { esc } from "../../html.mjs";
import { loc } from "../../i18n.mjs";
import { teamActors } from "./state.mjs";

const skills = () =>
  Object.values(globalThis.CONFIG?.SPYCRAFT?.skills ?? {}).sort((a, b) => a.name.localeCompare(b.name));

/** The card's text: who is asked for which check, with the GC's note if any. */
export function requestText({ skillName, names, note = "" }) {
  const who = names.join(", ");
  return note
    ? loc`The GC asks ${who} for a ${skillName} check: ${note}`
    : loc`The GC asks ${who} for a ${skillName} check.`;
}

/**
 * Who makes a team check (p.91): the highest skill bonus when one success serves the team, the lowest when every
 * member must succeed. Ties are all returned, since the team chooses among them.
 * @param {{uuid: string, name: string, bonus: number}[]} members
 * @param {"highest"|"lowest"} mode
 */
export function teamCheckRollers(members, mode) {
  const rated = (members ?? []).filter(member => Number.isFinite(member?.bonus));
  if (!rated.length) return [];
  const bonuses = rated.map(member => member.bonus),
    target = mode === "lowest" ? Math.min(...bonuses) : Math.max(...bonuses);
  return rated.filter(member => member.bonus === target);
}

/** The card's text for a team check: who rolls for the team, and why. */
export function teamRequestText({ skillName, names, mode, note = "" }) {
  const who = names.join(loc` or `),
    line =
      mode === "lowest"
        ? loc`Team ${skillName} check, every member must succeed: ${who} rolls for the team, with the lowest bonus (p.91).`
        : loc`Team ${skillName} check, one success serves all: ${who} rolls for the team, with the highest bonus (p.91).`;
  return note ? `${line} ${note}` : line;
}

/** The roll buttons this user may press on a request card: one per requested agent they own. */
export function requestButtons(request, actorFor) {
  return (request?.actorUuids ?? [])
    .map(uuid => actorFor(uuid))
    .filter(actor => actor?.isOwner && actor.type === "agent")
    .map(actor => ({ actor, label: loc`Roll ${request.skillName}: ${characterName(actor)}` }));
}

export async function requestSkillCheck() {
  if (!game.user?.isGM) return refuse(loc`Only the GC asks for checks.`);
  const agents = teamActors();
  if (!agents.length) return refuse(loc`There is no agent to ask. Add the team on the mission screen first.`);
  const input = await systemDialog.input({
    window: { title: loc`Ask for a skill check` },
    rejectClose: false,
    ok: { label: loc`Ask` },
    content: optionsMarkup({
      fields: [
        raw(`<fieldset><legend>`),
        raw(loc`Agents`),
        raw(`</legend>`),
        raw(
          agents
            .map(
              actor =>
                `<label><input type="checkbox" name="agent-${esc(actor.id)}" checked /> ${esc(characterName(actor))}</label>`
            )
            .join("")
        ),
        raw(`</fieldset>`),
        {
          select: "skill",
          label: loc`Skill`,
          optionsHtml: raw(
            skills()
              .map(skill => `<option value="${esc(skill.key)}">${esc(skill.name)}</option>`)
              .join("")
          )
        },
        {
          select: "mode",
          label: loc`Who rolls`,
          options: [
            ["each", loc`Each agent ticked`, loc`Every ticked agent rolls individually.`],
            ["highest", loc`Team check (highest)`, loc`One success serves all; the highest bonus rolls.`],
            ["lowest", loc`Team check (lowest)`, loc`Every member must succeed; the lowest bonus rolls.`]
          ]
        },
        { text: "note", label: loc`Note for the players (optional)`, maxlength: 200 },
        raw(`<p class="hint">`),
        raw(
          loc`Each agent's owner gets a button on the card that opens the usual roll. Keep the DC to yourself and read the totals.`
        ),
        raw(`</p>`)
      ]
    })
  });
  if (!input) return null;
  const chosen = agents.filter(actor => input[`agent-${actor.id}`]);
  if (!chosen.length) return refuse(loc`Tick at least one agent.`);
  const skill = globalThis.CONFIG?.SPYCRAFT?.skills?.[input.skill];
  if (!skill) return refuse(loc`Choose a skill from the list.`);
  const note = String(input.note ?? "").trim(),
    team = ["highest", "lowest"].includes(input.mode),
    // A team check is one roll, by the member the rule names; a tie leaves the choice to the team.
    rollers = team
      ? teamCheckRollers(
          chosen.map(actor => ({
            uuid: actor.uuid,
            name: actor.name,
            bonus: Number(actor.system.skillTotals?.[skill.key]?.total)
          })),
          input.mode
        )
      : chosen.map(actor => ({ uuid: actor.uuid, name: actor.name }));
  if (!rollers.length) return refuse(loc`None of the agents ticked has a bonus to read for that skill.`);
  const names = rollers.map(roller => roller.name);
  return ChatMessage.create({
    content: `<p>${esc(
      team
        ? teamRequestText({ skillName: skill.name, names, mode: input.mode, note })
        : requestText({ skillName: skill.name, names, note })
    )}</p>`,
    flags: {
      spycraft2: {
        checkRequest: {
          skill: skill.key,
          skillName: skill.name,
          actorUuids: rollers.map(roller => roller.uuid),
          ...(team ? { team: input.mode } : {})
        }
      }
    }
  });
}

/** The roll buttons under a request card (the `renderChatMessageHTML` hook). */
export function renderCheckRequest(message, html) {
  const request = message.flags?.spycraft2?.checkRequest;
  if (!request) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  const content = root?.querySelector(".message-content");
  if (!content || content.querySelector("[data-spycraft2-check-request]")) return;
  const buttons = requestButtons(request, uuid => globalThis.fromUuidSync?.(uuid));
  if (!buttons.length) return;
  const holder = document.createElement("div");
  holder.className = "spycraft2 chat-note";
  holder.dataset.spycraft2CheckRequest = "";
  for (const { actor, label } of buttons) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", async event => {
      event.preventDefault();
      button.disabled = true;
      try {
        await actor.rollSkill(request.skill);
      } catch (error) {
        refuse(error.message);
      } finally {
        button.disabled = false;
      }
    });
    holder.append(button);
  }
  content.append(holder);
}

export function installCheckRequests() {
  Hooks.on("renderChatMessageHTML", renderCheckRequest);
}
