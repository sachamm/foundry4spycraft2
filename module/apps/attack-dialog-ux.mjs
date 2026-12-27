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

/** Reorganize the existing fields without changing their values or the roll readers. */
export function enhanceAttackDialog(_event, dialog) {
  const root = dialog.element?.querySelector(".spycraft2-roll-options");
  if (!root || root.dataset.attackUx) return;
  root.dataset.attackUx = "true";
  linkFireActionChoice(root);
  const doc = root.ownerDocument;
  const quick = doc.createElement("div");
  quick.className = "sc2-attack-quick";
  const advanced = doc.createElement("details");
  advanced.className = "sc2-attack-circumstances";
  const summary = doc.createElement("summary");
  advanced.append(summary);
  const keep = new Set();
  for (const name of [
    "targetActorUuid",
    "attackAction",
    // Burst, Autofire, Strafe, Cover Fire and Suppressive Fire are a choice of action, made beside the attack's
    // own action rather than deep in the special circumstances.
    "fireAction",
    "fireCount",
    "distanceFeet",
    "targetOpponentConfirmed",
    "reachAdjacency",
    "situationalModifier"
  ]) {
    const control = root.querySelector(`[name="${name}"]`);
    if (!control) continue;
    const group =
      control.closest(".spycraft2-character-target") ??
      (name === "reachAdjacency" ? control.closest("fieldset") : control.closest("label"));
    if (group) keep.add(group);
  }
  for (const control of root.querySelectorAll("[required]")) {
    const group = control.closest("label") ?? control;
    if (![...keep].some(parent => parent.contains(group))) keep.add(group);
  }
  for (const group of keep) quick.append(group);
  // The targeting tip stays beside the Target field it explains, not folded away with the options.
  const tip = root.querySelector("[data-sc2-target-tip]"),
    targetGroup = quick.querySelector('[name="targetActorUuid"]')?.closest("label");
  if (tip && targetGroup) targetGroup.after(tip);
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
