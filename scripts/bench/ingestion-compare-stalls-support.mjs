// Shared fixtures for the stall diagnostic tests: control scenarios as `scenarioMetrics` results.
import { changed, fullScenario } from "./ingestion-compare-fixtures.mjs";
import { scenarioMetrics } from "./ingestion-compare-metrics.mjs";
import { CONTROL_SCENARIOS } from "./ingestion-compare-server.mjs";

/** `scenarioMetrics` of a control scenario whose embed stat is `stat` (overrides the fixture's). */
export const control = (name, stat) =>
  scenarioMetrics(
    changed(fullScenario(name), (s) => {
      s.summary.max.embedMs = { n: 10, min: 0, median: 0, p95: 0, max: 0, mean: 0, ...stat };
    }),
  );
export const means = (list) => CONTROL_SCENARIOS.map((n, i) => control(n, { mean: list[i] }));
/** A run at `slot` whose four control means are `list` (a number applies to all four). */
export const run = (slot, list = 800) => ({
  slot,
  scenarios: means(Array.isArray(list) ? list : Array(4).fill(list)),
});
/** Slots 1..n, all four means 800: reference 800, threshold 1000. */
export const flat = (n = 12) => Array.from({ length: n }, (_, i) => run(i + 1));
export const at = (r, slot) => r.runs.find((x) => x.slot === slot);
export const codes = (r) => r.reasons.map((x) => x.code);

/**
 * Joins `groupSession().runs` to loader entries by exact `file`, never by array index (the two
 * arrays are ordered differently). Throws on a duplicated or missing file instead of guessing.
 */
export function joinByFile(runs, entries) {
  const byFile = new Map();
  for (const e of entries) {
    if (byFile.has(e.file)) throw new Error(`duplicate loader file: ${e.file}`);
    byFile.set(e.file, e);
  }
  const seen = new Set();
  return runs.map((g) => {
    if (seen.has(g.file)) throw new Error(`duplicate grouped file: ${g.file}`);
    seen.add(g.file);
    const entry = byFile.get(g.file);
    if (entry === undefined) throw new Error(`no loader entry for file: ${g.file}`);
    return { slot: g.slot, scenarios: entry.metrics };
  });
}
