/**
 * The glue between the redraw list and Foundry (summary-page/follow.mjs), with a stubbed element and renderer:
 * what is followed, what is not, and when an entry leaves the list.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { followEmbed, followView, summaryRedraws } from "../module/apps/gc/missions/summary-page/follow.mjs";

const made = [];
const card = () => {
  const element = {
    isConnected: true,
    matches: selector => selector === "[data-mission-summary]",
    ownerDocument: { addEventListener() {}, getSelection: () => null }
  };
  made.push(element);
  return element;
};
const page = () => {
  const journal = { id: "j1", name: "Paper Moon", pages: new Map(), flags: {} };
  const summary = { id: "p1", type: "mission", parent: journal };
  journal.pages.set("p1", summary);
  return summary;
};

/**
 * A world with the switch on and a renderer that never settles. Afterwards the cards the test made are taken out
 * of the document and the list is checked to be empty.
 */
async function withWorld(run, { on = true, renderTemplate = () => new Promise(() => {}) } = {}) {
  const prior = { game: globalThis.game, foundry: globalThis.foundry };
  globalThis.game = {
    user: { id: "ana", isGM: true },
    settings: { get: (scope, key) => (key === "missionsNext" ? on : {}) },
    journal: new Map()
  };
  globalThis.foundry = { applications: { handlebars: { renderTemplate } } };
  try {
    await run(summaryRedraws());
    for (const element of made.splice(0)) element.isConnected = false;
    // Adding one more card drops those; its own signal then takes it off too.
    const sweep = new AbortController();
    followEmbed(page(), card(), { signal: sweep.signal });
    sweep.abort();
    made.length = 0;
    assert.equal(summaryRedraws().size, 0);
  } finally {
    globalThis.game = prior.game;
    globalThis.foundry = prior.foundry;
  }
}

test("an embed card is followed until its signal aborts, and one already taken away is not", async () => {
  await withWorld(async registry => {
    const before = registry.size;
    const controller = new AbortController();
    followEmbed(page(), card(), { signal: controller.signal });
    assert.equal(registry.size, before + 1);
    controller.abort();
    assert.equal(registry.size, before);
    const gone = new AbortController();
    gone.abort();
    followEmbed(page(), card(), { signal: gone.signal });
    assert.equal(registry.size, before);
    // Nothing that holds a summary: not followed.
    followEmbed(page(), { matches: () => false, querySelector: () => null }, {});
    assert.equal(registry.size, before);
  });
});

test("an element followed again replaces its earlier entry, and a new element is a new entry", async () => {
  await withWorld(async registry => {
    const before = registry.size;
    const element = card(),
      sheet = { element, document: page() };
    followView(sheet);
    followView(sheet);
    assert.equal(registry.size, before + 1);
    followView({ element: card(), document: page() });
    assert.equal(registry.size, before + 2);
  });
});

test("nothing is followed while the missions code is switched off", async () => {
  await withWorld(
    async registry => {
      const before = registry.size;
      followView({ element: card(), document: page() });
      followEmbed(page(), card(), {});
      assert.equal(registry.size, before);
    },
    { on: false }
  );
});

test("a card that cannot be compared with its first draw is left on the list, with nothing thrown", async () => {
  const unhandled = [];
  const note = reason => unhandled.push(reason);
  process.on("unhandledRejection", note);
  try {
    await withWorld(
      async registry => {
        // The stub has no nodes to clone, so comparing what it shows with the draw throws.
        followEmbed(page(), card(), {});
        await new Promise(resolve => setTimeout(resolve, 5));
        assert.equal(registry.size, 1);
        assert.deepEqual(unhandled, []);
      },
      { renderTemplate: async () => "<div data-mission-summary>Paper Moon</div>" }
    );
  } finally {
    process.off("unhandledRejection", note);
  }
});
