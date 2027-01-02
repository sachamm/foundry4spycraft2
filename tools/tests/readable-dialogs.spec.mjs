import { test, expect } from "@playwright/test";
import { serveUiModules, uiModuleUrl } from "../lib/ui-test-module.mjs";

test("attack previews start from the selected mode, name range and update after every choice", async ({ page }) => {
  await page.setContent(`<dialog open><form><label>Target <select name="targetActorUuid"><option value="target">Target</option></select></label>
    <label>Distance <input name="distanceFeet" type="number" value="60" required /></label>
    <label>Mode <select name="fireMode"><option value="auto" selected>Full Auto</option><option value="burst">Burst</option></select></label>
    <label>Action <select name="fireAction"><option value="">Ordinary attack</option><option value="coverFire">Cover Fire</option></select></label>
    <footer><button type="button" data-action="ok">Roll +0</button></footer></form></dialog>`);
  await page.evaluate(async url => {
    const { installAttackPreview } = await import(url);
    installAttackPreview(document.querySelector("dialog"), {
      weaponName: "Carbine",
      targetFirst: true,
      preview: values => ({
        total: values.fireMode === "auto" ? 6 : 8,
        rangeKnown: true,
        rangePenalty: -2,
        distanceFeet: Number(values.distanceFeet)
      })
    });
  }, uiModuleUrl("module/apps/attack-preview.mjs"));
  await expect(page.getByRole("button")).toHaveText("Roll Carbine attack (+6)");
  await expect(page.getByRole("status")).toHaveText("Attack modifier +6. Range penalty -2 at 60 ft.");
  await page.getByLabel("Mode").selectOption("burst");
  await expect(page.getByRole("button")).toHaveText("Roll Carbine attack (+8)");
  await page.locator('[name="fireAction"]').selectOption("coverFire");
  await expect(page.getByRole("button")).toHaveText("Lay Cover Fire with Carbine");
  await expect(page.getByRole("status")).toBeEmpty();
  await page.locator('[name="fireAction"]').selectOption("");
  await expect(page.getByRole("button")).toHaveText("Roll Carbine attack (+8)");
});

test("an NPC target picker takes focus before a missing range", async ({ page }) => {
  await page.setContent(`<dialog open><form><label>Target <select name="targetActorUuid" data-sc2-first><option value="">Choose target</option></select></label>
    <label>Distance <input name="distanceFeet" required /></label></form></dialog>`);
  await page.evaluate(async url => {
    const { focusWithinDialog } = await import(url);
    focusWithinDialog(document.querySelector("dialog"));
  }, uiModuleUrl("module/apps/dialog-theme.mjs"));
  await expect(page.getByLabel("Target")).toBeFocused();
});

test("a named fire action replaces the ordinary attack declaration and switching back restores it", async ({
  page
}) => {
  await page.setContent(`<dialog open><form><div class="spycraft2-roll-options">
    <label>Attack action <select name="attackAction"><option value="standard">Standard Attack (Single-Shot for firearms)</option><option value="other" selected>Other attack</option></select></label>
    <label>Fire action <select name="fireAction"><option value="">One attack</option><option value="burst">Burst</option><option value="autofire">Autofire</option><option value="strafe">Strafe</option><option value="coverFire">Cover Fire</option></select></label>
    </div></form></dialog>`);
  await page.evaluate(async url => {
    const { linkFireActionChoice } = await import(url);
    linkFireActionChoice(document.querySelector("dialog"));
  }, uiModuleUrl("module/apps/attack-dialog-ux.mjs"));
  const attack = page.locator('[name="attackAction"]');
  for (const action of ["burst", "autofire", "strafe", "coverFire"]) {
    await page.locator('[name="fireAction"]').selectOption(action);
    await expect(attack).toBeHidden();
    await expect(attack).toBeDisabled();
    expect(await page.locator("form").evaluate(form => Object.fromEntries(new FormData(form)))).toEqual({
      fireAction: action
    });
  }
  await page.locator('[name="fireAction"]').selectOption("");
  await expect(attack).toBeVisible();
  await expect(attack).toBeEnabled();
  await expect(attack).toHaveValue("other");
});

test("attack groups are searchable without losing collapsed or filtered declarations", async ({ page }) => {
  await page.setContent(`<dialog open><form><div class="spycraft2-roll-options">
    <label>Target <select name="targetActorUuid"><option value="guard">Guard</option></select></label>
    <p class="hint" data-sc2-target-tip>Only characters you can see on the map are listed.</p>
    <label>Attack action <select name="attackAction"><option value="standard">Standard</option></select></label>
    <label><input type="checkbox" name="targetFlanked" /> I am flanking the opponent with legal Reach</label>
    <fieldset><legend>Aim, Brace and attack action</legend>
      <label><input type="checkbox" name="aimed" checked /> Aim was taken and remains valid for this target</label>
      <label><input type="checkbox" name="braced" /> Brace was taken and remains valid</label></fieldset>
    <label>Distance <input type="number" name="distanceFeet" value="20" /></label>
    <details><summary>Underwater</summary><label><input type="checkbox" name="submerged" /> Submerged</label></details>
  </div></form></dialog>`);
  const before = await page.locator("form").evaluate(form => [...new FormData(form)].sort());
  await page.evaluate(async url => {
    const { enhanceAttackDialog } = await import(url);
    enhanceAttackDialog(null, { element: document.querySelector("dialog") });
  }, uiModuleUrl("module/apps/attack-dialog-ux.mjs"));
  await expect(page.getByRole("checkbox", { name: "Aim already taken" })).toBeChecked();
  await expect(page.locator('[name="aimed"]')).toHaveAccessibleDescription(
    "Aim was taken and remains valid for this target"
  );
  await page.getByRole("searchbox", { name: "Find an option" }).fill("flanking");
  await expect(page.locator('[name="targetFlanked"]')).toBeVisible();
  await expect(page.locator('[name="aimed"]')).toBeHidden();
  expect(await page.locator("form").evaluate(form => [...new FormData(form)].sort())).toEqual(before);
  await page.getByRole("searchbox", { name: "Find an option" }).fill("no such option");
  await expect(page.getByText("No matching options. Try a shorter search.")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.locator('[name="aimed"]')).toBeVisible();
  await expect(page.locator('[name="aimed"]')).toBeChecked();
  await expect(page.locator('[name="targetFlanked"]')).toBeHidden();
});

test("damage starts with routine fields and preserves critical/armor settings behind disclosures", async ({ page }) => {
  const markup = `<dialog open><form><div class="spycraft2-roll-options">
    <label>Target <select name="targetUuid" required><option value="guard">Guard</option></select></label>
    <label>Damage <input name="damage" type="number" value="10" required /></label>
    <label>Kind <select name="kind"><option value="lethal">Lethal</option></select></label>
    <label>Type <select name="type"><option value="">None</option></select></label>
    <label>Reduction source <select name="attackKind"><option value="ranged">Ranged</option></select></label>
    <label>Armor piercing <input name="armorPiercing" type="number" value="0" /></label>
    <label><input name="armorPiercingAll" type="checkbox" /> Ignore damage reduction</label>
    <label><input name="critical" type="checkbox" /> An activated critical hit applies to wounds</label>
    <label>Critical dice <input name="criticalDice" type="number" value="0" /></label>
    <label><input name="blast" type="checkbox" /> Blast</label></div></form></dialog>`;
  await page.setContent(markup);
  const before = await page.locator("form").evaluate(form => [...new FormData(form)].sort());
  await page.evaluate(async url => {
    const { enhanceDamageDialog } = await import(url);
    enhanceDamageDialog(null, { element: document.querySelector("dialog") });
  }, uiModuleUrl("module/apps/dialog-sections.mjs"));
  await expect(page.locator('[name="damage"]')).toBeVisible();
  await expect(page.locator('[name="attackKind"]')).toBeVisible();
  await expect(page.locator('[name="critical"]')).toBeHidden();
  expect(await page.locator("form").evaluate(form => [...new FormData(form)].sort())).toEqual(before);
  await page.locator(".sc2-damage-options > summary").click();
  await page.getByRole("searchbox", { name: "Find an option" }).fill("critical");
  await page.getByRole("checkbox", { name: "Activated critical hit" }).check();
  await expect(page.locator('[name="critical"]')).toHaveAccessibleDescription(
    "An activated critical hit applies to wounds"
  );
  await expect(page.locator('[name="armorPiercing"]')).toBeHidden();
  await expect(page.locator(".sc2-damage-options > summary")).toContainText("1 set");
  await page.locator(".sc2-damage-options > summary").click();
  expect(await page.locator("form").evaluate(form => new FormData(form).get("critical"))).toBe("on");
});

test("skill option search cannot re-enable or reveal circumstances for a different named check", async ({ page }) => {
  await page.setContent(`<form><div class="spycraft2-roll-options">
    <select name="check"><option value="balance">Balance</option><option value="repair" selected>Repair</option></select>
    <select name="ability"><option value="dex">DEX</option><option value="int" selected>INT</option></select>
    <details><summary>Balance</summary><input name="balanceCircumstances" type="checkbox" checked /></details>
    <details><summary>Gear</summary><input name="gearStatus" value="available" /></details>
  </div><button data-action="ok">Roll</button></form>`);
  await page.evaluate(async url => {
    const { enhanceSkillDialog } = await import(url);
    enhanceSkillDialog(null, { element: document.querySelector("form") }, [
      { id: "balance", attributes: ["dex"], tags: "Vision" },
      { id: "repair", attributes: ["int"], tags: "Gear" }
    ]);
  }, uiModuleUrl("module/apps/skill-dialog-ux.mjs"));
  await page.getByText("Advanced options", { exact: true }).click();
  await page.getByRole("searchbox", { name: "Find an option" }).fill("Balance");
  await expect(page.locator('[name="balanceCircumstances"]')).toBeHidden();
  await expect(page.locator('[name="balanceCircumstances"]')).toBeDisabled();
  expect(await page.locator("form").evaluate(form => new FormData(form).has("balanceCircumstances"))).toBe(false);
});

test("search narrows large groups to matching fields and reveals a filtered invalid field", async ({ page }) => {
  await page.setContent(`<form><details open><summary>Advanced</summary><details><summary>Environment</summary>
    <label>Fog <input name="fog" value="dense" /></label>
    <label>Ambient light <input name="ambientLight" value="bright" /></label>
    <label>Confirmation <input name="confirmation" required /></label>
  </details></details></form>`);
  await page.evaluate(async url => {
    const { organizeOptions } = await import(url);
    organizeOptions(document.querySelector("details"));
  }, uiModuleUrl("module/apps/dialog-sections.mjs"));
  await page.getByRole("searchbox", { name: "Find an option" }).fill("ambient");
  await expect(page.locator('[name="ambientLight"]')).toBeVisible();
  await expect(page.locator('[name="fog"]')).toBeHidden();
  expect(await page.locator("form").evaluate(form => new FormData(form).get("fog"))).toBe("dense");
  await page.locator("form").evaluate(form => form.checkValidity());
  await expect(page.getByRole("searchbox", { name: "Find an option" })).toHaveValue("");
  await expect(page.locator('[name="confirmation"]')).toBeVisible();
  await expect(page.locator('[name="fog"]')).toBeVisible();
});

test("a refused entry keeps the dialog open with the reason inside it, and what was typed stays", async ({ page }) => {
  await page.setContent(`<dialog open><form>
    <label>Check <input name="check" /></label>
    <footer class="form-footer"><button type="submit" data-action="ok">Spend dice</button>
    <button type="submit" data-action="cancel">Cancel</button></footer></form></dialog>`);
  await page.evaluate(async url => {
    const { holdUntilValid } = await import(url);
    window.submitted = [];
    // Foundry's own handler, on the form: it must only see an entry that passed.
    document.querySelector("form").addEventListener("submit", event => {
      event.preventDefault();
      window.submitted.push(event.submitter?.dataset.action);
    });
    holdUntilValid(document.querySelector("dialog"), values => (values.check ? "" : "Name the check."));
  }, uiModuleUrl("module/apps/dialog-kit.mjs"));
  await page.getByRole("button", { name: "Spend dice" }).click();
  await expect(page.getByRole("alert")).toHaveText("Name the check.");
  expect(await page.evaluate(() => window.submitted)).toEqual([]);
  await page.getByLabel("Check").fill("vault door");
  await page.getByRole("button", { name: "Spend dice" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.submitted)).toEqual(["ok"]);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.poll(() => page.evaluate(() => window.submitted)).toEqual(["ok", "cancel"]);
});

test("a press Foundry handles from the click alone is checked too, with the fields' own limits", async ({ page }) => {
  await page.setContent(`<dialog open><form>
    <label>Count <input name="count" type="number" min="1" max="20" value="0" /></label>
    <footer class="form-footer"><button type="submit" data-action="ok">Delay</button>
    <button type="submit" data-action="cancel">Cancel</button></footer></form></dialog>`);
  await page.evaluate(async url => {
    const { holdUntilValid } = await import(url);
    window.pressed = [];
    // As Foundry 14's dialog does: the button's click runs the dialog's handler; no submit event is needed.
    const dialog = document.querySelector("dialog");
    dialog.addEventListener("click", event => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      event.preventDefault();
      window.pressed.push(button.dataset.action);
    });
    holdUntilValid(dialog, values => (Number(values.count) === 5 ? "Choose a lower Count." : ""));
  }, uiModuleUrl("module/apps/dialog-kit.mjs"));
  await page.getByRole("button", { name: "Delay" }).click();
  expect(await page.evaluate(() => window.pressed)).toEqual([]);
  await page.getByLabel("Count").fill("5");
  await page.getByRole("button", { name: "Delay" }).click();
  await expect(page.getByRole("alert")).toHaveText("Choose a lower Count.");
  expect(await page.evaluate(() => window.pressed)).toEqual([]);
  await page.getByLabel("Count").fill("4");
  await page.getByRole("button", { name: "Delay" }).click();
  await expect.poll(() => page.evaluate(() => window.pressed)).toEqual(["ok"]);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.poll(() => page.evaluate(() => window.pressed)).toEqual(["ok", "cancel"]);
  // Enter in a field and Enter on the button press it too, once the entry passes.
  await page.evaluate(() => (window.pressed = []));
  await page.getByLabel("Count").fill("3");
  await page.getByLabel("Count").press("Enter");
  await expect.poll(() => page.evaluate(() => window.pressed)).toEqual(["ok"]);
  await page.getByRole("button", { name: "Delay" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => window.pressed)).toEqual(["ok", "ok"]);
});

test("select options with data-detail show a detail line under the select and respect data-when (B-044)", async ({
  page
}) => {
  await page.setContent(`<dialog open class="spycraft2 sc2-dialog"><form><div class="spycraft2-roll-options">
    <label>Kind <select name="kind">
      <option value="simple" data-detail="Simple mode." selected>Simple</option>
      <option value="extra" data-detail="Extra mode.">Extra</option>
      <option value="plain">Plain</option>
    </select></label>
    <label data-when="kind=extra">Sub <select name="sub">
      <option value="a" data-detail="Sub option A detail." selected>Sub A</option>
      <option value="b">Sub B</option>
    </select></label>
  </div></form></dialog>`);
  await page.evaluate(
    async ([themeUrl, kitUrl]) => {
      const { wireSelectDetails } = await import(themeUrl);
      const { wireConditionalFields } = await import(kitUrl);
      const dialog = document.querySelector("dialog");
      wireSelectDetails(dialog);
      wireConditionalFields(dialog);
    },
    [uiModuleUrl("module/apps/dialog-theme.mjs"), uiModuleUrl("module/apps/dialog-kit.mjs")]
  );
  const kindDetail = page.locator('.sc2-check-detail[data-sc2-detail-for="kind"]');
  const subDetail = page.locator('.sc2-check-detail[data-sc2-detail-for="sub"]');
  await expect(kindDetail).toBeVisible();
  await expect(kindDetail).toHaveText("Simple mode.");
  await expect(kindDetail).toHaveAttribute("aria-live", "polite");
  await expect(page.locator('[name="kind"]')).toHaveAccessibleDescription("Simple mode.");
  await expect(subDetail).toBeHidden();

  await page.locator('[name="kind"]').selectOption("extra");
  await expect(kindDetail).toHaveText("Extra mode.");
  await expect(subDetail).toBeVisible();
  await expect(subDetail).toHaveText("Sub option A detail.");

  await page.locator('[name="sub"]').selectOption("b");
  await expect(subDetail).toBeHidden();

  await page.locator('[name="kind"]').selectOption("plain");
  await expect(kindDetail).toBeHidden();
  await expect(subDetail).toBeHidden();
});

test("wireSelectDetails and enhanceSkillDialog share one detail line for the check selector (B-044)", async ({
  page
}) => {
  await page.setContent(`<dialog open class="spycraft2 sc2-dialog"><form><div class="spycraft2-roll-options">
    <label>Check <select name="check">
      <option value="general" data-detail="INT · roll · error range 1" selected>General</option>
      <option value="hack" data-detail="INT · roll · error range 1–2">Hack</option>
    </select></label>
    <label>Attribute <select name="ability"><option value="int">INT</option></select></label>
    <label>Method <select name="method"><option value="roll">Roll</option></select></label>
    <footer class="form-footer"><button type="button" data-action="ok">Roll</button></footer>
  </div></form></dialog>`);
  await page.evaluate(
    async ([themeUrl, skillUrl]) => {
      const { wireSelectDetails } = await import(themeUrl);
      const { enhanceSkillDialog } = await import(skillUrl);
      const dialog = document.querySelector("dialog");
      wireSelectDetails(dialog);
      enhanceSkillDialog(null, { element: dialog }, [
        { id: "general", attributes: ["int"] },
        { id: "hack", attributes: ["int"] }
      ]);
    },
    [uiModuleUrl("module/apps/dialog-theme.mjs"), uiModuleUrl("module/apps/skill-dialog-ux.mjs")]
  );
  await expect(page.locator(".sc2-check-detail")).toHaveCount(1);
  await expect(page.locator(".sc2-check-detail")).toHaveText("INT · roll · error range 1");
  await page.locator('[name="check"]').selectOption("hack");
  await expect(page.locator(".sc2-check-detail")).toHaveText("INT · roll · error range 1–2");
});

test("a themed dialog opened without formDialog still hides data-when fields and relaxes their limits (#234)", async ({
  page
}) => {
  await page.setContent(`<div class="application spycraft2 sc2-dialog"><form><div class="spycraft2-roll-options">
    <label>Limit <select name="max"><option value="3" selected>Same Size</option><option value="gc">GC</option></select></label>
    <label data-when="max=gc">Helpers <input name="gcMax" type="number" min="1" max="7" value="8" /></label>
  </div><footer><button type="submit" data-action="ok">Roll</button></footer></form></div>`);
  await page.evaluate(async url => {
    const { themeSystemDialog } = await import(url);
    const element = document.querySelector(".application");
    themeSystemDialog({ element, position: { width: 560 }, setPosition() {} });
    themeSystemDialog({ element, position: { width: 560 }, setPosition() {} });
  }, uiModuleUrl("module/apps/dialog-theme.mjs"));
  const field = page.locator('[data-when="max=gc"]');
  await expect(field).toBeHidden();
  expect(await page.locator('[name="gcMax"]').evaluate(input => input.hasAttribute("max"))).toBe(false);
  expect(await page.locator("form").evaluate(form => form.checkValidity())).toBe(true);
  await page.locator('[name="max"]').selectOption("gc");
  await expect(field).toBeVisible();
  expect(await page.locator('[name="gcMax"]').getAttribute("max")).toBe("7");
});

test("choices carried over fold under their count with Reset, open the group that holds one, and the quick-roll cue follows the form", async ({
  page
}) => {
  await page.setContent(`<dialog open class="spycraft2 sc2-dialog"><form><div class="spycraft2-roll-options">
    <label>GC-selected relevant skill <select name="skill"><option value="analysis">Analysis</option><option value="science">Science</option></select></label>
    <label>Relevant focus <input name="focus" /></label>
    <details><summary>Class abilities</summary>
      <label><input type="checkbox" name="cunningPlan" /> Cunning Plan</label>
    </details>
    </div><footer><button type="button" data-action="ok">Roll</button></footer></form></dialog>`);
  // This module reaches the map helpers: served by address, since inlined it is one address of about 29 MB.
  const moduleUrl = await serveUiModules(page);
  const result = await page.evaluate(async url => {
    globalThis.game = { settings: { get: () => false }, i18n: { lang: "en" } };
    const { rememberChoices, restoreChoices, addQuickRollCue, rememberedChoices } = await import(url);
    const root = document.querySelector("dialog");
    rememberChoices("knowledge:Actor.a:", { skill: "science", focus: "Chemistry", cunningPlan: true, modifier: 2 });
    const carried = restoreChoices("knowledge:Actor.a:", root);
    addQuickRollCue(root);
    addQuickRollCue(root);
    globalThis.kept = () => rememberedChoices("knowledge:Actor.a:");
    return carried;
  }, moduleUrl("module/apps/remembered-choices.mjs"));
  expect(result).toBe(3);
  const note = page.locator("details.sc2-remembered");
  // Closed at first: the count alone, and the group that holds a carried choice is open so it is seen.
  await expect(note).toHaveJSProperty("open", false);
  await expect(note.locator("summary")).toHaveText("3 choices carried over from your last roll");
  await expect(page.locator("details:not(.sc2-remembered)")).toHaveJSProperty("open", true);
  await expect(page.getByLabel("Cunning Plan")).toBeChecked();
  await expect(page.locator(".sc2-quick-cue")).toHaveCount(1);
  await expect(page.locator(".sc2-quick-cue")).toHaveText(
    "Shift-click rolls with your last choices and skips this dialog."
  );
  expect(
    await page
      .locator(".spycraft2-roll-options")
      .evaluate(el => el.lastElementChild.classList.contains("sc2-quick-cue"))
  ).toBe(true);
  // Opened by keyboard, it lists each choice by its caption and value, and Reset puts the dialog's own values back.
  await note.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(note.locator("li")).toHaveText([
    "GC-selected relevant skill: Science",
    "Relevant focus: Chemistry",
    "Cunning Plan: on"
  ]);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Reset" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(note).toHaveCount(0);
  await expect(page.locator('[name="skill"]')).toHaveValue("analysis");
  await expect(page.locator('[name="focus"]')).toHaveValue("");
  await expect(page.getByLabel("Cunning Plan")).not.toBeChecked();
  await expect(page.locator('[name="skill"]')).toBeFocused();
  expect(await page.evaluate(() => globalThis.kept())).toBeNull();
});

test("W2.4a: skill dialog keeps attribute select visible for zero-lockout, defaults to General, runs 1-line Auto-spend and GC Show all options", async ({
  page
}) => {
  await page.setContent(`<dialog open class="spycraft2 sc2-dialog"><form><div class="spycraft2-roll-options">
    <label>Check <select name="check">
      <option value="bypass">Bypass</option>
      <option value="general">General</option>
      <option value="dual">Dual</option>
    </select></label>
    <label>Attribute <select name="ability"><option value="int">INT</option><option value="dex">DEX</option></select></label>
    <section class="sc2-modifier-pills-slot" data-sc2-pill-strip></section>
    <details><summary>Time and class circumstances</summary>
      <label><input type="checkbox" name="inCombat" /> In combat</label>
      <template data-sc2-take-distractions><label><input type="checkbox" name="safeToTake" /> Safe to take</label><label><input type="checkbox" name="combatInSight" /> Combat in sight</label><label><input type="checkbox" name="complexTaskNearby" /> Complex task nearby</label><label><input type="checkbox" name="dramaticConflictNearby" /> Dramatic conflict nearby</label></template>
      <label>Method <select name="method"><option value="roll">Roll</option><option value="take10">Take 10</option><option value="take20">Take 20</option></select></label>
      <label><input type="checkbox" name="blinded" /> Blinded</label>
      <template data-sc2-blinded-detail><label><input type="checkbox" name="requiresEyesight" /> Requires eyesight</label></template>
    </details>
    <div class="sc2-auto-spend" data-sc2-auto-spend data-sc2-carried="2">
      <label class="sc2-auto-spend-label" data-tooltip="Spent one at a time once the GC sets the DC.">Auto-spend: <input type="number" name="spendUpTo" min="0" max="4" step="1" value="2" /></label>
      <button type="button" class="sc2-quiet-action sc2-auto-spend-toggle" aria-expanded="false" aria-controls="auto-detail"><span class="sc2-auto-spend-carried">(2 carried over)</span> <span aria-hidden="true">▾</span></button>
      <p class="hint sc2-auto-spend-detail" id="auto-detail" hidden>Spent one at a time once the GC sets the DC.</p>
    </div>
    <label>Modifier <input type="number" name="modifier" value="0" /></label>
    <label><input type="checkbox" name="secret" /> Secret</label>
    <button type="button" class="sc2-quiet-action sc2-gc-show-all" data-sc2-show-all aria-pressed="false">Show all options <span class="sc2-gc-badge">GC</span></button>
    <template data-sc2-gated-options>
      <details><summary>Weapon work — Weapon Focus</summary><label><input type="checkbox" name="weaponWork" /> Apply Weapon Focus</label></details>
      <details><summary>Terrain feat circumstances</summary><label><input type="checkbox" name="homeTurf" /> Within Home Turf</label></details>
      <details><summary>Other skill circumstances</summary><label><input type="checkbox" name="combatInSight" /> Combat in sight</label><label><input type="checkbox" name="requiresEyesight" /> Requires eyesight</label></details>
    </template>
  </div><footer><button type="button" data-action="ok">Roll</button></footer></form></dialog>`);
  await page.evaluate(async url => {
    const { enhanceSkillDialog } = await import(url);
    enhanceSkillDialog(null, { element: document.querySelector("dialog") }, [
      { id: "bypass", attributes: ["int"] },
      { id: "general", attributes: ["int"] },
      { id: "dual", attributes: ["int", "dex"] }
    ]);
  }, uiModuleUrl("module/apps/skill-dialog-ux.mjs"));
  // Defaults to General and keeps the attribute select visible (zero-lockout) while preserving FormData submission.
  await expect(page.locator('[name="check"]')).toHaveValue("general");
  await expect(page.locator('[name="ability"]')).toBeVisible();
  expect(await page.locator("form").evaluate(f => new FormData(f).get("ability"))).toBe("int");
  // Switching to multi-attribute check keeps Attribute select visible and usable.
  await page.locator('[name="check"]').selectOption("dual");
  await expect(page.locator('[name="ability"]')).toBeVisible();
  // 1-line Auto-spend stepper shows carried-over count when closed and expands detail on click.
  await expect(page.locator(".sc2-auto-spend-carried")).toBeVisible();
  await expect(page.locator(".sc2-auto-spend-carried")).toHaveText("(2 carried over)");
  await expect(page.locator(".sc2-auto-spend-detail")).toBeHidden();
  await page.locator(".sc2-auto-spend-toggle").click();
  await expect(page.locator(".sc2-auto-spend-detail")).toBeVisible();
  await expect(page.locator(".sc2-auto-spend-carried")).toBeHidden();
  // Editing Auto-spend to a different value clears the "carried over" label even when closed again.
  await page.locator(".sc2-auto-spend-toggle").click();
  await page.locator('[name="spendUpTo"]').fill("3");
  await expect(page.locator(".sc2-auto-spend-carried")).toBeHidden();
  // Gated options are omitted from DOM until GC clicks "Show all options".
  await expect(page.locator('[name="weaponWork"]')).toHaveCount(0);
  await page.locator("[data-sc2-show-all]").click();
  await expect(page.locator('[name="weaponWork"]')).toHaveCount(1);
  await expect(page.locator('[name="homeTurf"]')).toHaveCount(1);
  await page.locator("[data-sc2-show-all]").click();
  await expect(page.locator('[name="weaponWork"]')).toHaveCount(0);
  // Non-GM player gets Take 10/20 distraction checkboxes dynamically when switching Method to Take 10,
  // and gets requiresEyesight dynamically when checking Blinded.
  await expect(page.locator('[name="combatInSight"]')).toHaveCount(0);
  await page.locator('[name="method"]').selectOption("take10");
  await expect(page.locator('[name="combatInSight"]')).toHaveCount(1);
  await expect(page.locator('[name="complexTaskNearby"]')).toHaveCount(1);
  await expect(page.locator('[name="dramaticConflictNearby"]')).toHaveCount(1);
  await page.locator('[name="method"]').selectOption("roll");
  await expect(page.locator('[name="combatInSight"]')).toHaveCount(0);
  await expect(page.locator('[name="requiresEyesight"]')).toHaveCount(0);
  await page.getByText("Time and class circumstances", { exact: true }).click();
  await page.locator('[name="blinded"]').check();
  await expect(page.locator('[name="requiresEyesight"]')).toHaveCount(1);
  // Toggling GC "Show all options" while Take 10 and Blinded are active never creates duplicate [name] inputs.
  await page.locator('[name="method"]').selectOption("take10");
  await page.locator("[data-sc2-show-all]").click();
  await expect(page.locator('[name="combatInSight"]')).toHaveCount(1);
  await expect(page.locator('[name="requiresEyesight"]')).toHaveCount(1);
  await page.locator("[data-sc2-show-all]").click();
  await expect(page.locator('[name="combatInSight"]')).toHaveCount(1);
  await expect(page.locator('[name="requiresEyesight"]')).toHaveCount(1);
  await page.locator('[name="method"]').selectOption("roll");
  await page.locator('[name="blinded"]').uncheck();
  await expect(page.locator('[name="requiresEyesight"]')).toHaveCount(0);
  // Reverse order: enabling GC "Show all options" BEFORE Take 10 / Blinded also deduplicates and preserves
  // active dynamic controls when "Show all options" is toggled back off.
  await page.locator("[data-sc2-show-all]").click();
  await page.locator('[name="method"]').selectOption("take10");
  await page.locator('[name="blinded"]').check();
  await expect(page.locator('[name="safeToTake"]')).toHaveCount(1);
  await expect(page.locator('[name="combatInSight"]')).toHaveCount(1);
  await expect(page.locator('[name="requiresEyesight"]')).toHaveCount(1);
  await page.locator("[data-sc2-show-all]").click();
  await expect(page.locator('[name="safeToTake"]')).toHaveCount(1);
  await expect(page.locator('[name="combatInSight"]')).toHaveCount(1);
  await expect(page.locator('[name="requiresEyesight"]')).toHaveCount(1);
});

test("W2.4b: attack dialog merges Action selects, aligns Target + Range in 2 columns, and surfaces 4 primary controls + collapsed Special circumstances", async ({
  page
}) => {
  await page.setContent(`<style>
    .spycraft2 .sc2-attack-quick { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .spycraft2 .sc2-attack-quick > * { grid-column: 1 / -1; }
    .spycraft2 .sc2-attack-quick > .sc2-attack-target-field { grid-column: 1; }
    .spycraft2 .sc2-attack-quick > .sc2-attack-range-field { grid-column: 2; }
    .spycraft2 .sc2-attack-quick > .sc2-attack-action-label { grid-column: 1; }
    .spycraft2 .sc2-attack-quick > .sc2-attack-modifier-field { grid-column: 2; }
  </style><dialog open class="spycraft2 sc2-dialog" style="width:560px"><form><div class="spycraft2-roll-options">
    <label>Target <select name="targetActorUuid"><option value="guard">Guard</option></select></label>
    <p class="hint" data-sc2-target-tip>Only characters you can see on the map are listed.</p>
    <label>Attack action <select name="attackAction"><option value="standard" selected>Standard Attack</option><option value="other">Other attack</option></select></label>
    <fieldset class="spycraft2-fire-action"><legend>Fire action</legend>
      <label>Action <select name="fireAction"><option value="">One attack</option><option value="burst">Burst</option><option value="autofire">Autofire</option></select></label>
      <label>Volleys <input type="number" name="fireCount" value="1" /></label>
      <label>Shots left <input type="number" name="shotsRemaining" value="15" /></label>
    </fieldset>
    <label>Distance <input type="number" name="distanceFeet" value="30" /></label>
    <label>Situational modifier <input type="number" name="situationalModifier" value="0" /></label>
    <section class="sc2-modifier-pills-slot" data-sc2-pill-strip></section>
    <label><input type="checkbox" name="targetFlanked" /> Flanking</label>
  </div></form></dialog>`);
  await page.evaluate(async url => {
    const { enhanceAttackDialog } = await import(url);
    enhanceAttackDialog(null, { element: document.querySelector("dialog") });
  }, uiModuleUrl("module/apps/attack-dialog-ux.mjs"));
  // 4 primary controls visible in quick area; fireCount hidden until Autofire/Strafe is chosen.
  await expect(page.locator(".sc2-attack-quick select:visible, .sc2-attack-quick input:visible")).toHaveCount(4);
  await expect(page.locator('[name="fireCount"]')).toBeHidden();
  // Target + Range sit side-by-side on the same row.
  const targetBox = await page.locator(".sc2-attack-target-field").boundingBox();
  const rangeBox = await page.locator(".sc2-attack-range-field").boundingBox();
  expect(Math.abs(targetBox.y - rangeBox.y)).toBeLessThan(6);
  expect(targetBox.x).toBeLessThan(rangeBox.x);
  // Unified Action select drives backing attackAction/fireAction fields in FormData.
  await page.locator("[data-sc2-unified-action]").selectOption("fire:autofire");
  await expect(page.locator('[name="fireCount"]')).toBeVisible();
  expect(await page.locator("form").evaluate(f => new FormData(f).get("fireAction"))).toBe("autofire");
  expect(await page.locator("form").evaluate(f => new FormData(f).has("attackAction"))).toBe(false);
  await page.locator("[data-sc2-unified-action]").selectOption("attack:standard");
  await expect(page.locator('[name="fireCount"]')).toBeHidden();
  expect(await page.locator("form").evaluate(f => new FormData(f).get("attackAction"))).toBe("standard");
  // Special circumstances starts collapsed and updates its (N set) summary when toggled.
  const details = page.locator("details.sc2-attack-circumstances");
  await expect(details).toHaveJSProperty("open", false);
  await expect(details.locator(":scope > summary")).toHaveText("Special circumstances");
  await details.locator(":scope > summary").click();
  await details.getByText("Position and target", { exact: true }).click();
  await page.locator('[name="targetFlanked"]').check();
  await expect(details.locator(":scope > summary")).toHaveText("Special circumstances (1 set)");
});
