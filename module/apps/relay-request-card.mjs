import { loc } from "../i18n.mjs";
import { esc } from "../html.mjs";

/** Keep the decision visible and the original question available as history. */
export function relayAnswerContent(prompt, note) {
  const answer = Array.isArray(note)
    ? `<ul class="relay-answer" role="status">${note.map(line => `<li>${esc(line)}</li>`).join("")}</ul>`
    : `<p class="relay-answer" role="status"><b>${esc(note)}</b></p>`;
  return `<div class="spycraft2 chat-note relay-ask">${answer}<details><summary>${loc`Request details`}</summary>${prompt}</details></div>`;
}
