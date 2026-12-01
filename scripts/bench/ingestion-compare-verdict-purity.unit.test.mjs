import { describe, expect, it } from "vitest";
import { deepFreeze } from "./ingestion-compare-assess-fixtures.mjs";
import { comparisonEffect } from "./ingestion-compare-effect.mjs";
import { synthetic } from "./ingestion-compare-effect-fixtures.mjs";
import { candidateVerdict } from "./ingestion-compare-verdict.mjs";
import { sessions } from "./ingestion-compare-verdict-fixtures.mjs";

const verdictOf = (a) => candidateVerdict(a, comparisonEffect(a));
const L = Math.log;

describe("fail closed and purity", () => {
  it.each([
    [undefined],
    [null],
    [5],
    ["x"],
    [[]],
    [{}],
    [{ decision: { decision: "bogus" }, runs: [], blocks: [] }],
    [{ decision: { decision: "append-block" }, runs: [], blocks: [] }],
    [{ decision: null, runs: [], blocks: [], structural: { valid: true } }],
    [{ ...synthetic([0.1, 0.2, 0.3]), structural: undefined }],
    [{ ...synthetic([0.1, 0.2, 0.3]), approved: true }],
    [{ ...synthetic([0.1, 0.2, 0.3]), runs: "x" }],
  ])("malformed assessment %#", (a) => {
    const v = candidateVerdict(a, comparisonEffect(synthetic([0.1, 0.2, 0.3])));
    expect(v.verdict).toBe("invalid-experiment");
    expect(v.approved).toBe(false);
  });

  it("an unknown decision code names itself", () => {
    const a = { ...synthetic([0.1, 0.2, 0.3]), decision: { decision: "go" } };
    expect(verdictOf(a).reasons).toContainEqual({ code: "decision-unknown", detail: "go" });
  });

  it("accepts deeply frozen input, is deterministic and mutates nothing", () => {
    for (const make of Object.values(sessions)) {
      const a = make();
      const e = comparisonEffect(a);
      const before = JSON.stringify([a, e]);
      deepFreeze(a);
      deepFreeze(e);
      const first = candidateVerdict(a, e);
      expect(JSON.stringify(candidateVerdict(a, e))).toBe(JSON.stringify(first));
      expect(JSON.stringify([a, e])).toBe(before);
      first.evidence.protocol.decision.decision = "tampered";
      first.limitations.push("x");
      expect(candidateVerdict(a, e).limitations).toHaveLength(6);
      expect(a.decision.decision).not.toBe("tampered");
    }
  });

  it("is total over hostile values", () => {
    const hostile = {
      get decision() {
        throw new Error("boom");
      },
    };
    expect(candidateVerdict(hostile, hostile).verdict).toBe("invalid-experiment");
    expect(candidateVerdict(synthetic([L(1.1), L(1.2), L(1.3)]), () => 1).verdict).toBe(
      "calculation-refused",
    );
  });
});
