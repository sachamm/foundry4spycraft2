/**
 * Structured, privacy-safe audit record for every skill check card (version 1).
 * Keeps public NPC cards and secret/passive player stubs free of hidden stats, kit grades, and private DCs on the wire.
 */
import { loc } from "../i18n.mjs";

export const ROLL_AUDIT_VERSION = 1;

/**
 * Build the full structured audit payload for a skill roll (or Gear Only automatic failure).
 */
export function buildSkillRollAudit({
  source = "dialog",
  skillKey = "",
  skillName = "",
  check = null,
  plan = null,
  input = {},
  quick = false,
  quickAssumptions = [],
  requestedCheck = "",
  requestedAbility = ""
} = {}) {
  const usedAbility = String(plan?.ability ?? input.ability ?? "").toLowerCase();
  const standardAbilities = Array.isArray(check?.attributes) ? [...check.attributes] : [];
  const customAbility = Boolean(
    plan?.customAbility || (usedAbility && standardAbilities.length && !standardAbilities.includes(usedAbility))
  );
  const improvised = Boolean(check?.improvised || check?.id === "general");
  const improvisedNote = improvised ? String(input.improvisedNote ?? "").trim() : "";

  const discretions = [];
  if (customAbility) {
    const usual = standardAbilities.map(a => a.toUpperCase()).join("/");
    discretions.push({
      code: "custom-ability",
      label: usual
        ? loc`${usedAbility.toUpperCase()} instead of ${usual}`
        : loc`${usedAbility.toUpperCase()} (custom attribute)`,
      page: 87
    });
  }
  if (improvised) {
    discretions.push({
      code: "improvised-check",
      label: improvisedNote ? loc`Improvised: ${improvisedNote}` : loc`Improvised check`,
      page: 87
    });
  }
  if (requestedAbility && usedAbility && requestedAbility.toLowerCase() !== usedAbility) {
    discretions.push({
      code: "requested-ability-changed",
      label: loc`Asked: ${requestedAbility.toUpperCase()} · Rolled: ${usedAbility.toUpperCase()}`,
      page: 87
    });
  }

  const ruleOverrides = (plan?.ruleOverrides ?? []).map(item =>
    typeof item === "string"
      ? { code: "rule-exception", label: item, page: null }
      : { code: item.code ?? "rule-exception", label: item.reason ?? item.label ?? "", page: item.page ?? null }
  );

  const gear = (plan?.skillGear?.requirementsDetail ?? []).map(req => ({
    requirement: req.requirement,
    only: !!req.only,
    status: req.status,
    ...(req.itemName ? { itemName: req.itemName } : {}),
    ...(req.grade ? { grade: req.grade } : {})
  }));

  return {
    version: ROLL_AUDIT_VERSION,
    source: String(source || (quick ? "quick" : "dialog")),
    quick: Boolean(quick),
    skillKey: String(skillKey ?? ""),
    skillName: String(skillName ?? ""),
    checkId: String(check?.id ?? ""),
    checkName: String(check?.name ?? ""),
    improvised,
    improvisedNote,
    ability: usedAbility,
    standardAbilities,
    customAbility,
    printedMode: String(check?.mode ?? "Active"),
    effectiveMode: String(plan?.mode ?? check?.mode ?? "Active"),
    method: String(plan?.method ?? input.method ?? "roll"),
    focus: String(input.focus ?? plan?.applicableFocus ?? "").trim(),
    missingFocus: Boolean(plan?.missingFocus),
    gear,
    quickAssumptions: [...(quickAssumptions ?? [])].filter(Boolean),
    discretions,
    ruleOverrides,
    baseErrorSource: String(plan?.baseErrorSource ?? ""),
    errorPending: Boolean(plan?.errorPending),
    situationalModifier: Number.isFinite(Number(input.modifier)) ? Math.trunc(Number(input.modifier)) : 0,
    ...(requestedCheck ? { requestedCheck } : {}),
    ...(requestedAbility ? { requestedAbility } : {})
  };
}

/**
 * Strip private fields from `rollAudit` before placing it in public `ChatMessage.flags` over Foundry's WebSocket.
 * - Open NPC rolls reveal only identity/action/attribute/overrides — never internal bonuses, kit grades, caps, or mods.
 * - Secret/passive player stubs reveal only what the player chose — never hidden outcomes, DCs, or NPC stats.
 */
export function sanitizePublicRollAudit(audit, { actorType = "agent", secretStub = false } = {}) {
  if (!audit || typeof audit !== "object") return null;
  if (secretStub) {
    return {
      version: audit.version ?? ROLL_AUDIT_VERSION,
      source: audit.source,
      quick: Boolean(audit.quick),
      skillKey: audit.skillKey,
      skillName: audit.skillName,
      checkId: audit.checkId,
      checkName: audit.checkName,
      improvised: Boolean(audit.improvised),
      improvisedNote: audit.improvisedNote ?? "",
      ability: audit.ability,
      standardAbilities: [...(audit.standardAbilities ?? [])],
      customAbility: Boolean(audit.customAbility),
      effectiveMode: audit.effectiveMode,
      method: audit.method,
      discretions: [...(audit.discretions ?? [])],
      ruleOverrides: [...(audit.ruleOverrides ?? [])]
    };
  }
  if (actorType === "npc") {
    return {
      version: audit.version ?? ROLL_AUDIT_VERSION,
      source: audit.source,
      quick: Boolean(audit.quick),
      skillKey: audit.skillKey,
      skillName: audit.skillName,
      checkId: audit.checkId,
      checkName: audit.checkName,
      improvised: Boolean(audit.improvised),
      improvisedNote: audit.improvisedNote ?? "",
      ability: audit.ability,
      standardAbilities: [...(audit.standardAbilities ?? [])],
      customAbility: Boolean(audit.customAbility),
      effectiveMode: audit.effectiveMode,
      method: audit.method,
      discretions: [...(audit.discretions ?? [])],
      ruleOverrides: [...(audit.ruleOverrides ?? [])]
    };
  }
  return audit;
}

/**
 * GC-local cache of private NPC calculation evidence (breakdown, cap, rollData, full rollAudit) keyed by
 * ChatMessage id or opaque `npcPrivateKey`. Never replicated over Foundry's WebSocket to players; reads
 * synchronously from both in-memory cache and the GC's `scope: "client"` `gcAdjudicationSecrets` setting.
 */
const npcPrivateEvidence = new Map();
const MAX_NPC_PRIVATE_EVIDENCE = 200;

export function recordNpcPrivateRollEvidence(messageId, evidence) {
  if (!messageId || !evidence) return;
  if (npcPrivateEvidence.size >= MAX_NPC_PRIVATE_EVIDENCE) {
    const oldest = npcPrivateEvidence.keys().next().value;
    if (oldest !== undefined) npcPrivateEvidence.delete(oldest);
  }
  npcPrivateEvidence.set(String(messageId), evidence);
}

export function clearNpcPrivateRollCache() {
  npcPrivateEvidence.clear();
}

export function getNpcPrivateRollEvidence(messageId) {
  if (!messageId) return null;
  const key = String(messageId);
  const hit = npcPrivateEvidence.get(key);
  if (hit) return hit;
  if (globalThis.game?.user?.isGM === true) {
    try {
      const store = globalThis.game?.settings?.get?.("spycraft2", "gcAdjudicationSecrets");
      if (store && typeof store === "object") {
        const wid = String(globalThis.game?.world?.id ?? "world");
        const entry = store[`${wid}::${key}::1`];
        if (entry?.payload) return entry.payload;
      }
    } catch {
      /* client secret setting unavailable in lightweight unit tests */
    }
  }
  return null;
}
