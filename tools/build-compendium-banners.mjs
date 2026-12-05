/** Original vector pack artwork. Run after changing the motifs or adding a compendium. */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const root = new URL("../", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("system.json", root), "utf8"));
const motifs = {
  classes: '<path d="m-23-13 23-12 23 12M-23-1 0-13 23-1M-23 11 0-1 23 11M-23 23 0 11l23 12"/>',
  origins: '<circle r="22"/><path d="M-22 0h44M0-22c-17 10-17 34 0 44M0-22c17 10 17 34 0 44M-18-12h36M-18 12h36"/>',
  feats: '<path d="m0-25 7 16 18 2-14 12 4 18L0 14-15 23l4-18-14-12 18-2Z"/>',
  weapons: '<path d="M-24-11h48v12H3l-6 20h-14l6-20h-13ZM-15-17h34M7 1v8H-1"/>',
  armor: '<path d="M0-25 23-16v18c0 13-12 21-23 25C-11 23-23 15-23 2v-18ZM0-17v32M-14-6h28"/>',
  kits: '<path d="M-25-13h50v34h-50ZM-12-13v-10h24v10M-25 0h50M-5-5v11h10V-5"/>',
  gear: '<path d="m-19-16 6-7 7 6h12l7-6 6 7-3 8 4 10 6 3-4 10-9-1-8 5-1 8H-6l-1-8-8-5-9 1-4-10 6-3 4-10Z"/><circle r="9"/>',
  vehicles:
    '<path d="M-25 11V-4l8-15h28L25-4v15ZM-23-4h46M-12-19l-6 15M9-19l9 15M-17 11v9h9v-9M9 11v9h9v-9M-20 3h8M12 3h8"/>',
  "vehicle-upgrades":
    '<circle cx="-6" cy="4" r="20"/><circle cx="-6" cy="4" r="8"/><path d="M-6-16v12M-6 12v12M-26 4h12M2 4h12M18-24v17M10-16h16"/>',
  "equipment-upgrades":
    '<path d="M-22 22 4-4M-22 12l10 10M2-5c-9-13 1-25 14-20L9-15l7 7 10-7C30-2 18 8 5-1M-22-18l12 12M-25-23l6-2 7 10-3 3Z"/>',
  contagions:
    '<circle r="7"/><path d="M-5-8c-16-22-28 3-13 10M5-8c16-22 28 3 13 10M-8 8c-11 24 16 27 19 10M-19 3l10 2M19 3 9 5M2 19 1 10"/>',
  "gc-tables": '<path d="M-24-22h48v44h-48ZM-24-8h48M-24 7h48M-8-22v44M8-22v44"/>',
  "sample-scenes": '<path d="M-26 21v-42h52v42ZM-26 13-10-5 1 5 11-7 26 13"/><circle cx="-10" cy="-11" r="4"/>',
  soundtrack:
    '<path d="M-14 14v-32l33-6v32M-14-8l33-6"/><ellipse cx="-20" cy="16" rx="7" ry="5"/><ellipse cx="13" cy="10" rx="7" ry="5"/>',
  "core-npcs": '<circle cy="-12" r="10"/><path d="M-20 25V13C-20-2 20-2 20 13v12M-10 25V12M10 25V12"/>',
  "sample-npcs": '<path d="M-25-15C-9-25 9-25 25-15l-4 27L0 24-21 12ZM-18-7l12 5-12 5ZM18-7 6-2l12 5ZM-8 13H8"/>',
  "sample-agents": '<circle cy="-12" r="10"/><path d="M-23 25  -19 7l12-5 7 10L7 2l12 5 4 18M0 12l-4 8 4 5 4-5Z"/>',
  "glass-wake": '<path d="M-25 12h50M-21 18h42M-15 24h30M-19 3l10-20h22L25 3ZM-9-17l-5-7h17l10 7M-24 3h49"/>'
};
mkdirSync(new URL("assets/banners/", root), { recursive: true });
for (const pack of manifest.packs) {
  const motif = motifs[pack.name];
  if (!motif) throw new Error(`Draw a banner motif for ${pack.name}.`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="290" height="70" viewBox="0 0 290 70"><rect width="290" height="70" fill="#102d30"/><path d="M0 14h290M0 35h290M0 56h290M24 0v70M80 0v70M136 0v70M192 0v70M248 0v70" stroke="#315052" stroke-width=".6"/><path d="M10 9h42M10 9v12M10 61h42M10 61V49M278 9h-16M278 9v12M278 61h-16M278 61V49" fill="none" stroke="#b39b62"/><g transform="translate(237 35)" fill="none" stroke="#e4d7b7" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">${motif}</g><path d="M64 23h100M64 29h69M64 41h84M64 47h57" stroke="#446365" stroke-width="2"/></svg>\n`;
  writeFileSync(new URL(`assets/banners/${pack.name}.svg`, root), svg);
  pack.banner = `systems/spycraft2/assets/banners/${pack.name}.svg`;
}
writeFileSync(new URL("system.json", root), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Wrote ${manifest.packs.length} original compendium banners.`);
