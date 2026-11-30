import { describe, expect, it } from "vitest";
import { assessSession } from "./ingestion-compare-assess.mjs";
import { codes, embedMeans, labelsOf, loaded } from "./ingestion-compare-assess-fixtures.mjs";
import { referenceAdequacy } from "./ingestion-compare-reference.mjs";
import { stallFacts } from "./ingestion-compare-run-facts.mjs";
import { STALL_POLICY, stallDiagnostics } from "./ingestion-compare-stalls.mjs";
import { flat, means, run } from "./ingestion-compare-stalls-support.mjs";

const alternating = (n = 12) =>
  new Map(Array.from({ length: n }, (_, i) => [i + 1, "ABBABAABABBA"[i % 12]]));
const adequacy = (input, labels = alternating()) =>
  referenceAdequacy(stallDiagnostics(input), labels);

describe("reference adequacy", () => {
  it("accepts 48 measurements from six runs of each arm", () => {
    const r = adequacy(flat());
    expect(r).toMatchObject({ adequate: true, value: 800, measurements: 48 });
    expect(r.contributingRuns).toEqual({ A: 6, B: 6 });
    expect(r.reasons).toEqual([]);
  });

  it("rejects 23 measurements and reports every reason", () => {
    const input = [...flat(5), run(6, [800, 800, 800, null])];
    const r = adequacy(input);
    expect(r.adequate).toBe(false);
    expect(r.measurements).toBe(23);
    expect(codes(r.reasons)).toEqual(
      expect.arrayContaining(["reference-unavailable", "reference-measurements-below-minimum"]),
    );
  });

  it("accepts exactly 24 measurements with 3 runs per arm", () => {
    const input = flat(6);
    const labels = new Map(input.map((x, i) => [x.slot, i < 3 ? "A" : "B"]));
    const r = adequacy(input, labels);
    expect(r).toMatchObject({ adequate: true, measurements: 24 });
    expect(r.contributingRuns).toEqual({ A: 3, B: 3 });
  });

  it.each([
    ["A", "ABBBBBBBBBBB"],
    ["B", "AAAAAAAAAAAB"],
  ])("rejects fewer than 3 contributing runs of arm %s", (arm, labels) => {
    const map = new Map(labels.split("").map((l, i) => [i + 1, l]));
    const r = adequacy(flat(), map);
    expect(codes(r.reasons)).toEqual([`reference-arm-${arm}-below-minimum`]);
    expect(r.adequate).toBe(false);
  });

  it("rejects a zero reference", () => {
    const zero = Array.from({ length: 12 }, (_, i) => run(i + 1, 0));
    const r = adequacy(zero);
    expect(r.value).toBe(0);
    expect(codes(r.reasons)).toEqual(["reference-not-positive"]);
  });

  it("counts only the first 12 slots as contributors", () => {
    const input = [...flat(12), run(13, 800)];
    expect(adequacy(input, alternating(13)).measurements).toBe(48);
  });

  it("pins the proposed policy as unapproved", () => {
    expect(STALL_POLICY.approved).toBe(false);
    expect(STALL_POLICY.referenceSlots).toBe(12);
  });
});

describe("stall reasons per run", () => {
  it("an overflowing threshold makes the diagnostic unavailable, never usable", () => {
    const huge = Array.from({ length: 12 }, (_, i) => run(i + 1, 1.7e308));
    const d = stallDiagnostics(huge);
    const a = referenceAdequacy(d, alternating());
    expect(a.adequate).toBe(true);
    expect(codes(stallFacts(d.runs[0], a).stallUnknown)).toContain("threshold-overflow");
  });

  it("a ratio overflow keeps the flag decided", () => {
    const input = [...Array.from({ length: 12 }, (_, i) => run(i + 1, 1e-300)), run(13, 1e300)];
    const d = stallDiagnostics(input);
    expect(d.runs[12].diagnostic).toBe("stalled");
    expect(codes(d.runs[12].controls[0].reasons ?? [])).toContain("ratio-overflow");
  });

  it("partial evidence in a run is stall-unknown", () => {
    const partial = [...flat(12), { slot: 13, scenarios: means([800, 800, 800, null]) }];
    const d = stallDiagnostics(partial);
    const a = referenceAdequacy(d, alternating(13));
    expect(stallFacts(d.runs[12], a).stallUnknown.length).toBeGreaterThan(0);
  });

  it("a run that was never diagnosed is stall-unknown", () => {
    const a = adequacy(flat());
    expect(codes(stallFacts(undefined, a).stallUnknown)).toEqual(["diagnostic-not-computed"]);
  });
});

describe("end to end", () => {
  it("an inadequate reference leaves no run usable", () => {
    const hide = (r) => {
      for (const s of r.scenarios) delete s.summary.max.embedMs.mean;
    };
    const edits = Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i, hide]));
    const a = assessSession(loaded("ABBABAABABBA", { edits }));
    expect(a.reference.adequate).toBe(false);
    expect(new Set(labelsOf(a))).toEqual(new Set(["stall-unknown"]));
    expect(a.decision.decision).toBe("stop-review");
  });

  it("a run far above the frozen reference is stalled and its block replaceable", () => {
    const a = assessSession(loaded("ABBABAABABBA", { edits: { 5: embedMeans(5000) } }));
    expect(a.runs[5].usability.label).toBe("stalled");
    expect(a.blocks[1]).toMatchObject({ status: "unusable", replaceable: true });
    expect(a.decision).toMatchObject({ decision: "propose-block", block: 4 });
  });
});
