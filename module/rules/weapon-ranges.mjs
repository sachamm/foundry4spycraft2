/** A weapon's error and threat ranges read from its printed "error/threat" figure ("1/20", "1-2/19-20", "+2/—"). */
export function weaponRanges(weapon, unarmed = { threat: 20 }) {
  const parts = String(weapon.errorThreat ?? "")
    .replace(/[–−]/g, "-")
    .split("/");
  if (parts.length !== 2) return { error: weapon.error ?? 1, threat: weapon.threat ?? 20 };
  const range = (text, fallback, lower = false) => {
    const s = text.trim();
    if (!s || /^[-—]+$/.test(s)) return 0;
    if (/^[+]\d+$/.test(s)) return fallback + Number(s);
    const nums = s.match(/\d+/g);
    return nums ? Number(lower ? nums[0] : nums.at(-1)) : 0;
  };
  return {
    error: range(parts[0], 1),
    threat:
      /^\s*[+]\d+/.test(parts[0]) && /^\s*[—-]+\s*$/.test(parts[1])
        ? (unarmed.threat ?? 20)
        : range(parts[1], unarmed.threat ?? 20, true)
  };
}
