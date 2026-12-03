import { RULE_REFERENCES } from "../data/rule-references.mjs";
const norm = name =>
  String(name ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .trim();
export function rulePages(group, name) {
  const rows = RULE_REFERENCES[group] ?? {};
  return rows[name] ?? Object.entries(rows).find(([key]) => norm(key) === norm(name))?.[1] ?? [];
}
export function pageReference(pages = []) {
  const values = [...new Set(pages.filter(value => Number.isSafeInteger(value) && value > 0))].sort((a, b) => a - b);
  if (!values.length) return "";
  const ranges = [];
  for (let i = 0; i < values.length; i++) {
    const start = values[i];
    while (values[i + 1] === values[i] + 1) i++;
    ranges.push(values[i] === start ? String(start) : `${start}–${values[i]}`);
  }
  return `Spycraft 2.0 ${values.length === 1 ? "p." : "pp."}${ranges.join(", ")}`;
}
export function withReference(text, pages) {
  const reference = pageReference(pages);
  return text && reference && !text.includes(reference) ? `${text} · ${reference}` : text;
}
/** Only explicit printed-book sources are parsed; arbitrary numbers and custom source labels are not citations. */
export function sourcePages(source = "") {
  const match = /Spycraft 2\.0\s+pp?\.\s*(\d+)(?:\s*[–-]\s*(\d+))?/i.exec(source);
  if (!match) return [];
  const first = Number(match[1]),
    last = Number(match[2] ?? match[1]);
  return first > 0 && last >= first && last - first < 500
    ? Array.from({ length: last - first + 1 }, (_, i) => first + i)
    : [];
}
export function itemPages(item) {
  const source = sourcePages(item.system?.source);
  if (source.length) return source;
  const group = { feat: "feats", origin: "origins", class: "classes" }[item.type];
  return group ? rulePages(group, item.flags?.spycraft2?.ruleName ?? item.name) : [];
}
export function classAbilityPages(identifier, name) {
  return RULE_REFERENCES.classAbilities[identifier]?.[name] ?? [];
}
export const skillPages = (skill, check = "") =>
  check ? (RULE_REFERENCES.checks[skill]?.[check] ?? []) : (RULE_REFERENCES.skills[skill] ?? []);

const ACTION_NAMES = {
  rollAttack: "Standard Attack",
  rollDisarm: "Disarm",
  reloadWeapon: "Reload",
  takeAim: "Aim",
  aimWeapon: "Aim",
  takeTotalDefense: "Total Defense",
  fightDefensively: "Fight Defensively",
  takeFightDefensively: "Fight Defensively",
  declareFightDefensively: "Fight Defensively",
  checkCombatMovement: "Standard Move",
  takeStandardMove: "Standard Move",
  standardMove: "Standard Move",
  takeRun: "Run",
  runAction: "Run",
  readyAction: "Ready",
  delayAction: "Delay",
  takeReady: "Ready",
  takeDelay: "Delay",
  standOff: "Stand Off",
  rollGrapple: "Grapple",
  startGrapple: "Grapple",
  rollTrip: "Trip",
  rollBullRush: "Bull Rush",
  rollFeint: "Feint",
  rollTaunt: "Taunt",
  rollThreaten: "Threaten",
  rollTire: "Tire",
  takeRefresh: "Refresh",
  regroup: "Regroup",
  takeWithdraw: "Withdraw",
  standUp: "Stand Up",
  takeBrace: "Brace",
  takeCoupDeGrace: "Coup de Grace"
};
export function controlPages(data = {}) {
  if (data.action === "rollSkill" && data.skill) return skillPages(data.skill, data.check ?? "");
  const name = ACTION_NAMES[data.action];
  if (name) return rulePages("combat", name);
  const condition = {
    applyShaken: "Shaken I",
    applyBaffled: "Baffled",
    applyFatigue: "Fatigued",
    setSickened: "Sickened"
  }[data.action];
  return condition ? rulePages("conditions", condition) : [];
}
