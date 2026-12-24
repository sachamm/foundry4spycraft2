/**
 * Mode B1 (Offline UI-Lab) Benchmark Suite — 8 Chromium scenarios with zero Foundry server.
 * Exercises real Blink Style Recalc, Layout, Paint, Event Timing, LoAF, and Chrome Trace FSLs
 * against real repository ESM modules served over 127.0.0.1 HTTP.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { buildFixtureBundle } from "../../bench/fixtures.mjs";
import { summarizeSamples } from "../../bench/lib/stats.mjs";
import { installSheetShim } from "../../bench/sheet-shim.mjs";
import { AGENT_PART_TEMPLATES, TAB_NAV_FALLBACK } from "../../bench/suites/sheets.mjs";
import { buildPacks } from "../../lib/pack-docs.mjs";
import {
  afterPaintInPage,
  diffCdpMetrics,
  parseTraceResults,
  resolveBoxCenter,
  runWithTrace,
  TRACE_CATEGORIES_B1,
  trustedClick,
  trustedType
} from "../metrics.mjs";

const hashText = text => createHash("sha256").update(String(text)).digest("hex").slice(0, 24);

/**
 * A case's checksum names what its scenario must reach on every run: the tab shown, the fixture's rows, a dialog
 * that clears the notices. The keys named here count things that follow the UI's markup (a sheet's controls, its
 * tooltips, a dialog's fields), which change whenever a surface gains or loses one. They enter the checksum only as
 * present or absent, so the CI gate judges such growth by its DOM-node and forced-layout budgets alone, while a
 * surface that renders none of them still fails it.
 */
export const checksumOf =
  (...markupCounts) =>
  res => {
    // A count renamed in its scenario would otherwise be hashed exactly again, without a word.
    for (const key of markupCounts)
      if (!Object.hasOwn(res, key)) throw new Error(`Checksum count '${key}' is missing.`);
    const fingerprint = Object.entries(res).map(([key, value]) => [
      key,
      markupCounts.includes(key) ? value > 0 : value
    ]);
    return hashText(JSON.stringify(Object.fromEntries(fingerprint)));
  };
const medianOf = values => (values.length ? summarizeSamples(values).median : 0);

/** Prepare deterministic pre-rendered HTML and pack fixtures once in Node for B1 scenarios. */
export async function prepareB1Fixtures(repoRoot) {
  const bundle = buildFixtureBundle();
  const built = buildPacks();
  const shim = await installSheetShim({ targetRoot: repoRoot, foundryAppPath: null });
  const load = p => import(pathToFileURL(join(repoRoot, ...p)).href);

  try {
    await load(["module", "apps", "actor-prompts", "index.mjs"]);
    await load(["module", "apps", "actor-workflows.mjs"]);
    await load(["module", "apps", "roll-contributors.mjs"]);
    const models = await load(["module", "data", "_module.mjs"]);
    const { SpycraftActor } = await load(["module", "documents", "actor.mjs"]);
    const { SpycraftAgentSheet, SpycraftNpcSheet } = await load(["module", "sheets", "actor-sheet.mjs"]);
    const { consoleContext } = await load(["module", "apps", "gc", "console.mjs"]);
    const { rollPipeline } = await load(["module", "rules", "roll-pipeline.mjs"]);
    await load(["tools", "lib", "setup-roll-dialogs.mjs"]);
    const { createEnvironment } = await load(["tools", "lib", "hbs-harness.mjs"]);

    const { actors } = shim.seedCombatWorld(bundle, {
      ActorCtor: SpycraftActor,
      models,
      CollectionCtor: shim.FoundryCollection
    });
    const l20 = actors.get(bundle["agent-l20-stress"].id);
    const npcSpecial = actors.get(bundle["npc-special-stress"].id);
    const npcStdRaw = bundle["combat-actors"].find(a => a.type === "npc" && a.system?.npcType === "standard");
    const npcStd = npcStdRaw ? actors.get(npcStdRaw.id) : npcSpecial;

    const env = createEnvironment({ sources: { "templates/generic/tab-navigation.hbs": TAB_NAV_FALLBACK } });

    const agentSheet = new SpycraftAgentSheet(l20);
    const agentCtx = await agentSheet._prepareContext({});
    const agentParts = Object.fromEntries(
      AGENT_PART_TEMPLATES.map(([partId, tplPath]) => [partId, env.render(tplPath, agentCtx, { root: agentCtx })])
    );

    const npcSpecialSheet = Object.assign(new SpycraftNpcSheet(npcSpecial), { _editMode: false });
    const npcSpecialCtx = await npcSpecialSheet._prepareContext({});
    const npcSpecialHtml = env.render("systems/spycraft2/templates/actor/npc-sheet.hbs", npcSpecialCtx, {
      root: npcSpecialCtx
    });
    const npcStdSheet = Object.assign(new SpycraftNpcSheet(npcStd), { _editMode: false });
    const npcStdCtx = await npcStdSheet._prepareContext({});
    const npcStdHtml = env.render("systems/spycraft2/templates/actor/npc-sheet.hbs", npcStdCtx, { root: npcStdCtx });

    const gcCtx = consoleContext();
    const gcHtml = env.render("systems/spycraft2/templates/apps/gc-console-combat.hbs", gcCtx, { root: gcCtx });

    const featsSet = new Set(l20.system.activeFeatNames ?? []);
    const weapon = l20.items.find(i => i.type === "weapon");
    const skillCheck = globalThis.CONFIG.SPYCRAFT.skills.sneak?.checks?.[0] ?? {
      id: "hide",
      name: "Hide",
      attributes: ["dex"],
      error: 1
    };
    const baseDlgCtx = {
      actor: l20,
      system: l20.system,
      feats: featsSet,
      esc: globalThis.foundry.utils.escapeHTML,
      options: {},
      choices: '<option value="hide" selected>Hide</option>',
      abilities: '<option value="dex" selected>Dexterity (+2)</option>',
      skills: Object.entries(globalThis.CONFIG.SPYCRAFT.skills).map(([key, s]) => ({ key, name: s.name })),
      weapons: l20.items.filter(i => i.type === "weapon").map(w => ({ id: w.id, name: w.name })),
      gear: l20.items.filter(i => i.type === "gear").map(g => ({ id: g.id, name: g.name })),
      proficiencies: Object.entries(globalThis.CONFIG.SPYCRAFT.proficiencies).map(([key, p]) => ({
        key,
        label: p.label ?? key
      })),
      ranged: true,
      distanceFeet: 30,
      situationalModifier: 0
    };
    const skillDialogHtml = rollPipeline.dialog({
      ...baseDlgCtx,
      dialog: "skill",
      skillKey: "sneak",
      check: skillCheck
    });
    const attackDialogHtml = rollPipeline.dialog({ ...baseDlgCtx, dialog: "attack", item: weapon, weapon });

    const browserPacks = {
      "spycraft2.feats": built.packs.feats.docs.map(d => ({
        _id: d._id,
        id: d._id,
        name: d.name,
        type: d.type,
        img: d.img ?? "icons/svg/book.svg",
        pack: "spycraft2.feats",
        uuid: `Compendium.spycraft2.feats.Item.${d._id}`,
        system: d.system,
        flags: d.flags ?? {}
      })),
      "spycraft2.gear": [
        ...built.packs.gear.docs.slice(0, 260).map(d => ({ ...d, pack: "spycraft2.gear" })),
        ...built.packs.kits.docs.map(d => ({ ...d, pack: "spycraft2.gear" }))
      ].map(d => ({
        _id: d._id,
        id: d._id,
        name: d.name,
        type: d.type,
        img: d.img ?? "icons/svg/item-bag.svg",
        pack: "spycraft2.gear",
        uuid: `Compendium.spycraft2.gear.Item.${d._id}`,
        system: d.system,
        flags: d.flags ?? {}
      }))
    };

    const gcCombatSeed = globalThis.game.combat
      ? {
          id: globalThis.game.combat.id,
          round: globalThis.game.combat.round,
          turn: globalThis.game.combat.turn,
          started: Boolean(globalThis.game.combat.started),
          combatants: [...(globalThis.game.combat.turns ?? [])].map(c => ({
            id: c.id,
            name: c.name,
            initiative: c.initiative,
            defeated: Boolean(c.defeated),
            isDefeated: Boolean(c.isDefeated),
            actorId: c.actor?.id ?? c.actorId ?? null,
            hasPlayerOwner: Boolean(c.actor?.hasPlayerOwner),
            flags: structuredClone(c.flags ?? {})
          }))
        }
      : null;

    return {
      agentParts,
      agentMeta: {
        actionCosts: agentCtx.actionCosts ?? {},
        pinnedTools: agentCtx.pinnedTools ?? [],
        editMode: false,
        pinMode: false
      },
      npcSpecialHtml,
      npcStdHtml,
      gcHtml,
      gcCombatSeed,
      skillDialogHtml,
      attackDialogHtml,
      actorL20Raw: bundle["agent-l20-stress"],
      actorL20PreparedSystem: {
        level: l20.system.level,
        attributes: structuredClone(l20.system.attributes ?? {}),
        base: structuredClone(l20.system.base ?? {}),
        abilities: structuredClone(l20.system.abilities ?? {}),
        skillTotals: structuredClone(l20.system.skillTotals ?? {}),
        proficiencyTotals: structuredClone(l20.system.proficiencyTotals ?? {}),
        focusTotals: structuredClone(l20.system.focusTotals ?? {}),
        activeFeatSelections: (l20.system.activeFeatSelections ?? []).map(f => ({
          name: f.name,
          choice: f.choice ?? f.system?.choice,
          system: { choice: f.system?.choice ?? f.choice }
        })),
        wealth: structuredClone(l20.system.wealth ?? {})
      },
      combatActorsRaw: bundle["combat-actors"],
      chatLog200: bundle["chat-log-200"],
      browserPacks
    };
  } finally {
    shim.world.restore();
  }
}

export const B1_SCENARIOS = [
  {
    id: "b1/agent-sheet-l20",
    description: "Heavy Agent sheet (8 PARTS + enhanceAgentSheet + keep-place + 5-tab switch)",
    async setup(page) {
      await page.evaluate(async () => {
        const { installBrowserShim } = await import("/tools/bench-browser/b1-shim.mjs");
        const { enhanceAgentSheet } = await import("/module/sheets/agent-ux.mjs");
        const { capturePlace, restorePlace } = await import("/module/sheets/keep-place.mjs");
        const { enhanceTooltips } = await import("/module/apps/ui-tooltips.mjs");
        await installBrowserShim();
        const fx = await (await fetch("/lab/fixtures.json")).json();
        globalThis.__b1Data = fx;
        globalThis.__b1Mods = { enhanceAgentSheet, capturePlace, restorePlace, enhanceTooltips };
      });
    },
    async prepareIteration(page) {
      const coords = await page.evaluate(async () => {
        const stage = document.getElementById("sc2-b1-stage");
        stage.replaceChildren();
        const fx = globalThis.__b1Data;
        const form = document.createElement("form");
        form.className = "application sheet actor spycraft2 agent themed theme-dark play-mode";
        form.style.width = "880px";
        form.style.height = "720px";
        form.innerHTML = `<header class="window-header"><h4 class="window-title">Agent Sheet</h4></header>
          <section class="window-content">
            <aside class="sheet-rail" data-application-part="rail">${fx.agentParts.rail}</aside>
            <div class="creation-track" data-application-part="track">${fx.agentParts.track}</div>
            <nav class="sheet-tabs tabs" data-application-part="tabs">
              <a class="active" data-action="tab" data-group="primary" data-tab="play">Play</a>
              <a data-action="tab" data-group="primary" data-tab="skills">Skills</a>
              <a data-action="tab" data-group="primary" data-tab="gear">Gear</a>
              <a data-action="tab" data-group="primary" data-tab="abilities">Abilities</a>
              <a data-action="tab" data-group="primary" data-tab="dossier">Dossier</a>
            </nav>
          </section>`;
        const winContent = form.querySelector(".window-content");
        for (const [partId, key] of [
          ["play", "play"],
          ["skills", "skills"],
          ["gear", "gear"],
          ["abilities", "abilities"],
          ["dossier", "dossier"]
        ]) {
          const tpl = document.createElement("template");
          tpl.innerHTML = fx.agentParts[key].trim();
          const sec = tpl.content.firstElementChild;
          if (!sec) continue;
          sec.dataset.applicationPart = partId;
          sec.classList.toggle("active", partId === "play");
          winContent.append(sec);
        }
        stage.append(form);
        form.addEventListener("click", ev => {
          const tab = ev.target?.closest?.("[data-tab]");
          if (!tab) return;
          const id = tab.dataset.tab;
          for (const a of form.querySelectorAll(".sheet-tabs [data-tab]")) a.classList.toggle("active", a === tab);
          for (const sec of form.querySelectorAll("section.tab[data-tab]")) {
            sec.classList.toggle("active", sec.dataset.tab === id);
          }
        });
        await globalThis.__sc2Bench.afterPaint();
        const tabs = [...form.querySelectorAll(".sheet-tabs [data-tab]")].map(el => {
          const r = el.getBoundingClientRect();
          return { tab: el.dataset.tab, x: r.left + r.width / 2, y: r.top + r.height / 2 };
        });
        return { tabs };
      });
      return coords;
    },
    async runIteration(page, prep) {
      await page.evaluate(() => {
        const form = document.querySelector("#sc2-b1-stage form");
        const { enhanceAgentSheet, capturePlace, restorePlace, enhanceTooltips } = globalThis.__b1Mods;
        const fx = globalThis.__b1Data;
        const state = { _open: {}, _forced: {}, _skillSearch: "", _trainedOnly: false, _toolSearch: "" };
        enhanceAgentSheet(form, fx.agentMeta, state);
        enhanceTooltips(form);
        const play = form.querySelector('[data-application-part="play"]');
        const place = capturePlace(play, null);
        restorePlace(play, place);
      });
      for (const t of prep.tabs.slice(1)) {
        await trustedClick(page, t);
        await afterPaintInPage(page);
      }
      await trustedClick(page, prep.tabs[0]);
      await afterPaintInPage(page);
      return page.evaluate(() => {
        const form = document.querySelector("#sc2-b1-stage form");
        const parts = [...form.querySelectorAll("[data-application-part]")].map(p => p.dataset.applicationPart);
        const activeTab = form.querySelector("section.tab.active")?.dataset.tab ?? "";
        const visibleTabs = [...form.querySelectorAll("section.tab[data-tab]")]
          .filter(sec => getComputedStyle(sec).display !== "none")
          .map(sec => sec.dataset.tab);
        if (visibleTabs.length !== 1 || visibleTabs[0] !== activeTab) {
          throw new Error(`Expected only tab '${activeTab}' visible, got ${JSON.stringify(visibleTabs)}`);
        }
        return { parts, activeTab, visibleTabs, controls: form.querySelectorAll("button, input, select").length };
      });
    },
    checksum: checksumOf("controls")
  },

  {
    id: "b1/npc-and-gc-console",
    description: "NPC sheets (480px) & the GC Console's Combat section (300px sidebar + 720px window, combat-12)",
    async setup(page) {
      await page.evaluate(async () => {
        const { BrowserCollection, installBrowserShim } = await import("/tools/bench-browser/b1-shim.mjs");
        const shim = await installBrowserShim();
        const { enhanceTooltips } = await import("/module/apps/ui-tooltips.mjs");
        const fx = await (await fetch("/lab/fixtures.json")).json();

        globalThis.game.actors.clear();
        for (const rawActor of fx.combatActorsRaw ?? []) {
          const actor = {
            ...structuredClone(rawActor),
            uuid: `Actor.${rawActor.id}`,
            items: new BrowserCollection((rawActor.items ?? []).map(i => [i.id, structuredClone(i)])),
            statuses: new Set(rawActor.statuses ?? []),
            effects: new BrowserCollection(),
            flags: structuredClone(rawActor.flags ?? {})
          };
          globalThis.game.actors.set(actor.id, actor);
          shim.registerUuid(actor);
        }
        if (fx.gcCombatSeed) {
          const combatants = new BrowserCollection();
          const turns = fx.gcCombatSeed.combatants.map(c => {
            const actor = c.actorId ? (globalThis.game.actors.get(c.actorId) ?? null) : null;
            const entry = {
              ...structuredClone(c),
              actor,
              hasPlayerOwner: Boolean(c.hasPlayerOwner || actor?.hasPlayerOwner)
            };
            combatants.set(entry.id, entry);
            return entry;
          });
          const combatObj = {
            id: fx.gcCombatSeed.id,
            round: fx.gcCombatSeed.round,
            turn: fx.gcCombatSeed.turn,
            started: fx.gcCombatSeed.started,
            combatants,
            turns,
            combatant: turns[fx.gcCombatSeed.turn ?? 0] ?? null
          };
          globalThis.game.combats.set(combatObj.id, combatObj);
          globalThis.game.combat = combatObj;
        }

        globalThis.__b1Data = fx;
        globalThis.__b1Mods = { enhanceTooltips };
      });
    },
    async prepareIteration(page) {
      await page.evaluate(async () => {
        for (const key of ["__b1GcSidebar", "__b1GcPopout"]) {
          if (globalThis[key]?.rendered) await globalThis[key].close();
          globalThis[key] = null;
        }
        await globalThis.game.settings.set("spycraft2", "gcConsoleView", {});
        const stage = document.getElementById("sc2-b1-stage");
        stage.replaceChildren();
        stage.style.display = "flex";
        stage.style.gap = "12px";
        stage.style.alignItems = "flex-start";
        await globalThis.__sc2Bench.afterPaint();
      });
      return {};
    },
    async runIteration(page) {
      await page.evaluate(async () => {
        const stage = document.getElementById("sc2-b1-stage");
        const fx = globalThis.__b1Data;
        const { enhanceTooltips } = globalThis.__b1Mods;

        const npcSpec = document.createElement("form");
        npcSpec.className = "application spycraft2 sheet actor npc themed theme-dark play-mode";
        npcSpec.style.width = "480px";
        npcSpec.innerHTML = `<section class="window-content">${fx.npcSpecialHtml}</section>`;
        stage.replaceChildren(npcSpec);
        enhanceTooltips(npcSpec);

        // The Combat section Play draws (the console's frame is the new console's; the fight block is this one).
        for (const [id, width] of [
          ["b1-gc-sidebar", 300],
          ["b1-gc-popout", 720]
        ]) {
          const gc = document.createElement("section");
          gc.id = id;
          gc.className = "application spycraft2 gc-console gc-missions themed theme-dark";
          gc.style.width = `${width}px`;
          gc.innerHTML = `<section class="window-content"><section class="gc-console-body">${fx.gcHtml}</section></section>`;
          stage.append(gc);
          enhanceTooltips(gc);
        }
      });
      await afterPaintInPage(page);
      const switchedViews = [];

      return page.evaluate(
        switched => ({
          panels: document.querySelectorAll("#sc2-b1-stage .application").length,
          combatants: document.querySelectorAll("#sc2-b1-stage .gc-console .gc-combat-rows li").length,
          activeView: "play",
          switchedViews: switched
        }),
        switchedViews
      );
    },
    checksum: checksumOf()
  },

  {
    id: "b1/roll-dialogs-space",
    description: "Skill and Attack roll dialogs + dialog-space.mjs FSL check",
    async setup(page) {
      await page.evaluate(async () => {
        const { installBrowserShim } = await import("/tools/bench-browser/b1-shim.mjs");
        const { watchDialogSpace, keepOnScreen } = await import("/module/apps/dialog-space.mjs");
        const { enhanceTooltips } = await import("/module/apps/ui-tooltips.mjs");
        await installBrowserShim();
        globalThis.__b1Data = await (await fetch("/lab/fixtures.json")).json();
        globalThis.__b1Mods = { watchDialogSpace, keepOnScreen, enhanceTooltips };
      });
    },
    async prepareIteration(page) {
      await page.evaluate(async () => {
        document.getElementById("sc2-b1-stage").replaceChildren();
        document.getElementById("notifications").replaceChildren();
        await globalThis.__sc2Bench.afterPaint();
      });
      return {};
    },
    async runIteration(page) {
      await page.evaluate(() => {
        const stage = document.getElementById("sc2-b1-stage");
        const fx = globalThis.__b1Data;
        const { watchDialogSpace, keepOnScreen, enhanceTooltips } = globalThis.__b1Mods;
        const wrap = (title, html, top) => {
          const dlg = document.createElement("div");
          dlg.className = "application dialog spycraft2 sc2-dialog themed theme-dark";
          dlg.style.cssText = `position:fixed;top:${top}px;left:calc(50% - 280px);width:560px;max-height:calc(100vh - 16px);display:flex;flex-direction:column;`;
          dlg.innerHTML = `<header class="window-header"><h4 class="window-title">${title}</h4></header>
            <form style="display:flex;flex-direction:column;min-height:0;">
              <div class="dialog-content" style="overflow:auto;min-height:0;">${html}</div>
              <footer class="form-footer"><button type="button" class="sc2-primary-action">Roll</button><button type="button" data-action="cancel">Cancel</button></footer>
            </form>`;
          return dlg;
        };
        const skillDlg = wrap("Skill Check", fx.skillDialogHtml, 340);
        const attackDlg = wrap("Attack Roll", fx.attackDialogHtml, 40);
        stage.replaceChildren(attackDlg, skillDlg);
        enhanceTooltips(attackDlg);
        enhanceTooltips(skillDlg);
        watchDialogSpace(skillDlg);
        document.getElementById("notifications").innerHTML =
          '<div class="notification">Notice 1</div><div class="notification">Notice 2</div>';
        keepOnScreen(skillDlg.querySelector("form"));
      });
      await afterPaintInPage(page);
      return page.evaluate(() => {
        const footer = document.querySelector("#sc2-b1-stage .sc2-dialog:last-child footer")?.getBoundingClientRect();
        const notice = document.querySelector("#notifications .notification")?.getBoundingClientRect();
        return {
          dialogs: document.querySelectorAll("#sc2-b1-stage .sc2-dialog").length,
          fields: document.querySelectorAll("#sc2-b1-stage .sc2-dialog input, #sc2-b1-stage .sc2-dialog select").length,
          cleared: Boolean(footer && notice && footer.bottom <= notice.top + 1)
        };
      });
    },
    checksum: checksumOf("fields")
  },

  {
    id: "b1/chat-log-200",
    description: "200-card chat log: renderCheckControls + compactChatCard + renderCheckBreakdown + pending-card-cue",
    async setup(page) {
      await page.evaluate(async () => {
        const { installBrowserShim, BrowserCollection } = await import("/tools/bench-browser/b1-shim.mjs");
        const { renderCheckControls } = await import("/module/apps/chat-controls.mjs");
        const { compactChatCard } = await import("/module/rolls/chat-compact.mjs");
        const { renderCheckBreakdown } = await import("/module/rolls/chat-breakdown.mjs");
        const { pendingCardNotice, chatLogShown } = await import("/module/apps/pending-card-cue.mjs");
        const shim = await installBrowserShim();
        const fx = await (await fetch("/lab/fixtures.json")).json();
        globalThis.__b1Data = fx;
        globalThis.__b1Mods = {
          renderCheckControls,
          compactChatCard,
          renderCheckBreakdown,
          pendingCardNotice,
          chatLogShown
        };

        globalThis.game.actors.clear();
        for (const raw of fx.combatActorsRaw) {
          const actor = {
            ...structuredClone(raw),
            isOwner: true,
            testUserPermission: () => true,
            getFlag: (s, k) => raw.flags?.[s]?.[k],
            statuses: new Set(Array.isArray(raw.statuses) ? raw.statuses : []),
            effects: new BrowserCollection(
              (Array.isArray(raw.effects) ? raw.effects : []).map((e, idx) => [e.id ?? e._id ?? `ef-${idx}`, e])
            ),
            items: new BrowserCollection(raw.items.map(i => [i.id, structuredClone(i)]))
          };
          globalThis.game.actors.set(actor.id, actor);
          shim.registerUuid(actor);
        }
        globalThis.game.messages.clear();
        for (const msg of fx.chatLog200) {
          const m = { ...structuredClone(msg), isOwner: true };
          globalThis.game.messages.set(m.id, m);
          shim.registerUuid(m);
        }
      });
    },
    async prepareIteration(page) {
      await page.evaluate(async () => {
        const stage = document.getElementById("sc2-b1-stage");
        stage.innerHTML =
          '<section id="chat" style="width:300px;height:680px;overflow:auto;"><ol id="chat-log" class="chat-log"></ol></section>';
        await globalThis.__sc2Bench.afterPaint();
      });
      return {};
    },
    async runIteration(page) {
      await page.evaluate(() => {
        const log = document.getElementById("chat-log");
        const { renderCheckControls, compactChatCard, renderCheckBreakdown, pendingCardNotice, chatLogShown } =
          globalThis.__b1Mods;
        const esc = globalThis.foundry.utils.escapeHTML;
        const shown = chatLogShown(document);
        const frag = document.createDocumentFragment();
        for (const msg of globalThis.game.messages) {
          const li = document.createElement("li");
          li.className = "chat-message message sc2-card";
          li.dataset.messageId = msg.id;
          li.innerHTML = `<header class="message-header"><h4 class="message-sender">${esc(msg.speaker.alias)}</h4><span class="flavor-text">${esc(msg.flavor)}</span></header>
            <div class="message-content"><div class="dice-roll"><div class="dice-result"><div class="dice-formula">${esc(msg.rolls?.[0]?.formula ?? "")}</div><h4 class="dice-total">${msg.rolls?.[0]?.total ?? ""}</h4></div></div></div>`;
          renderCheckControls(msg, li);
          compactChatCard(msg, li);
          renderCheckBreakdown(msg, li);
          pendingCardNotice(msg, li, { user: { id: "player-1", isGM: false }, shown, isFresh: true });
          frag.append(li);
        }
        log.replaceChildren(frag);
      });
      await afterPaintInPage(page);
      return page.evaluate(() => ({
        cards: document.querySelectorAll("#chat-log li.chat-message").length,
        controls: document.querySelectorAll("#chat-log .roll-controls button").length,
        breakdowns: document.querySelectorAll('#chat-log [data-sc2-breakdown="true"]').length
      }));
    },
    checksum: checksumOf("controls", "breakdowns")
  },

  {
    id: "b1/chat-search",
    description: "chat-search.mjs: refreshChatSearch() DOMParser storm over 200 cards + search query",
    async setup(page) {
      await page.evaluate(async () => {
        const { installBrowserShim } = await import("/tools/bench-browser/b1-shim.mjs");
        const { installChatSearchHooks } = await import("/module/apps/chat-search.mjs");
        await installBrowserShim();
        const fx = await (await fetch("/lab/fixtures.json")).json();
        globalThis.__b1Data = fx;
        globalThis.game.messages.clear();
        for (const msg of fx.chatLog200) globalThis.game.messages.set(msg.id, structuredClone(msg));
        installChatSearchHooks();
      });
    },
    async prepareIteration(page) {
      await page.evaluate(async () => {
        const stage = document.getElementById("sc2-b1-stage");
        stage.innerHTML = `<section id="chat" style="width:300px;height:680px;display:flex;flex-direction:column;">
          <div class="chat-scroll"><ol class="chat-log"></ol></div>
        </section>`;
        const chatEl = document.getElementById("chat");
        globalThis.Hooks.callAll("renderChatLog", {}, chatEl);
        await globalThis.__sc2Bench.afterPaint();
      });
      return resolveBoxCenter(
        page.locator("#chat .sc2-chat-search input[type='search'], #chat .sc2-chat-search input").first()
      );
    },
    async runIteration(page, searchCoords) {
      await page.evaluate(() => {
        globalThis.Hooks.callAll("updateActor", { id: "agent-l20-0001" }, { system: {} });
      });
      await trustedClick(page, searchCoords);
      await trustedType(page, "notice");
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        () => {
          const input = document.querySelector(
            "#chat .sc2-chat-search input[type='search'], #chat .sc2-chat-search input"
          );
          const status = document.querySelector("#chat .sc2-chat-search-status");
          return Boolean(
            input?.value === "notice" && status && !status.hidden && /\bmatch(?:es)?\b/.test(status.textContent ?? "")
          );
        },
        null,
        { timeout: 5000 }
      );
      await afterPaintInPage(page);
      return page.evaluate(() => ({
        matches: document.querySelectorAll("#chat .sc2-chat-search-result").length,
        status: document.querySelector("#chat .sc2-chat-search-status")?.textContent?.trim() ?? ""
      }));
    },
    checksum: checksumOf()
  },

  {
    id: "b1/ui-tooltips",
    description: "ui-tooltips.mjs: enhanceTooltips on full Agent sheet + 50-control hover sweep + 400ms poll",
    async setup(page) {
      await page.evaluate(async () => {
        const { installBrowserShim } = await import("/tools/bench-browser/b1-shim.mjs");
        const { installUITooltipHooks, enhanceTooltips, hideDismissedTooltips } =
          await import("/module/apps/ui-tooltips.mjs");
        await installBrowserShim();
        const fx = await (await fetch("/lab/fixtures.json")).json();
        globalThis.__b1Data = fx;
        globalThis.__b1Mods = { installUITooltipHooks, enhanceTooltips, hideDismissedTooltips };
        installUITooltipHooks();
        globalThis.Hooks.callAll("ready");
      });
    },
    async prepareIteration(page) {
      const coords = await page.evaluate(async () => {
        const fx = globalThis.__b1Data;
        const stage = document.getElementById("sc2-b1-stage");
        stage.innerHTML = `<form class="application sheet actor spycraft2 agent themed theme-dark play-mode" style="width:880px;">
          <section class="window-content">
            <aside class="sheet-rail">${fx.agentParts.rail}</aside>
            <section class="tab active">${fx.agentParts.play}</section>
            <section class="tab active">${fx.agentParts.gear}</section>
          </section>
        </form>`;
        await globalThis.__sc2Bench.afterPaint();
        const targets = [...stage.querySelectorAll("button, input, select, [data-tooltip]")]
          .filter(el => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight;
          })
          .slice(0, 50)
          .map(el => {
            const r = el.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          });
        return targets;
      });
      return coords;
    },
    async runIteration(page, targets) {
      await page.evaluate(() => {
        const root = document.querySelector("#sc2-b1-stage .spycraft2");
        globalThis.__b1Mods.enhanceTooltips(root);
      });
      for (const c of targets) {
        await page.mouse.move(c.x, c.y);
      }
      await page.evaluate(() => {
        const anchor = document.querySelector("#sc2-b1-stage [data-tooltip]");
        if (anchor) globalThis.game.tooltip.activate(anchor);
      });
      // Intentionally allow the 400ms dismissal interval in ui-tooltips.mjs to fire within the window.
      await page.waitForTimeout(430);
      await afterPaintInPage(page);
      return page.evaluate(() => ({
        enhanced: document.querySelectorAll("#sc2-b1-stage [data-tooltip]").length,
        iconButtons: document.querySelectorAll("#sc2-b1-stage .sc2-icon-button").length
      }));
    },
    checksum: checksumOf("enhanced", "iconButtons")
  },

  {
    id: "b1/token-movement",
    description: "token-movement.mjs: repeated _preparePath() / color() calls reusing Base + Ray stub",
    async setup(page) {
      await page.evaluate(async () => {
        const { installBrowserShim } = await import("/tools/bench-browser/b1-shim.mjs");
        const { movementRulerClass } = await import("/module/apps/token-movement.mjs");
        await installBrowserShim();
        class Base {
          _preparePath() {}
          _shouldRenderWaypoint() {
            return false;
          }
          _getSegmentStyle() {
            return { width: 4 };
          }
          _getWaypointLabelContext() {
            return { position: { x: 620, y: 50 }, cssClass: "destination" };
          }
        }
        class Ray {
          constructor(a, b) {
            this.A = a;
            this.B = b;
          }
        }
        const Ruler = movementRulerClass(Base);
        globalThis.__b1Ruler = { Ruler, Ray };
      });
    },
    async prepareIteration(page) {
      await page.evaluate(async () => {
        const stage = document.getElementById("sc2-b1-stage");
        stage.innerHTML = `<div class="spycraft2"><svg width="640" height="100"></svg><div id="label"></div></div>`;
        await globalThis.__sc2Bench.afterPaint();
      });
      return {};
    },
    async runIteration(page) {
      const res = await page.evaluate(() => {
        const { Ruler, Ray } = globalThis.__b1Ruler;
        let splits = 0;
        let colors = [];
        for (let i = 0; i < 40; i++) {
          const ruler = new Ruler();
          ruler.token = { document: { actor: { system: { speeds: { ground: 30 } } } } };
          const start = {
            x: 20,
            y: 50,
            elevation: 0,
            center: { x: 20, y: 50 },
            cost: 0,
            stage: "planned",
            action: "walk"
          };
          const end = {
            ...start,
            x: 620,
            center: { x: 620, y: 50 },
            cost: 50,
            previous: start,
            ray: new Ray(start.center, { x: 620, y: 50 })
          };
          start.next = end;
          const path = [start, end];
          ruler._preparePath(path);
          if (path.length > 2) splits += 1;
          const s1 = ruler._getSegmentStyle(path[1]);
          const s2 = ruler._getSegmentStyle(path.at(-1));
          colors = [s1.color, s2.color];
        }
        return { splits, colors };
      });
      await afterPaintInPage(page);
      return res;
    },
    checksum: checksumOf()
  },

  {
    id: "b1/browser",
    description: "browser.mjs: 300+ rows + in-memory game.packs + ResizeObserver + 5-char filter typing",
    async setup(page) {
      await page.evaluate(async () => {
        const { installBrowserShim, BrowserCollection } = await import("/tools/bench-browser/b1-shim.mjs");
        const shim = await installBrowserShim();
        const { SpycraftBrowser } = await import("/module/apps/browser.mjs");
        const { checkPrerequisites } = await import("/module/rules/prerequisites.mjs");
        const { prerequisiteContext } = await import("/module/rules/engine.mjs");
        const fx = await (await fetch("/lab/fixtures.json")).json();
        globalThis.__b1Data = fx;
        globalThis.__b1Mods = { SpycraftBrowser, BrowserCollection, checkPrerequisites, prerequisiteContext };

        globalThis.game.packs.clear();
        for (const [packId, docs] of Object.entries(fx.browserPacks)) {
          const byId = new Map(docs.map(d => [d._id, d]));
          const pack = {
            collection: packId,
            async getIndex() {
              return docs;
            },
            async getDocument(id) {
              return byId.get(id) ?? null;
            }
          };
          globalThis.game.packs.set(packId, pack);
          for (const doc of docs) shim.registerUuid(doc);
        }
        const raw = fx.actorL20Raw;
        const preparedSys = structuredClone(fx.actorL20PreparedSystem ?? raw.system);
        const featNames = new Set(
          (raw.items ?? []).filter(i => i.type === "feat").map(i => i.name.trim().toLowerCase())
        );
        const featTrees = {};
        for (const i of raw.items ?? []) {
          if (i.type === "feat" && i.system?.tree) {
            featTrees[i.system.tree] = (featTrees[i.system.tree] ?? 0) + 1;
          }
        }
        const skillRanks = Object.fromEntries(
          Object.entries(preparedSys.skillTotals ?? {}).map(([k, s]) => [k, s?.ranks ?? 0])
        );
        const actor = {
          ...structuredClone(raw),
          system: preparedSys,
          statuses: new Set(Array.isArray(raw.statuses) ? raw.statuses : []),
          effects: new BrowserCollection(
            (Array.isArray(raw.effects) ? raw.effects : []).map((e, idx) => [e.id ?? e._id ?? `ef-${idx}`, e])
          ),
          items: new BrowserCollection(raw.items.map(i => [i.id, structuredClone(i)])),
          checkPrerequisites(req, { featTree = "" } = {}) {
            if (!req) return { ok: true, unmet: [] };
            const ctx = prerequisiteContext(this.system, featNames, featTrees, skillRanks, { featTree });
            return checkPrerequisites(req, ctx);
          }
        };
        globalThis.__b1Actor = actor;
      });
    },
    async prepareIteration(page) {
      await page.evaluate(async () => {
        if (globalThis.__b1Browser?.rendered) await globalThis.__b1Browser.close();
        document.getElementById("sc2-b1-stage").replaceChildren();
        await globalThis.__sc2Bench.afterPaint();
      });
      return {};
    },
    async runIteration(page) {
      await page.evaluate(async () => {
        const { SpycraftBrowser } = globalThis.__b1Mods;
        const app = new SpycraftBrowser({ actor: globalThis.__b1Actor, itemType: "feat" });
        app.filters.qualifiedOnly = false;
        app._b1RenderedQuery = "";
        const origRenderResults = app.renderResults.bind(app);
        app.renderResults = async (...args) => {
          const out = await origRenderResults(...args);
          app._b1RenderedQuery = app.filters.search;
          return out;
        };
        globalThis.__b1Browser = app;
        await app.render({ force: true });
      });
      await afterPaintInPage(page);
      const initialRows = await page.locator("#sc2-b1-stage .browser-list [data-uuid]").count();

      const search = page.locator('#sc2-b1-stage [name="search"]');
      const coords = await resolveBoxCenter(search);
      await trustedClick(page, coords);
      await trustedType(page, "armor");
      await page.waitForFunction(
        prev => {
          const app = globalThis.__b1Browser;
          const count = document.querySelectorAll("#sc2-b1-stage .browser-list [data-uuid]").length;
          return app?._b1RenderedQuery === "armor" && count < prev;
        },
        initialRows,
        { timeout: 5000 }
      );
      await afterPaintInPage(page);

      return page.evaluate(() => ({
        rows: document.querySelectorAll("#sc2-b1-stage .browser-list [data-uuid]").length,
        hasPreview: Boolean(document.querySelector("#sc2-b1-stage .browser-preview")?.textContent?.trim())
      }));
    },
    checksum: checksumOf()
  }
];

/** Run a single B1 scenario (warmup + measured iterations + optional isolated trace pass). */
export async function runB1Scenario(page, cdp, scenario, { warmup = 3, iters = 15, trace = false, throttle = 1 } = {}) {
  await page.goto(page.url().split("#")[0], { waitUntil: "load" });
  await cdp.setCpuThrottling(throttle);
  await scenario.setup(page);

  for (let w = 0; w < warmup; w++) {
    const prep = await scenario.prepareIteration(page);
    await scenario.runIteration(page, prep);
    await cdp.collectGarbage();
  }

  const times = [];
  const cdpSamples = [];
  const winResults = [];
  let checksum = null;
  let lastDomNodes = 0;

  for (let i = 0; i < iters; i++) {
    await cdp.collectGarbage();
    const prep = await scenario.prepareIteration(page);
    const beforeCdp = await cdp.snapshotMetrics({ gc: false });
    await page.evaluate(() => {
      globalThis.__b1Win = globalThis.__sc2Bench.beginWindow({ trackRaf: true });
      globalThis.__sc2Bench.markStart("sc2:start");
    });
    const t0 = performance.now();
    const out = await scenario.runIteration(page, prep);
    const elapsedMs = performance.now() - t0;
    const winRes = await page.evaluate(() => {
      globalThis.__sc2Bench.markEnd("sc2:end");
      return globalThis.__sc2Bench.endWindow(globalThis.__b1Win);
    });
    const afterCdp = await cdp.snapshotMetrics({ gc: true });

    times.push(elapsedMs);
    cdpSamples.push(diffCdpMetrics(beforeCdp, afterCdp));
    winResults.push(winRes);
    lastDomNodes = afterCdp.nodes;
    const iterChecksum = scenario.checksum(out);
    if (checksum === null) checksum = iterChecksum;
    else if (iterChecksum !== checksum) {
      throw new Error(
        `Scenario '${scenario.id}' checksum drifted across iterations (${checksum} !== ${iterChecksum}).`
      );
    }
  }

  let traceSummary = null;
  if (trace) {
    await cdp.collectGarbage();
    const prep = await scenario.prepareIteration(page);
    const traceEvents = await runWithTrace(cdp, TRACE_CATEGORIES_B1, async () => {
      await page.evaluate(() => globalThis.__sc2Bench.markStart("sc2:start"));
      const out = await scenario.runIteration(page, prep);
      await page.evaluate(() => globalThis.__sc2Bench.markEnd("sc2:end"));
      const traceChecksum = scenario.checksum(out);
      if (checksum === null) checksum = traceChecksum;
      else if (traceChecksum !== checksum) {
        throw new Error(`Scenario '${scenario.id}' checksum drifted in trace pass (${checksum} !== ${traceChecksum}).`);
      }
    });
    traceSummary = parseTraceResults(traceEvents);
  }

  const timing = summarizeSamples(times);
  return {
    regime: "warm",
    samples: { forks: 1, perFork: iters, batchSize: 1, unit: "ms", rawByFork: [times] },
    timing,
    dom: { nodes: lastDomNodes },
    cdp: {
      scriptMs: Number(medianOf(cdpSamples.map(s => s.scriptMs)).toFixed(3)),
      recalcStyleMs: Number(medianOf(cdpSamples.map(s => s.recalcStyleMs)).toFixed(3)),
      layoutMs: Number(medianOf(cdpSamples.map(s => s.layoutMs)).toFixed(3)),
      nodes: lastDomNodes,
      jsHeapUsedBytes: Math.round(medianOf(cdpSamples.map(s => s.jsHeapUsedBytes)))
    },
    browser: {
      loafCount: Math.round(medianOf(winResults.map(w => w.loafCount))),
      loafMaxMs: Number(Math.max(...winResults.map(w => w.loafMaxMs), 0).toFixed(2)),
      loafBlockingMs: Number(medianOf(winResults.map(w => w.loafBlockingMs)).toFixed(2)),
      loafFslMs: Number(medianOf(winResults.map(w => w.loafFslMs)).toFixed(2)),
      eventCount: Math.round(medianOf(winResults.map(w => w.eventCount))),
      eventMaxMs: Number(Math.max(...winResults.map(w => w.eventMaxMs), 0).toFixed(2)),
      raf: winResults.at(-1)?.raf ?? null
    },
    ...(traceSummary ? { trace: traceSummary } : {}),
    checksum
  };
}
