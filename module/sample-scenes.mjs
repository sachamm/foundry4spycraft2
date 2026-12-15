import { isLeadGM } from "./writers.mjs";
import { loc } from "./i18n.mjs";
const SYSTEM = "spycraft2";
const SETTING = "sampleSceneSetup";
const PACK = "spycraft2.sample-scenes";

export function registerSampleSceneSetup() {
  game.settings.register(SYSTEM, SETTING, {
    scope: "world",
    config: false,
    type: Object,
    default: {}
  });
}

/** Seed empty worlds once. Persist intent before creating anything so interrupted imports can resume. */
export async function setupSampleScenes() {
  if (!isLeadGM()) return;
  let state = game.settings.get(SYSTEM, SETTING);
  if (state.status === "done") return;
  const failSetup = error => {
    console.error(loc`Field Agent's Handbook | Sample scene setup failed`, error);
    ui.notifications.warn(
      loc`Sample scene setup could not finish. It will retry the next time the GC opens the world; you can also import scenes from the Sample Scenes compendium.`
    );
  };
  try {
    if (state.status !== "pending") {
      if (game.scenes.size) {
        await game.settings.set(SYSTEM, SETTING, { status: "done" });
        return;
      }
      state = { status: "pending" };
      await game.settings.set(SYSTEM, SETTING, state);
    }
    const pack = game.packs.get(PACK);
    if (!pack) throw new Error(loc`Sample Scenes compendium is unavailable.`);
    const documents = await pack.getDocuments();
    if (
      documents.length !== 3 ||
      new Set(documents.map(doc => doc.getFlag(SYSTEM, "sampleScene")).filter(Boolean)).size !== 3
    )
      throw new Error(loc`Sample Scenes compendium is incomplete.`);
    const toCreate = [];
    for (const document of documents) {
      const slug = document.getFlag(SYSTEM, "sampleScene");
      if (!slug) throw new Error(loc`Sample scene identifier is missing.`);
      if (game.scenes.some(scene => scene.getFlag(SYSTEM, "sampleScene") === slug)) continue;
      const data = document.toObject();
      delete data._id;
      data.folder = null;
      data.active = false;
      data.navigation = true;
      toCreate.push(data);
    }
    if (toCreate.length > 1 && typeof globalThis.Scene?.createDocuments === "function") {
      const created = (await globalThis.Scene.createDocuments(toCreate)) ?? [];
      const createdSlugs = new Set(
        created.map(doc => doc?.getFlag?.(SYSTEM, "sampleScene") ?? doc?.flags?.[SYSTEM]?.sampleScene).filter(Boolean)
      );
      for (const data of toCreate) {
        const slug = data.flags[SYSTEM].sampleScene;
        if (!createdSlugs.has(slug) && !game.scenes.some(scene => scene.getFlag(SYSTEM, "sampleScene") === slug)) {
          return failSetup("Sample scene batch creation was incomplete.");
        }
      }
    } else {
      for (const data of toCreate) {
        const slug = data.flags[SYSTEM].sampleScene;
        const created = await globalThis.Scene.create(data);
        const createdSlug = created?.getFlag?.(SYSTEM, "sampleScene") ?? created?.flags?.[SYSTEM]?.sampleScene;
        if (createdSlug !== slug && !game.scenes.some(scene => scene.getFlag(SYSTEM, "sampleScene") === slug)) {
          return failSetup("Sample scene creation was incomplete.");
        }
      }
    }
    await game.settings.set(SYSTEM, SETTING, { status: "done" });
    ui.notifications.info(loc`Three sample scenes are ready in the Scenes tab.`);
  } catch (error) {
    failSetup(error);
  }
}
