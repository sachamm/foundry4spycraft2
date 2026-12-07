import { formValues } from "./hold-until-valid.mjs";
import { loc } from "../i18n.mjs";

/** Use the same attack calculation for the initial button and every subsequent form choice. */
export function installAttackPreview(root, { weaponName, preview, targetFirst = false }) {
  if (!root?.querySelector || root.dataset.sc2AttackPreview) return;
  root.dataset.sc2AttackPreview = "true";
  const form = root.querySelector("form") ?? root;
  const target = form.querySelector('[name="targetActorUuid"]');
  if (targetFirst && target) target.dataset.sc2First = "true";
  const button = root.querySelector('button[data-action="ok"]');
  const face = button?.querySelector(".sc2-button-content") ?? button?.querySelector("span") ?? button;
  const line = root.ownerDocument.createElement("p");
  line.className = "hint sc2-attack-preview";
  line.setAttribute("role", "status");
  line.setAttribute("aria-live", "polite");
  (root.querySelector(".sc2-attack-quick") ?? form).append(line);
  const update = () => {
    const values = formValues(form),
      action = values.fireAction;
    let modifier = "",
      text;
    if (["coverFire", "suppressiveFire"].includes(action)) {
      text =
        action === "coverFire" ? loc`Lay Cover Fire with ${weaponName}` : loc`Lay Suppressive Fire with ${weaponName}`;
      line.textContent = "";
    } else {
      try {
        const plan = preview(values);
        if (!plan.blocked && Number.isFinite(plan.total)) modifier = `${plan.total >= 0 ? "+" : ""}${plan.total}`;
        line.textContent = plan.blocked
          ? plan.reason
          : modifier
            ? plan.rangeKnown && Number.isFinite(plan.rangePenalty) && Number.isFinite(plan.distanceFeet)
              ? loc`Attack modifier ${modifier}. Range penalty ${plan.rangePenalty} at ${plan.distanceFeet} ft.`
              : loc`Attack modifier ${modifier}`
            : "";
      } catch (error) {
        line.textContent = error.message;
      }
      text = modifier ? loc`Roll ${weaponName} attack (${modifier})` : loc`Roll ${weaponName} attack`;
    }
    if (face) face.textContent = text;
    for (const attribute of ["aria-label", "data-tooltip"])
      if (button?.hasAttribute(attribute)) button.setAttribute(attribute, text);
  };
  root.addEventListener("input", update);
  root.addEventListener("change", update);
  update();
}
