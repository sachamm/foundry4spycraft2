import { rollPipeline } from "./roll-pipeline.mjs";
import { toolShedKitState } from "./tool-shed.mjs";
import { possessionUnavailable } from "./gear.mjs";
import { loc } from "../i18n.mjs";
const normalize = value =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/\s+/g, " ");

export function parseGearTags(check) {
  return [...String(check?.tags ?? "").matchAll(/Gear( Only)? \(([^)]*)\)/g)].map(m => ({
    only: !!m[1],
    requirement: m[2]
  }));
}

function isConsumableRequirement(requirement) {
  const norm = normalize(requirement);
  return !norm || /^upgrade\b/.test(norm) || /^per\b/.test(norm);
}

function kitUses(item) {
  const s = item?.system ?? {};
  const uses = [{ type: s.kitType, grade: s.kitGrade }];
  // First Aid III explicitly includes field tools treated as Surgery I (p.214).
  if (normalize(s.kitType) === "first aid kit" && s.kitGrade === 3) uses.push({ type: "Surgery Kit", grade: 1 });
  return uses;
}

function kitMatchesTag(item, tag) {
  const alternatives = tag.requirement.split(/\s+or\s+/i),
    kitSuffix = /kit$/i.test(tag.requirement);
  return kitUses(item).find(
    use =>
      use.type &&
      alternatives.some(
        value => normalize(/kit$/i.test(value) || !kitSuffix ? value : value + " Kit") === normalize(use.type)
      )
  );
}

/** Whether an inventory item is a valid, usable kit (invalid, destroyed, reserve, zero-qty, or unapproved kits never match). */
export function usableSkillGearKit(item) {
  if (!item || item.type !== "gear") return false;
  const s = item.system ?? {};
  if (s.reserve || s.destroyed || s.quantity === 0 || possessionUnavailable(s)) return false;
  if (!s.kitType || !Number.isSafeInteger(s.kitGrade) || s.kitGrade < 1 || s.kitGrade > 3) return false;
  if (s.kitNonPortable) return !!String(s.kitLocation ?? "").trim();
  return s.carried !== false;
}

/**
 * Resolve the Skill Gear default decision table per requirement (Decision A / W1.8a + multi-tag independence)
 * identically across Click, Shift-click, swapped-click, sheets, HUD, hotbar, and GC check requests.
 */
export function skillGearDefault(
  check,
  actorItems = [],
  { rememberedStatus = "", rememberedSceneMatch = false, sceneMemory = null, explicitStatuses = null, system = {} } = {}
) {
  const tags = parseGearTags(check);
  if (!tags.length) {
    return {
      required: false,
      only: false,
      requirements: [],
      requirementsDetail: [],
      gearStatus: "unknown",
      gearStatuses: {},
      gearItemId: "",
      gearItem: null,
      quickCanRoll: true,
      autoFail: false,
      requiresLocationPrompt: false,
      fromThisScene: false,
      explicitlyConfirmed: false
    };
  }
  const only = tags.some(t => t.only);
  const requirements = tags.map(t => t.requirement);
  const usable = [...(actorItems ?? [])].filter(usableSkillGearKit);
  const bestForTag = tag =>
    usable
      .map(item => ({ item, match: kitMatchesTag(item, tag) }))
      .filter(entry => {
        if (!entry.match) return false;
        const ts = toolShedKitState(system, entry.item);
        return !ts.applicable || (ts.valid && !ts.expired && !ts.reason);
      })
      .sort((a, b) => {
        const portableA = a.item.system?.kitNonPortable ? 0 : 1;
        const portableB = b.item.system?.kitNonPortable ? 0 : 1;
        return portableB - portableA || b.match.grade - a.match.grade;
      })[0] ?? null;

  const matched = tags.map(tag => bestForTag(tag));
  const memoryLookup = req => {
    const key = normalize(req);
    if (explicitStatuses && Object.hasOwn(explicitStatuses, key))
      return { status: explicitStatuses[key], fromScene: false };
    if (!isConsumableRequirement(req) && sceneMemory && Object.hasOwn(sceneMemory, key)) {
      const remembered = sceneMemory[key];
      if (remembered === "available" || remembered === "missing") return { status: remembered, fromScene: true };
    }
    if (rememberedSceneMatch && ["available", "missing"].includes(rememberedStatus) && !isConsumableRequirement(req)) {
      return { status: rememberedStatus, fromScene: true };
    }
    return { status: "unknown", fromScene: false };
  };

  let anyFromScene = false;
  const requirementsDetail = tags.map((tag, index) => {
    const entry = matched[index];
    const reqKey = normalize(tag.requirement);
    // Carried valid kit always wins over any earlier "No kit" scene answer.
    if (entry) {
      const item = entry.item;
      if (item.system?.kitNonPortable === true) {
        const explicit = explicitStatuses && Object.hasOwn(explicitStatuses, reqKey) ? explicitStatuses[reqKey] : "";
        return {
          requirement: tag.requirement,
          requirementKey: reqKey,
          only: tag.only,
          status: explicit === "available" || explicit === "missing" ? explicit : "nonPortable",
          itemId: item.id ?? item._id ?? "",
          itemName: item.name ?? "",
          grade: entry.match.grade,
          kitLocation: String(item.system?.kitLocation ?? "").trim(),
          nonPortable: true
        };
      }
      return {
        requirement: tag.requirement,
        requirementKey: reqKey,
        only: tag.only,
        status: "available",
        itemId: item.id ?? item._id ?? "",
        itemName: item.name ?? "",
        grade: entry.match.grade,
        kitLocation: "",
        nonPortable: false
      };
    }
    const mem = memoryLookup(tag.requirement);
    if (mem.fromScene) anyFromScene = true;
    return {
      requirement: tag.requirement,
      requirementKey: reqKey,
      only: tag.only,
      status: mem.status,
      itemId: "",
      itemName: "",
      grade: 0,
      kitLocation: "",
      nonPortable: false,
      fromThisScene: mem.fromScene
    };
  });

  const nonPortableItems = matched
    .filter(
      (entry, idx) => entry?.item?.system?.kitNonPortable === true && requirementsDetail[idx].status === "nonPortable"
    )
    .map(entry => entry.item);
  const gearStatuses = Object.fromEntries(requirementsDetail.map(d => [d.requirementKey, d.status]));
  const anyUnresolved = requirementsDetail.some(d => d.status === "unknown" || d.status === "nonPortable");
  const anyMissingOnly = requirementsDetail.some(d => d.only && d.status === "missing");
  const anyMissing = requirementsDetail.some(d => d.status === "missing");
  const allAvailable = requirementsDetail.every(d => d.status === "available");
  const primaryMatch =
    matched.find(
      (entry, idx) =>
        entry && entry.item.system?.kitNonPortable !== true && requirementsDetail[idx].status === "available"
    ) ??
    matched.find((entry, idx) => entry && requirementsDetail[idx].status === "available") ??
    null;
  const primaryItem = primaryMatch?.item ?? null;

  const explicitlyConfirmed = Boolean(explicitStatuses && Object.keys(explicitStatuses).length);
  // Once any mandatory Gear Only requirement is confirmed missing, the check is already an automatic failure:
  // do not ask about remaining unresolved ordinary gear requirements.
  if (anyMissingOnly) {
    return {
      required: true,
      only,
      requirements,
      requirementsDetail,
      gearStatus: "missing",
      gearStatuses,
      gearItemId: "",
      gearItem: null,
      quickCanRoll: true,
      autoFail: true,
      requiresLocationPrompt: false,
      fromThisScene: anyFromScene,
      explicitlyConfirmed
    };
  }
  if (nonPortableItems.length) {
    const primary = nonPortableItems[0];
    return {
      required: true,
      only,
      requirements,
      requirementsDetail,
      gearStatus: "available",
      gearStatuses,
      gearItemId: primary.id ?? primary._id ?? "",
      gearItem: primary,
      nonPortableItems,
      quickCanRoll: false,
      autoFail: false,
      requiresLocationPrompt: true,
      fromThisScene: anyFromScene,
      explicitlyConfirmed
    };
  }
  if (!anyUnresolved) {
    return {
      required: true,
      only,
      requirements,
      requirementsDetail,
      gearStatus: allAvailable ? "available" : anyMissing ? "missing" : "unknown",
      gearStatuses,
      gearItemId: primaryItem?.id ?? primaryItem?._id ?? "",
      gearItem: primaryItem,
      quickCanRoll: true,
      autoFail: anyMissingOnly,
      requiresLocationPrompt: false,
      fromThisScene: anyFromScene,
      explicitlyConfirmed
    };
  }
  return {
    required: true,
    only,
    requirements,
    requirementsDetail,
    gearStatus: "unknown",
    gearStatuses,
    gearItemId: "",
    gearItem: null,
    quickCanRoll: false,
    autoFail: false,
    requiresLocationPrompt: false,
    fromThisScene: anyFromScene,
    explicitlyConfirmed
  };
}

/** Gear/Gear Only p.101; kit grades p.213. Availability may be confirmed for gear supplied outside inventory. */
export function skillGearPlan(
  check,
  {
    gearStatus = "unknown",
    gearStatuses = null,
    gearItem = null,
    kitAtLocation = false,
    fromThisScene = false,
    system = gearItem?.actor?.system ?? gearItem?.parent?.system ?? {}
  } = {}
) {
  const tags = parseGearTags(check);
  if (!tags.length)
    return {
      required: false,
      autoFail: false,
      bonuses: [],
      capIncrease: 0,
      blockedReason: "",
      integrityReason: "",
      notes: [],
      requirementsDetail: []
    };
  const allowed = ["available", "missing", "unknown"],
    reasons = [],
    integrityReasons = [];
  if (!allowed.includes(gearStatus)) {
    const msg = loc`Choose whether all required gear is available.`;
    reasons.push(msg);
    integrityReasons.push(msg);
  }
  const tool = toolShedKitState(system, gearItem);
  if (tool.applicable && tool.blockedReason) {
    reasons.push(tool.blockedReason);
    integrityReasons.push(tool.blockedReason);
  }
  const s = gearItem?.system ?? {};
  const matching = tags.map(t => kitMatchesTag(gearItem, t)).find(Boolean) ?? null;
  const kit = matching ? gearItem : null,
    grade = matching?.grade;
  const hasPerRequirement = gearStatuses && typeof gearStatuses === "object" && Object.keys(gearStatuses).length > 0;
  if (hasPerRequirement) {
    for (const val of Object.values(gearStatuses)) {
      if (!allowed.includes(val)) {
        const msg = loc`Choose whether all required gear is available.`;
        if (!reasons.includes(msg)) reasons.push(msg);
        if (!integrityReasons.includes(msg)) integrityReasons.push(msg);
      }
    }
  }
  const requirementsDetail = tags.map(tag => {
    const reqKey = normalize(tag.requirement);
    const matchedKit = kitMatchesTag(gearItem, tag);
    let status = hasPerRequirement && Object.hasOwn(gearStatuses, reqKey) ? gearStatuses[reqKey] : gearStatus;
    if (status === "unknown" && matchedKit && (tags.length === 1 || hasPerRequirement)) status = "available";
    return {
      requirement: tag.requirement,
      requirementKey: reqKey,
      only: tag.only,
      status,
      ...(matchedKit ? { itemName: gearItem.name ?? "", grade: matchedKit.grade } : {})
    };
  });
  const inferred =
    !hasPerRequirement && gearStatus === "unknown" && kit && tags.length === 1 ? "available" : gearStatus;
  const anyUnknown = hasPerRequirement
    ? requirementsDetail.some(d => d.status === "unknown" || d.status === "nonPortable")
    : inferred === "unknown";
  if (anyUnknown) reasons.push(loc`Answer “Do you have the gear this check needs?” before rolling.`);
  const autoFail = hasPerRequirement
    ? requirementsDetail.some(d => d.only && d.status === "missing")
    : inferred === "missing" && tags.some(t => t.only);
  if (autoFail)
    reasons.push(loc`Gear Only: this check automatically fails without all required gear (p.101); no roll is made.`);
  const anyOrdinaryMissing = hasPerRequirement
    ? !autoFail && requirementsDetail.some(d => !d.only && d.status === "missing")
    : inferred === "missing" && !tags.some(t => t.only);
  if (kit && (!Number.isSafeInteger(grade) || grade < 1 || grade > 3)) {
    const msg = loc`Review the selected kit’s grade before using it.`;
    reasons.push(msg);
    integrityReasons.push(msg);
  }
  if (kit && s.kitNonPortable && (!String(s.kitLocation ?? "").trim() || kitAtLocation !== true))
    reasons.push(loc`Use the non-portable kit at its location and confirm that location.`);
  const kitReqAvailable = hasPerRequirement
    ? requirementsDetail.some(d => d.itemName && d.status === "available")
    : inferred === "available";
  const useKit = !!kit && kitReqAvailable && !reasons.length,
    bonuses = anyOrdinaryMissing ? [{ type: "gear", value: -4, source: "Missing required gear" }] : [];
  if (useKit && grade >= 2) bonuses.push({ type: "gear", value: 1, source: kit.name });
  const capIncrease = useKit && grade === 3 ? 5 : 0,
    requirements = tags.map(t => t.requirement),
    sceneNote = fromThisScene ? ` (${loc`from this scene`})` : "",
    summaryStatus = hasPerRequirement
      ? requirementsDetail.every(d => d.status === "available")
        ? "available"
        : autoFail || anyOrdinaryMissing
          ? "missing"
          : "unknown"
      : inferred,
    notes = [
      loc`Required gear: ${requirements.join("; ")}; ${summaryStatus}${sceneNote}.${anyOrdinaryMissing ? loc` Missing gear: −4 gear penalty.` : ""}${useKit ? loc` ${kit.name}: Grade ${grade}${grade >= 2 ? ", " + loc`+1 gear bonus` : ""}${capIncrease ? ", " + loc`cap +5` : ""}${s.kitNonPortable ? " at " + s.kitLocation : ""}.` : ""}`
    ];
  return {
    toolShedKit: useKit && tool.valid ? tool.evidence : null,
    required: true,
    requirements,
    requirementsDetail,
    only: tags.some(t => t.only),
    autoFail,
    fromThisScene: !!fromThisScene,
    status: summaryStatus,
    kitUuid: useKit ? (kit.uuid ?? kit.id ?? "") : null,
    kitType: useKit ? matching.type : "",
    kitGrade: useKit ? grade : 0,
    kitLocation: useKit && s.kitNonPortable ? s.kitLocation : "",
    bonuses,
    capIncrease,
    blockedReason: reasons.join(" "),
    integrityReason: integrityReasons.join(" "),
    notes
  };
}

// Recorded on the posted check as the roll was given them.
rollPipeline.register({ id: "skillGearRecord", order: 9755, record: ["skillGear"] });
