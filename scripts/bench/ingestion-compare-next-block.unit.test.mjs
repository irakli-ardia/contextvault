import { describe, expect, it } from "vitest";
import { classifyBlocks } from "./ingestion-compare-block-usability.mjs";
import { nextBlock } from "./ingestion-compare-next-block.mjs";
import { runUsability } from "./ingestion-compare-usability.mjs";

const R = [{ code: "x" }];
/** Synthetic block `n` with status `s` (`U` usable, `R` replaceable-unusable, `X` review, `I` incomplete). */
const blk = (n, s) => ({
  block: n,
  status: { U: "usable", R: "unusable", X: "unusable", I: "incomplete" }[s],
  complete: s !== "I",
  replaceable: s === "R",
  reviewRequired: s === "X",
});
const blocks = (spec) => spec.split("").map((s, i) => blk(i + 1, s));
const decide = (spec, structural = false) => nextBlock(blocks(spec), structural);

describe("decision table", () => {
  it.each([
    ["UUU", "stop-complete"],
    ["UUR", "propose-block"],
    ["URR", "propose-block"],
    ["RRR", "stop-inconclusive"],
  ])("after block 3: %s -> %s", (spec, decision) => {
    const d = decide(spec);
    expect(d.decision).toBe(decision);
    if (decision === "propose-block") expect(d.block).toBe(4);
  });

  it.each([
    ["UURU", "stop-complete"],
    ["URUU", "stop-complete"],
    ["UURR", "propose-block"],
    ["URRU", "propose-block"],
    ["URRR", "stop-inconclusive"],
  ])("after block 4: %s -> %s", (spec, decision) => {
    const d = decide(spec);
    expect(d.decision).toBe(decision);
    if (decision === "propose-block") expect(d.block).toBe(5);
  });

  it.each([
    ["UURRU", "stop-complete"],
    ["UURRR", "stop-inconclusive"],
    ["URRUR", "stop-inconclusive"],
  ])("after block 5: %s stops (%s)", (spec, decision) => {
    const d = decide(spec);
    expect(d.decision).toBe(decision);
    expect(d.block).toBeUndefined();
  });

  it("never proposes a block beyond 5", () => {
    expect(decide("UURRR").decision).not.toBe("propose-block");
  });
});

describe("priorities and incomplete blocks", () => {
  it("stop-invalid on any structural failure", () => {
    expect(decide("UUU", true).decision).toBe("stop-invalid");
  });

  it("stop-defect beats review and continue", () => {
    const list = [...blocks("UXI")];
    list[0] = { ...list[0], status: "defect" };
    expect(nextBlock(list, false).decision).toBe("stop-defect");
  });

  it("stop-review lists the blocks that cannot be replaced", () => {
    expect(decide("UXU")).toMatchObject({ decision: "stop-review", blocks: [2] });
  });

  it("continue-initial for an incomplete or missing initial block", () => {
    expect(decide("UUI").decision).toBe("continue-initial");
    expect(decide("U").decision).toBe("continue-initial");
    expect(nextBlock([], false).decision).toBe("continue-initial");
  });

  it("complete-block for an incomplete appended block, without authorizing it", () => {
    expect(decide("URRI")).toMatchObject({ decision: "complete-block", block: 4 });
    expect(decide("UURRI")).toMatchObject({ decision: "complete-block", block: 5 });
  });

  it.each([
    ["UUUU", 4],
    ["UUUI", 4],
    ["RRRU", 4],
    ["UURUU", 5],
    ["UUUUU", 4],
    ["URRRU", 5],
  ])("an appended block not proposed is unauthorized: %s", (spec, block) => {
    expect(decide(spec)).toMatchObject({
      decision: "stop-review",
      reason: "unauthorized-block",
      blocks: [block],
    });
  });

  it("every decision is unapproved and authorizes nothing", () => {
    for (const spec of ["UUU", "UUR", "RRR", "UURR", "UXU", "I", "UUUU", "URRI"]) {
      expect(decide(spec)).toMatchObject({ approved: false, authorizesExecution: false });
    }
    expect(decide("UUU", true)).toMatchObject({ approved: false, authorizesExecution: false });
  });

  it("is total over hostile input", () => {
    for (const bad of [null, undefined, 1, "x", [null], [{}]]) {
      expect(() => nextBlock(bad, false)).not.toThrow();
    }
  });
});

describe("classifyBlocks", () => {
  const info = (n, complete = true) => ({ block: n, complete, orientationOk: true });
  const run = (block, facts) => ({ block, file: `f${block}`, usability: runUsability(facts) });
  const four = (block, facts = {}) => [1, 2, 3, 4].map(() => run(block, facts));

  it("is usable only when all four runs are usable", () => {
    const [b] = classifyBlocks([info(1)], four(1), false);
    expect(b).toMatchObject({ status: "usable", replaceable: false, reviewRequired: false });
    const mixed = [...four(1).slice(0, 3), run(1, { timing: R })];
    expect(classifyBlocks([info(1)], mixed, false)[0]).toMatchObject({
      status: "unusable",
      replaceable: true,
    });
  });

  it.each([
    ["unresolved", { unresolved: R }],
    ["missing-y", { missingY: R }],
    ["stall-unknown", { stallUnknown: R }],
  ])("a %s run makes the block non-replaceable and review-required", (_, facts) => {
    const runs = [...four(1).slice(0, 3), run(1, { ...facts, stalled: R })];
    expect(classifyBlocks([info(1)], runs, false)[0]).toMatchObject({
      status: "unusable",
      replaceable: false,
      reviewRequired: true,
    });
  });

  it("orders structurally-invalid, defect, incomplete, unusable", () => {
    const defect = [...four(1).slice(0, 3), run(1, { defects: R })];
    expect(classifyBlocks([info(1)], defect, true)[0].status).toBe("structurally-invalid");
    expect(classifyBlocks([info(1)], defect, false)[0].status).toBe("defect");
    expect(classifyBlocks([info(1, false)], four(1).slice(0, 3), false)[0].status).toBe(
      "incomplete",
    );
  });

  it("never drops a block silently", () => {
    const list = classifyBlocks([info(1), info(2), info(3)], [], false);
    expect(list.map((b) => b.block)).toEqual([1, 2, 3]);
    expect(classifyBlocks(null, null, false)).toEqual([]);
  });
});
