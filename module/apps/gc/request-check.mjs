import { optionsMarkup, raw } from "../dialog-kit.mjs";
import { characterName } from "../../rules/token-numbers.mjs";
/**
 * Ask players for a skill check from the GC side (B-125). The GC picks the agents and the skill; the chat card that
 * follows carries a roll button for each agent, shown to whoever owns that agent, which opens the agent's ordinary
 * skill roll. The DC stays with the GC: the card asks for the roll and the GC reads the totals.
 */
import { refuse } from "../../error-notices.mjs";
import { raiseOpenDialog, rollDialogKey, systemDialog } from "../dialog-theme.mjs";
import { esc } from "../../html.mjs";
import { loc } from "../../i18n.mjs";
import { teamActors } from "./state.mjs";
import { announce } from "../../announcements.mjs";
import { noteAnnouncedCard, shortcutLabel } from "../keybindings.mjs";
import { REQUEST_WINDOW_MS, requestOf, requestTakesKey } from "./request-state.mjs";
import { skipDialog } from "../remembered-choices.mjs";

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
          // The request's own id: each answering roll names it, and the card reads who has rolled from those rolls.
          id: foundry.utils.randomID(),
          skill: skill.key,
          skillName: skill.name,
          actorUuids: rollers.map(roller => roller.uuid),
          ...(team ? { team: input.mode } : {})
        }
      }
    }
  });
}

/* -------------------------------------------- */
/*  Answering a request                          */
/* -------------------------------------------- */

export { REQUEST_WINDOW_MS, requestOf, requestTakesKey };

/**
 * Who has rolled for a request, read from the roll cards that name it. The GC wrote the request card, so a player's
 * client never changes it: the roll's own card carries the request's id and its agent, with or without a GC
 * connected (docs/design/player-experience.md §6.3).
 * @returns {Map<string, object>} the roll card by the agent's uuid
 */
export function requestRolls(message, messages = globalThis.game?.messages ?? []) {
  const request = requestOf(message),
    rolled = new Map();
  if (!request?.id) return rolled;
  const asked = new Set(request.actorUuids ?? []);
  for (const other of messages) {
    const check = other?.flags?.spycraft2;
    if (check?.checkRequestId !== request.id || !asked.has(check.actorUuid)) continue;
    if (!rolled.has(check.actorUuid)) rolled.set(check.actorUuid, other);
    // A team check has one roll. Should two tied members post at the same moment, the first card in the log is the
    // team's on every client, and the other says under its result that it does not count (supersededTeamRoll).
    if (request.team) break;
  }
  return rolled;
}

/**
 * A team check's second roll: two tied members on different clients can each post one in the same instant, before
 * either has the other's card. The first in the log is the team's; this returns that card when `message` is a later
 * roll for the same team request, so the later one can say that it does not count. Null for any other card.
 */
export function supersededTeamRoll(message, messages = globalThis.game?.messages ?? []) {
  const id = message?.flags?.spycraft2?.checkRequestId;
  if (!id) return null;
  const all = [...messages],
    card = all.find(other => requestOf(other)?.id === id);
  if (!requestOf(card)?.team) return null;
  const first = [...requestRolls(card, all).values()][0];
  return first && first !== message && first.id !== message.id ? first : null;
}

/**
 * Each requested agent's place on the card: rolled, still asked, or released because a team check has its one roll.
 * @returns {{uuid: string, actor: object|null, name: string, rolled: boolean, open: boolean}[]}
 */
export function requestStatus(
  message,
  { messages = globalThis.game?.messages ?? [], actorFor = uuid => globalThis.fromUuidSync?.(uuid) } = {}
) {
  const request = requestOf(message);
  if (!request) return [];
  const rolls = requestRolls(message, messages),
    teamDone = !!request.team && rolls.size > 0;
  return (request.actorUuids ?? []).map(uuid => {
    let actor;
    try {
      actor = actorFor(uuid) ?? null;
    } catch {
      actor = null;
    }
    const rolled = rolls.has(uuid);
    return {
      uuid,
      actor,
      name: actor ? characterName(actor) : (rolls.get(uuid)?.speaker?.alias ?? ""),
      rolled,
      open: !rolled && !teamDone
    };
  });
}

/** The line that replaces an agent's roll button once that agent has rolled. */
export const rolledLine = name => loc`✓ Rolled by ${name} — GC reads the result against the DC`;

/**
 * Rolls opened from a request and not yet posted or closed, each with the key of its dialog: a second press brings
 * that dialog to the front instead of opening another.
 */
const answering = new Map();

/** Open the requested roll for one agent. Shift (or the player's swapped setting) rolls it straight away. */
export async function answerCheckRequest(message, actor, event = null) {
  const request = requestOf(message);
  // Why this agent cannot answer now, or null. Read from the cards as they stand each time it is asked.
  const refusal = () => {
    const row = request ? requestStatus(message).find(entry => entry.uuid === actor?.uuid) : null;
    if (!row || actor?.type !== "agent" || actor.isOwner !== true)
      return loc`That check request no longer waits for this agent.`;
    if (row.rolled) return loc`${characterName(actor)} has already rolled this check.`;
    if (!row.open) return loc`The team's roll for this check is already made.`;
    return null;
  };
  const closed = refusal();
  if (closed) return refuse(closed);
  // One answer at a time: for each agent, and for a team check for the whole team, since it has a single roll.
  const key = `${request.id ?? message.id}:${request.team ? "team" : actor.uuid}`;
  if (answering.has(key)) {
    // The open dialog comes forward. With none to show (the roll is on its way to the chat), a line says so.
    if (!raiseOpenDialog(answering.get(key)))
      ui.notifications.info(
        request.team
          ? loc`The team's roll for this check is already open.`
          : loc`The roll for this check is already open for ${characterName(actor)}.`
      );
    return null;
  }
  const options = {
    ...(skipDialog(event) ? { quick: true } : {}),
    // Asked again once the dialog is answered: a tied teammate may have made the team's one roll meanwhile.
    ...(request.id ? { checkRequestId: request.id, checkRequestRefusal: refusal } : {})
  };
  answering.set(key, options.quick ? "" : rollDialogKey("skill", actor, request.skill, options));
  try {
    return await actor.rollSkill(request.skill, null, options);
  } finally {
    answering.delete(key);
  }
}

/**
 * Checks the GC asked this agent for and it has not rolled, newest first, for the sheet's standing line on Play.
 * @returns {{messageId: string, skillName: string, label: string, run: Function}[]}
 */
export function waitingCheckRequests(
  actor,
  { user = globalThis.game?.user, messages = globalThis.game?.messages, now = Date.now() } = {}
) {
  if (!actor?.uuid || actor.type !== "agent" || !actor.isOwner || user?.isGM) return [];
  const all = [...(messages ?? [])],
    waiting = [];
  for (const message of [...all].reverse()) {
    const request = requestOf(message);
    // A card from before requests carried an id cannot tell when it has been rolled: it stays a chat button only.
    if (!request?.id || !(request.actorUuids ?? []).includes(actor.uuid)) continue;
    if ((Number(message.timestamp) || now) < now - REQUEST_WINDOW_MS) break;
    if (message.visible === false) continue;
    const row = requestStatus(message, { messages: all, actorFor: uuid => (uuid === actor.uuid ? actor : null) }).find(
      entry => entry.uuid === actor.uuid
    );
    if (!row?.open) continue;
    waiting.push({
      messageId: message.id,
      // When the hour is up and this stops being a standing step: a sheet left idle redraws then (requestLineExpiry).
      expiresAt: (Number(message.timestamp) || now) + REQUEST_WINDOW_MS,
      skillName: request.skillName,
      label: loc`Roll ${request.skillName}`,
      run: event => answerCheckRequest(message, actor, event)
    });
  }
  return waiting;
}

/**
 * How long until the first of these standing request lines has had its hour, in milliseconds, or null with none
 * waiting. A sheet nobody touches is not redrawn by anything else, so it sets one timer from this.
 */
export function requestLineExpiry(waiting = [], now = Date.now()) {
  const ends = waiting.map(entry => Number(entry?.expiresAt)).filter(Number.isFinite);
  return ends.length ? Math.max(0, Math.min(...ends) - now) : null;
}

/** The notice an owning player gets when a request arrives, or null when none of the agents asked is theirs. */
export function requestNotice(message, { user = globalThis.game?.user, actorFor, key = "" } = {}) {
  const request = requestOf(message);
  if (!request || !user || user.isGM) return null;
  const mine = requestButtons(request, actorFor ?? (uuid => globalThis.fromUuidSync?.(uuid)));
  if (!mine.length) return null;
  const who = mine.map(({ actor }) => characterName(actor)).join(", ");
  return key
    ? loc`The GC asks ${who} for a ${request.skillName} check. Press ${key}, or roll it from the card in Chat or the Play tab.`
    : loc`The GC asks ${who} for a ${request.skillName} check. Roll it from the card in Chat or the Play tab.`;
}

/** The roll buttons and rolled lines under a request card (the `renderChatMessageHTML` hook). */
export function renderCheckRequest(message, html) {
  const request = requestOf(message);
  if (!request) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  const content = root?.querySelector(".message-content");
  if (!content) return;
  content.querySelector("[data-spycraft2-check-request]")?.remove();
  const rows = requestStatus(message);
  const holder = document.createElement("div");
  holder.className = "spycraft2 chat-note sc2-check-request";
  holder.dataset.spycraft2CheckRequest = "";
  const gm = globalThis.game?.user?.isGM === true;
  let lead = true;
  for (const { uuid, actor, name, rolled, open } of rows) {
    if (rolled) {
      const line = document.createElement("p");
      line.className = "sc2-request-rolled";
      line.textContent = rolledLine(name || loc`an agent`);
      holder.append(line);
      continue;
    }
    if (!open || actor?.isOwner !== true || actor.type !== "agent") continue;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = loc`Roll ${request.skillName}: ${characterName(actor)}`;
    button.dataset.checkRequestId = request.id ?? "";
    button.dataset.actorUuid = uuid;
    // A player's own button is the card's next step, which the shortcut presses; the GC's key never rolls for an
    // agent, so the GC's copy is an ordinary button.
    if (!gm && requestTakesKey(message)) {
      button.dataset.rollControl = "answerCheckRequest";
      button.className = lead ? "sc2-primary-action" : "sc2-action";
      lead = false;
    } else if (!gm) button.className = "sc2-action";
    button.addEventListener("click", async event => {
      event.preventDefault();
      // The button stays live while its roll is open: a second press brings that dialog back to the front, and
      // answerCheckRequest lets only one answer through.
      try {
        await answerCheckRequest(message, actor, event);
      } catch (error) {
        refuse(error.message);
      }
    });
    holder.append(button);
  }
  if (holder.childElementCount) content.append(holder);
}

/** The line under a team check's second roll, naming the roll that stands (the `renderChatMessageHTML` hook). */
export function renderSupersededTeamRoll(message, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const content = root?.querySelector(".message-content");
  if (!content) return;
  content.querySelector("[data-spycraft2-team-extra]")?.remove();
  const first = supersededTeamRoll(message);
  if (!first) return;
  const line = document.createElement("p");
  line.className = "spycraft2 chat-note sc2-request-extra";
  line.dataset.spycraft2TeamExtra = "";
  // Named as the request card names who rolled.
  let roller;
  try {
    roller = globalThis.fromUuidSync?.(first.flags?.spycraft2?.actorUuid) ?? null;
  } catch {
    // An agent that is gone is named as its card names it.
    roller = null;
  }
  const who = roller ? characterName(roller) : (first.speaker?.alias ?? "");
  line.textContent = who
    ? loc`The team's roll for this check was already made by ${who}. This roll does not count.`
    : loc`The team's roll for this check was already made. This roll does not count.`;
  content.append(line);
}

/** Draw a card again where it is shown, without writing to it. */
function redrawCard(message) {
  for (const log of [globalThis.ui?.chat, globalThis.ui?.chat?.popout])
    Promise.resolve(log?.updateMessage?.(message)).catch(() => null);
}

/** Redraw the open sheets of the agents a request names, so the standing line on Play follows the cards. */
function redrawSheets(request) {
  for (const uuid of request?.actorUuids ?? []) {
    try {
      const sheet = globalThis.fromUuidSync?.(uuid)?.sheet;
      if (sheet?.rendered) sheet.render();
    } catch {
      // An agent that is gone has no sheet to redraw.
    }
  }
}

export function installCheckRequests() {
  Hooks.on("renderChatMessageHTML", renderCheckRequest);
  Hooks.on("renderChatMessageHTML", renderSupersededTeamRoll);
  // A request that arrives is said aloud to the players it asks, and its card is the one the shortcut presses.
  Hooks.on("createChatMessage", message => {
    const request = requestOf(message);
    if (!request) return;
    const text = requestNotice(message, { key: shortcutLabel("cardPrimary") });
    if (text) {
      noteAnnouncedCard(message.id);
      ui.notifications.info(text);
      announce(text);
    }
  });
  // A roll that answers a request, or one taken back, changes what the request card and the Play tab show.
  const follow = message => {
    const request = requestOf(message);
    if (request) return redrawSheets(request);
    const id = message?.flags?.spycraft2?.checkRequestId;
    if (!id) return;
    const card = [...(globalThis.game?.messages ?? [])].find(other => requestOf(other)?.id === id);
    if (!card) return;
    redrawCard(card);
    // A team check's other rolls say which of them stands, and that changes when one arrives or is taken back.
    if (requestOf(card).team)
      for (const other of globalThis.game?.messages ?? [])
        if (other !== message && other?.flags?.spycraft2?.checkRequestId === id) redrawCard(other);
    redrawSheets(requestOf(card));
  };
  Hooks.on("createChatMessage", follow);
  Hooks.on("deleteChatMessage", follow);
}
