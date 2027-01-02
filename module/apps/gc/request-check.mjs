import { optionsMarkup, raw } from "../dialog-kit.mjs";
import { characterName } from "../../rules/token-numbers.mjs";
/**
 * Ask players for a skill check from the GC side (B-125, W5.4a).
 * Supports recipient presets (Party, Selected tokens, Targeted tokens, Individual) with actor deduplication,
 * owner validation and disconnected notices; check methods (Each, Team highest/lowest, Opposed, Cooperative);
 * GC-rolled secret & passive checks (passive takes no boost or synergy, p.89); searchable skill/check picker
 * with recents and rule-based DCs only; and wire-safe GC `scope: "client"` storage for private DCs/opposition.
 */
import { redrawDrawnCard } from "../../chat-redraw.mjs";
import { refuse } from "../../error-notices.mjs";
import { raiseOpenDialog, rollDialogKey, systemDialog } from "../dialog-theme.mjs";
import { esc } from "../../html.mjs";
import { countNoun, loc } from "../../i18n.mjs";
import { teamActors } from "./state.mjs";
import { announce } from "../../announcements.mjs";
import { noteAnnouncedCard, shortcutLabel } from "../keybindings.mjs";
import { REQUEST_WINDOW_MS, requestOf, requestTakesKey } from "./request-state.mjs";
import { skipDialog } from "../remembered-choices.mjs";
import { readGCAdjudicationSecret, sealGCAdjudicationSecret } from "./client-secrets.mjs";
import { opposedOutcome } from "../../rules/damage-application.mjs";
import {
  applyCooperativeBonus,
  helperLimit,
  helperDC,
  HELPER_BASE_DC,
  HELPER_SYNERGY_LIMIT
} from "../../rules/cooperative.mjs";
import { resolveSkillCheck } from "../../rules/skills.mjs";
import { skillTotalForAbility } from "../../rules/skill-defaults.mjs";
import { resolveSkillResult } from "../../rules/checks.mjs";

export const CHECK_PRESETS = Object.freeze(["party", "selected", "targeted", "individual"]);
export const CHECK_METHODS = Object.freeze(["each", "highest", "lowest", "opposed", "cooperative"]);
export const CHECK_MODES = Object.freeze(["active", "secret", "passive"]);

/**
 * Printed Spycraft 2.0 fixed base DCs for specific named checks only — never a generic TL-to-DC formula.
 * Situational checks return null so the GC sets the DC from the scene.
 */
const RULE_BASED_DCS = Object.freeze({
  "medicine:first-aid": { dc: 15, note: "First Aid base DC 15 (p.141)" },
  "medicine:stabilize": { dc: 15, note: "Stabilize base DC 15 (p.142)" },
  "medicine:surgery": { dc: 20, note: "Surgery base DC 20 (p.142)" }
});

const RECENT_LIMIT = 8;
let memoryRecents = [];

const skills = () =>
  Object.values(globalThis.CONFIG?.SPYCRAFT?.skills ?? {}).sort((a, b) => a.name.localeCompare(b.name));

/** Return a rule-based DC suggestion only where a printed rule defines one; null otherwise. */
export function suggestedRuleDC(skillKey, checkId = "", { method = "each" } = {}) {
  if (method === "cooperative") {
    return { dc: HELPER_BASE_DC, note: loc`Cooperative helper base DC ${HELPER_BASE_DC} (p.91)` };
  }
  const key = `${String(skillKey ?? "")}:${String(checkId ?? "")}`;
  const entry = RULE_BASED_DCS[key];
  return entry ? { ...entry } : null;
}

/** Read this GC's recent asked checks (client-scoped setting with in-memory fallback). */
export function recentAskedChecks() {
  try {
    const stored = globalThis.game?.settings?.get?.("spycraft2", "gcRecentChecks");
    if (Array.isArray(stored)) return stored.filter(entry => entry?.skillKey).slice(0, RECENT_LIMIT);
  } catch {
    // Setting not registered in lightweight unit tests.
  }
  return [...memoryRecents];
}

/** Record a skill/check choice at the front of this GC's recents list. */
export async function rememberAskedCheck(skillKey, checkId = "") {
  const entry = { skillKey: String(skillKey ?? ""), checkId: String(checkId ?? "") };
  if (!entry.skillKey) return [];
  const next = [
    entry,
    ...recentAskedChecks().filter(item => item.skillKey !== entry.skillKey || (item.checkId ?? "") !== entry.checkId)
  ].slice(0, RECENT_LIMIT);
  memoryRecents = next;
  try {
    if (globalThis.game?.settings?.set) await globalThis.game.settings.set("spycraft2", "gcRecentChecks", next);
  } catch {
    // Ignore when setting is unavailable in unit tests.
  }
  return next;
}

/** Build flat searchable picker rows for all skills and their named checks, with recents flagged. */
export function checkPickerEntries({ recents = recentAskedChecks(), query = "" } = {}) {
  const q = String(query ?? "")
    .trim()
    .toLowerCase();
  const recentSet = new Set(recents.map(r => `${r.skillKey}:${r.checkId ?? ""}`));
  const all = [];
  for (const skill of skills()) {
    const general = {
      value: `${skill.key}:`,
      skillKey: skill.key,
      checkId: "",
      skillName: skill.name,
      checkName: "",
      label: skill.name,
      mode: "active",
      recent: recentSet.has(`${skill.key}:`)
    };
    all.push(general);
    for (const check of skill.checks ?? []) {
      const mode = /passive/i.test(check.mode ?? "")
        ? "passive"
        : /secret/i.test(check.mode ?? "")
          ? "secret"
          : "active";
      all.push({
        value: `${skill.key}:${check.id}`,
        skillKey: skill.key,
        checkId: check.id,
        skillName: skill.name,
        checkName: check.name,
        label: `${skill.name} / ${check.name}`,
        mode,
        recent: recentSet.has(`${skill.key}:${check.id}`)
      });
    }
  }
  if (!q) return all;
  return all.filter(
    entry =>
      entry.label.toLowerCase().includes(q) ||
      entry.skillName.toLowerCase().includes(q) ||
      entry.checkName.toLowerCase().includes(q)
  );
}

/**
 * Resolve recipient actors for a preset, deduplicating repeated tokens/actors, validating player ownership,
 * and identifying recipients whose owning players are disconnected.
 */
export function resolveCheckRecipients({
  preset = "party",
  party = null,
  selectedTokens = null,
  targetedTokens = null,
  individualActors = null,
  users = null,
  allowedTypes = ["agent"]
} = {}) {
  const allUsers = [...(users ?? globalThis.game?.users ?? [])];
  const allowed = new Set(allowedTypes ?? ["agent"]);
  const rawActors = (() => {
    if (preset === "selected") {
      const tokens = selectedTokens ?? globalThis.canvas?.tokens?.controlled ?? [];
      return [...tokens].map(t => t?.actor).filter(Boolean);
    }
    if (preset === "targeted") {
      const tokens = targetedTokens ?? [...(globalThis.game?.user?.targets ?? [])];
      return [...tokens].map(t => t?.actor).filter(Boolean);
    }
    if (preset === "individual") {
      return [...(individualActors ?? teamActors())].filter(Boolean);
    }
    return [...(party ?? teamActors())].filter(Boolean);
  })();

  const seen = new Set();
  const recipients = [];
  const disconnected = [];
  const unowned = [];

  for (const actor of rawActors) {
    if (allowed.size && !allowed.has(actor?.type)) continue;
    const key = actor?.uuid ?? actor?.id;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const playerOwners = allUsers.filter(
      user => !user?.isGM && (actor.testUserPermission?.(user, "OWNER") === true || actor.ownership?.[user.id] === 3)
    );
    const connectedOwners = playerOwners.filter(user => user.active === true);
    const disconnectedOwners = playerOwners.filter(user => user.active !== true);
    const hasPlayerOwner = playerOwners.length > 0 || actor.hasPlayerOwner === true;
    const isDisconnected = playerOwners.length > 0 && connectedOwners.length === 0;
    const name = characterName(actor);
    if (isDisconnected) disconnected.push(name);
    if (!hasPlayerOwner) unowned.push(name);
    recipients.push({
      uuid: actor.uuid ?? key,
      id: actor.id ?? key,
      actor,
      name,
      hasPlayerOwner,
      owners: playerOwners.map(u => u.name ?? u.id),
      connectedOwners: connectedOwners.map(u => u.name ?? u.id),
      disconnectedOwners: disconnectedOwners.map(u => u.name ?? u.id),
      disconnected: isDisconnected
    });
  }
  return { preset, recipients, disconnected, unowned };
}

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

/**
 * Resolve an opposed check request (p.91): equal results stand as a tie unless a clear winner is needed
 * (`breakTies: true`), in which case the higher bonus wins, and if bonuses also tie a d20 roll-off decides.
 */
export function resolveOpposedRequest(first = {}, second = {}, { breakTies = false, rollOff = null } = {}) {
  const base = opposedOutcome(first, second, { breakTies });
  if (base !== "tie" || !breakTies) return { outcome: base, method: base === "tie" ? "tie" : "total-or-bonus" };
  if (first.total === second.total && rollOff) {
    const a = Number(rollOff.first),
      b = Number(rollOff.second);
    if (Number.isFinite(a) && Number.isFinite(b) && a !== b) {
      return { outcome: a > b ? "first" : "second", method: "d20-roll-off", rollOff: { first: a, second: b } };
    }
  }
  return { outcome: "tie", method: "needs-roll-off" };
}

/**
 * Resolve a cooperative check request (p.91): compute helper DC, cap helper synergy at +5, add uncapped +1 per
 * helper critical success, and ruin the attempt if any helper suffers a critical failure.
 */
export function resolveCooperativeRequest({
  leader = {},
  leaderResult = null,
  helpers = [],
  setDC = false,
  priorSynergy = 0,
  max = null
} = {}) {
  const dc = helperDC({ setDC, leaderResult });
  const normalized = (helpers ?? []).map(h => {
    const criticalFailure = h.criticalFailure === true;
    const critical = h.critical === true && !criticalFailure;
    const success =
      typeof h.success === "boolean"
        ? h.success && !criticalFailure
        : Number.isFinite(h.total) && h.total >= dc && !criticalFailure;
    return { ...h, success, critical, criticalFailure };
  });
  const adjusted = applyCooperativeBonus(
    {
      ...leader,
      rawTotal: leader.rawTotal ?? leaderResult,
      cooperative: { ...leader.cooperative, role: "leader", priorSynergy }
    },
    normalized,
    { max }
  );
  const { helperResults: _helpers, ...outcome } = adjusted.cooperative.result;
  const finalResult = Number.isFinite(leaderResult) && !outcome.ruined ? adjusted.effectiveTotal : null;
  return {
    helperDC: dc,
    synergyCap: HELPER_SYNERGY_LIMIT,
    ...outcome,
    finalResult
  };
}

/**
 * Passive check math (p.89): rolled secretly by the GC; takes no action-die boost and no synergy bonus.
 */
export function passiveCheckPlan({ bonus = 0, modifier = 0, die = null, boost = 0, synergy = 0 } = {}) {
  const baseBonus = Number(bonus) || 0,
    misc = Number(modifier) || 0,
    natural = Number.isFinite(die) ? Number(die) : null;
  return {
    mode: "passive",
    rollMode: "blindroll",
    boostAllowed: false,
    synergyAllowed: false,
    strippedBoost: Number(boost) || 0,
    strippedSynergy: Number(synergy) || 0,
    effectiveBonus: baseBonus + misc,
    total: natural === null ? null : natural + baseBonus + misc
  };
}

/** Seal a check request's private DC / opposing values exclusively in this GC's `scope: "client"` store. */
export async function sealCheckRequestSecret(requestId, payload, { revision = 1 } = {}) {
  return sealGCAdjudicationSecret(`checkRequest:${String(requestId)}`, payload, { revision });
}

/** Read a check request's private DC / opposing values for an authorized GC (locally or via GC-to-GC query). */
export async function readCheckRequestSecret(request) {
  if (!request?.secretRef) return { status: "unavailable", holderId: "", reason: "none" };
  return readGCAdjudicationSecret(request.secretRef);
}

/** The roll buttons this user may press on a request card: one per requested agent they own. */
export function requestButtons(request, actorFor) {
  if (request?.gcRollsOnly) return [];
  return (request?.actorUuids ?? [])
    .map(uuid => actorFor(uuid))
    .filter(actor => actor?.isOwner && actor.type === "agent")
    .map(actor => ({ actor, label: loc`Roll ${request.skillName}: ${characterName(actor)}` }));
}

function buildRequestCardText({ method, mode, skillName, checkName, names, leaderName, note, disconnected }) {
  const label = checkName ? `${skillName} (${checkName})` : skillName;
  let line;
  if (method === "highest" || method === "lowest") {
    line = teamRequestText({ skillName: label, names, mode: method, note });
  } else if (method === "cooperative") {
    const helpers = names.filter(n => n !== leaderName);
    const base = helpers.length
      ? loc`Cooperative ${label} check (p.91): ${leaderName || names[0]} leads; ${helpers.join(", ")} help.`
      : loc`Cooperative ${label} check (p.91): ${leaderName || names[0]} leads.`;
    line = note ? `${base} ${note}` : base;
  } else if (method === "opposed") {
    const base = loc`Opposed ${label} check (p.91) for ${names.join(", ")}.`;
    line = note ? `${base} ${note}` : base;
  } else {
    line = requestText({ skillName: label, names, note });
  }
  const suffix = [];
  if (mode === "passive") suffix.push(loc`GC rolls passively in secret (no boost or synergy, p.89).`);
  else if (mode === "secret") suffix.push(loc`GC rolls secretly.`);
  if (disconnected?.length) suffix.push(loc`Disconnected: ${disconnected.join(", ")}.`);
  return suffix.length ? `${line} ${suffix.join(" ")}` : line;
}

/**
 * Resolve a posted request's rolls through the Opposed or Cooperative rules (p.91), reading any private DC or
 * opposing bonus strictly from the GC client-secret store and caching generated opposition/tie-break rolls so
 * repeated comparisons stay deterministic.
 */
const comparisonsInFlight = new Map();
export async function resolveCheckRequestOutcome(message, options) {
  const request = requestOf(message);
  if (request?.method !== "opposed") return resolveOutcome(message, options);
  const key = JSON.stringify([globalThis.game?.world?.id, request.id, request.revision]);
  if (!comparisonsInFlight.has(key)) {
    comparisonsInFlight.set(
      key,
      resolveOutcome(message, options).finally(() => comparisonsInFlight.delete(key))
    );
  }
  return comparisonsInFlight.get(key);
}

async function resolveOutcome(
  message,
  {
    messages = globalThis.game?.messages ?? [],
    opposingTotal = null,
    opposingBonus = null,
    rollOff = null,
    allowPartial = false
  } = {}
) {
  const request = requestOf(message);
  if (!request) return null;
  if (request.mode === "passive" && request.method === "cooperative") {
    return { status: "refused", reason: loc`Passive checks cannot be cooperative (no synergy, p.89).` };
  }
  const rolls = requestRolls(message, messages);
  if (request.method === "cooperative") {
    const leaderUuid = request.leaderUuid ?? request.actorUuids?.[0];
    const leaderCard = leaderUuid ? rolls.get(leaderUuid) : null;
    const leaderCheck = leaderCard?.flags?.spycraft2;
    if (!Number.isFinite(leaderCheck?.effectiveTotal)) {
      return { status: "waiting", reason: loc`Waiting for the cooperative leader's roll.` };
    }
    const named = globalThis.CONFIG?.SPYCRAFT?.skills?.[request.skill]?.checks?.find(c => c.id === request.checkId);
    const max =
      request.helperMax ??
      (named
        ? helperLimit(named, { charismaMod: globalThis.fromUuidSync?.(leaderUuid)?.system?.abilities?.cha?.mod }).max
        : null);
    const requestedHelpers = (request.actorUuids ?? []).filter(u => u !== leaderUuid).slice(0, max ?? undefined);
    const pendingHelpers = requestedHelpers.filter(
      u => !Number.isFinite(rolls.get(u)?.flags?.spycraft2?.effectiveTotal)
    );
    if (!allowPartial && pendingHelpers.length > 0) {
      return {
        status: "waiting",
        pendingHelpers,
        reason: loc`Waiting for ${pendingHelpers.length} ${countNoun(pendingHelpers.length, loc`helper`, loc`helpers`)} to roll.`
      };
    }
    const helpers = [];
    for (const uuid of requestedHelpers) {
      const c = rolls.get(uuid)?.flags?.spycraft2;
      if (!Number.isFinite(c?.effectiveTotal)) continue;
      helpers.push({
        uuid,
        total: c.effectiveTotal,
        critical: c.criticalSuccess === true,
        criticalFailure: c.criticalFailure === true
      });
    }
    const secret = request.secretRef ? await readCheckRequestSecret(request) : { status: "unavailable" };
    const privateDC = secret.status === "ok" && Number.isFinite(secret.payload?.dc) ? secret.payload.dc : null;
    const setDC = request.hasSetDC === true || privateDC !== null;
    const priorSynergy = Number(leaderCheck.synergy ?? leaderCheck.cooperative?.priorSynergy ?? 0) || 0;
    const outcome = resolveCooperativeRequest({
      leader: leaderCheck,
      max,
      leaderResult: leaderCheck.effectiveTotal,
      helpers,
      setDC,
      priorSynergy
    });
    return {
      status: "resolved",
      method: "cooperative",
      leaderUuid,
      setDC,
      ...(privateDC !== null
        ? { privateDC, metDC: outcome.finalResult !== null && outcome.finalResult >= privateDC }
        : {}),
      ...outcome
    };
  }
  if (request.method === "opposed") {
    const entries = (request.actorUuids ?? [])
      .map(uuid => {
        const c = rolls.get(uuid)?.flags?.spycraft2;
        if (!Number.isFinite(c?.effectiveTotal)) return null;
        return {
          uuid,
          total: c.effectiveTotal,
          bonus: Number.isFinite(c.naturalDie) ? c.rawTotal - c.naturalDie : null
        };
      })
      .filter(Boolean);
    if (!entries.length) return { status: "waiting", reason: loc`Waiting for an opposed roll.` };
    const secret = request.secretRef ? await readCheckRequestSecret(request) : { status: "unavailable" };
    const storedBonus =
      secret.status === "ok" && Number.isFinite(secret.payload?.opposingBonus) ? secret.payload.opposingBonus : null;
    const oppBonus = Number.isFinite(opposingBonus) ? opposingBonus : storedBonus;
    if (request.externalOpposition === true && !Number.isFinite(opposingTotal) && !Number.isFinite(oppBonus)) {
      return {
        status: "waiting",
        needsOpposingTotal: true,
        reason: loc`The private opposing bonus is held by an offline GC. Enter the opposing total to compare.`
      };
    }
    const cacheId = `checkRequestOutcome:${request.id}`;
    const cacheLookup = request.outcomeCacheRef ?? {
      operationId: cacheId,
      revision: Number(request.revision) || 1,
      sealedBy: request.secretRef?.sealedBy || globalThis.game?.user?.id || ""
    };
    const cachedRes = await readGCAdjudicationSecret(cacheLookup);
    const cached = cachedRes.status === "ok" && cachedRes.payload ? { ...cachedRes.payload } : {};
    let cacheDirty = false;
    const saveCache = async () => {
      if (!cacheDirty || !globalThis.game?.user?.isGM) return;
      const ref = await sealGCAdjudicationSecret(cacheId, cached, { revision: Number(request.revision) || 1 }).catch(
        () => null
      );
      if (ref && typeof message?.update === "function") {
        await message.update({ "flags.spycraft2.checkRequest.outcomeCacheRef": ref }).catch(() => null);
      }
    };

    const resolvePair = async (first, second, pairKey) => {
      const pairRollOff = rollOff ?? cached.rollOffs?.[pairKey] ?? null;
      let resolved = resolveOpposedRequest(first, second, {
        breakTies: request.breakTies === true,
        rollOff: pairRollOff
      });
      if (resolved.outcome === "tie" && resolved.method === "needs-roll-off" && !pairRollOff) {
        let a, b;
        do {
          a = (await new Roll("1d20").evaluate()).total;
          b = (await new Roll("1d20").evaluate()).total;
        } while (a === b);
        cached.rollOffs = { ...(cached.rollOffs ?? {}), [pairKey]: { first: a, second: b } };
        cacheDirty = true;
        resolved = resolveOpposedRequest(first, second, { breakTies: true, rollOff: { first: a, second: b } });
      }
      return {
        uuid: first.uuid,
        first,
        second,
        outcome: resolved.outcome,
        resolutionMethod: resolved.method,
        ...(resolved.rollOff ? { rollOff: resolved.rollOff } : {})
      };
    };

    const hasExternalOpposition =
      request.externalOpposition === true || Number.isFinite(opposingTotal) || Number.isFinite(oppBonus);
    if (hasExternalOpposition) {
      let second;
      if (Number.isFinite(opposingTotal)) {
        second = { total: Number(opposingTotal), bonus: oppBonus };
      } else if (cached.opposingRoll && cached.opposingRoll.bonus === oppBonus) {
        second = cached.opposingRoll;
      } else {
        const oppRoll = await new Roll("1d20").evaluate();
        second = { total: oppRoll.total + oppBonus, bonus: oppBonus, die: oppRoll.total };
        cached.opposingRoll = second;
        cacheDirty = true;
      }
      const comparisons = [];
      for (const entry of entries) comparisons.push(await resolvePair(entry, second, entry.uuid));
      await saveCache();
      const lead = comparisons[0];
      return {
        status: "resolved",
        method: "opposed",
        resolutionMethod: lead.resolutionMethod,
        outcome: lead.outcome,
        first: lead.first,
        second: lead.second,
        ...(lead.rollOff ? { rollOff: lead.rollOff } : {}),
        comparisons
      };
    }

    if ((request.actorUuids ?? []).length !== 2) {
      return {
        status: "waiting",
        needsOpposingTotal: true,
        reason: loc`Enter or roll an opposing result first.`
      };
    }
    if (entries.length < 2) {
      return { status: "waiting", reason: loc`Waiting for both participants to roll.` };
    }
    const pair = await resolvePair(entries[0], entries[1], `${entries[0].uuid}:${entries[1].uuid}`);
    await saveCache();
    return {
      status: "resolved",
      method: "opposed",
      resolutionMethod: pair.resolutionMethod,
      outcome: pair.outcome,
      first: pair.first,
      second: pair.second,
      ...(pair.rollOff ? { rollOff: pair.rollOff } : {}),
      comparisons: [pair]
    };
  }
  return null;
}

/**
 * Compute an actor's effective bonus and cap/threat metadata for a GC-rolled secret or passive check, honoring
 * named-check eligibility (`blocked` / `blockedReason`) and refusing actors without a finite bonus.
 */
function resolveGCRequestedBonus(actor, request) {
  const skillData = actor?.system?.skillTotals?.[request.skill];
  if (!skillData) return { refusal: loc`${characterName(actor)} has no total for ${request.skillName}.` };
  const skillDef = globalThis.CONFIG?.SPYCRAFT?.skills?.[request.skill];
  const checkDef = request.checkId ? (skillDef?.checks ?? []).find(c => c.id === request.checkId) : null;
  if (checkDef) {
    try {
      const planned = resolveSkillCheck(actor.system, request.skill, checkDef, {
        secret: true,
        ...(request.mode === "passive" ? { customMode: "Passive", synergySkill: "none" } : {}),
        ...(request.mode === "secret" ? { customMode: "Secret" } : {}),
        ...(request.ability ? { ability: request.ability } : {}),
        ...(request.focus ? { focus: request.focus } : {})
      });
      if (planned?.blocked) {
        return { refusal: planned.blockedReason || loc`${characterName(actor)} cannot make this check right now.` };
      }
      if (planned?.refusal) return { refusal: planned.refusal };
      if (planned && Number.isFinite(planned.total)) {
        const synergyBonus = Number(planned.synergyBonus ?? planned.synergy) || 0;
        const passive = request.mode === "passive";
        return {
          bonus: passive ? planned.total - synergyBonus : planned.total,
          synergy: passive ? 0 : synergyBonus,
          cap: Number.isFinite(planned.cap) ? planned.cap : null,
          threat: planned.threat ?? 20,
          error: planned.error ?? 1
        };
      }
    } catch {
      // Fall through to direct skillTotalForAbility lookup for lightweight test actors lacking full ability blocks.
    }
    const checkAbility = request.ability || checkDef.attributes?.[0];
    const computedTotal = checkAbility
      ? Number(skillTotalForAbility(actor.system, request.skill, checkAbility)?.total)
      : NaN;
    const abilityTotal = Number.isFinite(computedTotal)
      ? computedTotal
      : checkAbility
        ? Number(skillData.byAbility?.[checkAbility])
        : NaN;
    if (Number.isFinite(abilityTotal)) {
      return {
        bonus: abilityTotal,
        synergy: 0,
        cap: Number.isFinite(skillData.cap) ? skillData.cap : null,
        threat: skillData.threat ?? 20,
        error: skillData.error ?? 1
      };
    }
  }
  const baseTotal = Number(skillData.total);
  if (!Number.isFinite(baseTotal)) {
    return { refusal: loc`${characterName(actor)} has no total for ${request.skillName}.` };
  }
  return {
    bonus: baseTotal,
    synergy: 0,
    cap: Number.isFinite(skillData.cap) ? skillData.cap : null,
    threat: skillData.threat ?? 20,
    error: skillData.error ?? 1
  };
}

/** Roll a secret or passive check for one actor on the GC's side without revealing private DCs or totals to players. */
export async function gcRollRequestedCheck(message, actor, { checkRefusal = null } = {}) {
  if (!globalThis.game?.user?.isGM) return refuse(loc`Only the GC rolls secret or passive checks.`);
  const request = requestOf(message);
  if (!request || !actor) return refuse(loc`That check request is no longer available.`);
  const blocked = checkRefusal?.();
  if (blocked) return refuse(blocked);
  const resolvedBonus = resolveGCRequestedBonus(actor, request);
  if (resolvedBonus.refusal) return refuse(resolvedBonus.refusal);
  const mode = request.mode === "passive" ? "passive" : "secret";
  const roll = await new Roll("1d20").evaluate();
  const rechecked = checkRefusal?.();
  if (rechecked) return refuse(rechecked);
  const plan =
    mode === "passive"
      ? passiveCheckPlan({ bonus: resolvedBonus.bonus, die: roll.total, synergy: resolvedBonus.synergy })
      : {
          mode: "secret",
          rollMode: "blindroll",
          effectiveBonus: resolvedBonus.bonus,
          total: roll.total + resolvedBonus.bonus
        };
  const capped = resolveSkillResult(plan.total, roll.total, {
    cap: resolvedBonus.cap,
    threat: resolvedBonus.threat
  });
  const effectiveTotal = capped.total;
  const secret = request.secretRef ? await readCheckRequestSecret(request) : { status: "unavailable" };
  const dc = secret.status === "ok" && Number.isFinite(secret.payload?.dc) ? secret.payload.dc : null;
  const gmIds = [...(globalThis.game?.users ?? [])].filter(u => u.isGM).map(u => u.id);
  // Wire privacy: never write the private DC into the whispered ChatMessage; compare locally for the GC only.
  const posted = await ChatMessage.create({
    whisper: gmIds,
    blind: true,
    speaker: ChatMessage.getSpeaker?.({ actor }) ?? { alias: characterName(actor) },
    rolls: [roll],
    content: `<p class="spycraft2">${esc(
      loc`${characterName(actor)} — ${mode === "passive" ? loc`passive` : loc`secret`} ${request.skillName}: ${effectiveTotal} (d20 ${roll.total} + ${plan.effectiveBonus}).`
    )}</p>`,
    flags: {
      spycraft2: {
        checkRequestId: request.id,
        actorUuid: actor.uuid,
        checkKind: "skill",
        skillKey: request.skill,
        checkId: request.checkId ?? "",
        ...(request.focus ? { focus: request.focus } : {}),
        mode,
        rollMode: "blindroll",
        rawTotal: plan.total,
        effectiveTotal,
        capped: capped.limited,
        cap: resolvedBonus.cap,
        synergy: mode === "passive" ? 0 : resolvedBonus.synergy,
        naturalDie: roll.total,
        threat: resolvedBonus.threat,
        error: resolvedBonus.error,
        successConfirmed: null,
        threatConfirmed: false,
        errorConfirmed: false,
        actionDiceAllowed: mode !== "passive",
        passiveNoBoost: mode === "passive",
        passiveNoSynergy: mode === "passive"
      }
    }
  });
  if (dc !== null) {
    globalThis.ui?.notifications?.info?.(
      effectiveTotal >= dc
        ? loc`${characterName(actor)} met private DC ${dc} (${effectiveTotal}).`
        : loc`${characterName(actor)} missed private DC ${dc} (${effectiveTotal}).`
    );
  }
  return posted;
}

export async function requestSkillCheck() {
  if (!game.user?.isGM) return refuse(loc`Only the GC asks for checks.`);
  const party = teamActors();
  const selected = resolveCheckRecipients({ preset: "selected" }).recipients;
  const targeted = resolveCheckRecipients({ preset: "targeted" }).recipients;
  const allCandidates = resolveCheckRecipients({
    preset: "individual",
    individualActors: [
      ...party,
      ...selected.map(r => r.actor),
      ...targeted.map(r => r.actor),
      ...[...(game.actors ?? [])].filter(a => a.type === "agent")
    ]
  });
  if (!allCandidates.recipients.length)
    return refuse(loc`There is no agent to ask. Add the team on the mission screen first.`);

  const entries = checkPickerEntries();
  const recentEntries = entries.filter(e => e.recent);
  const allOptionsHtml = [
    ...(recentEntries.length
      ? [
          `<optgroup label="${esc(loc`Recent`)}">${recentEntries
            .map(e => `<option value="${esc(e.value)}" data-mode="${esc(e.mode)}">${esc(e.label)}</option>`)
            .join("")}</optgroup>`
        ]
      : []),
    `<optgroup label="${esc(loc`All skills and checks`)}">${entries
      .map(e => `<option value="${esc(e.value)}" data-mode="${esc(e.mode)}">${esc(e.label)}</option>`)
      .join("")}</optgroup>`
  ].join("");

  const presetDefault = selected.length ? "selected" : party.length ? "party" : "individual";
  const input = await systemDialog.input({
    window: { title: loc`Ask for a skill check` },
    rejectClose: false,
    ok: { label: loc`Ask` },
    content: optionsMarkup({
      fields: [
        {
          select: "preset",
          label: loc`Recipients`,
          selected: presetDefault,
          options: [
            ["party", loc`Party (${party.length})`],
            ["selected", loc`Selected tokens (${selected.length})`],
            ["targeted", loc`Targeted tokens (${targeted.length})`],
            ["individual", loc`Individual agents`]
          ]
        },
        raw(`<fieldset data-sc2-individual><legend>${esc(loc`Agents`)}</legend>`),
        raw(
          allCandidates.recipients
            .map(
              (r, idx) =>
                `<label><input type="checkbox" name="agent-${idx}" data-actor-uuid="${esc(r.uuid)}"${party.some(a => a.uuid === r.uuid) ? " checked" : ""} /> ${esc(r.name)}${r.disconnected ? ` (${esc(loc`offline`)})` : !r.hasPlayerOwner ? ` (${esc(loc`GC only`)})` : ""}</label>`
            )
            .join("")
        ),
        raw(`</fieldset>`),
        raw(
          `<label>${esc(loc`Filter skill or check`)} <input type="search" name="skillFilter" placeholder="${esc(loc`Type to filter…`)}" /></label>`
        ),
        {
          select: "checkTarget",
          label: loc`Skill or check`,
          optionsHtml: raw(allOptionsHtml)
        },
        { text: "focus", label: loc`Focus (when required)`, maxlength: 100 },
        {
          select: "mode",
          label: loc`Check visibility`,
          options: [
            ["active", loc`Active (players roll)`],
            ["secret", loc`Secret (GC rolls privately)`],
            ["passive", loc`Passive (GC rolls, no boost or synergy, p.89)`]
          ]
        },
        {
          select: "method",
          label: loc`Who rolls`,
          options: [
            ["each", loc`Each agent`, loc`Every chosen agent rolls individually.`],
            ["highest", loc`Team check (highest)`, loc`One success serves all; the highest bonus rolls.`],
            ["lowest", loc`Team check (lowest)`, loc`Every member must succeed; the lowest bonus rolls.`],
            ["opposed", loc`Opposed check`, loc`Compare results against an opposing roll (p.91).`],
            ["cooperative", loc`Cooperative check`, loc`One leader with helpers (p.91).`]
          ]
        },
        {
          select: "leaderUuid",
          label: loc`Cooperative leader`,
          options: allCandidates.recipients.map(r => [r.uuid, r.name])
        },
        {
          check: "breakTies",
          label: loc`Opposed tie needs a clear winner (higher bonus, then d20)`
        },
        {
          number: "privateDC",
          label: loc`Private DC (GC-only local store, optional)`,
          step: 1
        },
        {
          number: "opposingBonus",
          label: loc`Private opposing bonus (optional)`,
          step: 1
        },
        raw(`<p class="hint" data-sc2-rule-dc></p>`),
        { text: "note", label: loc`Note for the players (optional)`, maxlength: 200 },
        raw(`<p class="hint">`),
        raw(
          loc`Private DCs and opposing bonuses stay in your local GC store (readable by other connected GCs) and are never written to the chat card or world.`
        ),
        raw(`</p>`)
      ]
    }),
    render: (event, app) => {
      const root = app?.element ?? event?.target;
      const filterInput = root?.querySelector?.('input[name="skillFilter"]');
      const targetSelect = root?.querySelector?.('select[name="checkTarget"]');
      const modeSelect = root?.querySelector?.('select[name="mode"]');
      const methodSelect = root?.querySelector?.('select[name="method"]');
      const presetSelect = root?.querySelector?.('select[name="preset"]');
      const dcHint = root?.querySelector?.("[data-sc2-rule-dc]");
      const individualBox = root?.querySelector?.("[data-sc2-individual]");
      const leaderRow = root?.querySelector?.('select[name="leaderUuid"]')?.closest?.("label");
      const focusRow = root?.querySelector?.('input[name="focus"]')?.closest?.("label");
      const tieRow = root?.querySelector?.('input[name="breakTies"]')?.closest?.("label");
      const opposingRow = root?.querySelector?.('input[name="opposingBonus"]')?.closest?.("label");

      const syncVisibility = () => {
        if (individualBox && presetSelect) individualBox.hidden = presetSelect.value !== "individual";
        const method = methodSelect?.value ?? "each";
        if (leaderRow) leaderRow.hidden = method !== "cooperative";
        if (tieRow) tieRow.hidden = method !== "opposed";
        if (opposingRow) opposingRow.hidden = method !== "opposed";
        const [sk, ck] = String(targetSelect?.value ?? "").split(":");
        if (focusRow) focusRow.hidden = !globalThis.CONFIG?.SPYCRAFT?.skills?.[sk]?.focus;
        const suggestion = suggestedRuleDC(sk, ck, { method });
        if (dcHint) dcHint.textContent = suggestion ? suggestion.note : "";
      };
      const syncMode = () => {
        const opt = targetSelect?.selectedOptions?.[0];
        if (opt?.dataset?.mode && modeSelect) modeSelect.value = opt.dataset.mode;
        syncVisibility();
      };
      filterInput?.addEventListener?.("input", () => {
        const filtered = checkPickerEntries({ query: filterInput.value });
        if (!targetSelect) return;
        const doc = targetSelect.ownerDocument ?? document;
        targetSelect.replaceChildren(
          ...filtered.map(e => {
            const option = doc.createElement("option");
            option.value = e.value;
            option.dataset.mode = e.mode;
            option.textContent = e.label;
            return option;
          })
        );
        syncMode();
      });
      targetSelect?.addEventListener?.("change", syncMode);
      methodSelect?.addEventListener?.("change", syncVisibility);
      presetSelect?.addEventListener?.("change", syncVisibility);
      syncMode();
    }
  });
  if (!input) return null;

  const preset = CHECK_PRESETS.includes(input.preset) ? input.preset : "party";
  const resolved =
    preset === "individual"
      ? resolveCheckRecipients({
          preset: "individual",
          individualActors: allCandidates.recipients
            .filter((r, idx) => input[`agent-${idx}`] === true || input[`agent-${r.id}`] === true)
            .map(r => r.actor)
        })
      : resolveCheckRecipients({ preset, party });
  if (!resolved.recipients.length) return refuse(loc`Choose at least one recipient for this check.`);

  const [skillKey, checkId = ""] = String(input.checkTarget ?? input.skill ?? "").split(":");
  const skill = globalThis.CONFIG?.SPYCRAFT?.skills?.[skillKey];
  if (!skill) return refuse(loc`Choose a skill from the list.`);
  const namedCheck = checkId ? (skill.checks ?? []).find(c => c.id === checkId) : null;
  const method = CHECK_METHODS.includes(input.method ?? input.mode) ? (input.method ?? input.mode) : "each";
  const mode = CHECK_MODES.includes(input.mode) ? input.mode : "active";
  if (mode === "passive" && method === "cooperative") {
    return refuse(loc`Passive checks cannot be cooperative (no synergy, p.89).`);
  }
  const note = String(input.note ?? "").trim();
  const focus = skill.focus ? String(input.focus ?? "").trim() : "";
  const team = method === "highest" || method === "lowest";
  const chosen = resolved.recipients.map(r => r.actor);
  const check = { skill: skill.key, skillName: skill.name, checkId: namedCheck?.id ?? "", mode, focus };

  const rollers = team
    ? teamCheckRollers(
        chosen
          .map(actor => {
            const calc = resolveGCRequestedBonus(actor, check);
            return calc.refusal ? null : { uuid: actor.uuid, name: characterName(actor), bonus: calc.bonus };
          })
          .filter(Boolean),
        method
      )
    : chosen.map(actor => ({ uuid: actor.uuid, name: characterName(actor) }));
  if (!rollers.length) return refuse(loc`None of the chosen agents has a bonus to read for that skill.`);

  const rawOpp =
    input.opposingBonus === "" || input.opposingBonus === null || input.opposingBonus === undefined
      ? null
      : Number(input.opposingBonus);
  if (method === "opposed" && !Number.isFinite(rawOpp) && rollers.length > 2) {
    return refuse(loc`Direct opposed checks need two agents, or enter a private opposing bonus.`);
  }
  if (method === "cooperative" && input.leaderUuid && !rollers.some(r => r.uuid === input.leaderUuid)) {
    return refuse(loc`Choose a cooperative leader from the selected recipients.`);
  }
  const leaderUuid = method === "cooperative" ? input.leaderUuid || rollers[0].uuid : null;
  let helperMax = null;
  if (leaderUuid) {
    if (namedCheck) {
      const leader = chosen.find(a => a.uuid === leaderUuid);
      helperMax = helperLimit(namedCheck, { charismaMod: leader.system?.abilities?.cha?.mod }).max;
      if (helperMax !== null && rollers.length - 1 > helperMax)
        return refuse(loc`Choose fewer helpers. Maximum: ${helperMax}.`);
    }
    if (mode === "secret") {
      for (const actor of chosen) {
        const { refusal } = resolveGCRequestedBonus(actor, check);
        if (refusal) return refuse(refusal);
      }
    }
  }
  const leaderName = leaderUuid ? (rollers.find(r => r.uuid === leaderUuid)?.name ?? "") : "";
  const requestId = foundry.utils.randomID();

  // Wire-safe private DC / opposing bonus storage: strictly in GC `scope: "client"` store, NEVER in world/chat.
  const rawDC =
    input.privateDC === "" || input.privateDC === null || input.privateDC === undefined
      ? null
      : Number(input.privateDC);
  let secretRef = null;
  if (Number.isFinite(rawDC) || Number.isFinite(rawOpp)) {
    secretRef = await sealCheckRequestSecret(
      requestId,
      {
        dc: Number.isFinite(rawDC) ? rawDC : null,
        opposingBonus: Number.isFinite(rawOpp) ? rawOpp : null,
        skillKey: skill.key,
        checkId: namedCheck?.id ?? "",
        method,
        mode
      },
      { revision: 1 }
    );
  }

  await rememberAskedCheck(skill.key, namedCheck?.id ?? "");
  const names = rollers.map(roller => roller.name);
  const gcRollsOnly = mode === "secret" || mode === "passive";
  const gmIds = gcRollsOnly ? [...(globalThis.game?.users ?? [])].filter(u => u.isGM).map(u => u.id) : [];
  return ChatMessage.create({
    ...(gcRollsOnly ? { whisper: gmIds, blind: true } : {}),
    content: `<p>${esc(
      buildRequestCardText({
        method,
        mode,
        skillName: skill.name,
        checkName: namedCheck?.name ?? "",
        names,
        leaderName,
        note,
        disconnected: resolved.disconnected
      })
    )}</p>`,
    flags: {
      spycraft2: {
        checkRequest: {
          id: requestId,
          revision: 1,
          skill: skill.key,
          skillName: skill.name,
          ...(namedCheck ? { checkId: namedCheck.id, checkName: namedCheck.name } : {}),
          ...(focus ? { focus } : {}),
          method,
          mode,
          gcRollsOnly,
          actorUuids: rollers.map(roller => roller.uuid),
          ...(leaderUuid ? { leaderUuid, helperMax } : {}),
          ...(Number.isFinite(rawDC) ? { hasSetDC: true } : {}),
          ...(method === "opposed"
            ? { breakTies: input.breakTies === true, externalOpposition: Number.isFinite(rawOpp) }
            : {}),
          ...(team ? { team: method } : {}),
          ...(resolved.disconnected.length ? { disconnected: resolved.disconnected } : {}),
          ...(secretRef ? { secretRef } : {})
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
  if (request?.gcRollsOnly && !globalThis.game?.user?.isGM) {
    return refuse(loc`The GC rolls this secret or passive check.`);
  }
  const refusal = () => {
    const row = request ? requestStatus(message).find(entry => entry.uuid === actor?.uuid) : null;
    if (!row || actor?.type !== "agent" || (!request.gcRollsOnly && actor.isOwner !== true))
      return loc`That check request no longer waits for this agent.`;
    if (row.rolled) return loc`${characterName(actor)} has already rolled this check.`;
    if (!row.open) return loc`The team's roll for this check is already made.`;
    return null;
  };
  const closed = refusal();
  if (closed) return refuse(closed);
  const key = `${request.id ?? message.id}:${request.team ? "team" : actor.uuid}`;
  if (answering.has(key)) {
    if (!raiseOpenDialog(answering.get(key)))
      ui.notifications.info(
        request.team
          ? loc`The team's roll for this check is already open.`
          : loc`The roll for this check is already open for ${characterName(actor)}.`
      );
    return null;
  }
  if (request.gcRollsOnly) {
    answering.set(key, "");
    try {
      return await gcRollRequestedCheck(message, actor, { checkRefusal: refusal });
    } finally {
      answering.delete(key);
    }
  }
  const options = {
    ...(skipDialog(event) ? { quick: true } : {}),
    ...(request.checkId
      ? {
          check: skipDialog(event) ? request.checkId : undefined,
          initialCheck: request.checkId,
          requestedCheck: request.checkId,
          source: "request"
        }
      : {}),
    ...(request.ability ? { requestedAbility: request.ability } : {}),
    ...(request.focus ? { focus: request.focus } : {}),
    ...(request.id ? { checkRequestId: request.id, checkRequestRefusal: refusal } : {})
  };
  answering.set(key, options.quick ? "" : rollDialogKey("skill", actor, request.skill, options));
  try {
    return await actor.rollSkill(request.skill, request.ability || null, options);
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
    if (!request?.id || request.gcRollsOnly || !(request.actorUuids ?? []).includes(actor.uuid)) continue;
    if ((Number(message.timestamp) || now) < now - REQUEST_WINDOW_MS) break;
    if (message.visible === false) continue;
    const row = requestStatus(message, { messages: all, actorFor: uuid => (uuid === actor.uuid ? actor : null) }).find(
      entry => entry.uuid === actor.uuid
    );
    if (!row?.open) continue;
    waiting.push({
      messageId: message.id,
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
  if (!request || !user || user.isGM || request.gcRollsOnly) return null;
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
    if (!open) continue;
    if (request.gcRollsOnly) {
      if (!gm || !actor) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "sc2-action";
      button.textContent =
        request.mode === "passive"
          ? loc`Roll passive ${request.skillName}: ${characterName(actor)}`
          : loc`Roll secret ${request.skillName}: ${characterName(actor)}`;
      button.addEventListener("click", async event => {
        event.preventDefault();
        try {
          await answerCheckRequest(message, actor, event);
        } catch (error) {
          refuse(error.message);
        }
      });
      holder.append(button);
      continue;
    }
    if (actor?.isOwner !== true || actor.type !== "agent") continue;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = loc`Roll ${request.skillName}: ${characterName(actor)}`;
    button.dataset.checkRequestId = request.id ?? "";
    button.dataset.actorUuid = uuid;
    if (!gm && requestTakesKey(message)) {
      button.dataset.rollControl = "answerCheckRequest";
      button.className = lead ? "sc2-primary-action" : "sc2-action";
      lead = false;
    } else if (!gm) button.className = "sc2-action";
    button.addEventListener("click", async event => {
      event.preventDefault();
      try {
        await answerCheckRequest(message, actor, event);
      } catch (error) {
        refuse(error.message);
      }
    });
    holder.append(button);
  }
  if (gm && (request.method === "cooperative" || request.method === "opposed")) {
    const settle = document.createElement("button");
    settle.type = "button";
    settle.className = "sc2-action";
    settle.textContent = request.method === "cooperative" ? loc`Tally cooperative result` : loc`Compare opposed result`;
    settle.addEventListener("click", async event => {
      event.preventDefault();
      try {
        let res = await resolveCheckRequestOutcome(message);
        if (!res) return;
        if (res.status === "waiting" && res.needsOpposingTotal) {
          const entered = await systemDialog.input({
            window: { title: loc`Compare opposed result` },
            rejectClose: false,
            ok: { label: loc`Compare` },
            content: optionsMarkup({
              fields: [
                { number: "opposingTotal", label: loc`Opposing total`, step: 1, required: true },
                { number: "opposingBonus", label: loc`Opposing bonus (for tie-breaking, optional)`, step: 1 }
              ]
            })
          });
          if (!entered) return;
          res = await resolveCheckRequestOutcome(message, {
            opposingTotal: Number(entered.opposingTotal),
            opposingBonus:
              entered.opposingBonus === "" || entered.opposingBonus === null ? null : Number(entered.opposingBonus)
          });
        }
        if (res.status === "waiting" || res.status === "refused") {
          ui.notifications?.info?.(res.reason);
          return;
        }
        if (res.method === "cooperative") {
          const dcNote = Number.isFinite(res.privateDC)
            ? res.metDC
              ? loc` Met private DC ${res.privateDC}.`
              : loc` Missed private DC ${res.privateDC}.`
            : "";
          ui.notifications?.info?.(
            res.ruined
              ? loc`Cooperative check ruined by a helper's critical failure (p.91).`
              : loc`Cooperative result: helper DC ${res.helperDC}, synergy +${res.synergy}, crit bonus +${res.unnamed}, total ${res.finalResult}.${dcNote}`
          );
        } else if (res.method === "opposed") {
          const nameOf = uuid => {
            const actor = uuid ? globalThis.fromUuidSync?.(uuid) : null;
            return actor ? characterName(actor) : loc`Agent`;
          };
          const lines = (res.comparisons ?? [res]).map(entry => {
            const left = nameOf(entry.first?.uuid);
            const right = entry.second?.uuid ? nameOf(entry.second.uuid) : loc`opposition`;
            return entry.outcome === "tie"
              ? loc`${left} (${entry.first.total}) tied ${right} (${entry.second.total})`
              : entry.outcome === "first"
                ? loc`${left} (${entry.first.total}) beat ${right} (${entry.second.total})`
                : loc`${left} (${entry.first.total}) lost to ${right} (${entry.second.total})`;
          });
          ui.notifications?.info?.(lines.join("; "));
        }
      } catch (error) {
        refuse(error.message);
      }
    });
    holder.append(settle);
  }
  if (gm && request.secretRef) {
    const inspect = document.createElement("button");
    inspect.type = "button";
    inspect.className = "sc2-quiet-action";
    inspect.textContent = loc`Show private DC`;
    inspect.addEventListener("click", async event => {
      event.preventDefault();
      const res = await readCheckRequestSecret(request);
      if (res.status !== "ok") {
        ui.notifications?.warn?.(loc`The private DC is held by another GC who is offline. Enter it by hand.`);
        return;
      }
      const parts = [];
      if (Number.isFinite(res.payload?.dc)) parts.push(loc`DC ${res.payload.dc}`);
      if (Number.isFinite(res.payload?.opposingBonus)) parts.push(loc`Opposing bonus ${res.payload.opposingBonus}`);
      ui.notifications?.info?.(parts.join(" · ") || loc`No private values stored.`);
    });
    holder.append(inspect);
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
  let roller;
  try {
    roller = globalThis.fromUuidSync?.(first.flags?.spycraft2?.actorUuid) ?? null;
  } catch {
    roller = null;
  }
  const who = roller ? characterName(roller) : (first.speaker?.alias ?? "");
  line.textContent = who
    ? loc`The team's roll for this check was already made by ${who}. This roll does not count.`
    : loc`The team's roll for this check was already made. This roll does not count.`;
  content.append(line);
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
  const follow = message => {
    const request = requestOf(message);
    if (request) return redrawSheets(request);
    const id = message?.flags?.spycraft2?.checkRequestId;
    if (!id) return;
    const card = [...(globalThis.game?.messages ?? [])].find(other => requestOf(other)?.id === id);
    if (!card) return;
    redrawDrawnCard(card);
    if (requestOf(card).team)
      for (const other of globalThis.game?.messages ?? [])
        if (other !== message && other?.flags?.spycraft2?.checkRequestId === id) redrawDrawnCard(other);
    redrawSheets(requestOf(card));
  };
  Hooks.on("createChatMessage", follow);
  Hooks.on("deleteChatMessage", follow);
}
