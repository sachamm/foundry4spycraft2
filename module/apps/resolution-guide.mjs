import { loc } from "../i18n.mjs";
import { resolutionGuide } from "../rolls/resolution-text.mjs";

export { resolutionGuide };

export function installResolutionGuide(root, kind, { collapsed = true, append = false } = {}) {
  if (!root?.querySelector || root.querySelector(":scope > .sc2-resolution-guide")) return;
  const doc = root.ownerDocument;
  const guide = doc.createElement(collapsed ? "details" : "aside");
  guide.className = "sc2-resolution-guide";
  if (collapsed) {
    const summary = doc.createElement("summary");
    summary.textContent = loc`What the system does for you`;
    guide.append(summary);
  } else guide.setAttribute("aria-label", loc`What the system does for you`);
  const descriptions = resolutionGuide(kind);
  for (const [label, text] of [
    [loc`System:`, descriptions.automatic],
    [loc`You / GC:`, descriptions.manual]
  ]) {
    const p = doc.createElement("p"),
      strong = doc.createElement("strong");
    strong.textContent = label + " ";
    p.append(strong, doc.createTextNode(text));
    guide.append(p);
  }
  if (append) root.append(guide);
  else root.prepend(guide);
}
