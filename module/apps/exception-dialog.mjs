/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Reusable 560px advisory rule-exception modal and GC/Owner rule-override log dialog
 * (docs/design/player-experience.md §9.1, §9.3; docs/ui-style-guide.md §7.4, §9.1).
 */
import {
  EXCEPTION_CATEGORIES,
  EXCEPTION_LAST_SEEN_SETTING,
  actorExceptionLog,
  collectAllExceptionEntries,
  isExceptionLoggingEnabled
} from "../exceptions.mjs";
import { Refusal } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";
import { isFieldRuleValid } from "../rules/exception-fields.mjs";
import { deletionEntry } from "../rules/record-patch.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { renderGCConsole } from "./gc/console-refresh.mjs";

const esc = value =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const formatVal = value => {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
};

const categoryLabel = category =>
  (Object.hasOwn(EXCEPTION_CATEGORIES, category) ? EXCEPTION_CATEGORIES[category]?.label?.() : null) ??
  category ??
  loc`Rule override`;

/** Build the review-list HTML for the advisory exception modal. */
export function renderExceptionReviewHtml(items = []) {
  const rows = items
    .map(item => {
      const logged = isExceptionLoggingEnabled(item.category);
      const logNote = logged ? loc`Noted in the GC's rule-override log` : loc`Not logged`;
      const before = formatVal(item.before);
      const after = formatVal(item.after);
      return `<li class="sc2-exception-item">
        <div class="sc2-exception-head">
          <strong>${esc(item.label || categoryLabel(item.category))}</strong>
          <span class="sc2-exception-delta">${esc(before)} → ${esc(after)}</span>
        </div>
        <p class="sc2-exception-reason">${esc(item.reason || "")}</p>
        <p class="sc2-exception-meta">${esc(categoryLabel(item.category))} · ${esc(logNote)}</p>
      </li>`;
    })
    .join("");
  const label = loc`Rule overrides to review`;
  return `<div class="sc2-exception-review" role="region" tabindex="0" data-sc2-first aria-label="${esc(label)}">
    <p class="sc2-exception-intro">${esc(loc`Review these rule differences before continuing.`)}</p>
    <ul class="sc2-exception-list">${rows}</ul>
  </div>`;
}

/**
 * Show the 560px advisory rule-exception confirmation modal (§9.1).
 * - `mode: "discrete"` offers `Cancel (keep standard rule)` (default) vs `Proceed (table override)`.
 * - `mode: "editBatch"` offers `Back to Edit` (default), `Revert to standard`, and `Proceed (table override)`.
 * Plain `Enter` while focused on the scrollable review region never submits `Proceed`.
 */
export async function confirmRuleExceptions({ actor, items = [], mode = "discrete", title = null } = {}) {
  const user = globalThis.game?.user;
  if (!user?.isGM && !actor?.isOwner) return { decision: "cancel" };
  if (!Array.isArray(items) || !items.length) return { decision: "proceed" };

  const buttons =
    mode === "editBatch"
      ? [
          { action: "cancel", label: loc`Back to Edit`, default: true },
          { action: "revert", label: loc`Revert to standard` },
          { action: "proceed", label: loc`Proceed (table override)` }
        ]
      : [
          { action: "cancel", label: loc`Cancel (keep standard rule)`, default: true },
          { action: "proceed", label: loc`Proceed (table override)` }
        ];

  const choice = await systemDialog.wait({
    window: { title: title ?? loc`Review rule override` },
    position: { width: 560 },
    content: renderExceptionReviewHtml(items),
    rejectClose: false,
    buttons,
    render: (_event, dialog) => {
      const root = dialog?.element;
      const review = root?.querySelector?.(".sc2-exception-review");
      if (!review) return;
      review.focus();
      review.addEventListener("keydown", event => {
        if (
          event.key === "Enter" &&
          (event.target === review ||
            (review.contains?.(event.target) && !event.target?.closest?.("button, a, input, select, textarea")))
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      });
    }
  });

  if (choice !== "proceed") {
    if (choice === "revert") return { decision: "revert" };
    return { decision: mode === "editBatch" ? "back" : "cancel" };
  }
  // Re-verify authority and actor ownership before confirming.
  if (!globalThis.game?.user?.isGM && !actor?.isOwner) return { decision: "cancel" };
  return { decision: "proceed" };
}

/** Disambiguate same-name actors using `.Token.<tId>` for synthetic tokens or actor ID suffix. */
function buildActorLabels(entries) {
  const namesToUuids = new Map();
  for (const row of entries) {
    const name = row.actorName || loc`Unnamed agent`;
    if (!namesToUuids.has(name)) namesToUuids.set(name, new Set());
    namesToUuids.get(name).add(row.actorUuid || "");
  }
  return row => {
    const name = row.actorName || loc`Unnamed agent`;
    const uuids = namesToUuids.get(name);
    if (!uuids || uuids.size <= 1) return name;
    const uuid = String(row.actorUuid || "");
    const tokenMatch = /\.Token\.([^.]+)/.exec(uuid);
    if (tokenMatch) return `${name} (token ${tokenMatch[1].slice(0, 6)})`;
    const shortId = uuid.split(".").pop()?.slice(0, 6) || "";
    return shortId ? `${name} (${shortId})` : name;
  };
}

function renderLogRows(entries, nameOf, { unconfirmed = false } = {}) {
  if (!entries.length) return "";
  return entries
    .map(row => {
      const when = Number.isFinite(row.at) ? new Date(row.at).toLocaleString() : "";
      const who = row.userName || row.userId || row.role || "";
      const before = formatVal(unconfirmed ? row.baselineValue : row.before);
      const after = formatVal(unconfirmed ? row.current : row.after);
      const badge = unconfirmed ? loc`Unconfirmed` : row.role === "GC" ? loc`GC` : loc`Owner`;
      return `<li class="sc2-exception-log-row" data-actor-uuid="${esc(row.actorUuid)}">
        <div class="sc2-exception-head">
          <strong>${esc(nameOf(row))} · ${esc(row.label || row.fieldPath || categoryLabel(row.category))}</strong>
          <span class="sc2-exception-delta">${esc(before)} → ${esc(after)}</span>
        </div>
        ${row.reason ? `<p class="sc2-exception-reason">${esc(row.reason)}</p>` : ""}
        <p class="sc2-exception-meta">${esc(badge)} · ${esc(who)}${when ? ` · ${esc(when)}` : ""} · ${esc(categoryLabel(row.category))}</p>
      </li>`;
    })
    .join("");
}

/** Build the HTML content for the GC/Owner rule-override log dialog. */
export function renderExceptionLogHtml({
  confirmed = [],
  unconfirmed = [],
  currentActorUuid = null,
  filterCurrent = false,
  isGM = false
} = {}) {
  const all = [...confirmed, ...unconfirmed];
  const nameOf = buildActorLabels(all);
  const filteredConfirmed =
    filterCurrent && currentActorUuid ? confirmed.filter(r => r.actorUuid === currentActorUuid) : confirmed;
  const filteredUnconfirmed =
    filterCurrent && currentActorUuid ? unconfirmed.filter(r => r.actorUuid === currentActorUuid) : unconfirmed;

  const filterBar =
    isGM && currentActorUuid
      ? `<label class="sc2-exception-filter">
          <input type="checkbox" name="currentActorOnly"${filterCurrent ? " checked" : ""}>
          <span>${esc(loc`Current agent only`)}</span>
        </label>`
      : "";

  const unconfirmedBlock =
    isGM && filteredUnconfirmed.length
      ? `<section class="sc2-exception-section">
          <h4>${esc(loc`Unconfirmed`)} (${filteredUnconfirmed.length})</h4>
          <ul class="sc2-exception-list">${renderLogRows(filteredUnconfirmed, nameOf, { unconfirmed: true })}</ul>
        </section>`
      : "";

  const confirmedBlock = filteredConfirmed.length
    ? `<section class="sc2-exception-section">
        <h4>${esc(loc`Confirmed overrides`)} (${filteredConfirmed.length})</h4>
        <ul class="sc2-exception-list">${renderLogRows(filteredConfirmed, nameOf)}</ul>
      </section>`
    : `<p class="sc2-exception-empty">${esc(
        isGM && filteredUnconfirmed.length ? loc`No confirmed overrides yet.` : loc`No rule overrides yet.`
      )}</p>`;

  return `<div class="sc2-exception-log">
    ${filterBar}
    <div class="sc2-exception-review" role="region" tabindex="0" aria-label="${esc(loc`Rule-override log`)}">
      ${unconfirmedBlock}
      ${confirmedBlock}
    </div>
  </div>`;
}

/**
 * Open the Rule-override log dialog (§9.3).
 * - GMs see all world actors + unlinked scene tokens, with `Unconfirmed` section, `Current agent only`
 *   filter strictly on `actorUuid`, Export JSON, and Prune (and mark `exceptionLogLastSeenAt`).
 * - Non-GM Owners see read-only history strictly for their own owned actor.
 */
export async function openExceptionLogDialog({ actorUuid = null } = {}) {
  const user = globalThis.game?.user;
  const isGM = !!user?.isGM;
  let targetUuid = actorUuid;

  let targetActor = null;
  if (!isGM) {
    targetActor = targetUuid ? await globalThis.fromUuid?.(targetUuid) : null;
    if (targetActor?.documentName !== "Actor" || !targetActor?.isOwner) {
      throw new Refusal(loc`Only the GC or an owned agent's player can view this log.`);
    }
    targetUuid = targetActor.uuid;
  }

  let filterCurrent = Boolean(!isGM && targetUuid);
  const { confirmed, unconfirmed } = isGM
    ? collectAllExceptionEntries({ actorUuid: null, isFieldRuleValid })
    : { confirmed: actorExceptionLog(targetActor), unconfirmed: [] };

  if (isGM) {
    let maxAt = Date.now();
    for (const row of confirmed) {
      const ts = Number(row.at) || 0;
      if (ts > maxAt) maxAt = ts;
    }
    await globalThis.game?.settings?.set?.("spycraft2", EXCEPTION_LAST_SEEN_SETTING, maxAt);
    renderGCConsole();
  }

  const buttons = isGM
    ? [
        { action: "export", label: loc`Export JSON` },
        ...(confirmed.length ? [{ action: "prune", label: loc`Clear confirmed log` }] : []),
        { action: "close", label: loc`Close`, default: true }
      ]
    : [{ action: "close", label: loc`Close`, default: true }];

  const choice = await systemDialog.wait({
    window: { title: loc`Rule-override log` },
    position: { width: 560 },
    content: renderExceptionLogHtml({
      confirmed,
      unconfirmed,
      currentActorUuid: targetUuid,
      filterCurrent,
      isGM
    }),
    rejectClose: false,
    buttons,
    render: (_event, dialog) => {
      const root = dialog?.element;
      const checkbox = root?.querySelector?.('input[name="currentActorOnly"]');
      checkbox?.addEventListener("change", () => {
        filterCurrent = checkbox.checked;
        const container = root.querySelector(".sc2-exception-log");
        if (!container) return;
        const fresh = renderExceptionLogHtml({
          confirmed,
          unconfirmed,
          currentActorUuid: targetUuid,
          filterCurrent,
          isGM
        });
        const frag = document.createRange().createContextualFragment(fresh);
        const nextReview = frag.querySelector(".sc2-exception-review");
        const curReview = container.querySelector(".sc2-exception-review");
        if (nextReview && curReview) curReview.replaceWith(nextReview);
        const pruneBtn = root.querySelector('button[data-action="prune"]');
        if (pruneBtn) {
          const visibleConfirmed =
            filterCurrent && targetUuid ? confirmed.filter(r => r.actorUuid === targetUuid) : confirmed;
          pruneBtn.disabled = visibleConfirmed.length === 0;
        }
      });
    }
  });

  if (!isGM) return choice;
  const scopedConfirmed = filterCurrent && targetUuid ? confirmed.filter(r => r.actorUuid === targetUuid) : confirmed;
  const scopedUnconfirmed =
    filterCurrent && targetUuid ? unconfirmed.filter(r => r.actorUuid === targetUuid) : unconfirmed;

  if (choice === "export") {
    const payload = JSON.stringify(
      { exportedAt: new Date().toISOString(), confirmed: scopedConfirmed, unconfirmed: scopedUnconfirmed },
      null,
      2
    );
    const save = globalThis.foundry?.utils?.saveDataToFile ?? globalThis.saveDataToFile;
    if (typeof save === "function") save(payload, "application/json", "spycraft2-rule-override-log.json");
  } else if (choice === "prune" && scopedConfirmed.length) {
    const ok = await systemDialog.confirm({
      window: { title: loc`Clear confirmed rule-override log` },
      content: `<p>${esc(loc`Remove the shown confirmed entries from the rule-override log? Unconfirmed Edit overrides remain intact.`)}</p>`
    });
    if (ok) {
      const byActor = new Map();
      for (const row of scopedConfirmed) {
        if (!row.actorUuid || !row.entryId) continue;
        if (!byActor.has(row.actorUuid)) byActor.set(row.actorUuid, []);
        byActor.get(row.actorUuid).push(row.entryId);
      }
      for (const [uuid, entryIds] of byActor.entries()) {
        const doc = await globalThis.fromUuid?.(uuid);
        if (doc?.update) {
          const patch = Object.fromEntries(entryIds.map(id => deletionEntry(`flags.spycraft2.exceptionLog.${id}`)));
          await doc.update(patch);
        }
      }
      renderGCConsole();
    }
  }
  return choice;
}
