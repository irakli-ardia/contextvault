// Sessions for the B2 tests: harness-shaped results with server statistics enabled, loaded through
// the real loader and the real directory-style entry list. Nothing here is a measurement.

import { changed, fullScenario, makeRun } from "./ingestion-compare-fixtures.mjs";
import { loadText } from "./ingestion-compare-load.mjs";
import { CONTROL_SCENARIOS } from "./ingestion-compare-server.mjs";

export const FULL = "ABBABAABABBABAABABBA";
const ARMS = { A: "baseline", B: "stored-tsv" };
const DURATION_MS = 540_000;
const BASE = Date.UTC(2026, 10, 20, 9, 0, 0);

/** Idle seconds before slot `i` (0-based); override per slot with `gaps`. */
const gapFor = (i, gaps) => gaps[i] ?? 300;

/** Start time of slot `i` given per-slot gap overrides (seconds). */
function startOf(i, gaps) {
  let t = BASE;
  for (let k = 1; k <= i; k++) t += DURATION_MS + gapFor(k, gaps) * 1000;
  return t;
}

/** A complete valid run at slot `i` with server statistics on; `edit(result)` customizes it. */
export function run(label, i, { gaps = {}, edit } = {}) {
  const start = startOf(i, gaps);
  return changed(makeRun({ arm: ARMS[label], index: i, serverStats: true }), (r) => {
    r.scenarios = CONTROL_SCENARIOS.map((n) => fullScenario(n));
    r.startedAt = new Date(start).toISOString();
    r.completedAt = new Date(start + DURATION_MS).toISOString();
    edit?.(r);
  });
}

export const asEntry = (result, i) => loadText(`run${i}.json`, JSON.stringify(result));

/** `loadDirectory`-shaped output for `labels`; `edits[i]` edits slot i, `gaps[i]` sets its idle gap. */
export function loaded(labels = FULL.slice(0, 12), { edits = {}, gaps = {} } = {}) {
  const entries = labels.split("").map((l, i) => asEntry(run(l, i, { gaps, edit: edits[i] }), i));
  return { entries, errors: [] };
}

const done = (outcome, extra) => ({ code: "INGESTION_JOB_DONE", outcome, ...extra });
/** Appends a non-control scenario edited by `edit`; the run stays loader-valid unless it breaks a rule. */
export const withExtra = (edit) => (r) =>
  r.scenarios.push(changed(fullScenario("burst-20-max-c2-r1"), edit));
/** A retry event, then the missing processed count: unresolved evidence in that scenario. */
export const retried = (s) => {
  s.jobLog[0] = done("retry", { stage: "chunking", failure: "stage.unexpected" });
};
export const cancelled = (s) => {
  s.statementErrors = [{ label: "chunks", code: "57014" }];
};
/** A confirmed correctness defect: verification fails with the harness's own problem text. */
export const defective = (s) => {
  s.verification.ok = false;
  s.verification.mismatchedVersions = 1;
  s.verification.problems = [{ index: 0, reason: "chunks 3, expected 4" }];
};
/** All four control embedding means set to `mean` (a stall when far above the others). */
export const embedMeans = (mean) => (r) => {
  for (const s of r.scenarios) s.summary.max.embedMs.mean = mean;
};
export const labelsOf = (a) => a.runs.map((r) => r.usability.label);
export const codes = (list) => list.map((x) => x.code);

/** Recursively freezes `value` so any mutation by the code under test throws. */
export function deepFreeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}
