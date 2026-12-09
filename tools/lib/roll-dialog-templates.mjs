/**
 * Compiles the real roll dialog templates (module/rolls/dialog-templates.mjs) for Node tests, with the system's
 * helpers and Foundry's stand-ins from the template harness.
 */
import { createEnvironment, sourceOf } from "./hbs-harness.mjs";
import { ROLL_DIALOG_TEMPLATES, setRollDialogTemplate } from "../../module/rolls/dialog-templates.mjs";

let installed = false;
export function installRollDialogTemplates() {
  if (installed) return;
  const { hbs } = createEnvironment();
  for (const [id, path] of Object.entries(ROLL_DIALOG_TEMPLATES))
    setRollDialogTemplate(id, hbs.compile(sourceOf(path)));
  installed = true;
}
