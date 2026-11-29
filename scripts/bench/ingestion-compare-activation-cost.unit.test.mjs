import { describe, expect, it } from "vitest";
import { CHECKED } from "./ingestion-bench-server-stats-rules.mjs";
import { activationCost, ONCE_PER_ACTIVATION } from "./ingestion-compare-activation-cost.mjs";
import {
  broken,
  four,
  metrics,
  raw,
  reasons,
  total,
} from "./ingestion-compare-activation-cost-support.mjs";
import { changed, fullScenario, makeRun } from "./ingestion-compare-fixtures.mjs";
import { validateResult } from "./ingestion-compare-load.mjs";
import { scenarioMetrics } from "./ingestion-compare-metrics.mjs";
import { CONTROL_SCENARIOS } from "./ingestion-compare-server.mjs";

describe("exact calculation", () => {
  it("divides the summed class totals by the activation count", () => {
    const r = activationCost(four());
    expect(r.scenarios["sequential-max"].x).toBe(35); // 7 classes x 50 ms / 10 activations
    expect(r.y).toBe(35);
  });

  it("takes the mean of the two middle values of four", () => {
    const r = activationCost(four([total(1000), total(10), total(300), total(200)]));
    expect(CONTROL_SCENARIOS.map((n) => r.scenarios[n].x)).toEqual([100, 1, 30, 20]);
    expect(r.y).toBe(25);
  });

  it("keeps a recorded zero", () => {
    const r = activationCost(four([total(0), total(0), total(0), total(0)]));
    expect(r.y).toBe(0);
  });

  it("does not mutate its input", () => {
    const input = four();
    const before = structuredClone(input);
    activationCost(input);
    expect(input).toEqual(before);
  });
});

describe("fail-closed", () => {
  it("reports a missing scenario and no Y", () => {
    const r = activationCost(four().slice(1));
    expect(reasons(r)).toEqual(["scenario-missing"]);
    expect(r.y).toBeNull();
  });

  it("refuses a duplicated scenario name", () => {
    const r = activationCost([...four(), metrics(raw("sequential-max"))]);
    expect(reasons(r)).toEqual(["scenario-duplicate"]);
    expect(r.y).toBeNull();
  });

  it("reports missing server statistics", () => {
    const r = activationCost([
      scenarioMetrics(fullScenario("sequential-max", { serverStats: false })),
      ...four().slice(1),
    ]);
    expect(reasons(r)).toEqual(["server-missing"]);
  });

  it("reports an invalid server status", () => {
    const run = changed(makeRun(), (r) => {
      r.scenarios[0].serverStatements = raw("sequential-max").serverStatements;
      r.scenarios[0].serverStatements.deallocations = 3;
    });
    const v = validateResult(run).server.scenarios["sequential-small"];
    expect(v.status).toBe("invalid");
    const m = scenarioMetrics(raw("sequential-max"), v);
    expect(reasons(activationCost([m]))).toEqual(["server-status-invalid"]);
    expect(reasons(activationCost([scenarioMetrics(raw("sequential-max"))]))).toEqual([
      "server-status-invalid",
    ]);
  });

  it("reports a missing checked class", () => {
    expect(broken((s) => delete s.serverStatements.classes.movePointer)).toEqual(["class-missing"]);
  });

  it("reports a failed or unverified callsMatch", () => {
    const m = metrics(raw("sequential-max"));
    m.server.classes.chunks.callsMatch = false;
    m.server.classes.sections.callsMatch = null;
    expect(reasons(activationCost([m]))).toEqual(["calls-unverified", "calls-mismatch"]);
  });

  it.each(ONCE_PER_ACTIVATION)("refuses %s not called once per activation", (cls) => {
    const m = metrics(raw("sequential-max"));
    m.server.classes[cls].calls = 11;
    m.server.classes[cls].clientCalls = 11;
    expect(reasons(activationCost([m]))).toEqual(["statement-count-mismatch"]);
  });

  it("refuses jobs, completed and activations that differ", () => {
    for (const key of ["jobs", "completed", "activationTransactions"])
      expect(broken((s) => (s[key] = 9))).toEqual(["activation-counts-mismatch"]);
  });

  it("refuses missing activation counts and a zero denominator", () => {
    expect(broken((s) => delete s.jobs)).toEqual(["activation-counts-missing"]);
    expect(
      broken((s) => {
        s.jobs = s.completed = s.activationTransactions = 0;
      }),
    ).toContain("zero-denominator");
  });

  it("refuses missing, negative and overflowing timings", () => {
    const m = metrics(raw("sequential-max"));
    m.server.classes.chunks.totalExecMs = null;
    m.server.classes.sections.totalExecMs = -1;
    expect(reasons(activationCost([m]))).toEqual(["timing-negative", "timing-missing"]);
    const big = metrics(raw("sequential-max"));
    for (const c of CHECKED) big.server.classes[c].totalExecMs = Number.MAX_VALUE;
    expect(reasons(activationCost([big]))).toEqual(["timing-overflow"]);
  });
});

describe("hostile input", () => {
  it.each([undefined, null, 7, "x", {}, [null, 1, "a", []], [{ name: ["sequential-max"] }]])(
    "returns no Y for %j",
    (input) => {
      const r = activationCost(input);
      expect(r.y).toBeNull();
      expect(reasons(r)).toEqual(["scenario-missing"]);
    },
  );

  it.each([["12"], [[12]], [true], [Number.NaN], [Number.POSITIVE_INFINITY]])(
    "does not coerce %j to a number",
    (bad) => {
      const m = metrics(raw("sequential-max"));
      m.server.classes.chunks.totalExecMs = bad;
      m.activations = bad;
      expect(activationCost([m]).scenarios["sequential-max"].x).toBeNull();
    },
  );

  it("ignores inherited properties", () => {
    const m = Object.create(metrics(raw("sequential-max")));
    expect(reasons(activationCost([m]))).toEqual(["scenario-missing"]);
  });
});

describe("compatibility", () => {
  it("does not change what scenarioMetrics extracts", () => {
    const s = raw("sequential-max");
    const before = structuredClone(s);
    const m = metrics(s);
    activationCost([m]);
    expect(s).toEqual(before);
    expect(m.server.status).toBe("valid");
  });

  it("yields no Y for committed legacy shape without server statistics", () => {
    const legacy = CONTROL_SCENARIOS.map((n) =>
      scenarioMetrics(fullScenario(n, { serverStats: false })),
    );
    expect(activationCost(legacy).y).toBeNull();
  });
});
