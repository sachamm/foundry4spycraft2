/**
 * Post-startup idle prewarmer for first-open UI widget responsiveness.
 *
 * Runs strictly AFTER `spycraft2.ready` settles, yielded across small `requestIdleCallback` slices so it never
 * delays initial world load-in and never blocks interactive frames:
 *   1. Loads the lazy player-UI/sheets/browser chunk (`lazy-ui.mjs`) so sheet classes, Compendium Browser,
 *      actor roll mixins, and chat controls are already warm before the first click.
 *   2. Warms Blink DOM font-shaping, glyph rasterization atlas, and `.spycraft2.sheet` CSS rules offscreen.
 *   3. Pre-fetches Foundry's `templates/generic/frame-buttons.hbs` and registers precompiled agent/browser/UI
 *      (and GM console) Handlebars templates so first widget open has zero Socket.IO template roundtrips.
 *   4. Pre-builds the pure-JS derived-data tooltip cache and compiles Play templates for the primary agent.
 *   5. Pre-warms Compendium Browser metadata indexes one pack per idle slice so first Browser open is instant.
 */
import { ensureTemplates } from "../templates/registry.mjs";
import { loadGM, loadLazyUI } from "./gc/gm-loader.mjs";

const MONOSPACE_STACK = "ui-monospace, 'SF Mono', 'Cascadia Mono', Menlo, Consolas, monospace";

function scheduleIdle(fn, { timeout = 1500, fallbackMs = 32 } = {}) {
  if (typeof globalThis.requestIdleCallback === "function") {
    globalThis.requestIdleCallback(fn, { timeout });
  } else {
    setTimeout(() => fn({ timeRemaining: () => 10, didTimeout: false }), fallbackMs);
  }
}

function prewarmDomFontsAndStyles() {
  return new Promise(resolve => {
    try {
      const doc = globalThis.document;
      if (!doc?.body) return resolve();
      const sample =
        "0123456789+-−±·•…—–’‘“”▾▸✕✓×/()★☆◆◇●○■□▲▼←→↔⚠ℹ§†‡ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
      const probe = doc.createElement("div");
      probe.className = "application spycraft2 sheet agent themed theme-dark play-mode";
      probe.setAttribute("aria-hidden", "true");
      probe.style.cssText =
        "position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0.001;pointer-events:none;contain:layout style;";
      // Cover the exact computed font/weight/style/size/tabular-nums combinations used across Agent, NPC, Item,
      // Browser, and GC Console sheets so Blink + DirectWrite populate FontCache and HarfBuzz shaping off-path.
      const monoSpecs = [
        [400, 13],
        [600, 13],
        [700, 13],
        [700, 14],
        [700, 16],
        [700, 21],
        [700, 22],
        [900, 14]
      ];
      const primarySpecs = [
        [400, "normal", 11.6667],
        [400, "normal", 13],
        [400, "normal", 14],
        [400, "italic", 13],
        [400, "italic", 14],
        [600, "normal", 13],
        [600, "normal", 14],
        [700, "normal", 13],
        [700, "normal", 14]
      ];
      const makeSpan = (cssText, text = sample) => {
        const el = doc.createElement("span");
        el.style.cssText = cssText;
        el.textContent = text;
        return el;
      };
      const header = doc.createElement("header");
      header.className = "window-header";
      const h1 = doc.createElement("h1");
      h1.className = "window-title";
      h1.style.cssText = "font-family:var(--sc2-bar-font,'Bruno Ace',sans-serif)";
      h1.textContent = sample;
      header.append(h1);

      const content = doc.createElement("section");
      content.className = "window-content";
      const rail = doc.createElement("div");
      rail.className = "sheet-rail";
      const val = doc.createElement("span");
      val.className = "sc2-value";
      val.textContent = "+10";
      const cap = doc.createElement("span");
      cap.className = "sc2-caption";
      cap.textContent = "DEF";
      rail.append(val, cap);

      const tab = doc.createElement("section");
      tab.className = "tab play active";
      for (const [w, s] of monoSpecs) {
        tab.append(
          makeSpan(`font-family:var(--sc2-num,${MONOSPACE_STACK});font-weight:${w};font-size:${s}px`),
          makeSpan(
            `font-family:var(--sc2-num,${MONOSPACE_STACK});font-weight:${w};font-size:${s}px;font-variant-numeric:tabular-nums`
          )
        );
      }
      for (const [w, st, s] of primarySpecs) {
        tab.append(
          makeSpan(
            `font-family:var(--font-primary,Signika,ui-sans-serif,sans-serif);font-weight:${w};font-style:${st};font-size:${s}px`
          )
        );
      }
      tab.append(
        makeSpan("font-family:sans-serif;font-weight:600;font-size:13px"),
        makeSpan("font-family:sans-serif;font-weight:600;font-size:14px"),
        makeSpan("font-family:sans-serif;font-weight:700;font-size:17px"),
        makeSpan("font-family:Amiri,serif;font-weight:700;font-size:32px")
      );
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "sc2-primary-action";
      btn.textContent = "Attack +12";
      const icon13 = doc.createElement("i");
      icon13.className = "fa-solid fa-dice-d20";
      icon13.style.fontSize = "13px";
      const icon14 = doc.createElement("i");
      icon14.className = "fa-solid fa-dice-d20";
      icon14.style.fontSize = "14px";
      const iconReg = doc.createElement("i");
      iconReg.className = "fa-regular fa-circle";
      iconReg.style.fontSize = "13px";
      tab.append(btn, icon13, icon14, iconReg);
      content.append(rail, tab);
      probe.append(header, content);
      doc.body.appendChild(probe);
      for (const el of probe.querySelectorAll("h1, span, button, i")) void el.getBoundingClientRect().width;
      const done = () => {
        probe.remove();
        resolve();
      };
      if (typeof globalThis.requestAnimationFrame === "function") {
        globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(done));
      } else {
        done();
      }
    } catch {
      resolve();
    }
  });
}

async function prewarmPrimaryAgentCache(lazyMod) {
  const prewarmAgent = lazyMod?.actorSheet?.prewarmAgentSheet;
  if (typeof prewarmAgent !== "function") return;
  try {
    const user = globalThis.game?.user;
    const actors = globalThis.game?.actors;
    if (!user || !actors) return;
    const primary =
      (user.character?.type === "agent" ? user.character : null) ??
      [...actors].find(actor => actor?.type === "agent" && actor.isOwner);
    if (primary) await prewarmAgent(primary);
  } catch {
    // Ignore partial/stubbed actors in test environments.
  }
}

async function prewarmFrameButtonsTemplate() {
  const getTpl = globalThis.foundry?.applications?.handlebars?.getTemplate;
  if (typeof getTpl === "function") {
    await Promise.resolve(getTpl("templates/generic/frame-buttons.hbs")).catch(() => null);
  }
}

/**
 * Schedule post-ready idle prewarming once. Safe to call in Node tests (exits quietly when no browser/Foundry
 * client runtime is present).
 */
export function installIdlePrewarm() {
  if (typeof globalThis.Hooks?.once !== "function") return;
  Hooks.once("spycraft2.ready", () => {
    if (typeof globalThis.document === "undefined" || !globalThis.game?.user) return;
    const isGM = globalThis.game.user.isGM === true;
    let lazyMod = null;
    // Phase 1: strictly local (zero Socket.IO traffic) — JS chunks, Blink font atlas, precompiled templates,
    // primary agent cache, and GM console class upgrade.
    const steps = [
      async () => {
        lazyMod = await loadLazyUI().catch(() => null);
      },
      () => prewarmDomFontsAndStyles(),
      () => ensureTemplates(["systems/spycraft2/templates/actor/agent-main.hbs"]),
      () => prewarmPrimaryAgentCache(lazyMod),
      () =>
        ensureTemplates([
          "systems/spycraft2/templates/actor/npc-sheet.hbs",
          "systems/spycraft2/templates/item/item-sheet.hbs"
        ]),
      () => ensureTemplates(["systems/spycraft2/templates/actor/parts/gear-heading.hbs"]),
      ...(isGM
        ? [
            () =>
              ensureTemplates([
                "systems/spycraft2/templates/apps/gc-console.hbs",
                "systems/spycraft2/templates/apps/gc-console-combat.hbs",
                "systems/spycraft2/templates/apps/gc/missions/value-button.hbs"
              ]),
            () =>
              typeof globalThis.game?.spycraft2ReadyUpgradeGC === "function"
                ? globalThis.game.spycraft2ReadyUpgradeGC().catch(() => null)
                : loadGM().catch(() => null)
          ]
        : []),
      // Phase 2: lightweight Socket.IO prewarm (core frame buttons + compendium browser indexes, one pack per slice).
      () => prewarmFrameButtonsTemplate(),
      () => {
        if (lazyMod?.browser?.BROWSER_PREWARM_STEPS) {
          for (const [packId, fields] of lazyMod.browser.BROWSER_PREWARM_STEPS) {
            steps.push(() => lazyMod.browser.prewarmBrowserPack(packId, fields));
          }
        }
      }
    ];
    let index = 0;
    const runNext = () => {
      if (index >= steps.length) return;
      const step = steps[index++];
      Promise.resolve()
        .then(step)
        .catch(() => null)
        .finally(() => {
          if (index < steps.length) scheduleIdle(runNext);
        });
    };
    // Wait until initial world-load quiet settle has elapsed (including on high-latency or throttled clients)
    // before starting background idle slices.
    setTimeout(() => scheduleIdle(runNext), 850);
  });
}
