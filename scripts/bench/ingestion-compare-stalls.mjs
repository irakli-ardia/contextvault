// Offline stall DIAGNOSTICS from the mean embedding time of the four control scenarios. Pure,
// never throws, never mutates its input, never fills a missing value, and keeps every input run.
// The parameters in STALL_POLICY are PROPOSED for R12 and NOT APPROVED. A "stalled" diagnostic is
// not an exclusion, a usability decision or a reason to run or skip a block; it only reports how
// the recorded control means compare with a reference frozen from the first 12 slots.
// It infers nothing about CPU or host stability.
//
// Input: `[{ slot, scenarios }]` where `slot` is the run's recorded session slot (from
// `groupSession().runs`) and `scenarios` is the loader entry's `metrics` (`scenarioMetrics`
// results). Slots are never invented: a missing, non-integer, below-1 or duplicated slot makes
// that run's diagnostic unavailable and keeps it out of the reference.
//
// Association contract: `groupSession` strips measurements and sorts runs by start time, while
// `loadDirectory` sorts entries by file name, so the two arrays are NOT index-aligned. The caller
// must join each grouped run to its loader entry by exact `file` (unique on both sides, fail on a
// missing or ambiguous file), never by array index. See `joinByFile` in the stall test support.
//
// Arithmetic stays finite: the median is `a + (b - a) / 2` (no overflow for finite non-negative
// values); a threshold that overflows makes that control unavailable (`threshold-overflow`); an
// overflowing ratio is reported as `null` with `ratio-overflow` while the flag, which does not
// use the ratio, is still decided.

import { get, num, str } from "./ingestion-compare-metrics.mjs";
import { CONTROL_SCENARIOS, failure } from "./ingestion-compare-server.mjs";

/** PROPOSED, NOT APPROVED. Control value = `summary.max.embedMs.mean` of each control scenario. */
export const STALL_POLICY = Object.freeze({
  approved: false,
  status: "proposed-diagnostic-not-an-exclusion",
  statistic: "mean",
  referenceSlots: 12,
  referenceStatistic: "median of the available control means, both arms pooled",
  thresholdFactor: 1.25,
  minControlsFlagged: 2,
  minReferenceValues: 24,
});

const P = STALL_POLICY;
const reason = failure;

/** A control scenario's embed mean, or the reasons there is none. */
function controlMean(byName, name) {
  const found = byName.get(name);
  if (found === undefined) return { mean: null, reasons: [reason("scenario-missing", name)] };
  if (found === null) return { mean: null, reasons: [reason("scenario-duplicate", name)] };
  const stat = get(get(get(found, "timings"), "max"), "embedMs");
  const n = num(get(stat, "n"));
  const mean = num(get(stat, "mean"));
  if (mean === null) return { mean: null, reasons: [reason("embed-mean-missing", name)] };
  if (mean < 0) return { mean: null, reasons: [reason("embed-mean-negative", name)] };
  if (n === null || !Number.isInteger(n) || n < 1)
    return { mean: null, reasons: [reason("embed-sample-empty", name)] };
  return { mean, reasons: [] };
}

function slotReasons(slot, slotCounts) {
  if (!(Number.isInteger(slot) && slot >= 1)) return [reason("slot-invalid", slot)];
  return slotCounts.get(slot) > 1 ? [reason("slot-duplicate", slot)] : [];
}

/** Scenarios by name; a repeated name maps to `null` so it is refused, never picked. */
function indexByName(scenarios) {
  const byName = new Map();
  for (const m of Array.isArray(scenarios) ? scenarios : []) {
    const name = str(get(m, "name"));
    if (name !== null) byName.set(name, byName.has(name) ? null : m);
  }
  return byName;
}

function describeRun(raw, index, slotCounts) {
  const slot = get(raw, "slot");
  const scenarios = get(raw, "scenarios");
  const byName = indexByName(scenarios);
  const reasons = [
    ...slotReasons(slot, slotCounts),
    ...(Array.isArray(scenarios) ? [] : [reason("scenarios-missing", "")]),
  ];
  const controls = CONTROL_SCENARIOS.map((name) => ({ name, ...controlMean(byName, name) }));
  const slotUsable = reasons.length === 0;
  return {
    index,
    slot: Number.isInteger(slot) && slot >= 1 ? slot : null,
    slotUsable,
    controls,
    reasons,
  };
}

const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : s[mid - 1] + (s[mid] - s[mid - 1]) / 2;
};

function referenceOf(runs) {
  const contributing = runs.filter((r) => r.slotUsable && r.slot <= P.referenceSlots);
  const values = contributing.flatMap((r) =>
    r.controls.filter((c) => c.mean !== null).map((c) => c.mean),
  );
  const runsContributing = contributing.filter((r) => r.controls.some((c) => c.mean !== null));
  const available = values.length >= P.minReferenceValues;
  return {
    available,
    value: available ? median(values) : null,
    sampleSize: values.length,
    runsContributing: runsContributing.length,
    reasons: available
      ? []
      : [reason("reference-population-insufficient", `${values.length}/${P.minReferenceValues}`)],
  };
}

/** `mean / reference`; null at a zero reference, and null with `overflow` when it is not finite. */
function ratioOf(mean, referenceValue) {
  if (!(referenceValue > 0)) return { value: null, overflow: false };
  const q = mean / referenceValue;
  return Number.isFinite(q) ? { value: q, overflow: false } : { value: null, overflow: true };
}

function judgeControl(c, reference) {
  const raw = reference.available ? P.thresholdFactor * reference.value : null;
  const threshold = Number.isFinite(raw) ? raw : null;
  const base = { name: c.name, embedMean: c.mean, threshold, ratio: null, flagged: null };
  if (c.mean === null) return { ...base, reasons: c.reasons };
  if (threshold === null)
    return { ...base, reasons: reference.available ? [reason("threshold-overflow", c.name)] : [] };
  const ratio = ratioOf(c.mean, reference.value);
  return {
    ...base,
    ratio: ratio.value,
    flagged: c.mean > threshold,
    reasons: ratio.overflow ? [reason("ratio-overflow", c.name)] : [],
  };
}

/** Stalled needs only enough flagged controls; not-stalled needs all four judged. */
function judgeRun(r, reference) {
  const controls = r.controls.map((c) => judgeControl(c, reference));
  const flaggedControls = controls.filter((c) => c.flagged === true).length;
  const reasons = [
    ...r.reasons,
    ...controls.filter((c) => c.flagged === null).flatMap((c) => c.reasons),
    ...(reference.available ? [] : reference.reasons),
  ];
  let diagnostic = "unavailable";
  if (r.slotUsable && flaggedControls >= P.minControlsFlagged) diagnostic = "stalled";
  else if (r.slotUsable && reasons.length === 0) diagnostic = "not-stalled";
  return { index: r.index, slot: r.slot, diagnostic, flaggedControls, controls, reasons };
}

export function stallDiagnostics(input) {
  const list = Array.isArray(input) ? input : [];
  const slotCounts = new Map();
  for (const raw of list) {
    const slot = get(raw, "slot");
    slotCounts.set(slot, (slotCounts.get(slot) ?? 0) + 1);
  }
  const runs = list.map((raw, i) => describeRun(raw, i, slotCounts));
  const reference = referenceOf(runs);
  return {
    policy: P,
    reference,
    runs: runs.map((r) => judgeRun(r, reference)),
  };
}
