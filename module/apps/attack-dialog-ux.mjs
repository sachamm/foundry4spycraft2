import { loc } from "../i18n.mjs";
import { installResolutionGuide } from "./resolution-guide.mjs";
import { briefOption, configuredOptions, organizeOptions } from "./dialog-sections.mjs";
export { holdUntilValid } from "./dialog-kit.mjs";
export { keepOnScreen } from "./hold-until-valid.mjs";
export { installAttackPreview } from "./attack-preview.mjs";

/** A known target supplies Called Shot coverage; manual targets retain the table's declaration. */
export function linkCalledShotArmor(element, readArmor) {
  const choice = element?.querySelector?.('[name="calledShot"]');
  const helmet = element?.querySelector?.('[name="calledShotHelmet"]');
  const target = element?.querySelector?.('[name="targetActorUuid"]');
  if (!choice || !helmet) return;
  const note = choice.ownerDocument.createElement("p");
  note.className = "hint";
  note.dataset.calledShotArmor = "true";
  note.textContent = loc`Armor and helmet follow the selected target’s worn gear.`;
  choice.closest("label")?.after(note);
  const sync = () => {
    const armor = choice.value ? readArmor(target?.value ?? "") : null;
    note.hidden = !armor;
    if (armor) {
      choice.value = armor.armor;
      helmet.checked = armor.helmet;
    }
  };
  for (const field of [choice, helmet, target]) field?.addEventListener("change", sync);
  sync();
}

/** A named fire action determines its attack kind; retain the ordinary declaration for switching back. */
export function linkFireActionChoice(element) {
  const attack = element?.querySelector?.('[name="attackAction"]'),
    fire = element?.querySelector?.('[name="fireAction"]');
  if (!attack || !fire || fire.dataset.sc2AttackKind) return;
  fire.dataset.sc2AttackKind = "true";
  const update = () => {
    const named = !!fire.value;
    attack.disabled = named;
    const label = attack.closest("label");
    if (label) label.hidden = named;
  };
  fire.addEventListener("change", update);
  update();
}

const UNIFIED_ACTION_LABELS = {
  "attack:standard": () => loc`Standard Attack (Half)`,
  "attack:other": () => loc`Other attack`,
  "fire:burst": () => loc`Burst — Burst mode, 3 shots (Half)`,
  "fire:twoShotBurst": () => loc`Two-Shot Burst — 2 shots (Half)`,
  "fire:autofire": () => loc`Autofire — Full Auto, 3 shots/volley (Full)`,
  "fire:strafe": () => loc`Strafe — Full Auto, 3 shots/sq (Full)`,
  "fire:coverFire": () => loc`Cover Fire — 5 shots (Full)`,
  "fire:suppressiveFire": () => loc`Suppressive Fire — 5 shots (Full)`,
  "fire:suppressiveFinal": () => loc`Suppressive Final — 1 shot, −4 (Free)`
};

/** Merge Attack action + Fire action into one unified Action select (W2.4b), syncing the underlying fields. */
function buildUnifiedActionControl(root, doc) {
  const attack = root.querySelector('select[name="attackAction"]');
  const fire = root.querySelector('select[name="fireAction"]');
  if (!attack && !fire) return null;
  const label = doc.createElement("label");
  label.className = "sc2-attack-action-label";
  label.append(doc.createTextNode(loc`Action` + " "));
  const select = doc.createElement("select");
  select.dataset.sc2UnifiedAction = "true";
  if (attack) {
    for (const opt of attack.options) {
      const next = doc.createElement("option");
      const key = `attack:${opt.value}`;
      next.value = key;
      next.textContent = UNIFIED_ACTION_LABELS[key]?.() ?? opt.textContent;
      select.append(next);
    }
  }
  if (fire) {
    for (const opt of fire.options) {
      if (!opt.value) continue;
      const next = doc.createElement("option");
      const key = `fire:${opt.value}`;
      next.value = key;
      next.textContent = UNIFIED_ACTION_LABELS[key]?.() ?? opt.textContent;
      select.append(next);
    }
  }
  label.append(select);
  const backing = doc.createElement("div");
  backing.className = "sc2-unified-action-backing";
  backing.hidden = true;
  if (attack) {
    const attackHost = attack.closest("label");
    backing.append(attack);
    if (attackHost && !attackHost.querySelector("input, select, textarea")) attackHost.remove();
  }
  if (fire) {
    const fireHost = fire.closest("label");
    backing.append(fire);
    if (fireHost && !fireHost.querySelector("input, select, textarea")) fireHost.remove();
  }
  const fireCount = root.querySelector('[name="fireCount"]');
  const fireCountLabel = fireCount?.closest("label") ?? null;
  let syncing = false;
  const syncFromUnified = (dispatch = false) => {
    const val = select.value;
    const toDispatch = [];
    syncing = true;
    try {
      if (val.startsWith("fire:")) {
        const action = val.slice(5);
        if (attack) attack.disabled = true;
        if (fire) {
          fire.disabled = false;
          if (fire.value !== action) fire.value = action;
          if (dispatch) toDispatch.push(fire);
        }
      } else if (val.startsWith("attack:")) {
        const kind = val.slice(7);
        if (fire) {
          if (fire.value !== "") fire.value = "";
          if (dispatch) toDispatch.push(fire);
        }
        if (attack) {
          attack.disabled = false;
          if (attack.value !== kind) attack.value = kind;
          if (dispatch) toDispatch.push(attack);
        }
      }
      if (fireCount && fireCountLabel) {
        const needsCount = val === "fire:autofire" || val === "fire:strafe";
        fireCountLabel.hidden = !needsCount;
        fireCount.disabled = !needsCount;
      }
      for (const el of toDispatch) el.dispatchEvent(new Event("change", { bubbles: true }));
    } finally {
      syncing = false;
    }
  };
  select.value = fire?.value ? `fire:${fire.value}` : `attack:${attack?.value || "standard"}`;
  syncFromUnified(false);
  select.addEventListener("change", () => syncFromUnified(true));
  // Keep unified select in sync if another helper (like remembered choices) changes the backing selects.
  const syncToUnified = () => {
    if (syncing) return;
    const next = fire?.value ? `fire:${fire.value}` : `attack:${attack?.value || "standard"}`;
    if (select.value !== next) {
      select.value = next;
      syncFromUnified(false);
    }
  };
  attack?.addEventListener("change", syncToUnified);
  fire?.addEventListener("change", syncToUnified);
  return { label, backing, fireCountLabel };
}

/** Reorganize the existing fields without changing their values or the roll readers (W2.4b). */
export function enhanceAttackDialog(_event, dialog) {
  const root = dialog.element?.querySelector(".spycraft2-roll-options");
  if (!root || root.dataset.attackUx) return;
  root.dataset.attackUx = "true";
  const doc = root.ownerDocument;
  const unified = buildUnifiedActionControl(root, doc);
  const quick = doc.createElement("div");
  quick.className = "sc2-attack-quick";
  const advanced = doc.createElement("details");
  advanced.className = "sc2-attack-circumstances";
  const summary = doc.createElement("summary");
  advanced.append(summary);
  const keep = new Set();
  const pickGroup = name => {
    const control = root.querySelector(`[name="${name}"]`);
    if (!control) return null;
    return (
      control.closest(".spycraft2-character-target") ??
      (name === "reachAdjacency" ? control.closest("fieldset") : control.closest("label"))
    );
  };
  // 4 primary controls: Row 1 = Target + Range (2-col balanced), Row 2 = unified Action + Situational modifier.
  const targetGroup = pickGroup("targetActorUuid");
  if (targetGroup) {
    targetGroup.classList.add("sc2-attack-target-field");
    keep.add(targetGroup);
  }
  const distanceGroup = pickGroup("distanceFeet");
  if (distanceGroup) {
    distanceGroup.classList.add("sc2-attack-range-field");
    keep.add(distanceGroup);
  }
  if (unified) keep.add(unified.label);
  const modifierGroup = pickGroup("situationalModifier");
  if (modifierGroup) {
    modifierGroup.classList.add("sc2-attack-modifier-field");
    keep.add(modifierGroup);
  }
  if (unified?.fireCountLabel) keep.add(unified.fireCountLabel);
  for (const name of ["targetOpponentConfirmed", "reachAdjacency"]) {
    const group = pickGroup(name);
    if (group) keep.add(group);
  }
  for (const control of root.querySelectorAll("[required]")) {
    const group = control.closest("label") ?? control;
    if (![...keep].some(parent => parent.contains(group))) keep.add(group);
  }
  for (const group of keep) quick.append(group);
  if (unified) quick.append(unified.backing);
  // Place the targeting tip after the Target+Range row so it never splits Target and Range onto different rows.
  const tip = root.querySelector("[data-sc2-target-tip]");
  const row1End = distanceGroup ?? targetGroup;
  if (tip && row1End) row1End.after(tip);
  else if (tip) quick.append(tip);
  // Short captions retain the original guidance as a field description.
  for (const [name, caption] of [
    ["targetActorUuid", loc`Target (optional)`],
    ["distanceFeet", loc`Range in feet`]
  ]) {
    const control = quick.querySelector(`[name="${name}"]`);
    if (!control || control.closest(".spycraft2-character-target")) continue;
    const label = control.closest("label");
    control.setAttribute("aria-description", label.textContent.trim());
    for (const node of [...label.childNodes]) if (node.nodeType === 3) node.remove();
    label.prepend(doc.createTextNode(caption + " "));
  }
  const hint = doc.createElement("p");
  hint.className = "hint";
  const distance = quick.querySelector('[name="distanceFeet"]');
  hint.textContent = !distance
    ? loc`Open special circumstances for positioning, tricks and other modifiers.`
    : distance.required
      ? loc`Range is required for this attack. Open special circumstances for Aim, Brace, tricks and other modifiers.`
      : loc`Leave range empty for an unmeasured roll. Open special circumstances for Aim, Brace, tricks and other modifiers.`;
  quick.append(hint);
  const pillSlot = root.querySelector("[data-sc2-pill-strip]");
  if (pillSlot) pillSlot.remove();
  // Remove empty fire-action fieldset wrapper if all its controls moved out.
  for (const fs of [...root.querySelectorAll("fieldset.spycraft2-fire-action")]) {
    if (!fs.querySelector("input, select, textarea")) fs.remove();
  }
  advanced.append(...root.childNodes);
  if (pillSlot) root.append(quick, pillSlot, advanced);
  else root.append(quick, advanced);
  // What the map filled in before the dialog was arranged stays on its face, not folded away with the options.
  const measured = advanced.querySelector(".spycraft2-map-measure");
  if (measured) root.prepend(measured);
  // So does the warning that the turn's half actions are spent: it is read before the roll, not found after it.
  const spent = advanced.querySelector(".sc2-spent-out");
  if (spent) root.prepend(spent);
  for (const [name, caption] of [
    ["aimed", loc`Aim already taken`],
    ["braced", loc`Brace already taken`],
    ["stableSurface", loc`Stable bracing surface`],
    ["targetFlanked", loc`Flanking this opponent`],
    ["targetPinnedAdjacent", loc`Adjacent to a pinned target`],
    ["targetAnimal", loc`Animal target`],
    ["firingOutOfMelee", loc`Attacker is engaged in melee`],
    ["firingIntoMelee", loc`Target is engaged in melee`]
  ])
    briefOption(advanced, name, caption);
  organizeOptions(advanced, [
    { label: loc`Position and target`, fields: ["targetFlanked", "targetPinnedAdjacent", "targetAnimal"] },
    { label: loc`Aim and Brace`, fields: ["aimed", "braced", "stableSurface"] },
    { label: loc`Shooting around melee`, fields: ["firingOutOfMelee", "firingIntoMelee"] },
    { label: loc`Attack tricks`, fields: ["bullseye*", "allOut*", "meleeTrick*", "cheapShot*"] }
  ]);
  const count = () => configuredOptions(advanced);
  const update = () => {
    const active = count();
    summary.textContent = active ? loc`Special circumstances (${active} set)` : loc`Special circumstances`;
  };
  advanced.open = count() > 0;
  advanced.addEventListener("input", update);
  advanced.addEventListener("change", update);
  root.addEventListener(
    "invalid",
    event => {
      for (let parent = event.target.parentElement; parent && parent !== root; parent = parent.parentElement)
        if (parent.tagName === "DETAILS") parent.open = true;
    },
    true
  );
  update();
  installResolutionGuide(root, "attack", { append: true });
}
