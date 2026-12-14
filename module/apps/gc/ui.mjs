/** Shared dialog, option-list and chat-message helpers for GC workflows. */
import { esc } from "../../html.mjs";
import { loc } from "../../i18n.mjs";
import { formDialog, raw } from "../dialog-kit.mjs";

export const gcAsk = (title, content, ok, { validate = null, dialog, ...rest } = {}) =>
  formDialog({ title, ok, validate, fields: [raw(content)], ...(dialog ? { dialog } : {}), ...rest });

export const gcOptions = (rows, selected) =>
  rows
    .map(
      ([value, label, detail]) =>
        `<option value="${esc(value)}"${detail ? ` data-detail="${esc(detail)}"` : ""}${selected !== undefined && selected !== null && String(value) === String(selected) ? " selected" : ""}>${esc(label)}</option>`
    )
    .join("");

export const gmRecipients = () => ChatMessage.getWhisperRecipients("GM").map(user => user.id);

export const gcSay = (content, { whisper = false, alias = loc`Game Control`, speaker = null } = {}) =>
  ChatMessage.create({
    speaker: speaker ?? { alias },
    content,
    ...(whisper ? { whisper: gmRecipients() } : {})
  });

export const signed = value => (value >= 0 ? `+${value}` : `${value}`);
