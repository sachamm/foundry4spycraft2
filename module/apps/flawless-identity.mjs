import { optionsMarkup, raw } from "./dialog-kit.mjs";
import { characterName } from "../rules/token-numbers.mjs";
/** Flawless Identity on the Main tab: recording identities and slipping in and out of them (p.209). */
import { esc } from "../html.mjs";
import { refuse } from "../error-notices.mjs";
import { enterIdentityPlan, identityLimit, IDENTITY_POWER_RATING } from "../rules/flawless-identity.mjs";
import { loc } from "../i18n.mjs";
import { tokenNumber } from "./token-labels.mjs";

/** Add or edit an identity. */
export async function editIdentity(actor, id = "") {
  if (!actor.isOwner) return null;
  const list = [...(actor.system.identities ?? [])],
    current = list.find(r => r.id === id);
  if (!current && list.length >= identityLimit(actor.system))
    return refuse(loc`Your starting action dice limit how many identities you keep.`);
  const input = await foundry.applications.api.DialogV2.input({
    window: { title: current ? loc`Edit identity` : loc`New identity` },
    rejectClose: false,
    content: optionsMarkup({
      fields: [
        {
          note: loc`Identities are set when the feat is gained and replaced only during an Intel Phase. Each is documented like a cover identity of Power Rating ${IDENTITY_POWER_RATING} (p.209).`
        },
        raw(`<label>${loc`Name`} <input name="name" maxlength="200" value="${esc(current?.name)}" /></label>`),
        raw(
          `<label>${loc`Profession focus`} <input name="professionFocus" maxlength="200" value="${esc(current?.professionFocus)}" /></label>`
        ),
        raw(
          `<label>${loc`Interest`} <input name="interest1" maxlength="200" value="${esc(current?.interests?.[0])}" /></label>`
        ),
        raw(
          `<label>${loc`Interest`} <input name="interest2" maxlength="200" value="${esc(current?.interests?.[1])}" /></label>`
        )
      ]
    })
  });
  if (!input) return null;
  const row = {
    id: current?.id ?? foundry.utils.randomID(),
    name: String(input.name ?? "").trim(),
    professionFocus: String(input.professionFocus ?? "").trim(),
    interests: [input.interest1, input.interest2].map(v => String(v ?? "").trim())
  };
  const next = current ? list.map(r => (r.id === row.id ? row : r)) : [...list, row];
  return actor.update({ "system.identities": next });
}

export async function removeIdentity(actor, id) {
  if (!actor.isOwner) return null;
  return actor.update({
    "system.identities": (actor.system.identities ?? []).filter(r => r.id !== id),
    ...(actor.system.activeIdentity === id ? { "system.activeIdentity": "" } : {})
  });
}

/** Getting into character: 1 minute and 1 action die. */
export async function enterIdentity(actor, id) {
  if (!actor.isOwner) return null;
  const plan = enterIdentityPlan(actor.system, id);
  return actor.spendActionDice(plan.cost, async () => {
    await actor.update({ "system.activeIdentity": id });
    return ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: esc(
        loc`${characterName(actor)} spends a minute and an action die getting into character as ${plan.identity.name} (Flawless Identity, p.209).`
      )
    });
  });
}

/** Returning to the character's own identity is a free action. */
export async function leaveIdentity(actor) {
  if (!actor.isOwner || !actor.system.activeIdentity) return null;
  await actor.update({ "system.activeIdentity": "" });
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: esc(loc`${characterName(actor)} drops the act and is themself again.`)
  });
}

/** The speaker line of a message from an agent in a cover identity: "Name (as Cover)". */
export function identitySpeakerAlias(alias, actor) {
  const cover = actor?.type === "agent" ? actor.system?.activeIdentityState?.name : "";
  if (!cover) return null;
  const base = alias || actor.name;
  return String(base).includes(cover) ? null : loc`${base} (as ${cover})`;
}

/** A token speaker's name with its number when other tokens on the scene share it ("Guard #2"), else null. */
export function numberedSpeakerAlias(alias, token) {
  const number = token ? tokenNumber(token) : "";
  if (!number || !alias || alias !== token.name) return null;
  return `${alias} ${number}`;
}

/**
 * Cards the agent posts while in character say so in their header, so the table sees whose face is on show; a card from
 * one of several same-named tokens carries that token's number, so the table can tell which guard rolled.
 */
export function installIdentitySpeaker() {
  Hooks.on("preCreateChatMessage", message => {
    const speaker = message.speaker ?? {};
    const scene = speaker.scene ? globalThis.game?.scenes?.get(speaker.scene) : null;
    const token = speaker.token ? scene?.tokens?.get(speaker.token) : null;
    const actor = speaker.actor ? globalThis.game?.actors?.get(speaker.actor) : null;
    const numbered = numberedSpeakerAlias(speaker.alias, token) ?? speaker.alias;
    const alias = identitySpeakerAlias(numbered, actor) ?? (numbered !== speaker.alias ? numbered : null);
    if (alias) message.updateSource({ "speaker.alias": alias });
  });
}
