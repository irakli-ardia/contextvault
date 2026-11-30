import { describe, expect, it } from "vitest";
import { assessSession } from "./ingestion-compare-assess.mjs";
import { deepFreeze, FULL, loaded } from "./ingestion-compare-assess-fixtures.mjs";
import { comparisonEffect, EFFECT_METHOD } from "./ingestion-compare-effect.mjs";
import { A12, withRatios } from "./ingestion-compare-effect-fixtures.mjs";

describe("purity and contract", () => {
  it("never mutates a deep-frozen assessment and is deterministic JSON", () => {
    const a = deepFreeze(withRatios([1.5, 0.8, 1.1]));
    const first = JSON.stringify(comparisonEffect(a));
    expect(JSON.stringify(comparisonEffect(a))).toBe(first);
    expect(JSON.parse(first)).toEqual(comparisonEffect(a));
  });

  it("leaves the assessment unchanged", () => {
    const a = withRatios([1.5, 0.8, 1.1]);
    const copy = structuredClone(a);
    comparisonEffect(a);
    expect(a).toEqual(copy);
  });

  it("is independent of the input order of the session files", () => {
    const l = loaded(A12, {});
    const forward = comparisonEffect(assessSession(l));
    const reversed = comparisonEffect(
      assessSession({ entries: [...l.entries].reverse(), errors: [] }),
    );
    expect(reversed).toEqual(forward);
  });

  it("is independent of the order of runs and blocks in the assessment", () => {
    const a = withRatios([1.5, 0.8, 1.1]);
    const shuffled = { ...a, runs: [...a.runs].reverse(), blocks: [...a.blocks].reverse() };
    expect(comparisonEffect(shuffled)).toEqual(comparisonEffect(a));
  });

  it("states no verdict and authorizes nothing, whatever the outcome", () => {
    const outs = [
      withRatios([1.5, 0.8, 1.1]),
      withRatios([5, 5, 5]),
      assessSession(loaded(FULL.slice(0, 8))),
      null,
    ];
    for (const a of outs) {
      const e = comparisonEffect(a);
      expect(e).toMatchObject({
        approved: false,
        authorizesConclusion: false,
        instrumentation: "uncalibrated",
      });
      expect(e.method).toBe(EFFECT_METHOD);
      expect(Object.keys(e)).not.toContain("verdict");
      expect(Object.keys(e)).not.toContain("winner");
    }
    expect(EFFECT_METHOD.approved).toBe(false);
    expect(Object.isFrozen(EFFECT_METHOD)).toBe(true);
  });
});
