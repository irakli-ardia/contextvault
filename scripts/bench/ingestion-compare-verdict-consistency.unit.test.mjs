import { describe, expect, it } from "vitest";
import { assessSession } from "./ingestion-compare-assess.mjs";
import { deepFreeze, defective, loaded } from "./ingestion-compare-assess-fixtures.mjs";
import { comparisonEffect } from "./ingestion-compare-effect.mjs";
import { A12, withRatios } from "./ingestion-compare-effect-fixtures.mjs";
import { signCounts } from "./ingestion-compare-effect-stats.mjs";
import { candidateVerdict } from "./ingestion-compare-verdict.mjs";
import { sessions } from "./ingestion-compare-verdict-fixtures.mjs";

const up = () => withRatios([1.2, 1.2, 1.2]);
const down = () => withRatios([0.8, 0.8, 0.8]);
const codes = (v) => v.reasons.map((r) => r.code);
const refused = (a, e) => {
  const v = candidateVerdict(a, e);
  expect(v.verdict).toBe("calculation-refused");
  expect(codes(v)).toContain("effect-inconsistent");
  return v;
};
const tampered = (edit) => {
  const e = structuredClone(comparisonEffect(up()));
  edit(e);
  return e;
};

describe("effect must be the one derived from the assessment", () => {
  it("accepts a valid assessment with its own effect", () => {
    const a = up();
    const v = candidateVerdict(a, comparisonEffect(a));
    expect(v.verdict).toBe("increase-supported");
    expect(codes(v)).not.toContain("effect-inconsistent");
  });

  it("refuses an effect from a different real session", () => {
    refused(up(), comparisonEffect(withRatios([1.1, 1.3, 1.2])));
  });

  it("refuses a reversed effect direction", () => {
    refused(up(), comparisonEffect(down()));
    refused(down(), comparisonEffect(up()));
  });

  it("refuses modified block identities", () => {
    refused(
      up(),
      tampered((e) =>
        e.blocks.forEach((b, i) => {
          b.block = 7 + i;
        }),
      ),
    );
  });

  it("refuses duplicate block identities", () => {
    refused(
      up(),
      tampered((e) => (e.blocks = [e.blocks[0], e.blocks[0], e.blocks[0]])),
    );
  });

  it("refuses modified log effects even with matching signCounts", () => {
    const e = tampered((x) => {
      for (const b of x.blocks) b.effect.logEffect = -0.5;
      x.signCounts = signCounts([-0.5, -0.5, -0.5]);
    });
    expect(refused(up(), e).verdict).not.toBe("decrease-supported");
  });

  it("refuses when block usability changed after the effect was calculated", () => {
    const a = up();
    const e = comparisonEffect(a);
    const changed = structuredClone(a);
    changed.blocks[0].status = "unusable";
    refused(changed, e);
  });

  it("refuses an invalid session status with an otherwise clean effect", () => {
    const a = up();
    const e = comparisonEffect(a);
    refused({ ...a, session: { ...a.session, status: "invalid" } }, e);
  });

  it("keeps precedence over deliberately mismatched effects", () => {
    const wrong = comparisonEffect(down());
    for (const [name, verdict] of [
      ["stop-invalid", "invalid-experiment"],
      ["stop-defect", "correctness-failure"],
      ["stop-review", "manual-review-required"],
      ["continue-initial", "session-incomplete"],
      ["stop-inconclusive", "insufficient-evidence"],
    ]) {
      const v = candidateVerdict(sessions[name](), wrong);
      expect(v.verdict).toBe(verdict);
      expect(codes(v)).not.toContain("effect-inconsistent");
    }
  });

  it("supports deep-frozen inputs without mutation", () => {
    const a = deepFreeze(up());
    const e = deepFreeze(comparisonEffect(a));
    expect(candidateVerdict(a, e).verdict).toBe("increase-supported");
  });
});

describe("structural invalidity always yields a tier-1 reason", () => {
  const withStructural = (a, structural) => ({ ...a, structural });

  it("valid=false with no failures", () => {
    const a = up();
    const v = candidateVerdict(
      withStructural(a, { valid: false, failures: [] }),
      comparisonEffect(a),
    );
    expect(v.verdict).toBe("invalid-experiment");
    expect(codes(v)).toContain("structural-invalid");
  });

  it("valid=false with populated failures keeps each failure", () => {
    const v = candidateVerdict(sessions["stop-invalid"](), comparisonEffect(up()));
    expect(v.verdict).toBe("invalid-experiment");
    expect(codes(v)).toEqual(expect.arrayContaining(["structural-invalid", "structural:x"]));
  });

  it("combined with a defect keeps the defect visible", () => {
    const a = assessSession({
      ...loaded(A12, { edits: { 1: (r) => defective(r.scenarios[0]) } }),
      errors: [{ code: "x", detail: "" }],
    });
    const v = candidateVerdict(a, comparisonEffect(a));
    expect(v.verdict).toBe("invalid-experiment");
    expect(codes(v)).toEqual(expect.arrayContaining(["structural-invalid", "run-defect"]));
  });

  it("overrides a favorable effect", () => {
    const a = up();
    const e = comparisonEffect(a);
    expect(e.eligible).toBe(true);
    const v = candidateVerdict(withStructural(a, { valid: false, failures: [] }), e);
    expect(v.verdict).toBe("invalid-experiment");
    expect(codes(v)).not.toContain("all-block-effects-positive");
  });
});
