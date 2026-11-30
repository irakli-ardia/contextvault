import { describe, expect, it } from "vitest";
import { comparisonEffect } from "./ingestion-compare-effect.mjs";
import { A12, sessionWithY, synthetic, withY } from "./ingestion-compare-effect-fixtures.mjs";
import { signFlip } from "./ingestion-compare-effect-stats.mjs";

const base = () => synthetic([0.1, 0.2, 0.3]);
const reasonCodes = (e, i = 0) => e.blocks[i].reasons.map((r) => r.code);
const describeY = (y) => String(Object.is(y, -0) ? "-0" : (JSON.stringify(y) ?? y));
const noBadNumbers = (e) => expect(JSON.stringify(e)).not.toMatch(/NaN|Infinity/);

describe("invalid Y", () => {
  const cases = [
    [0, "y-not-positive"],
    [-0, "y-not-positive"],
    [-5, "y-not-positive"],
    [Number.NaN, "y-not-finite"],
    [Number.POSITIVE_INFINITY, "y-not-finite"],
    [Number.NEGATIVE_INFINITY, "y-not-finite"],
    ["35", "y-not-a-number"],
    [{ valueOf: () => 35 }, "y-not-a-number"],
    [[35], "y-not-a-number"],
    [null, "y-missing"],
    [undefined, "y-missing"],
  ];
  for (const [y, code] of cases) {
    it(`refuses ${String(code)} for ${describeY(y)}`, () => {
      const e = comparisonEffect(withY(base(), 1, y));
      expect(reasonCodes(e)).toEqual([code]);
      expect(e.blocks[0].effect).toBeNull();
      expect(e.blocks[0].runs[0].y).toBe(typeof y === "number" && Number.isFinite(y) ? y : null);
      expect(e.eligible).toBe(false);
      expect(e.primary).toBeNull();
      noBadNumbers(e);
    });
  }

  it("does not touch the other blocks", () => {
    const e = comparisonEffect(withY(base(), 1, 0));
    expect(e.blocks[1].effect).not.toBeNull();
    expect(e.blocks[2].effect).not.toBeNull();
  });
});

describe("extreme finite Y", () => {
  it("handles values near the double limits without intermediate overflow", () => {
    const a = base();
    // All four Y at 1e308: ln-difference is 0, whereas a ratio of sums would overflow.
    for (const r of a.runs.slice(0, 4)) r.evidence.activationCost.y = 1e308;
    const e = comparisonEffect(a);
    expect(e.blocks[0].effect).toMatchObject({ logEffect: 0, ratio: 1 });
    noBadNumbers(e);
  });

  it("handles subnormal values", () => {
    const a = base();
    const [a1, b1, b2, a2] = a.runs.slice(0, 4);
    for (const r of [a1, a2]) r.evidence.activationCost.y = 5e-324;
    for (const r of [b1, b2]) r.evidence.activationCost.y = 1e-323;
    const e = comparisonEffect(a);
    expect(e.blocks[0].effect.logEffect).toBeCloseTo(Math.log(2), 12);
    expect(e.blocks[0].effect.ratio).toBeCloseTo(2, 12);
  });

  it("a huge B against a subnormal A overflows the ratio and is refused, not emitted", () => {
    const a = base();
    const [a1, b1, b2, a2] = a.runs.slice(0, 4);
    for (const r of [a1, a2]) r.evidence.activationCost.y = 5e-324;
    for (const r of [b1, b2]) r.evidence.activationCost.y = 1.7e308;
    const e = comparisonEffect(a);
    expect(reasonCodes(e)).toEqual(["ratio-out-of-range"]);
    expect(e.blocks[0].effect).toBeNull();
    expect(e.eligible).toBe(false);
    noBadNumbers(e);
  });

  it("a subnormal B against a huge A underflows the ratio and is refused", () => {
    const a = base();
    const [a1, b1, b2, a2] = a.runs.slice(0, 4);
    for (const r of [a1, a2]) r.evidence.activationCost.y = 1.7e308;
    for (const r of [b1, b2]) r.evidence.activationCost.y = 5e-324;
    expect(reasonCodes(comparisonEffect(a))).toEqual(["ratio-out-of-range"]);
  });

  it("a large but representable ratio survives", () => {
    const a = base();
    const [a1, b1, b2, a2] = a.runs.slice(0, 4);
    for (const r of [a1, a2]) r.evidence.activationCost.y = 1e-100;
    for (const r of [b1, b2]) r.evidence.activationCost.y = 1e100;
    const e = comparisonEffect(a);
    expect(e.blocks[0].effect.logEffect).toBeCloseTo(200 * Math.LN10, 8);
    expect(Number.isFinite(e.blocks[0].effect.ratio)).toBe(true);
  });
});

describe("invalid block shapes", () => {
  const edit = (fn) => {
    const a = base();
    fn(a);
    return comparisonEffect(a);
  };

  it("a missing run", () => {
    const e = edit((a) => a.runs.splice(1, 1));
    expect(reasonCodes(e)).toContain("block-run-count");
    expect(e.blocks[0].effect).toBeNull();
  });

  it("a duplicated run", () => {
    const e = edit((a) => a.runs.push(structuredClone(a.runs[1])));
    expect(reasonCodes(e)).toContain("block-run-count");
    expect(reasonCodes(e)).toContain("duplicate-position");
  });

  it("duplicate positions with four runs", () => {
    const e = edit((a) => (a.runs[3].position = 2));
    expect(reasonCodes(e)).toContain("duplicate-position");
    expect(e.blocks[0].effect).toBeNull();
  });

  it("incorrect arm orientation", () => {
    for (const arms of ["ABAB", "AABB", "BBAA", "AAAA", "BABA"]) {
      const e = edit((a) => {
        for (const [i, arm] of arms.split("").entries()) a.runs[i].arm = arm;
      });
      expect(reasonCodes(e)).toEqual(["unsupported-orientation"]);
      expect(e.blocks[0].effect).toBeNull();
    }
  });

  it("incorrect positions", () => {
    const e = edit((a) => {
      for (const [i, r] of a.runs.slice(0, 4).entries()) r.position = i + 2;
    });
    expect(reasonCodes(e)).toContain("invalid-position");
    expect(e.blocks[0].effect).toBeNull();
    const f = edit((a) => (a.runs[0].position = "1"));
    expect(f.blocks[0].effect).toBeNull();
  });

  it("an unknown arm label", () => {
    const e = edit((a) => (a.runs[0].arm = "C"));
    expect(reasonCodes(e)).toEqual(["unsupported-orientation"]);
  });
});

describe("malformed assessments", () => {
  const malformed = [
    null,
    undefined,
    1,
    "x",
    [],
    {},
    { runs: [], blocks: "x" },
    { runs: "x", blocks: [] },
    { runs: [], blocks: [] },
    { runs: [null, 1], blocks: [null, 1, {}, { block: "a" }] },
    { runs: [null], blocks: [{ block: 1, status: "usable" }], decision: null },
  ];
  it("never throws, never pools and never emits a bad number", () => {
    for (const a of malformed) {
      const e = comparisonEffect(a);
      expect(e.eligible).toBe(false);
      expect(e.primary).toBeNull();
      expect(e.authorizesConclusion).toBe(false);
      noBadNumbers(e);
    }
  });
});

describe("duplicate block identities", () => {
  it("a repeated block number refuses, is never pooled twice and keeps every entry", () => {
    const s = base();
    const e = comparisonEffect({ ...s, blocks: [...s.blocks, structuredClone(s.blocks[0])] });
    expect(e.eligible).toBe(false);
    expect(e.eligibilityReasons).toEqual([{ code: "duplicate-block", detail: "block 1" }]);
    expect(e.blocks.map((b) => b.block)).toEqual([1, 1, 2, 3]);
    for (const k of ["primary", "interval", "signFlip", "sensitivity"]) expect(e[k]).toBeNull();
  });

  it("each repeated number is reported once per extra copy", () => {
    const s = base();
    const dup = [s.blocks[1], s.blocks[1], s.blocks[2], s.blocks[2]].map((b) => structuredClone(b));
    const e = comparisonEffect({ ...s, blocks: [s.blocks[0], ...dup] });
    expect(e.eligibilityReasons.map((r) => r.detail)).toEqual(["block 2", "block 3"]);
  });
});

describe("Y = 0 through the real assessment", () => {
  it("B2 keeps the run usable but no effect or estimate is produced", () => {
    const a = sessionWithY(A12, (_l, i) => (i === 1 ? 0 : 1));
    expect(a.decision.decision).toBe("stop-complete");
    expect(a.runs[1].usability.label).toBe("usable");
    expect(a.blocks[0].status).toBe("usable");
    const e = comparisonEffect(a);
    expect(e.eligible).toBe(false);
    expect(e.primary).toBeNull();
    expect(e.blocks[0].effect).toBeNull();
    expect(e.blocks[0].reasons).toEqual([{ code: "y-not-positive", detail: "position 2" }]);
    expect(e.eligibilityReasons).toEqual([
      { code: "usable-block-effect-unavailable", detail: "block 1" },
    ]);
  });
});

describe("sign-flip floating-point ties", () => {
  it("0.1 + 0.2 - 0.3 ties with zero under the tolerance: one-sided p = 5/8", () => {
    // Real sums over the 8 assignments: 0, 0, 0.6, 0.2, 0.4 are >= the observed 0, so 5/8. In floats
    // the observed sum is 5.5e-17 and the all-flipped one is -5.5e-17, so a strict comparison gives
    // 4/8; the 1e-12 tolerance restores the tie (a conservative numerical approximation).
    const s = signFlip([0.1, 0.2, -0.3]);
    expect(s.oneSidedP).toBe(5 / 8);
    expect(s.twoSidedP).toBe(1);
  });
});
