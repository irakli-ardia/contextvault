// Shared fixtures for the activation-cost tests: the four control scenarios as `scenarioMetrics`
// results built from the benchmark-shaped fixtures.
import { CHECKED } from "./ingestion-bench-server-stats-rules.mjs";
import { activationCost } from "./ingestion-compare-activation-cost.mjs";
import { changed, fullScenario, makeRun } from "./ingestion-compare-fixtures.mjs";
import { validateResult } from "./ingestion-compare-load.mjs";
import { scenarioMetrics } from "./ingestion-compare-metrics.mjs";
import { CONTROL_SCENARIOS } from "./ingestion-compare-server.mjs";

const validity = validateResult(makeRun()).server.scenarios;
/** Harness-shaped: the fixture's `transactionOutcomes` is `{ commit: 10 }`, zero keys omitted. */
export const raw = (name, edit = () => {}) => changed(fullScenario(name), edit);
export const metrics = (scenario) => scenarioMetrics(scenario, validity[scenario.name]);
/** The four control scenarios; `edits[i]` edits scenario i. */
export const four = (edits = []) =>
  CONTROL_SCENARIOS.map((name, i) => metrics(raw(name, edits[i] ?? (() => {}))));
export const total = (ms) => (s) => {
  for (const c of CHECKED) s.serverStatements.classes[c].totalExecMs = c === "sections" ? ms : 0;
};
export const reasons = (r, i = 0) => r.scenarios[CONTROL_SCENARIOS[i]].reasons.map((x) => x.code);
export const broken = (edit) => reasons(activationCost(four([edit])));
