import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { activationCost } from "./ingestion-compare-activation-cost.mjs";
import { groupSession } from "./ingestion-compare-blocks.mjs";
import { session, sessionRun } from "./ingestion-compare-blocks-fixtures.mjs";
import { loadDirectory } from "./ingestion-compare-load.mjs";
import { CONTROL_SCENARIOS } from "./ingestion-compare-server.mjs";
import { STALL_POLICY, stallDiagnostics } from "./ingestion-compare-stalls.mjs";
import { at, codes, flat, joinByFile, means, run } from "./ingestion-compare-stalls-support.mjs";

describe("robustness", () => {
  it("never mutates input and is deterministic", () => {
    const input = [...flat(), run(13, [2000, 2000, 2000, 800])];
    const copy = structuredClone(input);
    const first = stallDiagnostics(input);
    expect(input).toEqual(copy);
    expect(stallDiagnostics(input)).toEqual(first);
  });

  it.each([
    undefined,
    null,
    42,
    "x",
    {},
    [null],
    [undefined, 1, "a", []],
    [{ slot: 1 }],
    [{ slot: 1, scenarios: "x" }],
    [{ slot: 1, scenarios: [null, 1, {}, { name: CONTROL_SCENARIOS[0], timings: "x" }] }],
  ])("does not throw on malformed input %#", (input) => {
    const r = stallDiagnostics(input);
    expect(r.reference.available).toBe(false);
    expect(r.runs.length).toBe(Array.isArray(input) ? input.length : 0);
    for (const x of r.runs) expect(x.diagnostic).toBe("unavailable");
  });

  it("labels the policy proposed and unapproved, and the results carry no exclusion field", () => {
    const r = stallDiagnostics(flat());
    expect(r.policy).toBe(STALL_POLICY);
    expect(STALL_POLICY).toMatchObject({
      approved: false,
      thresholdFactor: 1.25,
      minControlsFlagged: 2,
      minReferenceValues: 24,
      referenceSlots: 12,
    });
    expect(Object.isFrozen(STALL_POLICY)).toBe(true);
    expect(Object.keys(r.runs[0])).not.toContain("excluded");
  });
});

describe("compatibility with the existing comparison modules", () => {
  const entries = session();

  it("consumes loader metrics and groupSession slots", () => {
    const grouped = groupSession(entries);
    const input = joinByFile(grouped.runs, entries);
    const r = stallDiagnostics(input);
    expect(r.runs).toHaveLength(12);
    expect(r.reference).toMatchObject({ available: true, sampleSize: 48 });
    expect(r.runs.every((x) => x.diagnostic === "not-stalled")).toBe(true);
    expect(r.reference.value).toBe(entries[0].metrics[0].timings.max.embedMs.mean);
  });

  it("joins by file when file-name order differs from chronological order", () => {
    const dir = mkdtempSync(join(tmpdir(), "stall-join-"));
    try {
      mkdirSync(dir, { recursive: true });
      "ABBABAABABBA".split("").forEach((label, i) => {
        const r = sessionRun(label, i);
        for (const sc of r.scenarios) sc.summary.max.embedMs.mean = 100 * (i + 1);
        writeFileSync(join(dir, `run${i}.json`), JSON.stringify(r));
      });
      const { entries } = loadDirectory(dir);
      const grouped = groupSession(entries);
      const lexical = entries.map((e) => e.file);
      expect(lexical.indexOf("run10.json")).toBeLessThan(lexical.indexOf("run2.json"));
      const r = stallDiagnostics(joinByFile(grouped.runs, entries));
      for (const slot of [1, 3, 11, 12]) {
        expect(at(r, slot).controls.map((c) => c.embedMean)).toEqual(Array(4).fill(100 * slot));
      }
      const byIndex = grouped.runs.map((g, i) => ({ slot: g.slot, scenarios: entries[i].metrics }));
      expect(at(stallDiagnostics(byIndex), 3).controls[0].embedMean).not.toBe(300);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails explicitly on a missing or ambiguous file association", () => {
    const grouped = groupSession(entries).runs;
    expect(() => joinByFile(grouped, entries.slice(1))).toThrow(/no loader entry/);
    expect(() => joinByFile(grouped, [...entries, entries[0]])).toThrow(/duplicate loader file/);
    expect(() => joinByFile([...grouped, grouped[0]], entries)).toThrow(/duplicate grouped file/);
  });

  it("reads the same scenario metrics the activation cost module reads", () => {
    const scenarios = means([800, 800, 800, 800]);
    expect(stallDiagnostics([{ slot: 1, scenarios }]).runs[0].controls).toHaveLength(4);
    expect(activationCost(scenarios).scenarios).toBeDefined();
  });
});

describe("finite arithmetic", () => {
  const MAX = Number.MAX_VALUE;
  const ref = (v, extra = []) =>
    stallDiagnostics([...Array.from({ length: 6 }, (_, i) => run(i + 1, v)), ...extra]);
  const numbers = (x) => {
    if (typeof x === "number") return [x];
    return x !== null && typeof x === "object" ? Object.values(x).flatMap(numbers) : [];
  };

  it("averages two MAX_VALUE middle values without overflow", () => {
    const r = ref(MAX);
    expect(r.reference).toMatchObject({ available: true, value: MAX });
  });

  it("keeps a median of two large unequal values finite", () => {
    const input = Array.from({ length: 6 }, (_, i) => run(i + 1, i < 3 ? MAX / 2 : MAX));
    expect(stallDiagnostics(input).reference.value).toBe(MAX / 2 + MAX / 4);
  });

  it("makes an overflowing threshold unavailable, never not-stalled", () => {
    const r = ref(MAX, [run(13, MAX)]);
    const c = at(r, 13).controls[0];
    expect(c).toMatchObject({ threshold: null, ratio: null, flagged: null });
    expect(codes(at(r, 13))).toEqual(Array(4).fill("threshold-overflow"));
    expect(at(r, 13).diagnostic).toBe("unavailable");
    expect(at(ref(0.9 * MAX, [run(13, 0.9 * MAX)]), 13).diagnostic).toBe("unavailable");
  });

  it("flags large finite values against a normal reference with finite figures", () => {
    const r = stallDiagnostics([...flat(), run(13, MAX)]);
    const x = at(r, 13);
    expect(x.diagnostic).toBe("stalled");
    expect(x.controls.every((c) => c.flagged === true && Number.isFinite(c.ratio))).toBe(true);
  });

  it("reports an overflowing ratio as null while still deciding the flag", () => {
    const base = Array.from({ length: 12 }, (_, i) => run(i + 1, 1e-300));
    const two = stallDiagnostics([...base, run(13, [1e10, 1e10, 1e-300, 1e-300])]);
    expect(at(two, 13).controls[0]).toMatchObject({ ratio: null, flagged: true });
    expect(at(two, 13).controls[0].reasons).toEqual([
      { code: "ratio-overflow", detail: CONTROL_SCENARIOS[0] },
    ]);
    expect(at(two, 13).diagnostic).toBe("stalled");
    const one = stallDiagnostics([...base, run(13, [1e10, 1e-300, 1e-300, 1e-300])]);
    expect(at(one, 13)).toMatchObject({ flaggedControls: 1, diagnostic: "not-stalled" });
  });

  it("keeps a zero reference finite and flags only positive means", () => {
    const zeros = Array.from({ length: 12 }, (_, i) => run(i + 1, 0));
    const r = stallDiagnostics([...zeros, run(13, [MAX, MAX, 0, 0])]);
    expect(r.reference.value).toBe(0);
    expect(at(r, 13)).toMatchObject({ flaggedControls: 2, diagnostic: "stalled" });
  });

  it("never emits Infinity or NaN", () => {
    const cases = [ref(MAX, [run(13, MAX)]), ref(1e-300, [run(13, 1e10)]), ref(0, [run(13, MAX)])];
    for (const r of cases) expect(numbers(r).every(Number.isFinite)).toBe(true);
  });
});
