import { describe, expect, it } from "vitest";
import { assessSession } from "./ingestion-compare-assess.mjs";
import { codes, FULL, loaded } from "./ingestion-compare-assess-fixtures.mjs";
import { groupSession } from "./ingestion-compare-blocks.mjs";

const A12 = FULL.slice(0, 12);

/** What `applySchemaArm` leaves behind: it throws before `startServerStats` writes `serverStats`. */
const setupFailure = (r) => {
  r.status = "failed";
  r.failedDuring = "setup";
  r.schema = { arm: r.schema.arm, verified: false, error: "arm not verified" };
  r.scenarios = [];
  delete r.serverStats;
};
const otherSha = (r) => {
  setupFailure(r);
  r.gitSha = "1".repeat(40);
};
const mismatches = (a) => a.structural.failures.filter((f) => f.code === "provenance-mismatch");

describe("early schema failure (serializer-shaped)", () => {
  it.each([
    ["slot 1", 0],
    ["a later slot", 5],
  ])("at %s is run-level: unresolved, non-replaceable block, stop-review", (_, i) => {
    const a = assessSession(loaded(A12, { edits: { [i]: setupFailure } }));
    expect(a.structural.valid).toBe(true);
    expect(mismatches(a)).toEqual([]);
    expect(a.runs[i].usability.label).toBe("unresolved");
    const block = a.blocks[i >> 2];
    expect(block).toMatchObject({ status: "unusable", replaceable: false, reviewRequired: true });
    expect(a.decision.decision).toBe("stop-review");
    expect(a.runs.filter((r) => r.usability.label !== "unresolved")).toHaveLength(11);
  });

  it("keeps every loader failure of the failed run as evidence", () => {
    const a = assessSession(loaded(A12, { edits: { 0: setupFailure } }));
    expect(codes(a.runs[0].evidence.loaderFailures)).toEqual(
      expect.arrayContaining(["status", "schema-verified", "scenarios"]),
    );
  });

  it("healthy runs with full serverStats are unchanged", () => {
    const a = assessSession(loaded(A12));
    expect(a.structural.valid).toBe(true);
    expect(a.decision.decision).toBe("stop-complete");
  });

  it("groupSession keeps its shape and status semantics", () => {
    const g = groupSession(loaded(A12, { edits: { 0: setupFailure } }).entries);
    expect(g.failures.map((f) => f.code)).toEqual(["run-invalid"]);
    expect(g.status).toBe("invalid");
    expect(Object.keys(g)).toEqual(Object.keys(groupSession([])));
  });
});

describe("provenance stays fail-closed", () => {
  it("a different gitSha on the failed run is flagged for that run only", () => {
    const edit = (r) => {
      setupFailure(r);
      r.gitSha = "0".repeat(40);
    };
    const a = assessSession(loaded(A12, { edits: { 0: edit } }));
    const m = mismatches(a);
    expect(m).toHaveLength(1);
    expect(m[0].detail).toMatch(/^run0\.json: .*gitSha/);
    expect(a.decision.decision).toBe("stop-invalid");
  });

  it("recorded but conflicting serverStats on a failed run still mismatches", () => {
    const a = assessSession(
      loaded(A12, {
        edits: {
          2: (r) => {
            r.status = "failed";
            r.schema.verified = false;
            r.scenarios = [];
            r.serverStats.settings = { ...r.serverStats.settings, other: "x" };
          },
        },
      }),
    );
    const m = mismatches(a);
    expect(m).toHaveLength(1);
    expect(m[0].detail).toMatch(/^run2\.json: serverStats/);
  });

  it("matching serverStats on a loader-invalid run is run-level only", () => {
    const a = assessSession(
      loaded(A12, {
        edits: {
          2: (r) => {
            r.schema.verified = false;
          },
        },
      }),
    );
    expect(mismatches(a)).toEqual([]);
    expect(a.runs[2].usability.label).toBe("unresolved");
  });

  it("a completed run missing serverStats mismatches, naming only that run", () => {
    const a = assessSession(loaded(A12, { edits: { 4: (r) => delete r.serverStats } }));
    const m = mismatches(a);
    expect(m).toHaveLength(1);
    expect(m[0].detail).toMatch(/^run4\.json: serverStats/);
    expect(a.structural.valid).toBe(false);
  });

  it("an unverified run that still recorded scenarios is not exempt", () => {
    const edit = (r) => {
      r.status = "failed";
      r.schema.verified = false;
      delete r.serverStats;
    };
    const a = assessSession(loaded(A12, { edits: { 3: edit } }));
    expect(mismatches(a).map((f) => f.detail)).toEqual([expect.stringMatching(/^run3\.json/)]);
  });

  it("a status-complete run missing serverStats is not exempt", () => {
    const edit = (r) => {
      r.schema.verified = false;
      r.scenarios = [];
      delete r.serverStats;
    };
    const a = assessSession(loaded(A12, { edits: { 3: edit } }));
    expect(mismatches(a)).toHaveLength(1);
  });

  it.each(["environment", "containers", "gitSha"])(
    "a setup failure missing core %s stays structural",
    (field) => {
      const edit = (r) => {
        setupFailure(r);
        delete r[field];
      };
      const a = assessSession(loaded(A12, { edits: { 5: edit } }));
      expect(a.structural.valid).toBe(false);
      expect(a.decision.decision).toBe("stop-invalid");
    },
  );

  it("a setup failure with a different environment is flagged", () => {
    const edit = (r) => {
      setupFailure(r);
      r.environment = { ...r.environment, node: "v0.0.0" };
    };
    const a = assessSession(loaded(A12, { edits: { 5: edit } }));
    expect(mismatches(a)[0].detail).toMatch(/^run5\.json: .*environment/);
  });

  it("when every run is a setup failure, other fields are still compared", () => {
    const edits = Object.fromEntries(
      A12.split("").map((_, i) => [i, i === 1 ? otherSha : setupFailure]),
    );
    const a = assessSession(loaded(A12, { edits }));
    expect(mismatches(a).map((f) => f.detail)).toEqual([expect.stringMatching(/^run1\.json/)]);
  });
});
