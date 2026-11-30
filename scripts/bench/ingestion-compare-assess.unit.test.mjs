import { describe, expect, it } from "vitest";
import { assessSession } from "./ingestion-compare-assess.mjs";
import {
  codes,
  deepFreeze,
  embedMeans,
  FULL,
  labelsOf,
  loaded,
  retried,
  withExtra,
} from "./ingestion-compare-assess-fixtures.mjs";

const A12 = FULL.slice(0, 12);

describe("session decisions", () => {
  it("a clean 12-run session is complete", () => {
    const a = assessSession(loaded(A12));
    expect(a.decision).toMatchObject({ decision: "stop-complete", usableBlocks: 3 });
    expect(a).toMatchObject({ approved: false, authorizesExecution: false });
    expect(a.protocol.approved).toBe(false);
  });

  it("fewer than 12 runs are pending and continue the initial session", () => {
    const a = assessSession(loaded(FULL.slice(0, 8)));
    expect(new Set(labelsOf(a))).toEqual(new Set(["pending"]));
    expect(a.decision.decision).toBe("continue-initial");
    expect(a.structural.valid).toBe(true);
  });

  it("pending does not hide an unresolved run in a short session", () => {
    const a = assessSession(
      loaded(FULL.slice(0, 8), { edits: { 1: (r) => retried(r.scenarios[0]) } }),
    );
    expect(a.runs[1].usability.label).toBe("unresolved");
    expect(a.runs[1].usability.reasons.pending).toHaveLength(1);
    expect(a.decision.decision).toBe("stop-review");
  });

  it("a replaceable block leads to a proposal, never an execution", () => {
    const a = assessSession(loaded(A12, { gaps: { 5: 60 } }));
    expect(a.decision).toMatchObject({ decision: "propose-block", block: 4, approved: false });
    expect(a.decision.authorizesExecution).toBe(false);
  });

  it("an incomplete appended block is completed, not authorized", () => {
    const a = assessSession(loaded(FULL.slice(0, 14), { gaps: { 5: 60 } }));
    expect(a.decision).toMatchObject({ decision: "complete-block", block: 4 });
    expect(a.decision.authorizesExecution).toBe(false);
  });

  it("a complete appended block after stop-complete is unauthorized", () => {
    const a = assessSession(loaded(FULL.slice(0, 16)));
    expect(a.decision).toMatchObject({ decision: "stop-review", reason: "unauthorized-block" });
  });

  it("an appended block that was proposed is evaluated, up to block 5", () => {
    const a = assessSession(loaded(FULL, { gaps: { 5: 60, 9: 60 } }));
    expect(a.blocks).toHaveLength(5);
    expect(a.decision).toMatchObject({ decision: "stop-complete", usableBlocks: 3 });
    expect(a.decision.block).toBeUndefined();
  });

  it("a complete proposed block 4 leads to a block 5 proposal at two usable blocks", () => {
    const a = assessSession(loaded(FULL.slice(0, 16), { gaps: { 5: 60, 9: 60 } }));
    expect(a.decision).toMatchObject({ decision: "propose-block", block: 5 });
  });

  it("does not look at the activation cost difference between arms", () => {
    // Arm B (stored-tsv) statements cost 100x more; counts, outcomes, timing and stalls are alike.
    const costlier = (r) => {
      for (const s of r.scenarios)
        for (const c of Object.values(s.serverStatements.classes)) c.totalExecMs *= 100;
    };
    const edits = Object.fromEntries(
      FULL.slice(0, 16)
        .split("")
        .flatMap((l, i) => (l === "B" ? [[i, costlier]] : [])),
    );
    for (const gaps of [{}, { 5: 60, 9: 60 }]) {
      const base = assessSession(loaded(FULL.slice(0, 16), { gaps }));
      const slow = assessSession(loaded(FULL.slice(0, 16), { gaps, edits }));
      const y = (a, i) => a.runs[i].evidence.activationCost.y;
      expect(y(slow, 1)).toBeGreaterThan(y(base, 1) * 50);
      expect(y(slow, 0)).toBe(y(base, 0));
      expect(labelsOf(slow)).toEqual(labelsOf(base));
      expect(slow.runs.map((r) => r.evidence.stall)).toEqual(
        base.runs.map((r) => r.evidence.stall),
      );
      expect(slow.runs.map((r) => r.evidence.timing)).toEqual(
        base.runs.map((r) => r.evidence.timing),
      );
      expect(slow.blocks.map((b) => b.status)).toEqual(base.blocks.map((b) => b.status));
      expect(slow.structural).toEqual(base.structural);
      expect(slow.decision).toEqual(base.decision);
    }
  });
});

describe("evidence preservation", () => {
  it("keeps every reason of a run whatever label wins", () => {
    const edit = (r) => {
      withExtra(retried)(r);
      embedMeans(5000)(r);
    };
    const a = assessSession(loaded(A12, { edits: { 6: edit }, gaps: { 6: 60 } }));
    const run = a.runs[6];
    expect(run.usability.label).toBe("unresolved");
    expect(run.usability.reasons.timing).toHaveLength(1);
    expect(run.usability.reasons.stalled).toHaveLength(1);
    expect(run.evidence.timing.failures).toHaveLength(1);
    expect(run.evidence.stall.diagnostic).toBe("stalled");
  });

  it("records outcomes, job events, verification and missing evidence per run", () => {
    const a = assessSession(loaded(A12));
    const e = a.runs[0].evidence;
    expect(e.standing).toBe("valid");
    expect(e.server).toEqual({ enabled: true, issues: [] });
    expect(e.activationCost.y).toBeGreaterThan(0);
    expect(e.scenarios).toHaveLength(4);
    expect(e.scenarios[0]).toMatchObject({
      verified: true,
      transactionOutcomes: { commit: 10 },
      jobEvents: { total: 10, processed: 10, retry: 0 },
    });
    expect(e.missing).toEqual([]);
  });

  it("lists missing evidence", () => {
    const l = loaded(A12);
    l.entries[0] = { ...l.entries[0], metrics: [] };
    expect(assessSession(l).runs[0].evidence.missing).toContain("scenario-metrics");
  });

  it("counts reasons and labels per arm deterministically", () => {
    const a = assessSession(loaded(A12, { edits: { 0: (r) => retried(r.scenarios[0]) } }));
    expect(a.arms.A.runs).toBe(6);
    expect(a.arms.B.runs).toBe(6);
    expect(a.arms.A.labels).toEqual({ unresolved: 1, usable: 5 });
    expect(a.arms.B.labels).toEqual({ usable: 6 });
    expect(Object.keys(a.arms.A.reasons).every((k) => k.startsWith("unresolved:"))).toBe(true);
    expect(Object.keys(a.arms.A.reasons)).toEqual([...Object.keys(a.arms.A.reasons)].sort());
    expect(a.arms.A.reasons["unresolved:job-retry-unattributed"]).toBe(1);
  });

  it("carries the loader failures of an unusable run", () => {
    const a = assessSession(loaded(A12, { edits: { 2: (r) => (r.cleanup.verified = false) } }));
    expect(codes(a.runs[2].evidence.loaderFailures)).toContain("cleanup");
    expect(a.runs[2].usability.label).toBe("unresolved");
  });
});

describe("purity", () => {
  it("never mutates its input", () => {
    const l = deepFreeze(loaded(A12, { edits: { 3: (r) => retried(r.scenarios[0]) } }));
    expect(() => assessSession(l)).not.toThrow();
  });

  it("is deterministic and independent of input order", () => {
    const l = loaded(A12);
    const first = assessSession(l);
    expect(assessSession(l)).toEqual(first);
    expect(assessSession({ entries: [...l.entries].reverse(), errors: [] })).toEqual(first);
    expect(JSON.parse(JSON.stringify(first))).toEqual(JSON.parse(JSON.stringify(assessSession(l))));
  });

  it("is total over malformed and hostile input", () => {
    const hostile = [
      null,
      undefined,
      1,
      "x",
      [],
      {},
      { entries: "x" },
      { entries: [null, 1, "a", [], {}] },
      { entries: [{ file: "a.json", standing: "x", server: 1, metrics: "m", failures: 3 }] },
      { entries: [{ file: "a.json", identity: { startedAt: {}, arm: [] }, failures: [null] }] },
      { entries: loaded(A12).entries, errors: "bad" },
      { entries: loaded(A12).entries, errors: [null, 1] },
    ];
    for (const input of hostile) {
      const a = assessSession(input);
      expect(a.authorizesExecution).toBe(false);
      expect(a.decision.authorizesExecution).toBe(false);
      expect(a.decision.decision).not.toBe("stop-complete");
    }
  });

  it("never authorizes anything on any fixture", () => {
    for (const labels of [A12, FULL.slice(0, 16), FULL, FULL.slice(0, 4)]) {
      const a = assessSession(loaded(labels));
      expect(a.decision).toMatchObject({ approved: false, authorizesExecution: false });
    }
  });
});
