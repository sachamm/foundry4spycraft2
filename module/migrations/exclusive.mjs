/**
 * Keeping a world migration to one run, and its documents to one copy, when two GC clients start it (#636).
 *
 * Foundry elects the lead GC on each client from who is connected, so a GC who connects while another client is
 * migrating can also find itself lead with the old schema version still stored. Foundry has no lock and no
 * conditional write; the one thing its server refuses is a create with `keepId` whose `_id` is taken. So:
 *
 * - A document a world step creates carries an id that is the same on every client (`stableId`, or the id of the
 *   compendium entry it copies), and is created with `keepId`. The server then admits one copy however many clients
 *   ask. This is the guard that has to hold. A create refused because the id is taken counts as made (`createOnce`).
 * - A run claims the world first (`migrationClaim`, kept in the `migrationRun` world setting), so a second client
 *   waits instead of doing the same work. A setting is read locally and then written, so two clients can both
 *   claim: the claim saves work, and it is the ids that keep the result right when it fails.
 */
import { withoutExpectedServerError } from "../error-notices.mjs";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** Four 32-bit hashes of a string (the public-domain cyrb128 mix). */
function hash128(text) {
  let h1 = 1779033703,
    h2 = 3144134277,
    h3 = 1013904242,
    h4 = 2773480762;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  return [h1 >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
}

/**
 * A 16-character document id worked out from what the document is for, so every client arrives at the same one.
 * The parts name the document: what it is, and the ids of whatever it is made from.
 */
export function stableId(...parts) {
  let number = hash128(JSON.stringify(parts.map(String))).reduce((all, word) => (all << 32n) | BigInt(word), 0n);
  let id = "";
  for (let i = 0; i < 16; i++) {
    id += ALPHABET[Number(number % 62n)];
    number /= 62n;
  }
  return id;
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
/** The server's refusal of a create whose id is taken. */
const taken = id => new RegExp(`_id \\[${id}\\] already exists`);

/**
 * Create one document under a fixed id, unless it is there already. When the server refuses because another client
 * made it first, that client's document is the one: it reaches this client a moment after the refusal, and is
 * waited for.
 * @param {string} id  the document's `_id`
 * @param {() => Promise<object|object[]>} create  the create request, sent with `keepId`
 * @param {(id: string) => object|null|undefined} find  the document in this client's collection
 * @returns {Promise<object|null>} the document; null when the create was cancelled without an error (a module's hook)
 */
export async function createOnce(id, create, find, { wait = pause, tries = 100 } = {}) {
  const present = find(id);
  if (present) return present;
  try {
    const made = await withoutExpectedServerError(taken(id), create);
    return (Array.isArray(made) ? made[0] : made) ?? find(id) ?? null;
  } catch (error) {
    if (!taken(id).test(String(error?.message ?? error))) throw error;
  }
  for (let attempt = 0; attempt < tries; attempt++) {
    const made = find(id);
    if (made) return made;
    await wait(50);
  }
  throw new Error(`spycraft2 | The document ${id} exists on the server but did not reach this client.`);
}

/** How often a running migration marks its claim. */
export const CLAIM_BEAT_MS = 10000;
/** A claim not marked for this long is taken to be left behind (three marks missed). */
export const CLAIM_STALE_MS = 30000;
/** How often a waiting client looks at the claim again. */
export const CLAIM_POLL_MS = 500;
/** How long a client waits after writing its claim for another client's claim, written at the same time, to arrive. */
export const CLAIM_SETTLE_MS = 1000;

/**
 * Whether a stored claim is another client's run that is still going: its user is connected and it was marked
 * recently. Times are Foundry's server time, the one clock every client shares; a time well ahead of it is not
 * believed.
 * @param {{token?: string, userId?: string, at?: number}} claim
 * @param {{token: string, now: number, userActive: (id: string) => boolean}} self
 */
export function claimedElsewhere(claim, { token, now, userActive }) {
  if (!claim?.token || claim.token === token) return false;
  if (!userActive(claim.userId)) return false;
  const at = claim.at;
  return typeof at === "number" && Number.isFinite(at) && at - now < CLAIM_STALE_MS && now - at < CLAIM_STALE_MS;
}

/**
 * One client's claim on the migration run.
 * @param {object} env
 * @param {string} env.token  drawn for this run, so two sessions of one user are told apart
 * @param {string} env.userId
 * @param {() => object} env.read  the stored claim
 * @param {(claim: object) => Promise} env.write
 * @param {() => boolean} env.done  whether the world is already at the schema version this run would write
 * @param {() => boolean} env.isLead  whether this client is the lead GC's
 * @param {(id: string) => boolean} env.userActive
 * @param {() => boolean} [env.othersConnected]  whether another GC is connected; with none, no claim can arrive
 *   while this one settles, so the pause is skipped
 * @param {() => number} env.now  server time, in milliseconds
 * @param {(ms: number) => Promise} [env.wait]
 * @param {() => void} [env.waiting]  called once when this client starts to wait for another's run
 */
export function migrationClaim(env) {
  const wait = env.wait ?? pause;
  const elsewhere = () =>
    claimedElsewhere(env.read(), { token: env.token, now: env.now(), userActive: env.userActive });
  const mine = () => env.read()?.token === env.token;
  const mark = () => env.write({ token: env.token, userId: env.userId, at: env.now() });
  let timer = null;
  const stopTimer = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  return {
    /**
     * Wait while another client runs the migration, then claim it. Resolves false when nothing is left for this
     * client: the other run brought the world up to date, or this client is no longer the lead.
     */
    async begin() {
      let told = false;
      for (;;) {
        while (elsewhere()) {
          if (!told) env.waiting?.();
          told = true;
          await wait(CLAIM_POLL_MS);
        }
        if (env.done() || !env.isLead()) return false;
        await mark();
        // Two clients that claimed together both see the claim written last, so one of them goes back to waiting.
        // A GC who connects later finds this claim before claiming.
        if (env.othersConnected?.() !== false) await wait(CLAIM_SETTLE_MS);
        if (!mine()) continue;
        // The world may have been brought up to date, or the lead moved, while the claim settled.
        if (!env.done() && env.isLead()) break;
        await this.end();
        return false;
      }
      timer = setInterval(() => {
        if (mine()) Promise.resolve(mark()).catch(() => null);
      }, CLAIM_BEAT_MS);
      timer.unref?.();
      return true;
    },
    /**
     * Whether this client still runs the migration. False once another client claimed it or finished it, or once
     * this client stopped being the lead: the new lead's client is waiting in `begin` and takes over, since steps
     * that only the lead may carry out would otherwise be passed over. Nothing is awaited after the last look, so
     * the answer still holds when the caller acts on it.
     */
    async held() {
      if (!mine() && !elsewhere() && !env.done() && env.isLead()) await mark();
      if (env.done() || elsewhere()) return false;
      if (env.isLead()) return true;
      await this.end();
      return false;
    },
    /** Give the claim up, when it is still this client's. */
    async end() {
      stopTimer();
      if (mine()) await env.write({});
    }
  };
}
