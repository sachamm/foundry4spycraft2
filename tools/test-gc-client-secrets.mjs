/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  CLIENT_SECRETS_SETTING,
  answerAdjudicationSecretQuery,
  readGCAdjudicationSecret,
  sealGCAdjudicationSecret
} from "../module/apps/gc/client-secrets.mjs";

test("GC client secrets stay GC-local, reject non-GC and stale queries, and report offline holders explicitly", async () => {
  const prevGame = globalThis.game;
  let stored = {};
  globalThis.game = {
    world: { id: "w1" },
    user: { id: "gm1", isGM: true },
    users: new Map(),
    settings: {
      get(_ns, key) {
        assert.equal(key, CLIENT_SECRETS_SETTING);
        return stored;
      },
      async set(_ns, key, value) {
        assert.equal(key, CLIENT_SECRETS_SETTING);
        stored = value;
      }
    }
  };
  try {
    const sealed = await sealGCAdjudicationSecret("blast:m1", { hiddenTargets: ["Actor.hidden"] }, { revision: 2 });
    assert.deepEqual(sealed, { operationId: "blast:m1", revision: 2, sealedBy: "gm1" });
    // Local GC reads its own sealed payload.
    const local = await readGCAdjudicationSecret(sealed);
    assert.deepEqual(local, { status: "ok", payload: { hiddenTargets: ["Actor.hidden"] } });

    // Non-GC callers and stale revisions are rejected by the authenticated query responder.
    assert.equal(
      answerAdjudicationSecretQuery({ operationId: "blast:m1", revision: 2 }, { user: { isGM: false } }),
      null
    );
    assert.equal(
      answerAdjudicationSecretQuery({ operationId: "blast:m1", revision: 1 }, { user: { isGM: true } }),
      null
    );
    assert.deepEqual(
      answerAdjudicationSecretQuery({ operationId: "blast:m1", revision: 2 }, { user: { isGM: true } }),
      { hiddenTargets: ["Actor.hidden"] }
    );

    // Second GC queries holding GC directly when online, and receives holder-offline when absent.
    stored = {};
    globalThis.game.user = { id: "gm2", isGM: true };
    globalThis.game.users = new Map([
      [
        "gm1",
        {
          id: "gm1",
          isGM: true,
          active: true,
          async query(_name, args) {
            return args.revision === 2 ? { hiddenTargets: ["Actor.hidden"] } : null;
          }
        }
      ]
    ]);
    assert.deepEqual(await readGCAdjudicationSecret(sealed), {
      status: "ok",
      payload: { hiddenTargets: ["Actor.hidden"] }
    });
    globalThis.game.users.get("gm1").active = false;
    const offline = await readGCAdjudicationSecret(sealed);
    assert.equal(offline.status, "unavailable");
    assert.equal(offline.reason, "holder-offline");

    // Non-GC cannot seal or read secrets.
    globalThis.game.user = { id: "p1", isGM: false };
    await assert.rejects(() => sealGCAdjudicationSecret("blast:m2", {}), /Only a GC/);
    assert.equal((await readGCAdjudicationSecret(sealed)).status, "unavailable");
  } finally {
    globalThis.game = prevGame;
  }
});
