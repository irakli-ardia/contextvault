import { describe, expect, it } from "vitest";
import { assessSession } from "./ingestion-compare-assess.mjs";
import { defective, loaded, retried } from "./ingestion-compare-assess-fixtures.mjs";
import { comparisonEffect } from "./ingestion-compare-effect.mjs";
import { A12, synthetic, withRatios, withY } from "./ingestion-compare-effect-fixtures.mjs";
import { candidateVerdict } from "./ingestion-compare-verdict.mjs";
import { sessions } from "./ingestion-compare-verdict-fixtures.mjs";

const verdictOf = (a) => candidateVerdict(a, comparisonEffect(a));
const codes = (v) => v.reasons.map((r) => r.code);

describe("every actual B2 decision maps to one verdict", () => {
  it.each([
    ["stop-invalid", "invalid-experiment", "stop-invalid"],
    ["stop-defect", "correctness-failure", "stop-defect"],
    ["stop-review", "manual-review-required", "stop-review"],
    ["unauthorized-block", "manual-review-required", "stop-review"],
    ["continue-initial", "session-incomplete", "continue-initial"],
    ["complete-block", "session-incomplete", "complete-block"],
    ["propose-block", "session-incomplete", "propose-block"],
    ["stop-inconclusive", "insufficient-evidence", "stop-inconclusive"],
    ["stop-complete", "increase-supported", "stop-complete"],
  ])("%s -> %s", (name, verdict, decision) => {
    const a = sessions[name]();
    expect(a.decision.decision).toBe(decision);
    const v = verdictOf(a);
    expect(v.verdict).toBe(verdict);
    expect(v.eligibility.decision).toBe(decision);
  });

  it("unauthorized-block is named in the reasons", () => {
    expect(codes(verdictOf(sessions["unauthorized-block"]()))).toContain("unauthorized-block");
  });
});

describe("precedence", () => {
  const clean = withRatios([1.2, 1.2, 1.2]);
  const cleanEffect = comparisonEffect(clean);

  it("an eligible effect never hides a structural failure, defect or review", () => {
    expect(cleanEffect.eligible).toBe(true);
    for (const [name, verdict] of [
      ["stop-invalid", "invalid-experiment"],
      ["stop-defect", "correctness-failure"],
      ["stop-review", "manual-review-required"],
      ["continue-initial", "session-incomplete"],
      ["stop-inconclusive", "insufficient-evidence"],
    ]) {
      const v = candidateVerdict(sessions[name](), cleanEffect);
      expect(v.verdict).toBe(verdict);
      expect(v.eligibility.effectEligible).toBe(true);
    }
  });

  it("a defect keeps every other reason, including the unresolved run", () => {
    const a = assessSession(
      loaded(A12, {
        edits: { 1: (r) => defective(r.scenarios[0]), 5: (r) => retried(r.scenarios[0]) },
      }),
    );
    const v = verdictOf(a);
    expect(v.verdict).toBe("correctness-failure");
    expect(codes(v)).toEqual(expect.arrayContaining(["decision-stop-defect", "run-defect"]));
    expect(codes(v)).toContain("run-unresolved");
  });

  it("an inconsistent eligible effect on an incomplete session is never directional", () => {
    const v = candidateVerdict(sessions["continue-initial"](), cleanEffect);
    expect(v.verdict).toBe("session-incomplete");
    expect(codes(v)).not.toContain("all-block-effects-positive");
  });
});

describe("calculation refused", () => {
  const base = () => synthetic([0.1, 0.2, 0.3]);
  const refused = (a, ...rest) => {
    const v = candidateVerdict(a, rest.length ? rest[0] : comparisonEffect(a));
    expect(v.verdict).toBe("calculation-refused");
    return codes(v);
  };

  it.each([
    ["missing effect", () => [base(), null], "effect-missing"],
    ["malformed effect", () => [base(), {}], "effect-malformed"],
    ["non-object effect", () => [base(), "x"], "effect-missing"],
    [
      "effect with approval flags",
      () => [base(), { ...comparisonEffect(base()), approved: true }],
      "effect-malformed",
    ],
    [
      "inadequate reference",
      () => [{ ...base(), reference: { adequate: false } }],
      "effect:reference-inadequate",
    ],
    ["Y = 0", () => [withY(base(), 1, 0)], "effect:usable-block-effect-unavailable"],
    ["Y negative", () => [withY(base(), 1, -5)], "effect:usable-block-effect-unavailable"],
    ["Y missing", () => [withY(base(), 1, null)], "effect:usable-block-effect-unavailable"],
    ["two usable blocks", () => [synthetic([0.1, 0.2])], "effect:too-few-usable-blocks"],
    [
      "invalid session",
      () => [{ ...base(), session: { status: "invalid" } }],
      "effect:session-not-valid",
    ],
  ])("%s", (_n, make, code) => {
    expect(refused(...make())).toContain(code);
  });

  it("a stripped inference is refused, not inconclusive", () => {
    for (const k of ["primary", "interval", "signFlip", "signCounts"]) {
      const e = { ...comparisonEffect(base()), [k]: null };
      const c = refused(base(), e);
      expect(c.some((x) => x === "inference-missing" || x.includes("inconsistent"))).toBe(true);
    }
  });

  it("an effect whose usable block has no effect value is refused", () => {
    const e = structuredClone(comparisonEffect(base()));
    e.blocks[0].effect = null;
    expect(refused(base(), e)).toContain("block-effect-missing");
  });

  it("a real session whose reference is inadequate refuses", () => {
    const a = { ...sessions["stop-complete"](), reference: { adequate: false } };
    expect(refused(a)).toContain("reference-inadequate");
  });
});

describe("directional rule", () => {
  it.each([
    [[0.1, 0.2, 0.3], "increase-supported"],
    [[-0.1, -0.2, -0.3], "decrease-supported"],
    [[0.1, -0.2, 0.3], "statistically-inconclusive"],
    [[0.1, 0, 0.3], "statistically-inconclusive"],
    [[-0.1, 0, -0.3], "statistically-inconclusive"],
    [[0, 0, 0], "statistically-inconclusive"],
  ])("%j -> %s", (logs, verdict) => {
    expect(verdictOf(synthetic(logs)).verdict).toBe(verdict);
  });

  it("real sessions: increase, decrease, mixed, one zero and all zero", () => {
    const real = (r) => verdictOf(withRatios(r)).verdict;
    expect(real([1.2, 1.3, 1.1])).toBe("increase-supported");
    expect(real([0.8, 0.7, 0.9])).toBe("decrease-supported");
    expect(real([1.5, 0.8, 1.1])).toBe("statistically-inconclusive");
    expect(real([1.2, 1, 1.2])).toBe("statistically-inconclusive");
    expect(real([1, 1, 1])).toBe("statistically-inconclusive");
  });

  it("an inconclusive result keeps the per-block signs", () => {
    const v = verdictOf(withRatios([1.5, 0.8, 1.1]));
    expect(v.evidence.descriptive.perBlock.map((b) => b.sign)).toEqual([1, -1, 1]);
    expect(codes(v)).toEqual(["mixed-or-zero-block-effects"]);
  });
});

describe("statistical honesty", () => {
  const v = verdictOf(withRatios([1.2, 1.2, 1.2]));

  it("reports 75% nominal coverage and a minimum two-sided p of 0.25", () => {
    expect(v.evidence.inference.interval.nominalCoverage).toBe(0.75);
    expect(v.evidence.inference.signFlip.minAttainableTwoSidedP).toBe(0.25);
    expect(v.evidence.inference.signFlip.twoSidedP).toBe(0.25);
    expect(v.evidence.inference.signFlip.assignments).toBe(8);
    expect(v.evidence.descriptive.usableBlocks).toBe(3);
  });

  it("claims no significance, evaluates no R3 limit and approves nothing", () => {
    expect(v.evidence.inference).toMatchObject({
      conventionalSignificanceClaimed: false,
      r3LimitEvaluated: false,
    });
    expect(v.limitations.join(" ")).toMatch(/75%/);
    expect(v.limitations.join(" ")).toMatch(/0\.25/);
    expect(v.limitations.join(" ")).toMatch(/R3/);
    const text = JSON.stringify(v).toLowerCase();
    for (const w of ["winner", "acceptable", "production-ready"]) expect(text).not.toContain(w);
  });

  it("never depends on p-values: an extreme effect gets the same verdict", () => {
    expect(verdictOf(withRatios([50, 60, 70])).verdict).toBe("increase-supported");
  });

  it("every output is a proposed, unapproved, uncalibrated candidate", () => {
    for (const make of Object.values(sessions)) {
      const out = verdictOf(make());
      expect(out).toMatchObject({
        classification: "proposed-r12-candidate",
        approved: false,
        authorizesConclusion: false,
        instrumentation: "uncalibrated",
      });
    }
  });
});

describe("evidence layers", () => {
  it("keeps reliability evidence of a failing run", () => {
    const a = sessions["stop-review"]();
    const p = verdictOf(a).evidence.protocol;
    expect(p.arms).toEqual(a.arms);
    expect(p.runs).toHaveLength(12);
    expect(p.runs[1].label).toBe("unresolved");
    expect(p.runs[1].reasons.some((r) => r.startsWith("unresolved:"))).toBe(true);
    expect(p.runs[1].standing).toBe(a.runs[1].evidence.standing);
    expect(p.blocks[0]).toMatchObject({ block: 1, reviewRequired: true });
    expect(p.decision).toEqual(a.decision);
  });

  it("keeps effect refusal reasons and descriptive effects of an ineligible session", () => {
    const a = { ...withRatios([1.2, 1.2, 1.2]), reference: { adequate: false } };
    const v = verdictOf(a);
    expect(v.eligibility.effectReasons).toContain("reference-inadequate");
    expect(v.evidence.descriptive.perBlock.map((b) => b.sign)).toEqual([1, 1, 1]);
    expect(v.evidence.inference.signFlip).toBeNull();
  });
});
