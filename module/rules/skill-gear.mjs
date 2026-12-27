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

function parseGearTags(check) {
  return [...String(check?.tags ?? "").matchAll(/Gear( Only)? \(([^)]*)\)/g)].map(m => ({
    only: !!m[1],
    requirement: m[2]
  }));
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
 * Resolve the 7-row Skill Gear default decision table (Decision A / W1.8a) identically for Click, Shift-click,
 * and swapped-click across sheets, HUD, hotbar, dock, and GC check requests.
 */
export function skillGearDefault(
  check,
  actorItems = [],
  { rememberedStatus = "", rememberedSceneMatch = false, system = {} } = {}
) {
  const tags = parseGearTags(check);
  if (!tags.length) {
    return {
      required: false,
      only: false,
      requirements: [],
      gearStatus: "unknown",
      gearItemId: "",
      gearItem: null,
      quickCanRoll: true,
      autoFail: false,
      requiresLocationPrompt: false,
      fromThisScene: false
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
  const allMatched = matched.every(Boolean);
  const anyNonPortable = matched.some(entry => entry?.item?.system?.kitNonPortable === true);

  // Row 7: non-portable kit requires location confirmation in dialog.
  if (allMatched && anyNonPortable) {
    const nonPortableItems = matched
      .filter(entry => entry?.item?.system?.kitNonPortable === true)
      .map(entry => entry.item);
    const primary = nonPortableItems[0];
    return {
      required: true,
      only,
      requirements,
      gearStatus: "available",
      gearItemId: primary.id ?? primary._id ?? "",
      gearItem: primary,
      nonPortableItems,
      quickCanRoll: false,
      autoFail: false,
      requiresLocationPrompt: true,
      fromThisScene: false
    };
  }
  // Row 1 (single tag + usable carried portable kit) & Row 2 (all multi-tag requirements met by usable carried portable kits).
  if (allMatched) {
    const first = matched[0].item;
    return {
      required: true,
      only,
      requirements,
      gearStatus: "available",
      gearItemId: first.id ?? first._id ?? "",
      gearItem: first,
      quickCanRoll: true,
      autoFail: false,
      requiresLocationPrompt: false,
      fromThisScene: false
    };
  }
  // Row 4 / 5 / 6: answered earlier this scene (available or missing).
  if (rememberedSceneMatch && ["available", "missing"].includes(rememberedStatus)) {
    const autoFail = rememberedStatus === "missing" && only;
    return {
      required: true,
      only,
      requirements,
      gearStatus: rememberedStatus,
      gearItemId: "",
      gearItem: null,
      quickCanRoll: true,
      autoFail,
      requiresLocationPrompt: false,
      fromThisScene: true
    };
  }
  // Row 2 (unmet multi-tag) & Row 3 (no match, unanswered): must open dialog focused on gear question.
  return {
    required: true,
    only,
    requirements,
    gearStatus: "unknown",
    gearItemId: "",
    gearItem: null,
    quickCanRoll: false,
    autoFail: false,
    requiresLocationPrompt: false,
    fromThisScene: false
  };
}

/** Gear/Gear Only p.101; kit grades p.213. Availability may be confirmed for gear supplied outside inventory. */
export function skillGearPlan(
  check,
  {
    gearStatus = "unknown",
    gearItem = null,
    kitAtLocation = false,
    fromThisScene = false,
    system = gearItem?.actor?.system ?? gearItem?.parent?.system ?? {}
  } = {}
) {
  const tags = parseGearTags(check);
  if (!tags.length)
    return { required: false, autoFail: false, bonuses: [], capIncrease: 0, blockedReason: "", notes: [] };
  const allowed = ["available", "missing", "unknown"],
    reasons = [];
  if (!allowed.includes(gearStatus)) reasons.push(loc`Choose whether all required gear is available.`);
  const tool = toolShedKitState(system, gearItem);
  if (tool.applicable && tool.blockedReason) reasons.push(tool.blockedReason);
  const s = gearItem?.system ?? {};
  const matching = tags.map(t => kitMatchesTag(gearItem, t)).find(Boolean) ?? null;
  const kit = matching ? gearItem : null,
    grade = matching?.grade;
  const inferred = gearStatus === "unknown" && kit && tags.length === 1 ? "available" : gearStatus;
  if (inferred === "unknown") reasons.push(loc`Answer “Do you have the gear this check needs?” before rolling.`);
  const autoFail = inferred === "missing" && tags.some(t => t.only);
  if (autoFail)
    reasons.push(loc`Gear Only: this check automatically fails without all required gear (p.101); no roll is made.`);
  if (kit && (!Number.isSafeInteger(grade) || grade < 1 || grade > 3))
    reasons.push(loc`Review the selected kit’s grade before using it.`);
  if (kit && s.kitNonPortable && (!String(s.kitLocation ?? "").trim() || kitAtLocation !== true))
    reasons.push(loc`Use the non-portable kit at its location and confirm that location.`);
  const useKit = !!kit && inferred === "available" && !reasons.length,
    bonuses =
      inferred === "missing" && !tags.some(t => t.only)
        ? [{ type: "gear", value: -4, source: "Missing required gear" }]
        : [];
  if (useKit && grade >= 2) bonuses.push({ type: "gear", value: 1, source: kit.name });
  const capIncrease = useKit && grade === 3 ? 5 : 0,
    requirements = tags.map(t => t.requirement),
    sceneNote = fromThisScene ? ` (${loc`from this scene`})` : "",
    notes = [
      loc`Required gear: ${requirements.join("; ")}; ${inferred}${sceneNote}.${inferred === "missing" && !tags.some(t => t.only) ? loc` Missing gear: −4 gear penalty.` : ""}${useKit ? loc` ${kit.name}: Grade ${grade}${grade >= 2 ? ", " + loc`+1 gear bonus` : ""}${capIncrease ? ", " + loc`cap +5` : ""}${s.kitNonPortable ? " at " + s.kitLocation : ""}.` : ""}`
    ];
  return {
    toolShedKit: useKit && tool.valid ? tool.evidence : null,
    required: true,
    requirements,
    only: tags.some(t => t.only),
    autoFail,
    fromThisScene: !!fromThisScene,
    status: inferred,
    kitUuid: useKit ? (kit.uuid ?? kit.id ?? "") : null,
    kitType: useKit ? matching.type : "",
    kitGrade: useKit ? grade : 0,
    kitLocation: useKit && s.kitNonPortable ? s.kitLocation : "",
    bonuses,
    capIncrease,
    blockedReason: reasons.join(" "),
    notes
  };
}

// Recorded on the posted check as the roll was given them.
rollPipeline.register({ id: "skillGearRecord", order: 9755, record: ["skillGear"] });
