import { describe, expect, it } from "vitest";
import { assessSession } from "./ingestion-compare-assess.mjs";
import {
  cancelled,
  codes,
  defective,
  labelsOf,
  loaded,
  retried,
  withExtra,
} from "./ingestion-compare-assess-fixtures.mjs";
import { missingYReasons, outcomeReasons } from "./ingestion-compare-run-facts.mjs";
import { PRECEDENCE, runUsability } from "./ingestion-compare-usability.mjs";

const A = "ABBABAABABBA";
const R = [{ code: "x", detail: "", scope: "run" }];

describe("runUsability precedence", () => {
  it("applies the documented order and keeps every reason", () => {
    const keys = PRECEDENCE.map(([, k]) => k);
    PRECEDENCE.forEach(([label], i) => {
      const facts = Object.fromEntries(keys.slice(i).map((k) => [k, R]));
      const r = runUsability(facts);
      expect(r.label).toBe(label);
      for (const k of keys.slice(i)) expect(r.reasons[k]).toEqual(R);
    });
    expect(runUsability({}).label).toBe("usable");
  });

  it("is replaceable only for stalled and timing", () => {
    expect(runUsability({ stalled: R }).replaceable).toBe(true);
    expect(runUsability({ timing: R, stalled: R }).replaceable).toBe(true);
    expect(runUsability({ timing: R, unresolved: R }).replaceable).toBe(false);
  });

  it("survives hostile input", () => {
    for (const bad of [null, undefined, 1, "s", [], { stalled: "x" }]) {
      expect(() => runUsability(bad)).not.toThrow();
    }
  });
});

describe("unresolved outcomes make a run unusable in any scenario", () => {
  it.each([
    ["a retry in a non-control scenario", withExtra(retried)],
    ["SQLSTATE 57014 in a non-control scenario", withExtra(cancelled)],
    ["a retry in a control scenario", (r) => retried(r.scenarios[0])],
    ["SQLSTATE 57014 in a control scenario", (r) => cancelled(r.scenarios[1])],
  ])("%s", (_, edit) => {
    const a = assessSession(loaded(A, { edits: { 6: edit } }));
    const run = a.runs[6];
    expect(run.usability.label).toBe("unresolved");
    expect(run.usability.usable).toBe(false);
    expect(run.usability.reasons.unresolved.length).toBeGreaterThan(0);
    expect(a.decision).toMatchObject({ decision: "stop-review", reason: "non-replaceable-block" });
    expect(a.structural.valid).toBe(true);
  });

  it("preserves the original scope of every event", () => {
    const a = assessSession(loaded(A, { edits: { 6: withExtra(retried) } }));
    const scopes = a.runs[6].evidence.standingReasons.map((r) => r.scope);
    expect(scopes).toContain("burst-20-max-c2-r1");
  });
});

describe("defects", () => {
  it("a correctness defect anywhere stops the whole experiment", () => {
    const a = assessSession(loaded(A, { edits: { 2: withExtra(defective) } }));
    expect(a.runs[2].usability.label).toBe("defect");
    expect(a.runs[2].usability.reasons.defects.length).toBeGreaterThan(0);
    expect(a.blocks[0].status).toBe("defect");
    expect(a.decision.decision).toBe("stop-defect");
  });

  it("outranks an unresolved reason in the same run but keeps it", () => {
    const edit = (r) => {
      withExtra(defective)(r);
      retried(r.scenarios[0]);
    };
    const run = assessSession(loaded(A, { edits: { 2: edit } })).runs[2];
    expect(run.usability.label).toBe("defect");
    expect(run.usability.reasons.unresolved.length).toBeGreaterThan(0);
  });
});

describe("missing Y and server verification", () => {
  it("run-level server issues make every run missing-y (the metadata is provenance)", () => {
    const bad = (r) => (r.serverStats.containerIdentityVerified = false);
    const edits = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i, bad]));
    const l = loaded(A, { edits });
    expect(l.entries[3].server.issues).toHaveLength(1);
    const a = assessSession(l);
    expect(a.structural.valid).toBe(true);
    expect(a.runs[3].usability.label).toBe("missing-y");
    expect(codes(a.runs[3].usability.reasons.missingY)).toContain("server-issues");
    expect(a.decision.decision).toBe("stop-review");
  });

  it("a server metadata change in one run is a provenance mismatch, not a quiet run issue", () => {
    const l = loaded(A, { edits: { 3: (r) => (r.serverStats.containerIdentityVerified = false) } });
    expect(assessSession(l).decision.decision).toBe("stop-invalid");
  });

  it("a control scenario without server data leaves Y unavailable", () => {
    const l = loaded(A, { edits: { 3: (r) => delete r.scenarios[0].serverStatements } });
    const a = assessSession(l);
    expect(a.runs[3].usability.label).toBe("missing-y");
    expect(codes(a.runs[3].usability.reasons.missingY)).toContain("activation-cost-unavailable");
  });

  it.each([
    ["no server record", { server: undefined }],
    ["server disabled", { server: { enabled: false, issues: [] } }],
    ["issues malformed", { server: { enabled: true, issues: "x" } }],
    ["issues present", { server: { enabled: true, issues: ["bad"] } }],
  ])("%s is never valid", (_, patch) => {
    const entry = { ...loaded(A).entries[0], ...patch };
    expect(missingYReasons(entry).reasons.length).toBeGreaterThan(0);
  });

  it("is valid for a clean enabled run", () => {
    expect(missingYReasons(loaded(A).entries[0]).reasons).toEqual([]);
  });
});

describe("standing handling", () => {
  it("treats a malformed standing as unresolved, never usable", () => {
    for (const standing of [undefined, null, "valid", { standing: "valid" }, { reasons: [] }]) {
      const entry = { ...loaded(A).entries[0], standing };
      expect(outcomeReasons(entry).unresolved.length).toBeGreaterThan(0);
    }
  });

  it("maps an unknown reason kind to unresolved and a performance kind to evidence only", () => {
    const standing = {
      standing: "outcome",
      reasons: [
        { kind: "mystery", code: "m", scope: "s" },
        { kind: "performance", code: "p", scope: "s" },
      ],
    };
    const r = outcomeReasons({ ...loaded(A).entries[0], standing });
    expect(codes(r.unresolved)).toEqual(["m"]);
    expect(r.all).toHaveLength(2);
  });

  it("labels every usable run usable on the clean fixture", () => {
    expect(new Set(labelsOf(assessSession(loaded(A))))).toEqual(new Set(["usable"]));
  });
});
