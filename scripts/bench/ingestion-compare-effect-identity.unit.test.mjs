import { describe, expect, it } from "vitest";
import { comparisonEffect } from "./ingestion-compare-effect.mjs";
import { synthetic } from "./ingestion-compare-effect-fixtures.mjs";

const base = () => synthetic([0.1, 0.2, 0.3]);
const codes = (e) => e.eligibilityReasons.map((r) => r.code);
const gated = ["primary", "interval", "signCounts", "signFlip", "sensitivity"];
const freeze = (v) => {
  if (v !== null && typeof v === "object") for (const x of Object.values(v)) freeze(x);
  return Object.freeze(v);
};
const withBlocks = (s, extra) => ({ ...s, blocks: [...s.blocks, ...extra] });
const entry = (s, over) => ({ ...structuredClone(s.blocks[0]), ...over });

describe("malformed block identities", () => {
  const cases = [
    ["string", "1", "string:1"],
    ["null", null, "object:null"],
    ["fractional", 1.5, "number:1.5"],
    ["NaN", Number.NaN, "number:NaN"],
    ["undefined", undefined, "undefined:undefined"],
    ["zero", 0, "number:0"],
    ["infinite", Number.POSITIVE_INFINITY, "number:Infinity"],
  ];
  for (const [name, id, detail] of cases) {
    it(`${name} identity refuses the whole comparison and stays visible`, () => {
      const s = base();
      const e = comparisonEffect(withBlocks(s, [entry(s, { block: id })]));
      expect(e.eligible).toBe(false);
      expect(e.eligibilityReasons).toEqual([{ code: "block-malformed", detail }]);
      expect(e.blocks).toHaveLength(4);
      expect(e.blocks.filter((b) => b.block === null)).toHaveLength(1);
      expect(e.blocks.map((b) => b.block).slice(0, 3)).toEqual([1, 2, 3]);
      for (const k of gated) expect(e[k]).toBeNull();
    });
  }

  it("a non-object entry is kept and refused", () => {
    const s = base();
    for (const bad of [null, 7, "x", []]) {
      const e = comparisonEffect(withBlocks(s, [bad]));
      expect(e.eligible).toBe(false);
      expect(codes(e)).toEqual(["block-malformed"]);
      expect(e.blocks).toHaveLength(4);
    }
  });

  it("several malformed entries each produce a reason", () => {
    const s = base();
    const e = comparisonEffect(
      withBlocks(s, [entry(s, { block: "2" }), entry(s, { block: null })]),
    );
    expect(codes(e)).toEqual(["block-malformed", "block-malformed"]);
    expect(e.blocks).toHaveLength(5);
    for (const k of gated) expect(e[k]).toBeNull();
  });

  it("a malformed entry never changes the valid blocks' own evidence", () => {
    const s = base();
    const clean = comparisonEffect(s);
    const e = comparisonEffect(withBlocks(s, [entry(s, { block: "1" })]));
    expect(e.blocks.slice(0, 3)).toEqual(clean.blocks);
  });
});

describe("unassigned runs", () => {
  it("a run naming a nonexistent block is refused", () => {
    const s = base();
    s.runs.push({ ...structuredClone(s.runs[0]), block: 9, slot: 99 });
    const e = comparisonEffect(s);
    expect(e.eligible).toBe(false);
    expect(e.eligibilityReasons).toEqual([
      { code: "run-unassigned", detail: "slot number:99: block number:9" },
    ]);
    for (const k of gated) expect(e[k]).toBeNull();
  });

  it("a run with a string, null, fractional or missing block is refused, never coerced", () => {
    for (const id of ["1", null, 1.5, Number.NaN, undefined]) {
      const s = base();
      s.runs[0].block = id;
      const e = comparisonEffect(s);
      expect(e.eligible).toBe(false);
      expect(codes(e)).toContain("run-unassigned");
      expect(e.primary).toBeNull();
    }
  });

  it("a non-object run is refused", () => {
    const s = base();
    s.runs.push(null);
    const e = comparisonEffect(s);
    expect(codes(e)).toEqual(["run-unassigned"]);
  });
});

describe("duplicate identities with conflicting entries", () => {
  const conflicting = () => {
    const s = base();
    const other = entry(s, { status: "defect", complete: false });
    return { s, other };
  };

  it("keeps both entries, flags the duplicate once and pools nothing", () => {
    const { s, other } = conflicting();
    const e = comparisonEffect(withBlocks(s, [other]));
    expect(e.eligible).toBe(false);
    expect(e.eligibilityReasons).toEqual([{ code: "duplicate-block", detail: "block 1" }]);
    expect(
      e.blocks
        .filter((b) => b.block === 1)
        .map((b) => b.status)
        .sort(),
    ).toEqual(["defect", "usable"]);
    for (const k of gated) expect(e[k]).toBeNull();
  });

  it("output is independent of input order", () => {
    const { s, other } = conflicting();
    const forward = comparisonEffect({ ...s, blocks: [s.blocks[0], other, ...s.blocks.slice(1)] });
    const reversed = comparisonEffect({
      ...s,
      blocks: [...s.blocks.slice(1).reverse(), other, s.blocks[0]],
    });
    expect(reversed).toEqual(forward);
  });

  it("malformed and valid entries order the same for any input order", () => {
    const s = base();
    const bad = [entry(s, { block: "1" }), entry(s, { block: null }), entry(s, { block: 1.5 })];
    const a = comparisonEffect({ ...s, blocks: [...s.blocks, ...bad] });
    const b = comparisonEffect({ ...s, blocks: [...bad.reverse(), ...s.blocks.slice().reverse()] });
    expect(b).toEqual(a);
  });
});

describe("safety", () => {
  it("valid sessions are unaffected", () => {
    const e = comparisonEffect(base());
    expect(e).toMatchObject({ eligible: true, eligibilityReasons: [], approved: false });
    expect(e.blocks.map((b) => b.block)).toEqual([1, 2, 3]);
    expect(e.primary).not.toBeNull();
    expect(e.authorizesConclusion).toBe(false);
    expect(e.instrumentation).toBe("uncalibrated");
  });

  it("deep-frozen malformed input neither throws nor mutates", () => {
    const s = base();
    const input = freeze({
      ...s,
      blocks: [...s.blocks, entry(s, { block: "1" }), entry(s, { block: 1 })],
      runs: [...s.runs, { ...s.runs[0], block: 9 }, null],
    });
    const before = JSON.stringify(input);
    const e = comparisonEffect(input);
    expect(JSON.stringify(input)).toBe(before);
    expect(e.eligible).toBe(false);
    expect(JSON.stringify(e)).not.toMatch(/NaN|Infinity/);
    expect(e.approved).toBe(false);
  });
});

describe("run association with malformed block entries", () => {
  const run = (s, over) => ({ ...structuredClone(s.runs[0]), ...over });
  const refused = (e, wanted) => {
    expect(e.eligible).toBe(false);
    expect(codes(e).sort()).toEqual(wanted.sort());
    for (const k of gated) expect(e[k]).toBeNull();
  };

  it("a block:null run is unassigned even when a malformed entry also has block:null", () => {
    const s = base();
    const e = comparisonEffect({
      ...withBlocks(s, [entry(s, { block: null })]),
      runs: [...s.runs, run(s, { slot: 99, block: null })],
    });
    refused(e, ["block-malformed", "run-unassigned"]);
    expect(e.eligibilityReasons.find((r) => r.code === "run-unassigned").detail).toContain(
      "number:99",
    );
    expect(e.blocks).toHaveLength(4);
  });

  it("valid blocks plus a malformed entry and an unassigned run keep both reasons", () => {
    const s = base();
    const e = comparisonEffect({
      ...withBlocks(s, [entry(s, { block: "4" })]),
      runs: [...s.runs, run(s, { slot: 50, block: 4 })],
    });
    refused(e, ["block-malformed", "run-unassigned"]);
    expect(e.blocks.map((b) => b.block)).toEqual([1, 2, 3, null]);
  });

  it("a run naming an unknown block number is unassigned", () => {
    const s = base();
    const e = comparisonEffect({ ...s, runs: [...s.runs, run(s, { slot: 77, block: 9 })] });
    refused(e, ["run-unassigned"]);
    expect(e.blocks).toHaveLength(3);
  });

  const badIds = [
    { name: "negative", id: -1 },
    { name: "negative infinity", id: Number.NEGATIVE_INFINITY },
    { name: "unsafe integer", id: 2 ** 53 },
    { name: "array", id: [1] },
    { name: "object", id: { a: 1 } },
  ];
  for (const { name, id } of badIds) {
    it(`${name} identity is malformed and its run is unassigned`, () => {
      const s = base();
      const e = comparisonEffect({
        ...withBlocks(s, [entry(s, { block: id })]),
        runs: [...s.runs, run(s, { slot: 60, block: id })],
      });
      refused(e, ["block-malformed", "run-unassigned"]);
      expect(e.blocks).toHaveLength(4);
    });
  }

  it("several malformed entries keep one reason each plus the unassigned run", () => {
    const s = base();
    const e = comparisonEffect({
      ...withBlocks(s, [
        entry(s, { block: null }),
        entry(s, { block: -2 }),
        entry(s, { block: "x" }),
      ]),
      runs: [...s.runs, run(s, { slot: 99, block: null })],
    });
    refused(e, ["block-malformed", "block-malformed", "block-malformed", "run-unassigned"]);
    expect(e.blocks).toHaveLength(6);
  });

  it("is independent of block and run input order, and never mutates frozen input", () => {
    const s = base();
    const blocks = [...s.blocks, entry(s, { block: null }), entry(s, { block: -1 })];
    const runs = [...s.runs, run(s, { slot: 99, block: null })];
    const input = freeze({ ...s, blocks, runs });
    const before = JSON.stringify(input);
    const a = comparisonEffect(input);
    const b = comparisonEffect({ ...s, blocks: [...blocks].reverse(), runs: [...runs].reverse() });
    expect(JSON.stringify(input)).toBe(before);
    expect(b).toEqual(a);
    refused(a, ["block-malformed", "block-malformed", "run-unassigned"]);
  });
});
