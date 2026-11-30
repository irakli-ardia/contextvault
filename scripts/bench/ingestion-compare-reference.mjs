// Adequacy of the frozen stall reference (B1, unchanged) for deciding run usability. The reference
// is the median of the control means of the first 12 slots; it is adequate only when it is
// available, finite and positive, rests on at least 24 accepted measurements, and at least 3 runs
// of EACH arm contributed. Contributors are chosen by placement and recorded values only, never by
// measured performance or a later usability outcome. PROVISIONAL (R12 not approved).

import { STALL_POLICY } from "./ingestion-compare-stalls.mjs";

export const REFERENCE_MINIMUM = Object.freeze({ measurements: 24, runsPerArm: 3 });

const note = (code, detail) => ({ code, detail });
const isSlotReason = (r) => typeof r?.code === "string" && r.code.startsWith("slot-");

/** Runs of the stall diagnostic that fed the reference, per arm label (`A`/`B`). */
function contributors(diagnostics, labelBySlot) {
  const counts = { A: 0, B: 0 };
  for (const r of diagnostics.runs) {
    const usable = Number.isInteger(r.slot) && r.slot <= STALL_POLICY.referenceSlots;
    const measured = r.controls.some((c) => c.embedMean !== null);
    const label = labelBySlot.get(r.slot);
    if (usable && measured && !r.reasons.some(isSlotReason) && label in counts) counts[label] += 1;
  }
  return counts;
}

/**
 * `diagnostics` is `stallDiagnostics(...)`; `labelBySlot` maps a slot to its arm label. Reports
 * every reason it is inadequate, never only the first.
 */
export function referenceAdequacy(diagnostics, labelBySlot) {
  const ref = diagnostics.reference;
  const counts = contributors(diagnostics, labelBySlot);
  const finitePositive = Number.isFinite(ref.value) && ref.value > 0;
  const reasons = [
    ...(ref.available ? [] : [note("reference-unavailable", `${ref.sampleSize} measurements`)]),
    ...(ref.available && !finitePositive
      ? [note("reference-not-positive", String(ref.value))]
      : []),
    ...(ref.sampleSize < REFERENCE_MINIMUM.measurements
      ? [
          note(
            "reference-measurements-below-minimum",
            `${ref.sampleSize}/${REFERENCE_MINIMUM.measurements}`,
          ),
        ]
      : []),
    ...["A", "B"]
      .filter((arm) => counts[arm] < REFERENCE_MINIMUM.runsPerArm)
      .map((arm) =>
        note(
          `reference-arm-${arm}-below-minimum`,
          `${counts[arm]}/${REFERENCE_MINIMUM.runsPerArm}`,
        ),
      ),
  ];
  return {
    adequate: reasons.length === 0,
    value: ref.value,
    measurements: ref.sampleSize,
    contributingRuns: counts,
    reasons,
  };
}
