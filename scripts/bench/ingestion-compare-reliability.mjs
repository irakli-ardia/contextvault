// Reliability EVIDENCE per run and counts per arm. It preserves what each run recorded (loader
// failures, standing, activation cost, stall, timing, transactions, job events, verification and
// what is missing) and tallies it; it defines no threshold, rate, confidence or verdict.

import { get } from "./ingestion-compare-metrics.mjs";

const JOB_KEYS = ["total", "processed", "retry", "failed", "error", "rejected", "other"];

function scenarioEvidence(m) {
  const rel = get(m, "reliability");
  const jobs = get(rel, "jobEvents");
  const server = get(m, "server");
  return {
    name: get(m, "name") ?? null,
    verified: get(m, "verified") ?? null,
    transactionOutcomes: get(rel, "transactionOutcomes") ?? null,
    jobEvents: jobs ? Object.fromEntries(JOB_KEYS.map((k) => [k, get(jobs, k) ?? null])) : null,
    reasons: jobs ? get(jobs, "reasons") : null,
    statementErrors: get(rel, "statementErrors") ?? null,
    serverStatus: get(server, "status") ?? null,
    serverReasons: get(server, "reasons") ?? [],
  };
}

function missingEvidence(entry, scenarios) {
  const out = [];
  if (entry === undefined) out.push("loader-entry");
  else if (!Array.isArray(entry.metrics) || scenarios.length === 0) out.push("scenario-metrics");
  for (const s of scenarios) {
    const t = s.transactionOutcomes;
    if (s.verified === null) out.push(`verification:${s.name}`);
    if (s.jobEvents === null) out.push(`job-log:${s.name}`);
    if (!t || [t.commit, t.rollback, t.error].some((v) => v === null))
      out.push(`transaction-outcomes:${s.name}`);
  }
  return out;
}

const dropNull = (v, fallback) => v ?? fallback;

/** Everything the run recorded about reliability, with nothing dropped or interpreted. */
export function runEvidence({ entry, outcome, cost, diagnostic, timing }) {
  const scenarios = Array.isArray(entry?.metrics) ? entry.metrics.map(scenarioEvidence) : [];
  return {
    loaderFailures: Array.isArray(entry?.failures) ? entry.failures : [],
    standing: dropNull(entry?.standing?.standing, null),
    standingReasons: outcome.all,
    activationCost: { y: cost.y, scenarios: cost.scenarios },
    stall: {
      diagnostic: dropNull(diagnostic?.diagnostic, null),
      reasons: dropNull(diagnostic?.reasons, []),
    },
    timing: {
      gap: dropNull(timing?.gap, null),
      failures: dropNull(timing?.failures, []),
      warnings: dropNull(timing?.warnings, []),
    },
    server: {
      enabled: dropNull(entry?.server?.enabled, null),
      issues: dropNull(entry?.server?.issues, null),
    },
    scenarios,
    missing: missingEvidence(entry, scenarios),
  };
}

const sorted = (obj) =>
  Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Per arm: run count, runs per label, and runs per `category:code` reason. Keys are sorted. */
export function armCounts(runs) {
  const arms = {};
  for (const r of runs) {
    const key = r.arm ?? "?";
    arms[key] ??= { runs: 0, labels: {}, reasons: {} };
    const arm = arms[key];
    arm.runs += 1;
    arm.labels[r.usability.label] = (arm.labels[r.usability.label] ?? 0) + 1;
    const keys = Object.entries(r.usability.reasons).flatMap(([cat, list]) =>
      list.map((x) => `${cat}:${x.code}`),
    );
    for (const k of new Set(keys)) arm.reasons[k] = (arm.reasons[k] ?? 0) + 1;
  }
  return sorted(
    Object.fromEntries(
      Object.entries(arms).map(([k, a]) => [
        k,
        { ...a, labels: sorted(a.labels), reasons: sorted(a.reasons) },
      ]),
    ),
  );
}
