/**
 * A stand-in world for the mission write path's Node tests: one shared "server" (settings, journals, users, time)
 * and one client view per GC, each with its own `createMissionOps`. Queries between clients are delivered
 * directly; timers and sleeps run on the server's clock, moved by `advance(ms)`.
 */
import { createMissionOps, OP_QUERY, OP_RESULT_QUERY } from "../../module/apps/gc/missions/ops-core.mjs";

const clone = value => (value === undefined ? undefined : structuredClone(value));

export function makeServer({ mission = {}, journals = {}, users = ["ana"], time = 5000 } = {}) {
  const server = {
    time,
    settings: { mission: clone(mission), sceneState: {}, campaign: {}, seasons: {} },
    journals: new Map(Object.entries(clone(journals)).map(([id, journal]) => [id, { id, folderId: null, ...journal }])),
    users: new Map(users.map(id => [id, { id, active: true, isGM: true }])),
    flags: {},
    clients: new Map(),
    timers: [],
    writes: [],
    notices: [],
    /** Throw on the nth write from now (1 = the next one); 0 turns it off. */
    failAt: 0,
    unanswered: new Set(),
    serial: 0,
    get leadId() {
      return [...server.users.values()].find(user => user.active && user.isGM)?.id ?? null;
    },
    write(kind, detail) {
      if (server.failAt > 0 && (server.failAt -= 1) === 0) throw new Error(`write failed: ${kind}`);
      server.writes.push({ kind, ...detail });
    },
    /** Move the clock, running due timers in order and letting queued work settle between them. */
    async advance(ms) {
      const end = server.time + ms;
      for (;;) {
        await settle();
        const due = server.timers.filter(timer => timer.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        server.timers.splice(server.timers.indexOf(due), 1);
        server.time = Math.max(server.time, due.at);
        due.fn();
      }
      server.time = end;
      await settle();
    },
    client(userId, extra = {}) {
      const world = {
        userId,
        enabled: () => true,
        isGM: () => server.users.get(userId)?.isGM === true,
        leadId: () => server.leadId,
        userActive: id => server.users.get(id)?.active === true,
        userIsGM: id => server.users.get(id)?.isGM === true,
        serverTime: () => server.time,
        migrating: () => false,
        getSetting: key => clone(server.settings[key]),
        async setSetting(key, value) {
          server.write("setting", { key, by: userId });
          // A stored setting is JSON: a key set to undefined does not survive.
          server.settings[key] = JSON.parse(JSON.stringify(value));
          if (key === "mission") for (const client of server.clients.values()) client.ops.settingChanged();
        },
        journal: id => clone(server.journals.get(id)) ?? null,
        journals: () => [...server.journals.values()].map(clone),
        // World journals that hold no mission record (`server.plain`), for `give`.
        plainJournal: id => clone(server.plain?.get(id)) ?? null,
        async updateJournals(updates, { guard } = {}) {
          // One write per journal, as in Foundry, with `betweenJournals` for what happens in between.
          for (const { id, ...change } of clone(updates)) {
            guard?.();
            server.write("journals", { ids: [id], by: userId });
            const plain = server.plain?.get(id);
            if (plain && !server.journals.has(id)) {
              server.plain.delete(id);
              server.journals.set(id, plain);
            }
            Object.assign(server.journals.get(id), change);
            await server.betweenJournals?.(userId);
          }
        },
        async createJournal({ id, name, record }, { guard } = {}) {
          await server.beforeCreate?.(userId);
          guard?.();
          server.write("createJournal", { name, by: userId });
          server.journals.set(id, { id, name, folderId: null, record: clone(record) });
          return id;
        },
        defaultRecord: () => ({ name: "", state: "planned", objectives: [] }),
        check: record =>
          record?.objectives === undefined || Array.isArray(record.objectives) ? record : { ...record, damaged: true },
        async writeField({ uuid, path, value, expect, guard }) {
          const key = `${uuid}:${path}`;
          if (server.gone?.has(uuid)) return null;
          if (expect !== undefined && server.flags[key] !== expect) return false;
          // A document lookup takes a moment in Foundry: `beforeField` stands for what happens meanwhile.
          await server.beforeField?.(userId);
          guard?.();
          server.write("flag", { key, by: userId });
          server.flags[key] = value;
          return true;
        },
        async query(to, name, payload, { timeout } = {}) {
          const target = server.clients.get(to);
          if (!target || !server.users.get(to)?.active || server.unanswered.has(to)) throw new Error("timeout");
          if (server.lostQueries?.(name, payload)) throw new Error("timeout");
          const context = { user: { id: userId } };
          const answer =
            name === OP_QUERY
              ? target.ops.handleQuery(clone(payload), context)
              : name === OP_RESULT_QUERY
                ? target.ops.handleResult(clone(payload), context)
                : undefined;
          return clone(await answer);
        },
        setTimer(fn, ms) {
          const timer = { fn, at: server.time + ms };
          server.timers.push(timer);
          return timer;
        },
        clearTimer(timer) {
          const at = server.timers.indexOf(timer);
          if (at >= 0) server.timers.splice(at, 1);
        },
        sleep: ms => new Promise(resolve => world.setTimer(resolve, ms)),
        randomID: () => `op${(server.serial += 1)}`,
        notify: (kind, data) => server.notices.push({ kind, by: userId, ...clone(data) }),
        ...extra.world
      };
      const ops = createMissionOps(world, extra.registries);
      const client = { world, ops };
      server.clients.set(userId, client);
      return client;
    }
  };
  return server;
}

/** Let promise chains run dry (no timers involved). */
export async function settle(turns = 50) {
  for (let i = 0; i < turns; i += 1) await new Promise(resolve => setImmediate(resolve));
}
