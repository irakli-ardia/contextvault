import { describe, expect, it } from "vitest";
import { activationCost } from "./ingestion-compare-activation-cost.mjs";
import {
  broken,
  four,
  metrics,
  raw,
  reasons,
} from "./ingestion-compare-activation-cost-support.mjs";

const outcomes = (o) => (s) => (s.transactionOutcomes = o);
const OUTCOMES = "transaction-outcomes-invalid";

describe("transaction outcomes", () => {
  it.each([
    ["real clean shape", { commit: 10 }],
    ["explicit zeros", { commit: 10, rollback: 0, error: 0 }],
    ["more commits than activations", { commit: 40 }],
  ])("accepts %s", (_, value) => {
    const r = activationCost(four([outcomes(value)]));
    expect(reasons(r)).toEqual([]);
    expect(r.y).toBe(35);
  });

  it("reads an absent counter as zero only in the metrics extraction", () => {
    const m = metrics(raw("sequential-max", outcomes({ commit: 10 })));
    expect(m.reliability.transactionOutcomes).toEqual({ commit: 10, rollback: 0, error: 0 });
  });

  it.each([
    ["rollback 1", { commit: 10, rollback: 1 }, ["transaction-rollback"]],
    ["error 1", { commit: 10, error: 1 }, ["transaction-error"]],
    ["rollback string", { commit: 10, rollback: "1" }, [OUTCOMES]],
    ["rollback string zero", { commit: 10, rollback: "0" }, [OUTCOMES]],
    ["error null", { commit: 10, error: null }, [OUTCOMES]],
    ["error boolean", { commit: 10, error: false }, [OUTCOMES]],
    ["error array", { commit: 10, error: [0] }, [OUTCOMES]],
    ["rollback object", { commit: 10, rollback: {} }, [OUTCOMES]],
    ["rollback NaN", { commit: 10, rollback: Number.NaN }, [OUTCOMES]],
    ["rollback infinite", { commit: 10, rollback: Number.POSITIVE_INFINITY }, [OUTCOMES]],
    ["rollback negative", { commit: 10, rollback: -1 }, [OUTCOMES]],
    ["rollback fractional", { commit: 10, rollback: 0.5 }, [OUTCOMES]],
    ["error fractional", { commit: 10, error: 1.5 }, [OUTCOMES]],
    ["missing parent", undefined, [OUTCOMES]],
    ["null parent", null, [OUTCOMES]],
    ["array parent", [10, 0, 0], [OUTCOMES]],
    ["string parent", "commit", [OUTCOMES]],
    ["empty parent", {}, [OUTCOMES]],
    ["missing commit", { rollback: 0, error: 0 }, [OUTCOMES]],
    ["commit string", { commit: "10" }, [OUTCOMES]],
    ["commit null", { commit: null }, [OUTCOMES]],
    ["commit negative", { commit: -10 }, [OUTCOMES]],
    ["commit fractional", { commit: 10.5 }, [OUTCOMES]],
    ["commit below activations", { commit: 9 }, ["commit-count-below-activations"]],
    ["zero commits", { commit: 0 }, ["commit-count-below-activations"]],
  ])("refuses %s", (_, value, expected) => {
    expect(broken(outcomes(value))).toEqual(expected);
    expect(activationCost(four([outcomes(value)])).y).toBeNull();
  });

  it.each([
    ["false", (s) => (s.verification.ok = false), "false"],
    ["missing", (s) => delete s.verification.ok, "missing"],
    ["malformed", (s) => (s.verification.ok = "true"), "missing"],
    ["absent block", (s) => delete s.verification, "missing"],
  ])("refuses verification %s", (_, edit, detail) => {
    const r = activationCost(four([edit]));
    expect(reasons(r)).toEqual(["scenario-unverified"]);
    expect(r.scenarios["sequential-max"].reasons[0].detail).toBe(detail);
    expect(r.y).toBeNull();
  });

  it("refuses an aborted COMMIT whose statement and activation counts all agree", () => {
    const r = activationCost(
      four([
        (s) => {
          s.transactionOutcomes = { commit: 39, rollback: 1 };
          s.verification.ok = false;
        },
      ]),
    );
    expect(reasons(r)).toEqual(["scenario-unverified", "transaction-rollback"]);
    expect(r.scenarios["sequential-max"].x).toBeNull();
    expect(r.y).toBeNull();
  });

  it("separates negative and non-integer activation counts from zero", () => {
    const set = (n) => (s) => {
      s.jobs = s.completed = s.activationTransactions = n;
    };
    expect(broken(set(-2))).toEqual(["activation-count-negative"]);
    expect(broken(set(0))).toEqual(["zero-denominator"]);
    expect(broken(set(2.5))).toEqual(["activation-counts-mismatch"]);
  });

  it("does not mutate its input or throw on hostile outcomes", () => {
    const input = four([outcomes({ commit: 10, rollback: "1", error: { toString: 1 } })]);
    const before = structuredClone(input);
    expect(() => activationCost(input)).not.toThrow();
    expect(input).toEqual(before);
  });

  it("ignores non-control scenarios and input order", () => {
    const extra = metrics(raw("sequential-max", (s) => (s.name = "burst-20-max-c2-r1")));
    const all = [...four(), extra];
    expect(activationCost(all).y).toBe(35);
    expect(activationCost([...all].reverse()).scenarios).toEqual(activationCost(all).scenarios);
  });
});
