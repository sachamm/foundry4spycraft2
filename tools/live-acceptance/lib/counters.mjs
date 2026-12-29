/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Pure interaction accounting helpers for Gate 4 (§3 interaction budgets).
 * Counts deliberate activations (clicks, key actions) separately from dialog
 * transitions, focus changes, and scrolling. Mandatory scrolling fails ordinary paths.
 */

export function createInteractionCounter(participant = "unknown") {
  const events = [];
  const counts = {
    clicks: 0,
    keyActions: 0,
    drags: 0,
    dialogTransitions: 0,
    focusChanges: 0,
    scrollEvents: 0
  };

  function record(kind, detail = "") {
    if (!(kind in counts)) {
      throw new Error(`Unknown interaction event kind: "${kind}"`);
    }
    counts[kind] += 1;
    events.push({ kind, detail: String(detail ?? ""), seq: events.length + 1 });
  }

  return {
    participant,
    recordClick: (detail = "") => record("clicks", detail),
    recordKeyAction: (detail = "") => record("keyActions", detail),
    recordDrag: (detail = "") => record("drags", detail),
    recordDialogTransition: (detail = "") => record("dialogTransitions", detail),
    recordFocusChange: (detail = "") => record("focusChanges", detail),
    recordScroll: (detail = "") => record("scrollEvents", detail),
    snapshot() {
      const activations = counts.clicks + counts.keyActions + counts.drags;
      return {
        participant,
        activations,
        ...counts,
        events: [...events]
      };
    }
  };
}

/**
 * Evaluate a measured interaction snapshot against a Gate 4 budget.
 * Ordinary paths fail immediately if `requireNoMandatoryScroll` is true and `scrollEvents > 0`.
 */
export function evaluateInteractionBudget(
  measured,
  { maxActivations, minActivations = 1, maxDrags = null, requireNoMandatoryScroll = true } = {}
) {
  const violations = [];
  const activations = Number(measured?.activations ?? 0);
  const drags = Number(measured?.drags ?? 0);
  const scrollEvents = Number(measured?.scrollEvents ?? 0);

  if (!Number.isFinite(maxActivations)) {
    violations.push(`invalid maxActivations budget: ${String(maxActivations)}`);
  } else if (activations > maxActivations) {
    violations.push(`activations ${activations} exceeded budget ${maxActivations}`);
  }
  if (Number.isFinite(minActivations) && activations < minActivations) {
    violations.push(`activations ${activations} below required minimum ${minActivations}`);
  }
  if (maxDrags !== null && Number.isFinite(maxDrags) && drags > maxDrags) {
    violations.push(`drags ${drags} exceeded budget ${maxDrags}`);
  }
  if (requireNoMandatoryScroll && scrollEvents > 0) {
    violations.push(`mandatory scrolling detected (${scrollEvents} scroll event(s)) on an ordinary path`);
  }

  return {
    pass: violations.length === 0,
    violations,
    measured: {
      activations,
      clicks: Number(measured?.clicks ?? 0),
      keyActions: Number(measured?.keyActions ?? 0),
      drags,
      dialogTransitions: Number(measured?.dialogTransitions ?? 0),
      focusChanges: Number(measured?.focusChanges ?? 0),
      scrollEvents
    },
    budget: { maxActivations, minActivations, maxDrags, requireNoMandatoryScroll }
  };
}
