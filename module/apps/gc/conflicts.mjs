/** Dramatic Conflict tracker (pp.363–388): the GC runs each Conflict round through a short series of dialogs. */
import { esc } from "../../html.mjs";
import { refuse, decline, refuseOrThrow, Refusal } from "../../error-notices.mjs";
import {
  CONFLICT_TYPES,
  startConflict,
  availableStrategies,
  chooseStrategy,
  strategyModifier,
  resolveCheck,
  advantageOptions,
  chooseAdvantages,
  nextRound,
  concede,
  adjustLead,
  conflictSummary,
  CONFLICT_FEATS,
  photoFinish,
  useConflictFeat,
  declarePace,
  guessStrategy,
  instinctPenalty,
  roomFeatFor,
  easedRoom,
  crashOut,
  bailOutCrash,
  bailOutEndCrash,
  chainBlocker,
  chainBehind,
  conflictRoom,
  ROOM_GRADES
} from "../../rules/gc/conflict.mjs";
import {
  requireGC,
  getConflicts,
  publicConflicts,
  saveConflict,
  saveConflicts,
  getOrganizations,
  syncConflictSecrets,
  conflictPicksUnread
} from "./state.mjs";
import { conflictRatings } from "../../rules/gc/organization.mjs";
import {
  MANEUVERING_ROOM,
  chaseScale,
  leadDistance,
  participantRatings,
  smashAfterWin,
  smashEligible,
  smashRangeLead,
  smashState,
  spendSmash,
  startingLead
} from "../../rules/chase.mjs";
import { crashVehicle, spendFuel } from "../vehicle-play.mjs";
import { systemDialog } from "../dialog-theme.mjs";
import { recentResultsHint } from "../opposed-checks.mjs";
import { countNoun, loc } from "../../i18n.mjs";
import { cancelButton, formValues } from "../dialog-kit.mjs";
import { gcAsk, gcOptions as options, gcSay, signed } from "./ui.mjs";
import {
  strategyChoiceContent,
  installStrategyChoice,
  validateStrategyChoice,
  STRATEGY_QUERY,
  STRATEGY_TIMEOUT_MS
} from "../conflict-choice.mjs";
import { characterName } from "../../rules/token-numbers.mjs";

const ask = (title, content, ok, extra = {}) => gcAsk(title, content, ok, extra);
const say = (content, whisper = false) => gcSay(content, { whisper, alias: loc`Dramatic Conflict` });
const sideName = (conflict, side) => conflict[side].name || (side === "predator" ? "Predator" : "Prey");
const strategy = (conflict, side) =>
  CONFLICT_TYPES[conflict.type].strategies.find(entry => entry.id === conflict[side].strategy);

/** Chase participant from an actor: a vehicle supplies its ratings; a character runs on foot. */
const chaseSource = uuid => {
  const actor = uuid ? fromUuidSync(uuid) : null;
  return actor ? { actor, kind: actor.type === "vehicle" ? "vehicle" : "foot", system: actor.system } : null;
};
const mergedActors = (types, extra = []) => {
  const seen = new Set();
  const list = [];
  for (const actor of [...(extra ?? []), ...(globalThis.game?.actors ?? [])]) {
    if (!actor?.uuid || !types.includes(actor.type) || seen.has(actor.uuid)) continue;
    seen.add(actor.uuid);
    list.push(actor);
  }
  return list;
};
const chaseActorOptions = (extra = []) => [
  ["", loc`Enter ratings manually`],
  ...mergedActors(["vehicle", "agent", "npc"], extra)
    .sort((a, b) => (a.type === "vehicle" ? 0 : 1) - (b.type === "vehicle" ? 0 : 1) || a.name.localeCompare(b.name))
    .map(a => [a.uuid, a.type === "vehicle" ? characterName(a) : loc`${characterName(a)} (on foot)`])
];
/** A character to link to a side of any conflict, so its player chooses that side's Strategy on their own screen. */
const participantOptions = (extra = []) => [
  ["", loc`Not linked`],
  ...mergedActors(["agent", "npc"], extra)
    .sort((a, b) => (a.type === "agent" ? 0 : 1) - (b.type === "agent" ? 0 : 1) || a.name.localeCompare(b.name))
    .map(a => [a.uuid, characterName(a)])
];
/** The tracked chase feats a participant has: a vehicle's driver supplies them, a character their own. */
const participantFeats = uuid => {
  const actor = uuid ? fromUuidSync(uuid) : null,
    person = actor?.type === "vehicle" ? (actor.system.driver ? fromUuidSync(actor.system.driver) : null) : actor;
  return (person?.system?.activeFeatNames ?? []).filter(feat => CONFLICT_FEATS.includes(feat));
};
const featBoxes = (side, ticked, feats = CONFLICT_FEATS) =>
  `<p>${feats
    .map(
      feat =>
        `<label><input type="checkbox" name="${side}Feat-${esc(feat)}"${ticked.includes(feat) ? " checked" : ""} /> ${esc(feat)}</label>`
    )
    .join(" ")}</p>`;
const tickedFeats = (input, side) => CONFLICT_FEATS.filter(feat => input[`${side}Feat-${feat}`] === true);
const roomRows = () =>
  Object.entries(MANEUVERING_ROOM).map(([key, r]) => [
    key,
    loc`${r.label} (×${r.speedFactor} speed, +${r.topMphBonus} fastest, Crisis DC ${r.crisisDC})`
  ]);

/** Current chase ratings and scale for a stored chase. */
function chaseState(conflict) {
  const chase = conflict.chase;
  if (!chase) return null;
  const predator = chaseSource(chase.predator),
    prey = chaseSource(chase.prey);
  const ratings = {
    predator: predator ? participantRatings(predator) : null,
    prey: prey ? participantRatings(prey) : null
  };
  const scale = chaseScale(chase.room, ratings.predator ?? {}, ratings.prey ?? {});
  return { predator, prey, ratings, scale };
}
const chaseLine = (conflict, state) => {
  const r = state.scale,
    distance = leadDistance(conflict.lead, r.leadFeet),
    smash = smashState(conflict.chase?.smash);
  const smashText = smash
    ? ` ${"· " + loc`${esc(sideName(conflict, smash.side))} holds`} <b>${loc`${smash.points} Smash`}</b> ${loc`(attacks on them use Lead ${smashRangeLead(conflict.lead, smash)} for range)`}`
    : "";
  const eased = ["predator", "prey"]
    .map(side => {
      const source = state[side],
        feat = roomFeatFor(
          conflict[side]?.feats ?? [],
          source && { kind: source.kind, vehicleClass: source.system?.vehicleClass }
        ),
        key = conflict.chase?.room,
        room = MANEUVERING_ROOM[easedRoom(key)];
      return feat
        ? loc` · ${esc(sideName(conflict, side))} (${esc(feat)}) treats it as ${room.label}${easedRoom(key) !== key ? loc` (Crisis DC ${room.crisisDC})` : ""} and has +2 on checks and saves from a Crisis Advantage`
        : "";
    })
    .join("");
  return `Maneuvering Room ${r.room.label} (Crisis DC ${r.crisisDC})${eased}${distance !== null ? loc` · ${distance.toLocaleString("en-US")} ft. apart (${r.leadFeet} ft. per Lead)` : ""}${r.speedMph !== null ? ` · chase speed ${r.speedMph} MPH` : ""}${r.fastest ? loc` · ${esc(sideName(conflict, r.fastest))} has the fastest vehicle (+${r.topMphBonus})` : ""}${r.mismatched ? ` · <b>${loc`mismatched scales: settle with one opposed check`}</b>` : ""}${smashText}`;
};

/** Choose a recorded organization for either side, so its Ratings fill the Conflict's rating fields. */
function organizationPickers() {
  const rows = Object.entries(getOrganizations()).map(([id, org]) => [id, org.name || id]);
  if (!rows.length) return "";
  const pick = () => `<option value="">${esc(loc`None`)}</option>${options(rows, "")}`;
  return `<fieldset><legend>${loc`Organization Ratings (Infiltration, Manhunt, Seduction)`}</legend>
      <label>${loc`Predator organization`} <select name="predatorOrganization">${pick()}</select></label>
      <label>${loc`Prey organization`} <select name="preyOrganization">${pick()}</select></label></fieldset>`;
}

/** Running chases a new pair can be chained behind (p.365). */
const chainRows = () =>
  Object.entries(getConflicts())
    .filter(([, conflict]) => conflict.type === "chase" && !conflict.winner)
    .map(([id, conflict]) => [id, conflict.name]);

/**
 * Suggest Predator and Prey participants from tokens currently on the viewed map (controlled → Predator,
 * targeted → Prey, falling back to distinct eligible scene tokens). Suggestions are never auto-committed.
 */
export function suggestMapParticipants({
  type = "chase",
  tokens = null,
  selectedTokens = null,
  targetedTokens = null
} = {}) {
  const allowed = type === "chase" ? ["vehicle", "agent", "npc"] : ["agent", "npc"];
  const eligible = list => {
    const out = [];
    const seen = new Set();
    for (const token of list ?? []) {
      const actor = token?.actor;
      if (!actor?.uuid || !allowed.includes(actor.type) || seen.has(actor.uuid)) continue;
      seen.add(actor.uuid);
      out.push(actor);
    }
    return out;
  };
  const controlled = eligible(selectedTokens ?? globalThis.canvas?.tokens?.controlled ?? []);
  const targeted = eligible(targetedTokens ?? [...(globalThis.game?.user?.targets ?? [])]);
  const onScene = eligible(tokens ?? [...(globalThis.canvas?.scene?.tokens ?? [])]);
  const preferredPrey = targeted[0] ?? null;
  const predator = controlled[0] ?? onScene.find(a => a.uuid !== preferredPrey?.uuid) ?? onScene[0] ?? null;
  const prey =
    targeted.find(a => a.uuid !== predator?.uuid) ??
    controlled.find(a => a.uuid !== predator?.uuid) ??
    onScene.find(a => a.uuid !== predator?.uuid) ??
    null;
  return {
    predatorUuid: predator?.uuid ?? "",
    preyUuid: prey?.uuid ?? "",
    predatorName: predator ? characterName(predator) : "",
    preyName: prey ? characterName(prey) : "",
    suggested: !!(predator || prey),
    actors: [predator, prey, ...onScene].filter(Boolean),
    mapActors: onScene.map(a => ({ uuid: a.uuid, name: characterName(a), type: a.type }))
  };
}

/**
 * Exact stage, private-pick receipt count (zero secret values), active alerts, next legal verb, and expected
 * revision for a conflict — used by the Play row and post-reconnect resume.
 */
export function conflictResumeState(conflict, allConflicts = {}, id = "", pub = null) {
  const revision = Number(conflict?.revision) || 0;
  const predatorDone = !!(conflict?.sealed?.predator || conflict?.predator?.strategy || pub?.predatorStrategySubmitted);
  const preyDone = !!(conflict?.sealed?.prey || conflict?.prey?.strategy || pub?.preyStrategySubmitted);
  const picksCount = (predatorDone ? 1 : 0) + (preyDone ? 1 : 0);
  const alerts = [];
  const group = conflict?.chain?.group;
  const owingChain = Object.keys(allConflicts).find(
    key => allConflicts[key]?.chainCrash && (key === id || (group && allConflicts[key].chain?.group === group))
  );
  if (owingChain) alerts.push(loc`Chain crash pending`);
  const blockerId = id ? chainBlocker(allConflicts, id) : null;
  if (blockerId) alerts.push(loc`Waiting on ${allConflicts[blockerId]?.name ?? blockerId}`);
  if (conflict?.pendingCrash) alerts.push(loc`Crash pending`);
  if (conflict?.pendingFuel) alerts.push(loc`Fuel pending`);
  if (id && conflictPicksUnread(id)) alerts.push(loc`Hidden picks offline`);

  if (owingChain) {
    return {
      revision,
      stage: "chainCrash",
      stageLabel: loc`Chain crash pending`,
      picksCount,
      alerts,
      nextVerb: loc`Finish chain crash`,
      canAdvance: true
    };
  }
  if (conflict?.pendingCrash) {
    return {
      revision,
      stage: "pendingCrash",
      stageLabel: loc`Crash pending`,
      picksCount,
      alerts,
      nextVerb: loc`Resolve crash`,
      canAdvance: true
    };
  }
  if (conflict?.pendingFuel) {
    return {
      revision,
      stage: "pendingFuel",
      stageLabel: loc`Fuel pending`,
      picksCount,
      alerts,
      nextVerb: loc`Charge fuel`,
      canAdvance: true
    };
  }
  if (conflict?.winner) {
    return {
      revision,
      stage: "ended",
      stageLabel: loc`Ended`,
      picksCount,
      alerts,
      nextVerb: "",
      canAdvance: false
    };
  }
  if (conflict?.step === "strategies") {
    return {
      revision,
      stage: "strategies",
      stageLabel: loc`Strategies (${picksCount}/2 chosen)`,
      picksCount,
      alerts,
      nextVerb:
        predatorDone && preyDone
          ? loc`Reveal Strategies`
          : predatorDone
            ? loc`Choose Prey Strategy`
            : loc`Choose Predator Strategy`,
      canAdvance: true
    };
  }
  if (conflict?.step === "check") {
    return {
      revision,
      stage: "check",
      stageLabel: loc`Opposed check`,
      picksCount,
      alerts,
      nextVerb: loc`Compare results`,
      canAdvance: true
    };
  }
  if (conflict?.step === "advantages") {
    return {
      revision,
      stage: "advantages",
      stageLabel: loc`Advantages`,
      picksCount,
      alerts,
      nextVerb: loc`Choose Advantages`,
      canAdvance: true
    };
  }
  return {
    revision,
    stage: "outside",
    stageLabel: loc`Outside actions`,
    picksCount,
    alerts,
    nextVerb: loc`Next round`,
    canAdvance: true
  };
}

export function conflictRows() {
  const all = getConflicts();
  const shared = publicConflicts();
  return Object.entries(all).map(([id, conflict]) => {
    const resume = conflictResumeState(conflict, all, id, shared[id]);
    const base = conflictSummary(conflict);
    const extraAlerts = resume.alerts.filter(alert => alert !== resume.stageLabel);
    const alertSuffix = extraAlerts.length ? ` · ${extraAlerts.join(" · ")}` : "";
    return {
      id,
      ...base,
      name: conflict.name,
      predator: sideName(conflict, "predator"),
      prey: sideName(conflict, "prey"),
      strategiesChosen: resume.picksCount,
      revision: resume.revision,
      stage: resume.stage,
      stageLabel: resume.stageLabel,
      alerts: resume.alerts,
      nextVerb: resume.nextVerb,
      rowSummary: `${conflict.name} · ${loc`Round ${conflict.round}`} · ${loc`Lead ${conflict.lead}`} · ${resume.stageLabel}${alertSuffix}`,
      // An ended conflict whose crash was interrupted can still be stepped on to finish it.
      canAdvance: !conflict.winner || !!conflict.pendingCrash || !!conflict.pendingFuel || !!conflict.chainCrash
    };
  });
}

/** Restore a setup page; Back keeps its values without requiring a valid final submission. */
function setupPage(draft, back = false, onRender = null) {
  let form;
  return {
    buttons: [
      cancelButton(),
      ...(back
        ? [{ action: "back", label: loc`Back`, callback: () => ({ back: true, values: formValues(form) }) }]
        : [])
    ],
    render: (event, app) => {
      const root = app?.element ?? event?.target;
      form = root?.querySelector?.("form") ?? (root?.matches?.("form") ? root : null);
      for (const field of form?.elements ?? []) {
        if (!Object.hasOwn(draft, field.name)) continue;
        if (field.type === "checkbox") field.checked = draft[field.name] === true;
        else field.value = draft[field.name];
      }
      const button = root?.querySelector?.('button[data-action="back"]');
      if (button) button.formNoValidate = true;
      onRender?.(root, form);
    }
  };
}

async function conflictSetup(firstDraft = {}, secondDraft = {}, previousKey = null) {
  const typeRows = Object.entries(CONFLICT_TYPES).map(([id, type]) => [id, type.name]);
  const initialType = firstDraft.type || typeRows[0]?.[0] || "chase";
  const chaseSuggested = suggestMapParticipants({ type: "chase" });
  const charSuggested = suggestMapParticipants({ type: "seduction" });
  const mapSuggested = initialType === "chase" ? chaseSuggested : charSuggested;
  const seededDraft = {
    ...(chaseSuggested.predatorUuid && !firstDraft.predatorActor ? { predatorActor: chaseSuggested.predatorUuid } : {}),
    ...(chaseSuggested.preyUuid && !firstDraft.preyActor ? { preyActor: chaseSuggested.preyUuid } : {}),
    ...(charSuggested.predatorUuid && !firstDraft.predatorCharacter
      ? { predatorCharacter: charSuggested.predatorUuid }
      : {}),
    ...(charSuggested.preyUuid && !firstDraft.preyCharacter ? { preyCharacter: charSuggested.preyUuid } : {}),
    ...firstDraft
  };
  const syncSetupScope = (root, form) => {
    const typeSelect = form?.elements?.type ?? root?.querySelector?.('select[name="type"]');
    const hintEl = root?.querySelector?.("[data-conflict-map-hint]");
    const update = () => {
      const kind = typeSelect?.value ?? "chase";
      const isChase = kind === "chase";
      const usesOrg = ["infiltration", "manhunt", "seduction"].includes(kind);
      for (const block of root?.querySelectorAll?.("[data-conflict-scope]") ?? []) {
        const scope = block.dataset.conflictScope;
        const hide =
          (scope === "chase" && !isChase) || (scope === "non-chase" && isChase) || (scope === "org" && !usesOrg);
        block.hidden = hide;
        if (block.tagName === "FIELDSET") block.disabled = hide;
        else for (const field of block.querySelectorAll("input,select,textarea")) field.disabled = hide;
      }
      if (hintEl) {
        const currentSuggested = suggestMapParticipants({ type: kind });
        hintEl.hidden = !currentSuggested.suggested;
        hintEl.textContent = currentSuggested.suggested
          ? loc`Suggested from the map: ${[currentSuggested.predatorName, currentSuggested.preyName].filter(Boolean).join(" vs. ")}. Confirm or change below.`
          : "";
      }
    };
    typeSelect?.addEventListener?.("change", update);
    update();
  };
  const first = await ask(
    loc`Start a Dramatic Conflict`,
    `
    <label>${loc`Type`} <select name="type">${options(typeRows)}</select></label>
    <label>${loc`Name`} <input name="name" placeholder="${loc`e.g. Rooftop pursuit`}" /></label>
    <label>${loc`Predator`} <input name="predator" /></label>
    <label>${loc`Prey`} <input name="prey" /></label>
    <p class="hint" data-conflict-map-hint${mapSuggested.suggested ? "" : " hidden"}>${mapSuggested.suggested ? esc(loc`Suggested from the map: ${[mapSuggested.predatorName, mapSuggested.preyName].filter(Boolean).join(" vs. ")}. Confirm or change below.`) : ""}</p>
    <div data-conflict-scope="org">${organizationPickers()}</div>
    <fieldset data-conflict-scope="non-chase"><legend>${loc`Linked characters`}</legend>
      <p class="hint">${loc`Optional. A linked agent's player chooses that side's Strategy in private.`}</p>
      <label>${loc`Predator character`} <select name="predatorCharacter">${options(participantOptions(charSuggested.actors), "")}</select></label>
      <label>${loc`Prey character`} <select name="preyCharacter">${options(participantOptions(charSuggested.actors), "")}</select></label>
    </fieldset>
    <fieldset data-conflict-scope="chase"><legend>${loc`Chase setup`}</legend>
      <label>${loc`Predator vehicle or character`} <select name="predatorActor">${options(chaseActorOptions(chaseSuggested.actors), "")}</select></label>
      <label>${loc`Prey vehicle or character`} <select name="preyActor">${options(chaseActorOptions(chaseSuggested.actors), "")}</select></label>
      <label>${loc`Maneuvering Room`} <select name="room">${options(roomRows(), "close")}</select></label>
      ${chainRows().length ? `<label>${loc`Chained behind`} <select name="chainBehind">${options([["", loc`Not chained`], ...chainRows()], "")}</select></label>` : ""}
    </fieldset>`,
    loc`Next`,
    { dialog: setupPage(seededDraft, false, syncSetupScope) }
  );
  if (!first) return null;
  // Changing a rating source starts a fresh ratings page; names alone do not discard entered ratings.
  const key = JSON.stringify([
    first.type,
    first.predatorActor,
    first.preyActor,
    first.predatorOrganization,
    first.preyOrganization,
    first.room
  ]);
  if (key !== previousKey) secondDraft = {};
  const rules = CONFLICT_TYPES[first.type];
  // A chase reads Acceleration, Turning and top MPH from the vehicles involved (pp.364–365).
  let chase = null,
    chaseNote = "",
    suggested = {};
  if (first.type === "chase" && (first.predatorActor || first.preyActor)) {
    chase = { room: first.room || "close", predator: first.predatorActor || "", prey: first.preyActor || "" };
    const state = chaseState({ chase, lead: 5 }),
      start = startingLead(chase.room, state.ratings.predator ?? {}, state.ratings.prey ?? {});
    suggested = { lead: start.lead, p: state.ratings.predator, q: state.ratings.prey };
    first.predator ||= characterName(state.predator?.actor);
    first.prey ||= characterName(state.prey?.actor);
    chaseNote = `<p><b>${loc`From the vehicles:`}</b> ${loc`starting Lead ${start.lead} (${start.rating} difference ${signed(start.difference)}). ${chaseLine({ ...{ lead: start.lead }, predator: { name: first.predator }, prey: { name: first.prey } }, state)}.`}</p>`;
  }
  // A linked character names its side when the GC left the name empty.
  const linked = side => (first.type === "chase" ? "" : first[`${side}Character`] || "");
  for (const side of ["predator", "prey"]) {
    const actor = linked(side) ? fromUuidSync(linked(side)) : null;
    if (actor) first[side] ||= characterName(actor);
  }
  // An organization's Ratings fill the Infiltration, Manhunt and Seduction ratings that name them (p.389).
  for (const [side, key] of [
    ["p", "predatorOrganization"],
    ["q", "preyOrganization"]
  ]) {
    const org = getOrganizations()[first[key]];
    if (!org) continue;
    suggested[side] = { ...conflictRatings(org), ...(suggested[side] ?? {}) };
    if (side === "p") first.predator ||= org.name;
    else first.prey ||= org.name;
  }
  const leadRows = (rules.startingLead?.rules ?? [])
    .map(rule => `<li>${esc(rule.when)}: ${rule.lead ?? esc(rule.formula ?? rule.result ?? "")}</li>`)
    .join("");
  const feats =
    first.type === "chase"
      ? CONFLICT_FEATS.filter(feat => !["Breaking Points", "Hold Out"].includes(feat))
      : first.type === "manhunt"
        ? ["Jackrabbit Start", "Relentless Pursuit"]
        : ["interrogation", "brainwashing"].includes(first.type)
          ? ["Breaking Points", "Hold Out"]
          : [];
  const sideFields = (side, prefix) => {
    const role = side === "predator" ? loc`Predator` : loc`Prey`;
    const label = first[side] ? loc`${first[side]} (${role})` : role;
    return `<fieldset><legend>${esc(label)}</legend>
    ${(rules.powerRatings ?? []).map((rating, i) => `<label data-conflict-rating>${esc(rating)} <input type="number" name="${prefix}${i}" value="${suggested[prefix]?.[rating] ?? 0}" /></label>`).join("")}
    ${feats.length ? `<details><summary>${loc`Conflict feats`}</summary>${featBoxes(prefix, participantFeats(chase?.[side]), feats)}</details>` : ""}</fieldset>`;
  };
  const second = await ask(
    loc`${rules.name}: starting Lead and ratings`,
    `
    <details><summary>${loc`Starting Lead guide`}</summary><p>${esc(rules.startingLead?.summary ?? "")}</p><ul>${leadRows}</ul></details>
    <p>${loc`Predator skill: ${esc(rules.predatorSkills.join("; "))}`}<br>${loc`Prey skill: ${esc(rules.preySkills.join("; "))}`}<br>${loc`Each round: ${esc(rules.roundTime)}`}</p>
    ${chaseNote}
    <label>${loc`Starting Lead (1–9)`} <input type="number" name="lead" min="1" max="9" value="${suggested.lead ?? rules.startingLead?.default ?? 5}" required /></label>
    <div class="sc2-conflict-sides">${sideFields("predator", "p")}${sideFields("prey", "q")}</div>
    ${["chase", "manhunt"].includes(first.type) ? `<p class="hint">${loc`Jackrabbit Start and Relentless Pursuit move the starting Lead by 2 after the value above.`}</p>` : ""}
    ${["interrogation", "brainwashing"].includes(first.type) ? `<p class="hint">${loc`Breaking Points and Hold Out move the starting Lead by 1.`}</p>` : ""}
    <p class="hint">${loc`Reference: pp.${rules.pages.join("–")}.`}</p>`,
    loc`Start the conflict`,
    { dialog: setupPage(secondDraft, true) }
  );
  if (!second) return null;
  if (second.back) return conflictSetup(first, second.values, key);
  return { first, second, rules, chase, linked };
}

export async function startConflictDialog() {
  requireGC();
  const setup = await conflictSetup();
  if (!setup) return null;
  const { first, second, rules, chase, linked } = setup;
  const ratings = side =>
    Object.fromEntries((rules.powerRatings ?? []).map((rating, i) => [rating, Number(second[`${side}${i}`]) || 0]));
  try {
    let conflict = startConflict(first.type, {
      lead: Number(second.lead),
      name: first.name,
      predator: {
        name: first.predator,
        actorUuid: chase?.predator || linked("predator") || null,
        ratings: ratings("p"),
        feats: tickedFeats(second, "p")
      },
      prey: {
        name: first.prey,
        actorUuid: chase?.prey || linked("prey") || null,
        ratings: ratings("q"),
        feats: tickedFeats(second, "q")
      }
    });
    if (chase) conflict.chase = chase;
    else if (first.type === "chase") conflict.room = first.room || "close";
    const id = foundry.utils.randomID();
    // A new pair takes its place in the chain inside the chain's lead queue, so two pairs joined at once get
    // different positions.
    if (first.type === "chase" && first.chainBehind)
      conflict = (await onLead(first.chainBehind, { join: { newId: id, conflict } })).conflict;
    else await saveConflict(id, conflict);
    if (conflict.chain)
      await say(
        `<b>${esc(conflict.name)}</b>: ${esc(loc`chained behind ${getConflicts()[first.chainBehind]?.name ?? ""}; each step is resolved front to back.`)}`
      );
    if (chase) await say(`<b>${esc(conflict.name)}</b>: ${chaseLine(conflict, chaseState(conflict))}.`);
    await say(
      `<b>${esc(conflict.name)}</b> ${loc`begins — ${esc(rules.name)}. Lead ${conflict.lead}. ${esc(sideName(conflict, "predator"))} (Predator) wins at 0; ${esc(sideName(conflict, "prey"))} (Prey) wins at 10.`}`
    );
    return id;
  } catch (error) {
    return refuseOrThrow(error);
  }
}

/**
 * Before a GC acts on a conflict: read the Strategies another GC keeps hidden for it. When that GC cannot be reached,
 * this one is told that choosing here starts the round's choices again.
 */
async function readHiddenPicks(id) {
  await syncConflictSecrets(id).catch(() => false);
  if (!conflictPicksUnread(id)) return true;
  ui.notifications?.warn?.(
    loc`This round's hidden Strategy choices are kept in another GC's browser, and that GC is not connected. Choosing here starts them again.`
  );
  return false;
}

/** A side's Strategy choices this round, each with the modifier and round time it would bring. */
function strategyList(conflict, side) {
  const rules = CONFLICT_TYPES[conflict.type];
  return availableStrategies(conflict, side).map(entry => ({
    ...entry,
    modifier:
      entry.modifier === null
        ? null
        : strategyModifier({ ...conflict, instinct: null, [side]: { ...conflict[side], strategy: entry.id } }, side),
    duration: entry.roundDuration && !["—", "**"].includes(entry.roundDuration) ? entry.roundDuration : rules.roundTime
  }));
}
const strategyTitle = (conflict, side) =>
  loc`${conflict.name}: ${sideName(conflict, side)} chooses a Strategy (Lead ${conflict.lead})`;

/** Lock a side's chosen Strategy in, and reveal both once the second is in. */
async function lockStrategy(id, conflict, side, input) {
  const next = chooseStrategy(conflict, side, input.strategy, { confirmOther: !!input.confirmOther });
  // Saved only if the chase is still where this choice found it: another GC may have ended or moved it meanwhile.
  if (!(await commitTransition(id, foundAt(conflict), next)).ran)
    return decline(loc`${conflict.name} changed while the Strategy was being chosen. Nothing was changed.`);
  if (next.step === "check")
    await say(
      `<b>${esc(conflict.name)}</b> ${"— " + loc`round ${next.round}, Lead ${next.lead}. Strategies revealed: ${esc(sideName(next, "predator"))}`} <b>${esc(strategy(next, "predator").name)}</b> (${signed(strategyModifier(next, "predator"))}); ${esc(sideName(next, "prey"))} <b>${esc(strategy(next, "prey").name)}</b> ${loc`(${signed(strategyModifier(next, "prey"))}). Make the opposed check.`}`
    );
  for (const target of ["predator", "prey"])
    if (instinctPenalty(next, target))
      await say(
        `<b>${esc(conflict.name)}</b>: ${loc`Driving Instincts — the guess was right; ${esc(sideName(next, target))} takes −${instinctPenalty(next, target)} on this check (included above).`}`
      );
  return next;
}

/** The sides of a conflict whose linked character (or the driver of its linked vehicle) this user owns. */
function sidesPlayedBy(conflict, user) {
  return ["predator", "prey"].filter(side => {
    const uuid = conflict[side]?.actorUuid || conflict.chase?.[side],
      actor = uuid ? fromUuidSync(uuid) : null,
      person = actor?.type === "vehicle" && actor.system.driver ? fromUuidSync(actor.system.driver) : actor;
    return !!person?.testUserPermission?.(user, "OWNER");
  });
}

const unreadPicks = () =>
  loc`This round's hidden choices are kept by a GC who is not connected. Ask the GC to take this step.`;

/** The answers to re-sent prompts being saved, by conflict: one after another. */
const answering = new Map();
/** Strategy prompts sent again and still open, so a second press does not stack a second prompt. */
const reasking = new Set();

/**
 * A player closed their Strategy prompt and asks for it again from the Play tab (the GC's side of the request). The
 * prompt goes to that player alone; their choice is locked in exactly as one made from the first prompt.
 */
export async function reaskStrategy({ id, side: wanted = "" } = {}, user) {
  await syncConflictSecrets(String(id)).catch(() => false);
  // Picks another GC keeps and this one cannot read are never replaced on a player's request: that is the GC's call.
  if (conflictPicksUnread(String(id))) throw new Refusal(unreadPicks());
  const conflict = getConflicts()[String(id)];
  if (!conflict || conflict.winner) throw new Refusal(loc`That conflict is over.`);
  if (conflict.step !== "strategies") throw new Refusal(loc`This round's Strategies are already chosen.`);
  // The side asked for, when the request names one: a player with a character on each side gets the right prompt.
  const side = sidesPlayedBy(conflict, user).find(key => !conflict[key].strategy && (!wanted || key === wanted));
  if (!side) throw new Refusal(loc`Your side's Strategy is already chosen, or you play no side of this conflict.`);
  if (typeof user?.query !== "function") throw new Refusal(loc`The Strategy prompt could not be sent.`);
  const key = `${id}:${side}:${conflict.round}:${user.id}`;
  if (reasking.has(key)) throw new Refusal(loc`Your Strategy prompt is already open.`);
  reasking.add(key);
  // Answered at once: the player's request does not wait on their own choice.
  (async () => {
    try {
      const list = strategyList(conflict, side);
      const answer = await user.query(
        STRATEGY_QUERY,
        {
          title: strategyTitle(conflict, side),
          choices: list,
          conflictId: String(id),
          side,
          round: conflict.round,
          waitMs: STRATEGY_TIMEOUT_MS
        },
        { timeout: STRATEGY_TIMEOUT_MS }
      );
      if (!answer?.strategy) return;
      const reason = validateStrategyChoice(list, answer);
      if (reason) throw new Refusal(reason);
      // One answer at a time for a conflict: both sides answering together are each read against the latest record.
      const turn = (answering.get(String(id)) ?? Promise.resolve()).then(async () => {
        await syncConflictSecrets(String(id)).catch(() => false);
        if (conflictPicksUnread(String(id))) throw new Refusal(unreadPicks());
        const current = getConflicts()[String(id)];
        if (
          !current ||
          current.winner ||
          current.step !== "strategies" ||
          current.round !== conflict.round ||
          current[side].strategy ||
          !sidesPlayedBy(current, user).includes(side)
        )
          throw new Refusal(
            loc`${conflict.name} moved on before ${user.name}'s Strategy arrived. Nothing was changed.`
          );
        await lockStrategy(String(id), current, side, answer);
      });
      answering.set(
        String(id),
        turn.catch(() => {})
      );
      await turn;
    } catch (error) {
      const reason = error?.message ?? String(error);
      ui.notifications?.warn?.(reason);
      // The player's request was answered long ago: a choice that was not locked in is told to them as well.
      if (error instanceof Refusal)
        await ChatMessage.create({
          whisper: [user.id],
          content: `<p class="spycraft2">${esc(loc`Your Strategy was not locked in: ${reason}`)}</p>`
        }).catch(() => null);
    } finally {
      reasking.delete(key);
    }
  })();
  return true;
}

/**
 * A player's Strategy that arrives after the GC who asked for it stopped waiting (that GC left, or the wait ran
 * out): this GC locks it in, under the checks a choice made in time meets. Throws with the reason when it cannot.
 */
export async function lateStrategy({ id, side = "", round = null, strategy = "", confirmOther = false } = {}, user) {
  const key = String(id);
  // One answer at a time for a conflict, in the same line as the answers to re-sent prompts.
  const turn = (answering.get(key) ?? Promise.resolve()).then(async () => {
    await syncConflictSecrets(key).catch(() => false);
    if (conflictPicksUnread(key)) throw new Refusal(unreadPicks());
    const conflict = getConflicts()[key];
    if (!conflict || conflict.winner) throw new Refusal(loc`That conflict is over.`);
    if (conflict.step !== "strategies" || (round !== null && conflict.round !== round))
      throw new Refusal(loc`This round's Strategies are already chosen.`);
    if (
      !["predator", "prey"].includes(side) ||
      conflict[side].strategy ||
      !sidesPlayedBy(conflict, user).includes(side)
    )
      throw new Refusal(loc`Your side's Strategy is already chosen, or you play no side of this conflict.`);
    const input = { strategy: String(strategy), confirmOther: confirmOther === true },
      reason = validateStrategyChoice(strategyList(conflict, side), input);
    if (reason) throw new Refusal(reason);
    if (!(await lockStrategy(key, conflict, side, input)))
      throw new Refusal(loc`${conflict.name} changed while the Strategy was being chosen. Nothing was changed.`);
  });
  answering.set(
    key,
    turn.catch(() => {})
  );
  await turn;
  return true;
}

/** Advance the chosen conflict by whatever its current step needs. */
export async function advanceConflict(id) {
  requireGC();
  await readHiddenPicks(id);
  const conflict = getConflicts()[id];
  if (!conflict) return refuse(loc`That conflict no longer exists.`);
  const rules = CONFLICT_TYPES[conflict.type];
  // A crash that has not yet reached every pair of this chain finishes that first, before any pair moves on.
  const owing = Object.keys(getConflicts()).find(
    key =>
      getConflicts()[key].chainCrash &&
      (key === id || (conflict.chain?.group && getConflicts()[key].chain?.group === conflict.chain.group))
  );
  if (owing)
    try {
      const done = await settleChainCrash(owing);
      return done.ran ? done.conflict : decline(loc`Another GC already finished this crash.`);
    } catch (error) {
      return refuseOrThrow(error);
    }
  const blocker = chainBlocker(getConflicts(), id);
  if (blocker)
    return decline(
      loc`${conflict.name} is chained behind ${getConflicts()[blocker].name}: take this step there first (front to back, p.365).`
    );
  try {
    if (conflict.pendingCrash) {
      const done = await runPendingCrash(id);
      return done.ran ? announceEnd(id, done.conflict) : decline(loc`Another GC already finished this crash.`);
    }
    // A round whose fuel was not fully charged finishes that first.
    if (conflict.pendingFuel) {
      const done = await settleFuel(id);
      return done.ran ? done.conflict : decline(loc`Another GC already charged this round's fuel.`);
    }
    if (conflict.step === "strategies") {
      const side = conflict.predator.strategy ? "prey" : "predator";
      const list = strategyList(conflict, side);
      const title = strategyTitle(conflict, side);
      const asked = await askPlayerForStrategy(conflict, side, title, list, undefined, id);
      // The player's choice came in as a late one and is saved already: nothing is left to choose here.
      if (asked?.saved) return asked.saved;
      const input =
        asked ??
        (await ask(
          title,
          `
        <p>${loc`Strategies are secret until both are chosen and cannot be changed afterwards. Ask now about abilities used before the reveal.`}</p>
        ${strategyChoiceContent(list)}`,
          // Strategies cannot be changed once chosen, so the button says so.
          loc`Lock in this Strategy`,
          {
            validate: values => validateStrategyChoice(list, values),
            dialog: { render: (event, app) => installStrategyChoice(app?.element ?? event?.target, list) }
          }
        ));
      if (!input) return null;
      // The other side's player may have sent a Strategy while this one was chosen: that alone does not refuse this
      // choice. Any other change (Manage, another GC, this side already chosen) is refused when it is saved.
      await syncConflictSecrets(id).catch(() => false);
      const current = getConflicts()[id],
        other = side === "predator" ? "prey" : "predator",
        apart = ({ revision: _rev, ...rest }) =>
          JSON.stringify({ ...rest, [other]: { ...rest[other], strategy: null } });
      const revDelta = (Number(current?.revision) || 0) - (Number(conflict.revision) || 0);
      const onlyOtherPick =
        !!current && !!current[other] && (revDelta === 0 || revDelta === 1) && apart(current) === apart(conflict);
      return lockStrategy(id, onlyOtherPick ? current : conflict, side, input);
    }
    if (conflict.step === "check") {
      const critical = side =>
        `<label>${loc`Critical`} <select name="${side}Critical">${options(
          [
            ["", loc`None`],
            ["success", loc`Critical success`],
            ["failure", loc`Critical failure`]
          ],
          ""
        )}</select></label>`;
      const input = await ask(
        loc`${conflict.name}: opposed check`,
        `
        <p>${loc`Enter each final result with its Strategy modifier included (${esc(strategy(conflict, "predator").name)} ${signed(strategyModifier(conflict, "predator"))}; ${esc(strategy(conflict, "prey").name)} ${signed(strategyModifier(conflict, "prey"))}). Criticals shift the Lead by 1 only; threats and errors do nothing here.`}</p>
        <p class="hint">${recentResultsHint()}</p>
        <div class="sc2-conflict-sides"><fieldset><legend>${esc(sideName(conflict, "predator"))} (${loc`Predator`})</legend>
          <label>${loc`Final result`} <input type="number" name="predator" required /></label>${critical("predator")}</fieldset>
        <fieldset><legend>${esc(sideName(conflict, "prey"))} (${loc`Prey`})</legend>
          <label>${loc`Final result`} <input type="number" name="prey" required /></label>${critical("prey")}</fieldset></div>
        <label>${loc`If tied, winner`} <select name="tieWinner">${options(
          [
            ["", "—"],
            ["predator", sideName(conflict, "predator")],
            ["prey", sideName(conflict, "prey")]
          ],
          ""
        )}</select></label>`,
        loc`Compare the results`
      );
      if (!input) return null;
      let next = resolveCheck(conflict, {
        predator: { result: Number(input.predator), critical: input.predatorCritical || null },
        prey: { result: Number(input.prey), critical: input.preyCritical || null },
        tieWinner: input.tieWinner || null
      });
      // Altitude (p.365): the Smash holder gains a point for winning the opposed check and loses one for losing it.
      const checkWinner = next.pending?.winner ?? next.winner,
        smashBefore = smashState(next.chase?.smash);
      if (smashBefore) next.chase.smash = smashAfterWin(smashBefore, checkWinner);
      // Criticals can end the chase at the check; a Bail Out! crash is still owed then.
      next = withOwedCrash(next);
      const committed = await commitTransition(id, foundAt(conflict), next);
      if (!committed.ran) return decline(loc`Another GC already compared these results. Nothing was changed.`);
      if (smashBefore)
        await say(
          `<b>${esc(conflict.name)}</b>: ${esc(sideName(next, smashBefore.side))} ${next.chase.smash ? loc`now holds ${next.chase.smash.points} Smash point${next.chase.smash.points === 1 ? "" : "s"}` : loc`loses the last Smash point and must climb above the opponent again to regain Smash`}.`
        );
      if (next.pendingCrash) next = (await runPendingCrash(id)).conflict ?? next;
      if (next.winner) return announceEnd(id, next);
      await say(
        `<b>${esc(conflict.name)}</b>${loc`: ${esc(sideName(next, next.pending.winner))} wins the check by ${next.pending.margin} and takes ${next.pending.advantages} ${countNoun(next.pending.advantages, loc`Advantage`, loc`Advantages`)}.${next.pending.criticalShift ? loc` Criticals move the Lead ${next.pending.criticalShift}.` : ""} Lead ${next.lead}.`}`
      );
      return next;
    }
    if (conflict.step === "advantages") {
      const list = advantageOptions(conflict),
        allowed = conflict.pending.advantages;
      const smashNow = smashState(conflict.chase?.smash),
        canSpend = smashNow?.side === conflict.pending.winner;
      const spendLabel = canSpend
        ? smashNow.side === "predator"
          ? loc`cut the Lead by 1 more`
          : loc`gain +4 Defense until the start of the next Initiative Count`
        : "";
      const inputs = list
        .map(
          advantage =>
            `<label title="${esc(advantage.summary)} ${esc(advantage.repeat ?? "")}">${esc(advantage.name)} — ${esc(advantage.summary)} <input type="number" name="pick-${advantage.id}" min="0" max="${allowed}" value="0" /></label>`
        )
        .join("");
      const input = await ask(
        loc`${conflict.name}: ${sideName(conflict, conflict.pending.winner)} chooses ${allowed} ${countNoun(allowed, loc`Advantage`, loc`Advantages`)}`,
        `
        <p>${loc`Enter how many times each Advantage is chosen (total 1 to ${allowed}).`}</p>${inputs}
        <label>${loc`Override the Lead change (leave blank to use the printed rule)`} <input type="number" name="leadShift" min="0" /></label>
        ${canSpend ? `<label><input type="checkbox" name="spendSmash" /> ${loc`Spend 1 of ${smashNow.points} Smash points to ${spendLabel} (p.365)`}</label>` : ""}
        ${list.some(advantage => advantage.id === "room") ? `<label>${loc`Room moves to (1 grade, or any grade with 3 picks)`} <select name="roomTarget">${options(roomRows(), conflictRoom(conflict) ?? "close")}</select></label>` : ""}`,
        loc`Apply these Advantages`
      );
      if (!input) return null;
      const picks = list.flatMap(advantage =>
        Array(Math.max(0, Number(input[`pick-${advantage.id}`]) || 0)).fill(advantage.id)
      );
      let next = chooseAdvantages(conflict, picks, {
        leadShift:
          input.leadShift === "" || input.leadShift === null || input.leadShift === undefined
            ? null
            : Number(input.leadShift),
        room: ROOM_GRADES.includes(input.roomTarget) ? input.roomTarget : null,
        movers: chaseMovers(conflict)
      });
      let smashNote = null;
      if (canSpend && input.spendSmash && !next.winner) {
        // The point is spent in the role that won the check, which is the effect the dialog offered. A Swap chosen
        // with it has already moved the holder's record to their new role, so the points left stay there.
        const spent = spendSmash(smashNow, next.lead),
          holder = smashState(next.chase.smash).side;
        if (spent.lead !== next.lead) next = adjustLead(next, spent.lead);
        next.chase = { ...next.chase, smash: spent.smash && { ...spent.smash, side: holder } };
        smashNote = `<b>${esc(conflict.name)}</b>: ${esc(sideName(next, holder))} — ${esc(spent.note)}`;
      }
      // Bail Out! still owes its crash when the chase ends this round: record it with the result, so a failure below
      // can be resumed.
      next = withOwedCrash(next);
      // Saved only if no other GC has applied this round's Advantages since this dialog opened.
      const committed = await commitTransition(id, foundAt(conflict), next);
      if (!committed.ran) return decline(loc`Another GC already applied these Advantages. Nothing was changed.`);
      if (smashNote) await say(smashNote);
      const last = next.history.at(-1);
      await say(
        `<b>${esc(conflict.name)}</b>${loc`: ${esc(last.advantages.map(pick => list.find(advantage => advantage.id === pick).name).join(", "))}. Lead`} <b>${next.lead}</b>.${last.notes?.length ? `<br>${last.notes.map(esc).join("<br>")}` : ""}`
      );
      for (const effect of last.effects ?? []) if (effect.roll) await rollEffect(conflict, effect);
      if (next.pendingCrash) next = (await runPendingCrash(id)).conflict ?? next;
      if (next.winner) return announceEnd(id, next);
      if (rules.outsideActions) await say(`Outside actions: ${esc(rules.outsideActions)}`, true);
      return next;
    }
    if (conflict.step === "outside") {
      const bailOut = bailOutCrash(conflict);
      if (bailOut)
        return crashSide(
          id,
          bailOut,
          loc` (Bail Out!: Long Gone ends in a crash at the end of the round)`,
          foundAt(conflict)
        );
      const next = nextRound(conflict),
        state = chaseState(next);
      if (state)
        for (const side of ["predator", "prey"]) {
          const r = state.ratings[side];
          if (r) next[side].ratings = { ...next[side].ratings, Acceleration: r.Acceleration, Turning: r.Turning };
        }
      // The new round is saved only if no other GC has moved or ended the chase. Its fuel is owed with it, so a failed
      // or interrupted charge is finished by the next step instead of being lost.
      const fuelSides = state
        ? ["predator", "prey"].filter(side => state[side]?.kind === "vehicle" && state[side].actor.system.fuel)
        : [];
      if (fuelSides.length) next.pendingFuel = { round: next.round, sides: fuelSides };
      if (!(await commitTransition(id, foundAt(conflict), next)).ran)
        return decline(loc`Another GC already moved this chase on. Nothing was changed.`);
      if (fuelSides.length) await settleFuel(id);
      const paused = next.step === "outside";
      await say(
        `<b>${esc(conflict.name)}</b> ${"— " + loc`round ${next.round} (${esc(rules.roundTime)}). Lead ${next.lead}.${state ? ` ${chaseLine(next, state)}.` : ""}`} ${paused ? loc`Paused: no Strategies, check or Advantages this round; outside actions still happen.` : loc`Choose Strategies.`}`
      );
      return next;
    }
    return decline(loc`This conflict is over. Remove it when you no longer need the record.`);
  } catch (error) {
    return refuseOrThrow(error);
  }
}

/** How each side moves, for the room feats and the on-foot Impact rule. */
function chaseMovers(conflict) {
  const state = chaseState(conflict);
  return Object.fromEntries(
    ["predator", "prey"].map(side => {
      const source = state?.[side];
      return [side, source ? { kind: source.kind, vehicleClass: source.system?.vehicleClass } : null];
    })
  );
}

/** Roll an Advantage's dice (Stress, or Impact on foot) to the chat. */
async function rollEffect(conflict, effect) {
  const roll = await new Roll(effect.roll.formula).evaluate();
  return roll.toMessage({
    speaker: { alias: loc`Dramatic Conflict` },
    flavor: esc(
      effect.id === "stress"
        ? loc`${conflict.name}: Stress Advantage, stress damage`
        : loc`${conflict.name}: Impact Advantage, lethal damage`
    )
  });
}

/** Bail Out!'s crash, when the chase has just ended in its round: recorded with the result so it can be resumed. */
function withOwedCrash(next) {
  const bailOut = bailOutEndCrash(next);
  if (!bailOut) return next;
  return {
    ...next,
    pendingCrash: {
      side: bailOut,
      note:
        next.winner === bailOut
          ? loc`${sideName(next, bailOut)} wins, but Bail Out! still ends the round in a crash.`
          : loc`${sideName(next, bailOut)} loses, and Bail Out! still ends the round in a crash.`
    }
  };
}

/**
 * Crash a side (p.365): a vehicle takes collision damage at the chase's speed and its occupants save; someone on foot
 * takes 1d4 lethal. The crashed participant is out, which ends this pair's Conflict.
 */
async function crashSide(id, side, why = "", expect = null) {
  const done = await runPendingCrash(id, { side, why, expect });
  return done.ran ? announceEnd(id, done.conflict) : decline(loc`This chase already ended; nothing was crashed.`);
}

export const CRASH_QUERY = "spycraft2.conflictCrash";
const CRASH_TIMEOUT_MS = 30000;
const crashQueues = new Map();

/** Chained pairs share one queue, so work that reads the whole chain (shared fuel) runs one call at a time. */
const queueKey = id => getConflicts()[id]?.chain?.group ?? id;

/** Run `work` after every earlier crash call for the same conflict on this client has settled. */
function queuedCrash(id, work) {
  const run = (crashQueues.get(id) ?? Promise.resolve()).then(work, work);
  const settled = run.then(
    () => {},
    () => {}
  );
  crashQueues.set(id, settled);
  settled.then(() => crashQueues.get(id) === settled && crashQueues.delete(id));
  return run;
}

/**
 * One pass over a conflict's owed crash, reading the stored record afresh. With `start` ({ side, why, expect }) the
 * crash is first recorded here, in the same queue, and only on a chase still running (and, with `expect`, still at that
 * step and round), so a crash chosen from a stale view cannot be recorded twice.
 */
/**
 * Land any crash still owed to the rest of `conflict`'s chain, in the chain group's queue, before another change to a
 * pair of that chain is checked: a pair the owed crash ends then refuses the change. Returns whether one was landed.
 */
async function drainChainCrash(conflict) {
  const group = conflict?.chain?.group;
  if (!group) return false;
  let landed = false;
  for (const key of Object.keys(getConflicts()))
    if (getConflicts()[key]?.chainCrash && getConflicts()[key].chain?.group === group) {
      await chainCrashOnce(key);
      landed = true;
    }
  return landed;
}

async function crashOnce(id, start = null) {
  let conflict = getConflicts()[id];
  if (start) {
    // A crash still owed to the rest of this chain lands first (same queue), so a pair it ends cannot crash again.
    if (await drainChainCrash(conflict)) conflict = getConflicts()[id];
    if (!conflict || conflict.winner || conflict.pendingCrash || (start.expect && !stillAt(conflict, start.expect)))
      return { conflict: conflict ?? null, ran: false };
    if (!["predator", "prey"].includes(start.side)) throw new Refusal(loc`Choose Predator or Prey.`);
    const before = structuredClone(conflict),
      crashId = foundry.utils.randomID();
    conflict = {
      ...crashOut(conflict, start.side),
      pendingCrash: {
        side: start.side,
        note: loc`${sideName(conflict, start.side)} crashes and is out of the chase${String(start.why ?? "")}.`,
        crashId,
        before
      }
    };
    await saveConflict(id, conflict);
  }
  const pending = conflict?.pendingCrash;
  if (!pending) return { conflict: conflict ?? null, ran: false };
  if (pending.started)
    await say(
      esc(
        loc`${sideName(conflict, pending.side)}'s crash was interrupted after its damage roll began. Check the chat for it, and roll it from the vehicle (or 1d4 lethal on foot) only if it is missing.`
      ),
      true
    );
  else {
    await saveConflict(id, { ...conflict, pendingCrash: { ...pending, started: true } });
    await crashDamage(conflict, pending.side);
  }
  let next = { ...structuredClone(conflict), crashed: pending.side, revision: (Number(conflict.revision) || 0) + 1 };
  delete next.pendingCrash;
  if (pending.before)
    next.crashUndo = {
      id: pending.crashId ?? foundry.utils.randomID(),
      side: pending.side,
      before: { [id]: pending.before },
      after: { [id]: crashedState(next) }
    };
  // The crash still has to reach the rest of the chain: kept on the record until it has, so Next step can finish it.
  if (next.chain?.group) next.chainCrash = { side: pending.side };
  await saveConflict(id, next);
  await say(`<b>${esc(conflict.name)}</b>: ${esc(pending.note)}`);
  if (next.chainCrash) next = (await chainCrashOnce(id)).conflict ?? next;
  return { conflict: next, ran: true };
}

/** Carry a finished crash (`chainCrash`) through the rest of its chain, then clear the marker. In the lead queue. */
async function chainCrashOnce(id) {
  const conflict = getConflicts()[id];
  if (!conflict?.chainCrash) return { conflict: conflict ?? null, ran: false };
  await crashThroughChain(id, conflict, conflict.chainCrash.side);
  const next = { ...structuredClone(getConflicts()[id] ?? conflict), revision: (Number(conflict.revision) || 0) + 1 };
  delete next.chainCrash;
  await saveConflict(id, next);
  return { conflict: next, ran: true };
}

/** Finish a crash's reach through its chain, through the lead GC's queue. */
export function settleChainCrash(id) {
  return onLead(id, { chain: true });
}

/** Who a side is, for matching one participant across chained pairs: its actor or vehicle, or else its name. */
const participantKey = (conflict, side) => {
  const uuid = conflict.chase?.[side] || conflict[side]?.actorUuid;
  return uuid
    ? `uuid:${uuid}`
    : `name:${String(conflict[side]?.name ?? "")
        .trim()
        .toLowerCase()}`;
};

/**
 * A participant who crashes is out of the whole chain, not only the pair the crash was chosen in: every other running
 * pair of its chain group that holds the same participant ends with that side crashed. Its damage is rolled once, by the
 * pair that recorded the crash. Runs inside the chain group's lead queue.
 */
async function crashThroughChain(id, conflict, side) {
  const group = conflict.chain?.group,
    key = participantKey(conflict, side);
  if (!group || key === "name:") return;
  // Each pair is saved as ended before it is announced, so a retry after a failure skips it; damage is never rolled here.
  for (const [otherId, entry] of Object.entries(getConflicts())) {
    if (otherId === id || entry.chain?.group !== group || entry.winner) continue;
    const match = ["predator", "prey"].find(role => participantKey(entry, role) === key);
    if (!match) continue;
    const otherBefore = structuredClone(entry),
      primary = getConflicts()[id],
      crashId = primary?.crashUndo?.id ?? null,
      ended = crashOut(entry, match);
    if (crashId)
      ended.crashUndo = {
        id: crashId,
        primaryId: id,
        side: match,
        before: { [otherId]: otherBefore },
        after: { [otherId]: crashedState(ended) }
      };
    if (primary?.crashUndo?.before) {
      const updatedPrimary = structuredClone(primary);
      updatedPrimary.crashUndo.before[otherId] = otherBefore;
      updatedPrimary.crashUndo.after = { ...updatedPrimary.crashUndo.after, [otherId]: crashedState(ended) };
      await saveConflicts({ [otherId]: ended, [id]: updatedPrimary });
    } else {
      await saveConflict(otherId, ended);
    }
    await say(
      `<b>${esc(entry.name)}</b>: ${esc(loc`${sideName(entry, match)} crashed in ${conflict.name} and is out of this chase too.`)}`
    );
    await announceEnd(otherId, ended);
  }
}

/**
 * Finish a crash recorded as owed with the result that caused it. Every GC client hands the work to the lead GC's
 * client (game.users.activeGM), which takes the calls for a conflict one at a time and reads the stored record
 * inside each, so two GCs pressing Next step together roll it once. The crash is marked as started before its damage
 * is rolled and cleared once done: when a start was recorded but not its finish, the GC is asked to check the chat
 * for the roll instead of rolling it again. With `start`, a new crash is recorded inside the same queue (see crashOnce).
 * Returns { conflict, ran }; ran is false when nothing was left to do.
 * Limit: a lead GC signed in from two browsers has two queues, as with the GC's in-memory locks.
 */
export function runPendingCrash(id, start = null) {
  return onLead(id, { start });
}

/**
 * Save a step's result only if the stored conflict is still where the GC's dialog found it ({ step, round, turns }),
 * through the same lead-GC queue as crashes. Returns { conflict, ran }; ran is false when another GC got there first.
 */
export function commitTransition(id, expect, record) {
  return onLead(id, { commit: { expect, record } });
}

const stillAt = (conflict, expect) =>
  !!conflict &&
  !conflict.winner &&
  !conflict.pendingCrash &&
  !conflict.pendingFuel &&
  (expect.revision === undefined || (Number(conflict.revision) || 0) === expect.revision) &&
  conflict.step === expect.step &&
  conflict.round === expect.round &&
  (conflict.history?.length ?? 0) === expect.turns &&
  (expect.swapped === undefined || (conflict.swapped ?? 0) === expect.swapped) &&
  (expect.snapshot === undefined || JSON.stringify(conflict) === expect.snapshot) &&
  (!expect.picks || JSON.stringify(strategyPicks(conflict)) === JSON.stringify(expect.picks));

const strategyPicks = conflict => [conflict.predator?.strategy ?? null, conflict.prey?.strategy ?? null];

/** Where a step's dialog found the conflict, for commitTransition. */
const foundAt = conflict => ({
  revision: Number(conflict?.revision) || 0,
  step: conflict.step,
  round: conflict.round,
  turns: conflict.history?.length ?? 0,
  picks: strategyPicks(conflict),
  swapped: conflict.swapped ?? 0,
  // The whole record as the dialog showed it, so a Manage edit made meanwhile (Room, Smash, Lead) refuses the step.
  snapshot: JSON.stringify(conflict)
});

/** One commit pass, against the stored record, bumping the monotonic revision on commit. */
async function commitOnce(id, { expect, record }) {
  await drainChainCrash(getConflicts()[id]);
  const conflict = getConflicts()[id];
  if (expect?.revision !== undefined && (Number(conflict?.revision) || 0) !== expect.revision)
    return { conflict: conflict ?? null, ran: false, reason: "stale-revision" };
  const current =
    typeof expect?.snapshot === "string"
      ? !!conflict && JSON.stringify(conflict) === expect.snapshot
      : stillAt(conflict, expect);
  if (!current) return { conflict: conflict ?? null, ran: false };
  const next = record ? { ...record, revision: (Number(conflict?.revision) || 0) + 1 } : record;
  await saveConflict(id, next);
  return { conflict: next, ran: true };
}

/** Apply Photo Finish to this chase and every other running pair of its chain, in the chain's shared queue. */
async function photoFinishOnce(id, { side, snapshot }) {
  await drainChainCrash(getConflicts()[id]);
  const conflict = getConflicts()[id];
  if (!conflict || JSON.stringify(conflict) !== snapshot) return { conflict: conflict ?? null, ran: false };
  const next = { ...photoFinish(conflict, side), revision: (Number(conflict.revision) || 0) + 1 },
    updates = { [id]: next },
    group = conflict.chain?.group;
  if (group)
    for (const [otherId, entry] of Object.entries(getConflicts()))
      if (otherId !== id && entry.chain?.group === group && !entry.winner)
        updates[otherId] = { ...structuredClone(entry), photoFinish: (entry.photoFinish ?? 0) + 1 };
  await saveConflicts(updates);
  return { conflict: next, ran: true };
}

/** Add a new pair behind `frontId`, reading the chain as stored and saving the front and the new pair together. */
async function joinOnce(frontId, { newId, conflict }) {
  const joined = chainBehind(getConflicts(), frontId, conflict);
  await saveConflicts({ ...(joined.front ? { [frontId]: joined.front } : {}), [newId]: joined.conflict });
  return { conflict: joined.conflict, ran: true };
}

/**
 * A once-per-chase feat (Defensive or Offensive Driving) belongs to the participant, not the pair: in a chain, a use
 * recorded in any pair of the group for the same participant (in either role) refuses another. Checked and saved in
 * the chain group's lead queue, so two GCs using it in two pairs at once record it once.
 */
async function featUseOnce(id, { side, feat, snapshot }) {
  await drainChainCrash(getConflicts()[id]);
  const conflict = getConflicts()[id];
  if (!conflict || JSON.stringify(conflict) !== snapshot) return { conflict: conflict ?? null, ran: false };
  const group = conflict.chain?.group,
    key = participantKey(conflict, side);
  if (group && key !== "name:")
    for (const [otherId, entry] of Object.entries(getConflicts())) {
      if (otherId === id || entry.chain?.group !== group) continue;
      const role = ["predator", "prey"].find(r => participantKey(entry, r) === key);
      if (role && entry.featUses?.[role]?.includes(feat))
        return { conflict, ran: false, usedIn: entry.name ?? otherId };
    }
  const { next: updated, note } = useConflictFeat(conflict, side, feat);
  const next = { ...updated, revision: (Number(conflict.revision) || 0) + 1 };
  await saveConflict(id, next);
  return { conflict: next, ran: true, note };
}

/**
 * A crashed pair as the crash left it, without the crash's own bookkeeping (which grows as the crash reaches the rest
 * of the chain), so an Undo can tell whether anything else changed the pair since.
 */
const crashedState = conflict => {
  const copy = structuredClone(conflict);
  delete copy.crashUndo;
  delete copy.chainCrash;
  delete copy.revision;
  return JSON.stringify(copy);
};

/**
 * Reopen a crashed chase (and any chained pairs ended by the same crash) from its saved before-images. Every pair must
 * still be as the crash left it: a later correction to any of them refuses the Undo rather than being lost.
 */
async function undoCrashOnce(id, { snapshot }) {
  const conflict = getConflicts()[id];
  if (!conflict?.crashUndo || JSON.stringify(conflict) !== snapshot) return { conflict: conflict ?? null, ran: false };
  const crashId = conflict.crashUndo.id,
    primaryId = conflict.crashUndo.primaryId ?? id,
    all = getConflicts(),
    primary = all[primaryId],
    fromPrimary = primary?.crashUndo?.id === crashId && primary.crashUndo.before,
    beforeMap = fromPrimary ? primary.crashUndo.before : conflict.crashUndo.before,
    afterMap = (fromPrimary ? primary.crashUndo.after : conflict.crashUndo.after) ?? {};
  if (!beforeMap || !Object.keys(beforeMap).length) return { conflict, ran: false };
  const updates = {};
  for (const [pairId, beforeRecord] of Object.entries(beforeMap)) {
    const stored = all[pairId];
    if (stored && stored.crashUndo?.id !== crashId) return { conflict, ran: false };
    if (stored && afterMap[pairId] !== undefined && crashedState(stored) !== afterMap[pairId])
      return { conflict, ran: false, changedPair: stored.name ?? pairId };
    updates[pairId] = structuredClone(beforeRecord);
  }
  await saveConflicts(updates);
  return { conflict: updates[id] ?? Object.values(updates)[0], ran: true };
}

const leadWork = (
  id,
  {
    start = null,
    commit = null,
    fuel = false,
    chain = false,
    photoFinish: pf = null,
    undoCrash = null,
    featUse = null,
    join = null
  } = {}
) =>
  chain
    ? chainCrashOnce(id)
    : fuel
      ? fuelOnce(id)
      : pf
        ? photoFinishOnce(id, pf)
        : undoCrash
          ? undoCrashOnce(id, undoCrash)
          : featUse
            ? featUseOnce(id, featUse)
            : join
              ? joinOnce(id, join)
              : commit
                ? commitOnce(id, commit)
                : crashOnce(id, start);

/**
 * Charge one chase round's fuel (Table 6.1) owed by a saved round: `pendingFuel` lists the sides still to charge. Each
 * side is marked as started before its fuel is spent and removed once it is, so a retry never charges it twice; a
 * side found started is left to the GC to check by hand. Runs in the lead GC's queue, from the stored record.
 */
async function fuelOnce(id) {
  let conflict = getConflicts()[id];
  if (!conflict?.pendingFuel) return { conflict: conflict ?? null, ran: false };
  for (const side of [...conflict.pendingFuel.sides]) {
    if (conflict.pendingFuel.started === side) {
      // Handed to the GC to check by hand: recorded as settled, so no other pair of the chain charges it again.
      const round = conflict.pendingFuel.round,
        uuid = conflict.chase?.[side] ?? null;
      if (uuid) {
        const charged = conflict.fuelCharged?.round === round ? conflict.fuelCharged.actors : [];
        conflict = { ...conflict, fuelCharged: { round, actors: [...charged, uuid] } };
      }
      await say(
        esc(
          loc`${sideName(conflict, side)}'s fuel for round ${conflict.pendingFuel.round} was interrupted while being charged. Check its fuel and charge 1 round by hand only if it is missing.`
        ),
        true
      );
    } else {
      const round = conflict.pendingFuel.round,
        uuid = conflict.chase?.[side] ?? null,
        // A vehicle in two chained pairs (Predator of one, Prey of the next) uses one round of fuel, not two.
        paid = uuid && chargedInChain(id, conflict, round, uuid);
      if (!paid) {
        conflict = { ...conflict, pendingFuel: { ...conflict.pendingFuel, started: side } };
        await saveConflict(id, conflict);
        const source = chaseSource(uuid),
          actor = source?.kind === "vehicle" ? source.actor : null;
        if (actor?.system.fuel) await spendFuel(actor, { hours: 0, rounds: 1 });
        if (uuid) {
          const charged = conflict.fuelCharged?.round === round ? conflict.fuelCharged.actors : [];
          conflict = { ...conflict, fuelCharged: { round, actors: [...charged, uuid] } };
        }
      }
    }
    const sides = conflict.pendingFuel.sides.filter(entry => entry !== side);
    conflict = {
      ...conflict,
      revision: (Number(conflict.revision) || 0) + 1,
      pendingFuel: sides.length ? { round: conflict.pendingFuel.round, sides } : null
    };
    if (!conflict.pendingFuel) delete conflict.pendingFuel;
    await saveConflict(id, conflict);
  }
  return { conflict, ran: true };
}

/** Whether a vehicle's fuel for this round was charged, or may have been, by this pair or another pair of its chain. */
function chargedInChain(id, conflict, round, uuid) {
  const group = conflict.chain?.group;
  const others = group
    ? Object.entries(getConflicts()).filter(([key, entry]) => key !== id && entry.chain?.group === group)
    : [];
  return [conflict, ...others.map(([, entry]) => entry)].some(
    (entry, index) =>
      (entry.fuelCharged?.round === round && entry.fuelCharged.actors.includes(uuid)) ||
      // Another pair's charge for this vehicle that began but was never confirmed may have landed: that pair's
      // handoff asks the GC to check it, and this pair does not charge it a second time.
      (index > 0 &&
        entry.pendingFuel?.round === round &&
        entry.pendingFuel.started &&
        entry.chase?.[entry.pendingFuel.started] === uuid)
  );
}

/** Settle a saved round's owed fuel through the lead GC's queue. */
export function settleFuel(id) {
  return onLead(id, { fuel: true });
}

async function onLead(id, payload) {
  const lead = game.users?.activeGM;
  if (lead && lead.id !== game.user?.id && typeof lead.query === "function") {
    const answer = await lead.query(CRASH_QUERY, { id, ...payload }, { timeout: CRASH_TIMEOUT_MS });
    if (!answer || answer.error) throw new Error(answer?.error ?? loc`The lead GC did not answer. Try again.`);
    return answer.value;
  }
  return queuedCrash(queueKey(id), () => leadWork(id, payload));
}

/** The lead GC's side of runPendingCrash and commitTransition. Always answers with { value } or { error }. */
export async function answerCrashQuery(
  {
    id,
    start = null,
    commit = null,
    fuel = false,
    chain = false,
    photoFinish: pf = null,
    undoCrash = null,
    featUse = null,
    join = null
  } = {},
  { user } = {}
) {
  try {
    if (!user?.isGM) throw new Refusal(loc`Only a GC can resolve a conflict's crash.`);
    if (game.users?.activeGM?.id !== game.user?.id) throw new Refusal(loc`Another GC now leads. Try again.`);
    return {
      value: await queuedCrash(queueKey(String(id)), () =>
        leadWork(String(id), {
          start,
          commit,
          fuel: fuel === true,
          chain: chain === true,
          photoFinish: pf,
          undoCrash,
          featUse,
          join
        })
      )
    };
  } catch (error) {
    return { error: error?.message ?? String(error) };
  }
}

/** Let the lead GC resolve owed crashes for other GC clients. Call during `init`. */
export function registerCrashQuery() {
  CONFIG.queries[CRASH_QUERY] = answerCrashQuery;
}

/** The crash's damage alone: collision damage for a vehicle, 1d4 lethal on foot, or a reminder when unlinked. */
async function crashDamage(conflict, side) {
  const state = chaseState(conflict),
    source = state?.[side];
  if (source?.kind === "vehicle") await crashVehicle(source.actor, { mph: state.scale.speedMph });
  else if (source) {
    const roll = await new Roll("1d4").evaluate();
    await roll.toMessage({
      speaker: { alias: loc`Dramatic Conflict` },
      flavor: esc(loc`${sideName(conflict, side)} crashes on foot: lethal collision damage`)
    });
  } else
    await say(
      esc(
        loc`Roll ${sideName(conflict, side)}'s crash: 1d4 lethal on foot, or the vehicle's collision damage at the chase speed, with a Reflex save for each occupant (p.365).`
      ),
      true
    );
}

/** The active player who controls a side's participant (a vehicle's driver counts), if there is one. */
export function strategyPlayer(conflict, side) {
  const uuid = conflict[side]?.actorUuid,
    actor = uuid ? fromUuidSync(uuid) : null,
    person = actor?.type === "vehicle" && actor.system.driver ? fromUuidSync(actor.system.driver) : actor;
  if (!person) return null;
  return game.users?.find?.(user => user.active && !user.isGM && person.testUserPermission?.(user, "OWNER")) ?? null;
}

/**
 * Offer to send a side's Strategy choice to its player, so it stays secret from everyone else at the table. Returns
 * the player's answer, or null when the GC chooses here (or the player cancels or does not answer in time).
 */
async function askPlayerForStrategy(conflict, side, title, list, confirm = systemDialog.confirm, id = "") {
  const player = strategyPlayer(conflict, side);
  if (!player?.query) return null;
  const send = await confirm({
    window: { title: loc`Choose a Strategy` },
    content: `<p>${esc(loc`${player.name} controls ${sideName(conflict, side)}. Ask them to choose the Strategy privately on their own screen?`)}</p>`,
    yes: { label: loc`Ask ${player.name}`, default: true },
    no: { label: loc`Choose here` },
    rejectClose: false
  });
  if (send !== true) return null;
  ui.notifications?.info?.(loc`Waiting for ${player.name} to choose a Strategy.`);
  try {
    const answer = await player.query(
      STRATEGY_QUERY,
      { title, choices: list, conflictId: String(id ?? ""), side, round: conflict.round, waitMs: STRATEGY_TIMEOUT_MS },
      { timeout: STRATEGY_TIMEOUT_MS }
    );
    if (answer?.strategy) return answer;
  } catch {
    // The player disconnected or the wait ran out: the GC chooses instead.
  }
  // A choice made as the wait ended is sent as a late one (conflict-choice.mjs) and may be saved by now, here or by
  // the GC who leads: then the player did choose, and the GC is not asked to choose the same side again.
  await syncConflictSecrets(String(id)).catch(() => false);
  const now = getConflicts()[String(id)];
  if (now && now.round === conflict.round && (now[side]?.strategy || now.step !== "strategies")) return { saved: now };
  ui.notifications?.info?.(loc`${player.name} did not choose a Strategy. Choose it here.`);
  return null;
}

async function announceEnd(id, conflict) {
  const summary = conflictSummary(conflict);
  await say(
    `<b>${esc(conflict.name)}</b> ${loc`ends at Lead ${conflict.lead}: ${conflict.winner === "none" ? "no winner" : `${esc(sideName(conflict, conflict.winner))} (${conflict.winner}) wins`}.${summary.result ? `<br>${esc(summary.result)}` : ""}`}`
  );
  return conflict;
}

const SIDES_WITH_INSTINCTS = conflict =>
  ["predator", "prey"].some(side => (conflict[side].feats ?? []).includes("Driving Instincts"));

/**
 * Save a change made from the Manage dialog only if the stored conflict is still exactly as the dialog showed it,
 * through the lead GC's queue, so a choice made while another GC ended or changed the chase never overwrites that.
 */
const manageSave = async (id, shown, next) =>
  (await commitTransition(id, { revision: Number(shown?.revision) || 0, snapshot: JSON.stringify(shown) }, next)).ran;
const staleManage = () => decline(loc`This conflict changed while the dialog was open. Open Manage again.`);

/** Concede, correct the Lead, or delete the record. */
export async function manageConflict(id) {
  requireGC();
  await readHiddenPicks(id);
  const conflict = getConflicts()[id];
  if (!conflict) return null;
  const rules = CONFLICT_TYPES[conflict.type];
  const tables = Object.values(rules.tables ?? {})
    .map(
      table =>
        `<details><summary>${esc(table.title)}</summary><table><tr>${table.columns.map(column => `<th>${esc(column)}</th>`).join("")}</tr>${table.rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("")}</table></details>`
    )
    .join("");
  const input = await ask(
    loc`${conflict.name}: manage`,
    `
    <p>${loc`Round ${conflict.round}, Lead ${conflict.lead}. ${esc((rules.notes ?? []).join(" "))}`}</p>${tables}
    ${conflict.chase ? `<p>${chaseLine(conflict, chaseState(conflict))}.</p>` : ""}
    <label>${loc`Action`} <select name="action">${options(
      [
        ...(conflict.winner && conflict.crashUndo
          ? [["undoCrash", loc`Undo crash`, loc`Reopen this chase to its state before the crash.`]]
          : []),
        ["lead", loc`Set the Lead`, loc`Adjust the Lead for an outside effect or correction.`],
        // A chase rated by hand keeps only its Room grade, so it can still change Room but has no Smash to track.
        ...(conflict.type === "chase"
          ? [["room", loc`Change Maneuvering Room`, loc`Set a new Maneuvering Room grade for this chase.`]]
          : []),
        ...(conflict.chase ? [["smash", loc`Set Smash points`, loc`Update altitude Smash holder and points.`]] : []),
        ...(conflict.type === "chase"
          ? ["predator", "prey"].flatMap(side => [
              ...((conflict[side].feats ?? []).includes("Photo Finish")
                ? [
                    [
                      `photoFinish-${side}`,
                      loc`${sideName(conflict, side)}: Photo Finish`,
                      loc`All Acceleration and Turning ratings drop by 2.`
                    ]
                  ]
                : []),
              ...((conflict[side].feats ?? []).includes("Driving Instincts") && conflict.step === "strategies"
                ? [
                    [
                      `instinct-${side}`,
                      loc`${sideName(conflict, side)}: Driving Instincts`,
                      loc`Guess the opponent’s Strategy before reveal.`
                    ]
                  ]
                : []),
              ...["Defensive Driving", "Offensive Driving"]
                .filter(
                  feat => (conflict[side].feats ?? []).includes(feat) && !conflict.featUses?.[side]?.includes(feat)
                )
                .map(feat => [`feat-${side}-${feat}`, loc`${sideName(conflict, side)}: ${feat}`, loc`Once per chase.`]),
              [
                `crash-${side}`,
                loc`${sideName(conflict, side)}: crash`,
                loc`Rolls crash damage and removes this side from the chase.`
              ]
            ])
          : []),
        ...(["interrogation", "brainwashing"].includes(conflict.type)
          ? [
              ["predator", "Breaking Points"],
              ["prey", "Hold Out"]
            ]
              .filter(([side, feat]) => (conflict[side].feats ?? []).includes(feat))
              .map(([side, feat]) => [
                `pace-${side}`,
                loc`${sideName(conflict, side)}: ${feat}`,
                loc`Adds +1 to error range and changes this round’s duration.`
              ])
          : []),
        ["concedePredator", loc`${sideName(conflict, "predator")}: concede`],
        ["concedePrey", loc`${sideName(conflict, "prey")}: concede`],
        ["remove", loc`Remove this conflict`]
      ],
      conflict.winner && conflict.crashUndo ? "undoCrash" : "lead"
    )}</select></label>
    <label>${loc`Lead`} <input type="number" name="lead" value="${conflict.lead}" /></label>
    ${
      conflict.type === "chase" && SIDES_WITH_INSTINCTS(conflict)
        ? `<fieldset><legend>${loc`Driving Instincts (p.192)`}</legend><label>${loc`Guessed Strategy`} <select name="instinctGuess">${options(
            CONFLICT_TYPES[conflict.type].strategies.map(entry => [entry.id, entry.name]),
            ""
          )}</select></label><label>${loc`Guessing side’s Chase feats`} <input type="number" name="instinctFeats" min="1" step="1" value="1" /></label></fieldset>`
        : ""
    }
    ${
      conflict.type === "chase"
        ? `<label>${loc`Maneuvering Room`} <select name="room">${options(roomRows(), conflictRoom(conflict) ?? "close")}</select></label>`
        : ""
    }
    ${
      conflict.chase
        ? `<fieldset><legend>${loc`Smash (p.365)`}</legend>
      <p>${loc`A pilot of a powered aircraft 200+ ft. above every foe holds 1 Smash point per Lead point over the next foe; a Maneuver threat adds 1 (or costs 1 if a foe's).`}</p>
      <label>${loc`Held by`} <select name="smashSide">${options(
        [
          ["", loc`Nobody`],
          ["predator", sideName(conflict, "predator")],
          ["prey", sideName(conflict, "prey")]
        ],
        smashState(conflict.chase.smash)?.side ?? ""
      )}</select></label>
      <label>${loc`Points`} <input type="number" name="smashPoints" min="0" value="${smashState(conflict.chase.smash)?.points ?? conflict.lead}" /></label>
    </fieldset>`
        : ""
    }`
  );
  if (!input) return null;
  try {
    if (input.action === "remove") return saveConflict(id, null);
    if (input.action === "undoCrash") {
      const done = await onLead(id, { undoCrash: { snapshot: JSON.stringify(conflict) } });
      if (done.changedPair)
        return decline(
          loc`${done.changedPair} changed after the crash, so the crash cannot be undone without losing that change. Correct the pairs by hand.`
        );
      if (!done.ran) return staleManage();
      await say(
        `<b>${esc(conflict.name)}</b>: ${esc(loc`Crash undone; the chase is open again. Undo any crash damage on the chat card if it was applied.`)}`
      );
      return done.conflict;
    }
    // The crash is bound to the chase as this dialog showed it: a Swap or step taken meanwhile by another GC refuses it.
    if (input.action.startsWith("crash-"))
      return crashSide(id, input.action.slice("crash-".length), "", foundAt(conflict));
    if (input.action.startsWith("photoFinish-")) {
      const side = input.action.slice("photoFinish-".length);
      photoFinish(conflict, side);
      const done = await onLead(id, { photoFinish: { side, snapshot: JSON.stringify(conflict) } });
      if (!done.ran) return staleManage();
      return say(
        `<b>${esc(conflict.name)}</b>${loc`: ${esc(sideName(conflict, side))} uses Photo Finish — every participant’s Acceleration and Turning drop by 2 (total −${2 * done.conflict.photoFinish}).`}`
      );
    }
    if (input.action.startsWith("pace-")) {
      const side = input.action.slice("pace-".length),
        { next, note } = declarePace(conflict, side);
      if (!(await manageSave(id, conflict, next))) return staleManage();
      return say(`<b>${esc(conflict.name)}</b>: ${esc(sideName(conflict, side))} — ${esc(note)}`);
    }
    if (input.action.startsWith("instinct-")) {
      const side = input.action.slice("instinct-".length),
        next = guessStrategy(conflict, side, input.instinctGuess, Number(input.instinctFeats));
      if (!(await manageSave(id, conflict, next))) return staleManage();
      return say(
        `<b>${esc(conflict.name)}</b>: ${esc(sideName(conflict, side))} ${"— " + loc`Driving Instincts guess logged; it is checked when the Strategies are revealed.`}`
      );
    }
    if (input.action.startsWith("feat-")) {
      const [, side, ...rest] = input.action.split("-"),
        feat = rest.join("-");
      // Refuse here first for a clear message; the lead queue checks the whole chain again before saving.
      useConflictFeat(conflict, side, feat);
      const done = await onLead(id, { featUse: { side, feat, snapshot: JSON.stringify(conflict) } });
      if (done.usedIn)
        return decline(loc`${sideName(conflict, side)} already used ${feat} in ${done.usedIn}; it is once per chase.`);
      if (!done.ran) return staleManage();
      return say(`<b>${esc(conflict.name)}</b>: ${esc(sideName(conflict, side))} — ${esc(done.note)}`);
    }
    if (input.action === "smash") {
      const next = structuredClone(conflict),
        side = input.smashSide || "";
      const source = side ? chaseSource(conflict.chase[side]) : null;
      if (source && !(source.kind === "vehicle" && smashEligible(source.system)))
        return refuse(loc`Only a pilot in a powered aircraft can hold Smash points.`);
      next.chase.smash = side ? smashState({ side, points: Number(input.smashPoints) }) : null;
      if (!(await manageSave(id, conflict, next))) return staleManage();
      return say(`<b>${esc(conflict.name)}</b>: ${chaseLine(next, chaseState(next))}.`);
    }
    if (input.action === "room") {
      if (!ROOM_GRADES.includes(input.room)) return refuse(loc`Choose a Maneuvering Room.`);
      const next = structuredClone(conflict);
      if (next.chase) next.chase.room = input.room;
      else next.room = input.room;
      if (!(await manageSave(id, conflict, next))) return staleManage();
      const room = MANEUVERING_ROOM[input.room];
      return say(
        `<b>${esc(conflict.name)}</b>: ${next.chase ? chaseLine(next, chaseState(next)) : loc`Maneuvering Room ${room.label} (Crisis DC ${room.crisisDC})`}.`
      );
    }
    const next =
      input.action === "lead"
        ? adjustLead(conflict, Number(input.lead))
        : concede(conflict, input.action === "concedePredator" ? "predator" : "prey");
    if (!(await manageSave(id, conflict, next))) return staleManage();
    if (next.winner) await announceEnd(id, next);
    else await say(`<b>${esc(conflict.name)}</b>${loc`: Lead set to ${next.lead}.`}`);
    return next;
  } catch (error) {
    return refuseOrThrow(error);
  }
}
