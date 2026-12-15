import { isLeadGM } from "./writers.mjs";
import { ensureSampleCompanions } from "./sample-agents.mjs";
import { POOL_MAX_FLAG, poolRules } from "./rules/pool-max.mjs";

const SYSTEM = "spycraft2";
const SETTING = "actorFolderSetup";
const SAMPLES = "sampleActorSetup";
const FOLDERS = ["Masterminds", "Henchmen", "Minions", "Sample PCs"];
let pending;

export function registerActorFolderSetup() {
  game.settings.register(SYSTEM, SETTING, {
    scope: "world",
    config: false,
    type: Boolean,
    default: false
  });
  game.settings.register(SYSTEM, SAMPLES, {
    scope: "world",
    config: false,
    type: Object,
    default: {}
  });
}

/** The leading GM seeds each world once; receipts preserve later edits, moves and deletions. */
export async function setupActorFolders() {
  if (!isLeadGM()) return;
  if (pending) return pending;
  pending = seedActors();
  try {
    return await pending;
  } finally {
    pending = null;
  }
}

function starterActorData(document, folder) {
  const data = document.toObject();
  delete data._id;
  data.folder = folder.id;
  data.ownership = { default: 0 };
  data.flags ??= {};
  data.flags.core = { ...data.flags.core, sourceId: document.uuid };
  // Starter pack documents already carry their full starting pools; stamp their prepared maximums up front when
  // stored values match max so first-load creation avoids a post-create poolMax lock storm, while any uninitialized
  // positive-max pool still falls through to normal first-time fill.
  const pools = poolRules(data.type ?? document.type).pools;
  const poolMax = {};
  for (const key of pools) {
    const max = document.system?.[key]?.max;
    const value = document.system?.[key]?.value;
    if (Number.isSafeInteger(max) && (max <= 0 || value === max)) poolMax[key] = max;
  }
  if (Object.keys(poolMax).length === pools.length) {
    data.flags[SYSTEM] = { ...data.flags[SYSTEM], [POOL_MAX_FLAG]: poolMax };
  } else if (data.flags[SYSTEM]) {
    data.flags[SYSTEM] = { ...data.flags[SYSTEM] };
    delete data.flags[SYSTEM][POOL_MAX_FLAG];
  }
  return data;
}

async function seedActors() {
  let state = game.settings.get(SYSTEM, SAMPLES);
  if (state.status === "done") return;
  try {
    const folders = new Map();
    const missingFolders = [];
    for (const [index, name] of FOLDERS.entries()) {
      let existing = game.folders.find(folder => folder.type === "Actor" && !folder.folder && folder.name === name);
      if (!existing && name === "Sample PCs") {
        existing = game.folders.find(
          folder => folder.type === "Actor" && !folder.folder && folder.name === "Sample Level-1 Agents"
        );
        if (existing) await existing.update({ name });
      }
      const sort = (index + 1) * 100000;
      if (existing) {
        if (existing.sort !== sort) await existing.update({ sort });
        folders.set(name, existing);
      } else {
        missingFolders.push({ name, type: "Actor", folder: null, sort, sorting: "a" });
      }
    }
    if (missingFolders.length) {
      const created =
        missingFolders.length > 1 && typeof globalThis.Folder?.createDocuments === "function"
          ? ((await globalThis.Folder.createDocuments(missingFolders)) ?? [])
          : await (async () => {
              const out = [];
              for (const spec of missingFolders) out.push(await globalThis.Folder.create(spec));
              return out;
            })();
      for (const folder of created) if (folder?.name) folders.set(folder.name, folder);
      const missingFolder = FOLDERS.find(name => !folders.has(name));
      if (missingFolder) {
        console.error(
          "Field Agent's Handbook | Starter Actor setup failed; retrying on the next GM launch",
          `Missing starter Actor folder: ${missingFolder}`
        );
        return;
      }
    }
    await game.settings.set(SYSTEM, SETTING, true);
    state = { status: "pending", imported: { ...state.imported } };
    await game.settings.set(SYSTEM, SAMPLES, state);

    // Read both packs in parallel before making copies; a missing release asset must remain retryable.
    const specs = [
      ["sample-npcs", "sampleNpc", 12],
      ["sample-agents", "sampleAgent", 16]
    ];
    const packDocs = await Promise.all(
      specs.map(async ([name, flag, count]) => {
        const pack = game.packs.get(`${SYSTEM}.${name}`);
        if (!pack) throw new Error(`Missing starter Actor compendium: ${name}`);
        const documents = await pack.getDocuments();
        const slugs = documents
          .map(doc => doc.getFlag(SYSTEM, flag))
          .filter(slug => typeof slug === "string" && slug.length > 0);
        if (documents.length !== count || slugs.length !== count || new Set(slugs).size !== count)
          throw new Error(`Incomplete starter Actor compendium: ${name}`);
        return { name, flag, documents };
      })
    );
    const batches = [];
    for (const { name, flag, documents } of packDocs) {
      for (const document of documents) {
        const slug = document.getFlag(SYSTEM, flag);
        const folder = folders.get(
          name === "sample-agents" ? "Sample PCs" : document.getFlag(SYSTEM, "npcTemplateCategory")
        );
        if (!slug || !folder) throw new Error(`Invalid starter Actor: ${document.name}`);
        batches.push({ document, flag, slug, folder });
      }
    }

    let importedDirty = false;
    const flushImported = async () => {
      if (!importedDirty) return;
      await game.settings.set(SYSTEM, SAMPLES, structuredClone(state));
      importedDirty = false;
    };
    const pendingCreates = [];
    try {
      for (const entry of batches) {
        const { flag, slug, folder } = entry;
        const key = `${flag}:${slug}`;
        if (state.imported[key]) continue;
        // This also finds a copy committed just before a disconnected settings write.
        const actor = game.actors.find(candidate => candidate.getFlag(SYSTEM, flag) === slug);
        if (actor) {
          if (actor.folder?.id !== folder.id) await actor.update({ folder: folder.id });
          const companionResult = await ensureSampleCompanions(actor);
          if (companionResult?.error) throw companionResult.error;
          state.imported[key] = actor.id;
          importedDirty = true;
        } else {
          pendingCreates.push({ ...entry, key });
        }
      }

      if (pendingCreates.length > 1 && typeof globalThis.Actor?.createDocuments === "function") {
        const created =
          (await globalThis.Actor.createDocuments(
            pendingCreates.map(({ document, folder }) => starterActorData(document, folder)),
            { spycraft2KeepPoolMax: true }
          )) ?? [];
        const createdByKey = new Map();
        for (const actor of created) {
          for (const flag of ["sampleNpc", "sampleAgent"]) {
            const slug = actor?.getFlag?.(SYSTEM, flag) ?? actor?.flags?.[SYSTEM]?.[flag];
            if (slug) createdByKey.set(`${flag}:${slug}`, actor);
          }
        }
        let missingCount = 0;
        for (const { flag, slug, key } of pendingCreates) {
          const actor =
            createdByKey.get(key) ?? game.actors.find(candidate => candidate.getFlag(SYSTEM, flag) === slug) ?? null;
          if (!actor) {
            missingCount++;
            continue;
          }
          const companionResult = await ensureSampleCompanions(actor);
          if (companionResult?.error) throw companionResult.error;
          state.imported[key] = actor.id;
          importedDirty = true;
        }
        if (missingCount > 0) {
          await flushImported();
          console.error(
            "Field Agent's Handbook | Starter Actor setup failed; retrying on the next GM launch",
            `Starter Actor batch creation omitted ${missingCount} actor(s).`
          );
          return;
        }
      } else {
        for (const { document, folder, key } of pendingCreates) {
          const actor = await globalThis.Actor.create(starterActorData(document, folder), {
            spycraft2KeepPoolMax: true
          });
          if (!actor?.id) {
            await flushImported();
            console.error(
              "Field Agent's Handbook | Starter Actor setup failed; retrying on the next GM launch",
              `Starter Actor creation was cancelled: ${document.name}`
            );
            return;
          }
          const companionResult = await ensureSampleCompanions(actor);
          if (companionResult?.error) throw companionResult.error;
          state.imported[key] = actor.id;
          importedDirty = true;
          await flushImported();
        }
      }
    } catch (error) {
      await flushImported().catch(() => {});
      throw error;
    }
    await game.settings.set(SYSTEM, SAMPLES, { ...state, status: "done" });
  } catch (error) {
    console.error("Field Agent's Handbook | Starter Actor setup failed; retrying on the next GM launch", error);
  }
}
