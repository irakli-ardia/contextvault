import { describe, expect, it } from "vitest";
import { CONTROL_SCENARIOS } from "./ingestion-compare-server.mjs";
import { stallDiagnostics } from "./ingestion-compare-stalls.mjs";
import { at, codes, control, flat, run } from "./ingestion-compare-stalls-support.mjs";

describe("reference", () => {
  it("is the median of the pooled control means of slots 1..12", () => {
    const input = flat();
    input[0] = run(1, [100, 200, 300, 400]);
    const r = stallDiagnostics(input);
    expect(r.reference).toMatchObject({ available: true, value: 800, sampleSize: 48 });
    expect(r.reference.runsContributing).toBe(12);
  });

  it("averages the two middle values of an even population", () => {
    const input = Array.from({ length: 6 }, (_, i) => run(i + 1, i < 3 ? 100 : 200));
    expect(stallDiagnostics(input).reference).toMatchObject({ sampleSize: 24, value: 150 });
  });

  it("uses the mean, not the median, of embedMs", () => {
    const skewed = (slot) => ({
      slot,
      scenarios: CONTROL_SCENARIOS.map((n) => control(n, { mean: 900, median: 100 })),
    });
    const input = Array.from({ length: 12 }, (_, i) => skewed(i + 1));
    expect(stallDiagnostics(input).reference.value).toBe(900);
    expect(at(stallDiagnostics(input), 1).controls[0].embedMean).toBe(900);
  });

  it("is unavailable below 24 valid values and available at exactly 24", () => {
    const six = stallDiagnostics(flat(6));
    expect(six.reference).toMatchObject({ available: true, sampleSize: 24, value: 800 });
    const five = stallDiagnostics(flat(5));
    expect(five.reference).toMatchObject({ available: false, value: null, sampleSize: 20 });
    expect(five.reference.reasons[0]).toEqual({
      code: "reference-population-insufficient",
      detail: "20/24",
    });
    expect(at(five, 1).diagnostic).toBe("unavailable");
    expect(at(five, 1).controls.every((c) => c.flagged === null && c.threshold === null)).toBe(
      true,
    );
  });

  it("is frozen after slot 12: later blocks never change it", () => {
    const base = stallDiagnostics(flat(12)).reference;
    const extra = Array.from({ length: 8 }, (_, i) => run(13 + i, 5000));
    const r = stallDiagnostics([...flat(12), ...extra]);
    expect(r.reference).toEqual(base);
    expect(at(r, 13).diagnostic).toBe("stalled");
    const only = stallDiagnostics([...flat(5), ...extra]);
    expect(only.reference).toMatchObject({ available: false, sampleSize: 20 });
  });
});

describe("runsContributing", () => {
  const bad = (slot) => run(slot, -1);

  it("counts runs that supplied at least one accepted value, not every usable run", () => {
    expect(stallDiagnostics(flat()).reference.runsContributing).toBe(12);
    const six = Array.from({ length: 12 }, (_, i) => (i % 2 === 0 ? run(i + 1) : bad(i + 1)));
    expect(stallDiagnostics(six).reference).toMatchObject({ sampleSize: 24, runsContributing: 6 });
    const empty = [...flat(6), { slot: 7, scenarios: [] }, { slot: 8 }];
    expect(stallDiagnostics(empty).reference).toMatchObject({
      sampleSize: 24,
      runsContributing: 6,
    });
  });

  it("ignores duplicate and invalid slots", () => {
    const dup = stallDiagnostics([...flat(), run(3, 5000)]).reference;
    expect(dup).toMatchObject({ sampleSize: 44, runsContributing: 11 });
    const invalid = stallDiagnostics([...flat(), run(0), run(1.5), run(13)]).reference;
    expect(invalid).toMatchObject({ sampleSize: 48, runsContributing: 12 });
  });
});

describe("threshold and flags", () => {
  const one = (list) => at(stallDiagnostics([...flat(), run(13, list)]), 13);

  it("does not flag exactly 1.25x and flags just above", () => {
    const r = one([1000, 1000, 1000, 1000]);
    expect(r.flaggedControls).toBe(0);
    expect(r.controls[0]).toMatchObject({ threshold: 1000, ratio: 1.25, flagged: false });
    expect(r.diagnostic).toBe("not-stalled");
    const above = one([1000.001, 800, 800, 800]);
    expect(above.controls[0].flagged).toBe(true);
    expect(above.controls[0].ratio).toBeGreaterThan(1.25);
  });

  it.each([
    [1, "not-stalled"],
    [2, "stalled"],
    [3, "stalled"],
    [4, "stalled"],
  ])("%i flagged controls -> %s", (n, diagnostic) => {
    const r = one(Array.from({ length: 4 }, (_, i) => (i < n ? 2000 : 800)));
    expect(r.flaggedControls).toBe(n);
    expect(r.diagnostic).toBe(diagnostic);
  });

  it("covers four controls per run in the fixed scenario order", () => {
    const r = one(800);
    expect(r.controls.map((c) => c.name)).toEqual(CONTROL_SCENARIOS);
  });

  it("preserves a legitimate zero mean; at a zero reference ratio is null and any positive mean flags", () => {
    const zeros = stallDiagnostics(Array.from({ length: 12 }, (_, i) => run(i + 1, 0)));
    expect(zeros.reference).toMatchObject({ available: true, value: 0 });
    expect(at(zeros, 1).controls[0]).toMatchObject({ embedMean: 0, ratio: null, flagged: false });
    const withSpike = stallDiagnostics([
      ...Array.from({ length: 12 }, (_, i) => run(i + 1, 0)),
      run(13, [1, 1, 0, 0]),
    ]);
    expect(at(withSpike, 13).diagnostic).toBe("stalled");
  });
});

describe("missing and invalid data", () => {
  it("never fills a missing control scenario", () => {
    const partial = { slot: 13, scenarios: run(13).scenarios.slice(1) };
    const r = at(stallDiagnostics([...flat(), partial]), 13);
    expect(r.diagnostic).toBe("unavailable");
    expect(codes(r)).toEqual(["scenario-missing"]);
    expect(r.controls[0]).toMatchObject({ embedMean: null, flagged: null });
  });

  it("stays stalled when two present controls exceed the threshold despite a missing one", () => {
    const partial = { slot: 13, scenarios: run(13, [2000, 2000, 800, 800]).scenarios.slice(1) };
    // only one flagged remains (scenarios 2..4 = 2000, 800, 800), so unavailable
    expect(at(stallDiagnostics([...flat(), partial]), 13).diagnostic).toBe("unavailable");
    const two = { slot: 13, scenarios: run(13, [800, 2000, 2000, 800]).scenarios.slice(1) };
    expect(at(stallDiagnostics([...flat(), two]), 13).diagnostic).toBe("stalled");
  });

  it.each([
    ["absent", {}, "embed-mean-missing"],
    ["NaN", { mean: Number.NaN }, "embed-mean-missing"],
    ["Infinity", { mean: Number.POSITIVE_INFINITY }, "embed-mean-missing"],
    ["string", { mean: "900" }, "embed-mean-missing"],
    ["negative", { mean: -1 }, "embed-mean-negative"],
  ])("rejects an invalid embed mean: %s", (_label, stat, code) => {
    const scenarios = run(13).scenarios;
    scenarios[1] = control(
      CONTROL_SCENARIOS[1],
      stat.mean === undefined ? { mean: undefined } : stat,
    );
    const r = at(stallDiagnostics([...flat(), { slot: 13, scenarios }]), 13);
    expect(codes(r)).toEqual([code]);
    expect(r.diagnostic).toBe("unavailable");
  });

  it.each([
    ["missing", undefined],
    ["negative", -1],
    ["zero", 0],
    ["fractional", 1.5],
    ["string", "10"],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])("rejects an invalid sample count n: %s", (_label, n) => {
    const scenarios = run(13).scenarios;
    scenarios[1] = control(CONTROL_SCENARIOS[1], { mean: 800, n });
    const r = at(stallDiagnostics([...flat(), { slot: 13, scenarios }]), 13);
    expect(codes(r)).toEqual(["embed-sample-empty"]);
    expect(r.controls[1]).toMatchObject({ embedMean: null, flagged: null, ratio: null });
    expect(r.diagnostic).toBe("unavailable");
    const input = flat();
    input[0].scenarios[1] = scenarios[1];
    expect(stallDiagnostics(input).reference.sampleSize).toBe(47);
  });

  it("counts invalid values out of the reference sample", () => {
    const input = flat();
    input[0].scenarios[0] = control(CONTROL_SCENARIOS[0], { mean: -5 });
    expect(stallDiagnostics(input).reference.sampleSize).toBe(47);
  });

  it("refuses a duplicated scenario name", () => {
    const scenarios = [...run(13).scenarios, run(13).scenarios[0]];
    const r = at(stallDiagnostics([...flat(), { slot: 13, scenarios }]), 13);
    expect(codes(r)).toEqual(["scenario-duplicate"]);
  });
});

describe("slots", () => {
  it("is independent of input order", () => {
    const input = [...flat(), run(13, [2000, 2000, 800, 800]), run(14, 800)];
    const forward = stallDiagnostics(input);
    const reversed = stallDiagnostics([...input].reverse());
    expect(reversed.reference).toEqual(forward.reference);
    for (const slot of [1, 7, 12, 13, 14])
      expect({ ...at(reversed, slot), index: 0 }).toEqual({ ...at(forward, slot), index: 0 });
  });

  it("makes invalid slots unavailable and keeps them out of the reference", () => {
    const bad = [0, -1, 1.5, "3", null, undefined, Number.NaN].map((slot) => ({
      slot,
      scenarios: run(1).scenarios,
    }));
    const r = stallDiagnostics([...flat(), ...bad]);
    expect(r.runs).toHaveLength(12 + bad.length);
    expect(r.reference.sampleSize).toBe(48);
    for (const x of r.runs.slice(12)) {
      expect(x).toMatchObject({ slot: null, diagnostic: "unavailable" });
      expect(codes(x)).toContain("slot-invalid");
    }
  });

  it("makes every run of a duplicated slot unavailable and out of the reference", () => {
    const input = flat();
    input.push(run(3, 5000));
    const r = stallDiagnostics(input);
    const dups = r.runs.filter((x) => x.slot === 3);
    expect(dups).toHaveLength(2);
    for (const d of dups) {
      expect(d.diagnostic).toBe("unavailable");
      expect(codes(d)).toContain("slot-duplicate");
    }
    expect(r.reference).toMatchObject({ sampleSize: 44, value: 800 });
  });

  it("keeps non-contiguous recorded slots as given", () => {
    const r = stallDiagnostics([run(2), run(9), run(12), run(13)]);
    expect(r.runs.map((x) => x.slot)).toEqual([2, 9, 12, 13]);
    expect(r.reference).toMatchObject({ available: false, sampleSize: 12 });
  });
});
