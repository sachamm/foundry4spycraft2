/**
 * Lightweight sync app-layer actor workflows needed during startup and passive derived-data inspection.
 * Roll/sheet-only workflows live in `module/apps/actor-workflows.mjs` (loaded lazily with `lazy-ui.mjs`).
 */
import { registerActorWorkflows } from "../documents/actor/workflows.mjs";
import { shakenInitiativeReviews } from "./shaken-initiative.mjs";

registerActorWorkflows({
  shakenInitiativeReviews
});
