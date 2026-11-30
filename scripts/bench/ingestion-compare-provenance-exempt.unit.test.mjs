import { describe, expect, it } from "vitest";
import { assessSession } from "./ingestion-compare-assess.mjs";
import { codes, FULL, loaded } from "./ingestion-compare-assess-fixtures.mjs";
import { compareSessionProvenance } from "./ingestion-compare-provenance-phase.mjs";

const A12 = FULL.slice(0, 12);

/** What `applySchemaArm` leaves behind: it throws before `startServerStats` writes `serverStats`. */
const setupFailure = (r) => {
  r.status = "failed";
  r.failedDuring = "setup";
  r.schema = { arm: r.schema.arm, verified: false, error: "arm not verified" };
  r.scenarios = [];
  delete r.serverStats;
};
/** What a throwing `startServerStats` leaves: schema verified, no `serverStats`, no scenarios. */
const statsFailure = (r) => {
  r.status = "failed";
  r.failedDuring = "setup";
  r.scenarios = [];
  delete r.serverStats;
};
const mismatches = (a) => a.structural.failures.filter((f) => f.code === "provenance-mismatch");

describe("server statistics setup failure (serializer-shaped)", () => {
  it.each([
    ["slot 1", 0],
    ["a later slot", 6],
  ])("at %s is run-level: unresolved, non-replaceable block, stop-review", (_, i) => {
    const l = loaded(A12, { edits: { [i]: statsFailure } });
    const a = assessSession(l);
    expect(codes(a.runs[i].evidence.loaderFailures)).toEqual(
      expect.arrayContaining(["status", "scenarios", "control-missing"]),
    );
    expect(a.structural.valid).toBe(true);
    expect(mismatches(a)).toEqual([]);
    expect(a.runs[i].usability.label).toBe("unresolved");
    expect(a.blocks[i >> 2]).toMatchObject({
      status: "unusable",
      replaceable: false,
      reviewRequired: true,
    });
    expect(a.decision.decision).toBe("stop-review");
    expect(a.runs.filter((r) => r.usability.label !== "unresolved")).toHaveLength(11);
  });

  it("a different gitSha on the failed run is flagged for that run only", () => {
    const edit = (r) => {
      statsFailure(r);
      r.gitSha = "2".repeat(40);
    };
    const a = assessSession(loaded(A12, { edits: { 0: edit } }));
    expect(mismatches(a).map((f) => f.detail)).toEqual([
      expect.stringMatching(/^run0\.json: .*gitSha/),
    ]);
    expect(a.decision.decision).toBe("stop-invalid");
  });

  it("a failure with an extra loader failure code is not exempt", () => {
    const edit = (r) => {
      statsFailure(r);
      r.environment = "not a record";
    };
    const a = assessSession(loaded(A12, { edits: { 3: edit } }));
    expect(codes(a.runs[3].evidence.loaderFailures)).toContain("environment");
    expect(mismatches(a).map((f) => f.detail)).toEqual([expect.stringMatching(/^run3\.json/)]);
    expect(a.decision.decision).toBe("stop-invalid");
  });

  it("a recorded serverStats on a failed run is never exempt", () => {
    const edit = (r) => {
      statsFailure(r);
      r.serverStats = { settings: { other: "x" } };
    };
    const a = assessSession(loaded(A12, { edits: { 1: edit } }));
    expect(mismatches(a).map((f) => f.detail)).toEqual([
      expect.stringMatching(/^run1\.json: serverStats/),
    ]);
  });
});

describe("exemption visibility", () => {
  const provenance = (a) => a.session.provenance;

  it("healthy sessions are complete with nothing exempt", () => {
    expect(provenance(assessSession(loaded(A12)))).toMatchObject({
      consistent: true,
      complete: true,
      serverStatsExempt: [],
    });
  });

  it("names exempt runs, sorted, from both failure paths, and is not complete", () => {
    const edits = { 7: statsFailure, 2: setupFailure };
    const p = provenance(assessSession(loaded(A12, { edits })));
    expect(p).toMatchObject({
      consistent: true,
      complete: false,
      serverStatsExempt: ["run2.json", "run7.json"],
    });
    expect(p.reference).toBe("run0.json");
  });

  it("is independent of input order", () => {
    const l = loaded(A12, { edits: { 0: statsFailure, 5: setupFailure } });
    const first = assessSession(l);
    const second = assessSession({ entries: [...l.entries].reverse(), errors: [] });
    expect(provenance(second)).toEqual(provenance(first));
    expect(second.decision).toEqual(first.decision);
  });

  it("when every run is exempt the session is consistent but never complete", () => {
    const edits = Object.fromEntries(
      A12.split("").map((_, i) => [i, i % 2 ? statsFailure : setupFailure]),
    );
    const a = assessSession(loaded(A12, { edits }));
    expect(provenance(a)).toMatchObject({ consistent: true, complete: false });
    expect(provenance(a).serverStatsExempt).toHaveLength(12);
    expect(a.decision.decision).toBe("stop-review");
  });

  it("an empty session is not complete", () => {
    expect(compareSessionProvenance([])).toMatchObject({ consistent: true, complete: false });
  });
});
