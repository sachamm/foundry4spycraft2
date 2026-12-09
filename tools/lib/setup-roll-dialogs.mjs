// Loaded before every Node test file (package.json "test"): the roll dialogs drawn from templates need them compiled.
import { installRollDialogTemplates } from "./roll-dialog-templates.mjs";

installRollDialogTemplates();
