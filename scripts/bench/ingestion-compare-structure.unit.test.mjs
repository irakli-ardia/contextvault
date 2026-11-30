import { describe, expect, it } from "vitest";
import { assessSession } from "./ingestion-compare-assess.mjs";
import { codes, labelsOf, loaded } from "./ingestion-compare-assess-fixtures.mjs";
import { groupSession } from "./ingestion-compare-blocks.mjs";
import { structuralFailures } from "./ingestion-compare-structure.mjs";

const A = "ABBABAABABBA";
const interrupted =
  (extra = () => {}) =>
  (r) => {
    r.status = "interrupted";
    extra(r);
  };

describe("provenance of loader-invalid runs", () => {
  it("fails closed when a loader-invalid run carries different provenance", () => {
    const l = loaded(A, { edits: { 5: interrupted((r) => (r.environment.node = "v99.0.0")) } });
    expect(l.entries[5].valid).toBe(false);
    const a = assessSession(l);
    expect(codes(a.structural.failures)).toContain("provenance-mismatch");
    expect(a.decision.decision).toBe("stop-invalid");
    expect(new Set(labelsOf(a))).toEqual(new Set(["structural"]));
  });

  it("keeps the same invalid run run-level when its provenance matches", () => {
    const a = assessSession(loaded(A, { edits: { 5: interrupted() } }));
    expect(a.structural.valid).toBe(true);
    expect(labelsOf(a)[5]).toBe("unresolved");
    expect(a.decision).toMatchObject({ decision: "stop-review", blocks: [2] });
  });

  it("groupSession compares invalid-run provenance but keeps its public shape", () => {
    const l = loaded(A, { edits: { 5: interrupted((r) => (r.environment.node = "v99.0.0")) } });
    const g = groupSession(l.entries);
    expect(g.failures.map((f) => f.code)).toContain("provenance-mismatch");
    expect(Object.keys(g)).toEqual([
      "protocol",
      "status",
      "runCount",
      "missingRuns",
      "runs",
      "blocks",
      "gaps",
      "failures",
      "warnings",
      "incomplete",
      "provenance",
    ]);
  });

  it("fails closed on malformed provenance of an identified run", () => {
    const l = loaded(A);
    l.entries[3] = { ...l.entries[3], provenance: undefined };
    expect(codes(assessSession(l).structural.failures)).toContain("malformed-provenance");
  });
});

describe("structural failures", () => {
  it("keeps a run-level invalid standing out of the structural list", () => {
    const a = assessSession(loaded(A, { edits: { 2: interrupted() } }));
    expect(codes(a.structural.failures)).not.toContain("run-invalid");
  });

  it("flags an arm-sequence violation", () => {
    const l = loaded("ABBABAABABBB");
    const a = assessSession(l);
    expect(codes(a.structural.failures)).toContain("arm-sequence");
    expect(a.decision.decision).toBe("stop-invalid");
    expect(a.blocks.every((b) => b.status === "structurally-invalid")).toBe(true);
  });

  it("flags duplicate run identities and invalid timestamps", () => {
    const l = loaded(A, { edits: { 4: (r) => (r.runId = "00000001") } });
    expect(codes(assessSession(l).structural.failures)).toContain("duplicate-run-id");
    const t = loaded(A, { edits: { 4: (r) => (r.completedAt = "garbage") } });
    expect(codes(assessSession(t).structural.failures)).toEqual(
      expect.arrayContaining(["invalid-timestamp", "loader-structural"]),
    );
  });

  it("flags an invalid schema arm and an unknown loader failure code", () => {
    const l = loaded(A, { edits: { 1: (r) => (r.schema.arm = "mystery") } });
    expect(assessSession(l).structural.valid).toBe(false);
    const f = structuralFailures({
      session: { failures: [] },
      entries: [{ file: "x.json", failures: [{ code: "brand-new" }, { code: 7 }, null] }],
    });
    expect(codes(f)).toEqual(["loader-unknown-code", "loader-unknown-code", "loader-unknown-code"]);
  });

  it("flags file association failures and unreadable directories", () => {
    const l = loaded(A);
    const a = assessSession({
      entries: l.entries,
      errors: [{ code: "directory-unreadable", detail: "ENOENT" }],
    });
    expect(codes(a.structural.failures)).toEqual(["directory-unreadable"]);
    const dup = assessSession({ entries: [...l.entries, l.entries[0]], errors: [] });
    expect(codes(dup.structural.failures)).toContain("duplicate-loader-file");
  });

  it("keeps run-level loader failures run-level", () => {
    const l = loaded(A, { edits: { 0: (r) => (r.cleanup.verified = false) } });
    expect(assessSession(l).structural.valid).toBe(true);
  });
});
