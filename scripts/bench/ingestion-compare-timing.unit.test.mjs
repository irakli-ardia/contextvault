import { describe, expect, it } from "vitest";
import { assessSession } from "./ingestion-compare-assess.mjs";
import { codes, labelsOf, loaded } from "./ingestion-compare-assess-fixtures.mjs";
import { runTimings } from "./ingestion-compare-timing.mjs";

const at = (a, slot) => a.runs.find((r) => r.slot === slot);
const gapOf = (gaps) => assessSession(loaded(undefined, { gaps }));

describe("gap boundaries", () => {
  it.each([
    [119, "timing"],
    [120, "usable"],
    [1800, "usable"],
    [1801, "timing"],
  ])("a %i s gap inside a block labels the following run %s", (seconds, label) => {
    const a = gapOf({ 1: seconds });
    expect(at(a, 2).usability.label).toBe(label);
    expect(a.structural.valid).toBe(true);
  });

  it("attributes the gap to the run that follows, not the one before", () => {
    const a = gapOf({ 1: 119 });
    expect(at(a, 1).usability.label).toBe("usable");
    expect(codes(at(a, 2).usability.reasons.timing)).toEqual(["idle-gap-short"]);
  });

  it("only warns about a long gap between blocks", () => {
    const a = gapOf({ 4: 5000 });
    expect(at(a, 5).usability.label).toBe("usable");
    expect(at(a, 5).evidence.timing.warnings.map((w) => w.code)).toEqual([
      "idle-gap-long-between-blocks",
    ]);
  });

  it("fails a short gap between blocks too", () => {
    expect(at(gapOf({ 4: 60 }), 5).usability.label).toBe("timing");
  });

  it("treats an overlap as structural, not timing", () => {
    const a = gapOf({ 1: -600 });
    expect(a.structural.valid).toBe(false);
    expect(codes(a.structural.failures)).toContain("overlapping-runs");
    expect(new Set(labelsOf(a))).toEqual(new Set(["structural"]));
    expect(a.decision.decision).toBe("stop-invalid");
  });

  it("keeps a timing-only block replaceable", () => {
    const a = gapOf({ 1: 119 });
    expect(a.blocks[0]).toMatchObject({ status: "unusable", replaceable: true });
    expect(a.decision).toMatchObject({ decision: "propose-block", block: 4 });
  });
});

describe("runTimings", () => {
  it("is total over malformed gaps", () => {
    expect(runTimings(null, new Map()).size).toBe(0);
    expect(() => runTimings([{ kind: "long" }], new Map())).not.toThrow();
  });
});
