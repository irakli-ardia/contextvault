import { describe, expect, it } from "vitest";
import { assessSession } from "./ingestion-compare-assess.mjs";
import {
  defective,
  embedMeans,
  FULL,
  loaded,
  retried,
} from "./ingestion-compare-assess-fixtures.mjs";
import { comparisonEffect } from "./ingestion-compare-effect.mjs";
import {
  A12,
  BASE_Y,
  sessionWithY,
  synthetic,
  withRatios,
} from "./ingestion-compare-effect-fixtures.mjs";

const close = (actual, expected) => expect(actual).toBeCloseTo(expected, 10);
const L = Math.log;
const codes = (e) => e.eligibilityReasons.map((r) => r.code);

describe("primary estimate", () => {
  it("a clean 12-run session is eligible and carries every block", () => {
    const e = comparisonEffect(assessSession(loaded(A12)));
    expect(e).toMatchObject({ eligible: true, eligibilityReasons: [] });
    expect(e.blocks.map((b) => [b.block, b.orientation, b.usable])).toEqual([
      [1, "ABBA", true],
      [2, "BAAB", true],
      [3, "ABBA", true],
    ]);
    expect(e.blocks[0].runs.map((r) => r.y)).toEqual([BASE_Y, BASE_Y, BASE_Y, BASE_Y]);
  });

  it("B = 1.2 x A in every block gives ratio 1.2 and the exact interval", () => {
    const e = comparisonEffect(withRatios([1.2, 1.2, 1.2]));
    close(e.primary.ratio, 1.2);
    close(e.primary.meanRatio, 1.2);
    close(e.primary.medianLog, L(1.2));
    expect(e.primary.k).toBe(3);
    close(e.interval.lowerRatio, 1.2);
    close(e.interval.upperRatio, 1.2);
    expect(e.interval.nominalCoverage).toBe(0.75);
    expect(e.signCounts).toEqual({ positive: 3, negative: 0, zero: 0 });
    expect(e.signFlip).toMatchObject({ assignments: 8, oneSidedP: 1 / 8, twoSidedP: 2 / 8 });
  });

  it("identical A and B give exactly zero, ratio 1 and no direction", () => {
    const e = comparisonEffect(assessSession(loaded(A12)));
    expect(e.primary).toMatchObject({ medianLog: 0, ratio: 1, meanLog: 0, meanRatio: 1 });
    expect(e.blocks.every((b) => b.effect.logEffect === 0 && b.effect.direction === 0)).toBe(true);
    expect(e.signCounts).toEqual({ positive: 0, negative: 0, zero: 3 });
    expect(e.signFlip.oneSidedP).toBe(1);
    expect(e.signFlip.twoSidedP).toBe(1);
  });

  it("mixed effects: median is the middle block, mean is the geometric mean", () => {
    const e = comparisonEffect(withRatios([1.5, 0.8, 1.1]));
    close(e.primary.medianLog, L(1.1));
    close(e.primary.ratio, 1.1);
    close(e.primary.meanLog, (L(1.5) + L(0.8) + L(1.1)) / 3);
    close(e.primary.meanRatio, (1.5 * 0.8 * 1.1) ** (1 / 3));
    close(e.interval.lowerRatio, 0.8);
    close(e.interval.upperRatio, 1.5);
    expect(e.signCounts).toEqual({ positive: 2, negative: 1, zero: 0 });
    expect(e.blocks.map((b) => b.effect.direction)).toEqual([1, -1, 1]);
  });

  it("a multiplicative drift across positions cancels within a block", () => {
    const drift = 1.05;
    const a = sessionWithY(A12, (l, i) => drift ** (i % 4) * (l === "B" ? 1.2 : 1));
    for (const b of comparisonEffect(a).blocks) close(b.effect.ratio, 1.2);
  });

  it("an extreme block outlier moves the mean but not the median", () => {
    const e = comparisonEffect(withRatios([1.2, 1.2, 1000]));
    close(e.primary.ratio, 1.2);
    close(e.primary.meanRatio, (1.2 * 1.2 * 1000) ** (1 / 3));
    close(e.interval.upperRatio, 1000);
  });

  it("the median of 3, 4 and 5 blocks and the nominal coverage match hand values", () => {
    const cases = [
      { logs: [0.3, -0.1, 0.2], median: 0.2, coverage: 0.75 },
      { logs: [0.4, 0.1, -0.3, 0.2], median: 0.15, coverage: 0.875 },
      { logs: [0.5, -0.4, 0.1, 0.3, 0.2], median: 0.2, coverage: 0.9375 },
    ];
    for (const c of cases) {
      const e = comparisonEffect(synthetic(c.logs));
      close(e.primary.medianLog, c.median);
      expect(e.primary.k).toBe(c.logs.length);
      expect(e.interval.nominalCoverage).toBe(c.coverage);
      close(e.interval.lowerRatio, Math.exp(Math.min(...c.logs)));
      close(e.interval.upperRatio, Math.exp(Math.max(...c.logs)));
      expect(e.signFlip.assignments).toBe(2 ** c.logs.length);
      expect(e.signFlip.minAttainableOneSidedP).toBe(1 / 2 ** c.logs.length);
      expect(e.signFlip.minAttainableTwoSidedP).toBe(2 / 2 ** c.logs.length);
    }
  });

  it("exact sign-flip p-values equal the hand enumeration", () => {
    // logs 3, -1, 1: sums over all 8 sign choices are 5,3,3,1,-1,-3,-3,-5 -> one-sided 3/8, |sum|>=3 6/8.
    const e = comparisonEffect(synthetic([3, -1, 1]));
    expect(e.signFlip).toMatchObject({ oneSidedP: 3 / 8, twoSidedP: 6 / 8 });
    const all = comparisonEffect(synthetic([1, 2, 3]));
    expect(all.signFlip).toMatchObject({ oneSidedP: 1 / 8, twoSidedP: 2 / 8 });
    const neg = comparisonEffect(synthetic([-1, -2, -3]));
    expect(neg.signFlip).toMatchObject({ oneSidedP: 1, twoSidedP: 2 / 8 });
  });
});

describe("ineligible sessions", () => {
  const sessions = {
    "continue-initial": () => assessSession(loaded(FULL.slice(0, 8))),
    "propose-block": () => assessSession(loaded(A12, { gaps: { 5: 60 } })),
    "complete-block": () => assessSession(loaded(FULL.slice(0, 14), { gaps: { 5: 60 } })),
    "stop-review": () =>
      assessSession(loaded(A12, { edits: { 1: (r) => retried(r.scenarios[0]) } })),
    "stop-defect": () =>
      assessSession(loaded(A12, { edits: { 1: (r) => defective(r.scenarios[0]) } })),
    "stop-invalid": () => assessSession(loaded("AABBABAABABB")),
  };

  for (const [name, make] of Object.entries(sessions)) {
    it(`${name} produces no pooled output but keeps decision reasons`, () => {
      const a = make();
      expect(a.decision.decision).toBe(name);
      const e = comparisonEffect(a);
      expect(e.eligible).toBe(false);
      expect(codes(e)).toContain("decision-not-stop-complete");
      expect(e.eligibilityReasons[0].detail).toBe(name);
      for (const k of ["primary", "interval", "signCounts", "signFlip", "sensitivity"])
        expect(e[k]).toBeNull();
    });
  }

  it("stop-inconclusive, invalid structure, inadequate reference and invalid session refuse", () => {
    const base = synthetic([0.1, 0.2, 0.3]);
    const cases = [
      ["decision-not-stop-complete", { decision: { decision: "stop-inconclusive" } }],
      ["structure-invalid", { structural: { valid: false, failures: [] } }],
      ["reference-inadequate", { reference: { adequate: false } }],
      ["session-not-valid", { session: { status: "invalid" } }],
    ];
    for (const [code, patch] of cases) {
      const e = comparisonEffect({ ...base, session: { status: "valid" }, ...patch });
      expect(codes(e)).toContain(code);
      expect(e.primary).toBeNull();
    }
  });

  it("fewer than 3 usable blocks and an unavailable effect refuse", () => {
    const two = synthetic([0.1, 0.2]);
    expect(codes(comparisonEffect(two))).toContain("too-few-usable-blocks");
    const bad = synthetic([0.1, 0.2, 0.3]);
    bad.runs[0].evidence.activationCost.y = 0;
    const e = comparisonEffect(bad);
    expect(codes(e)).toEqual(["usable-block-effect-unavailable"]);
    expect(e.blocks[0].effect).toBeNull();
    expect(e.blocks[0].reasons.map((r) => r.code)).toEqual(["y-not-positive"]);
  });
});

describe("sensitivity", () => {
  const stalled = () =>
    sessionWithY(FULL.slice(0, 16), (l, i) => (l === "B" ? [1.2, 3, 1.2, 1.2][i >> 2] : 1), {
      edits: { 4: embedMeans(5000) },
    });

  it("a stalled block is excluded from the primary estimate but kept descriptively", () => {
    const a = stalled();
    expect(a.blocks[1].labels).toContain("stalled");
    const e = comparisonEffect(a);
    expect(e.eligible).toBe(true);
    expect(e.blocks.map((b) => b.usable)).toEqual([true, false, true, true]);
    expect(e.primary.k).toBe(3);
    close(e.primary.ratio, 1.2);
    expect(e.blocks[1].exclusion.labels).toContain("stalled");
    expect(e.blocks[1].exclusion.runReasons.some((r) => r.includes("stalled:"))).toBe(true);
    close(e.blocks[1].effect.ratio, 3);
    expect(e.sensitivity).toMatchObject({
      descriptiveOnly: true,
      includedBlocks: [1, 3, 4],
      blocksWithEffect: [1, 2, 3, 4],
    });
    expect(e.sensitivity.excludedCompleteBlocks.map((b) => b.block)).toEqual([2]);
    close(e.sensitivity.estimate.ratio, 1.2);
    close(e.sensitivity.estimate.meanRatio, (1.2 ** 3 * 3) ** 0.25);
    expect(e.sensitivity.estimate.k).toBe(4);
  });

  it("a timing-excluded block is separated the same way", () => {
    const a = sessionWithY(
      FULL.slice(0, 16),
      (l, i) => (l === "B" ? [1.2, 0.5, 1.2, 1.4][i >> 2] : 1),
      {
        gaps: { 5: 60 },
      },
    );
    const e = comparisonEffect(a);
    expect(e.eligible).toBe(true);
    expect(e.blocks[1].exclusion.runReasons.some((r) => r.includes("timing:"))).toBe(true);
    close(e.primary.ratio, 1.2);
    close(e.sensitivity.estimate.medianLog, (L(1.2) + L(1.2)) / 2);
    close(e.sensitivity.excludedCompleteBlocks[0].effect.ratio, 0.5);
  });

  it("a clean session has an empty exclusion list", () => {
    const e = comparisonEffect(withRatios([1.2, 1.1, 1.3]));
    expect(e.sensitivity.excludedCompleteBlocks).toEqual([]);
    expect(e.blocks.every((b) => b.exclusion === null)).toBe(true);
  });
});
