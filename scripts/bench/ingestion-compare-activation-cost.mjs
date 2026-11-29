// Candidate activation-cost proxy from the extracted server statistics of the four maximum-size
// concurrency-1 control scenarios. Pure and fail-closed: any doubt yields reason codes and no number.
//
// x (per scenario) = sum over CHECKED classes of server totalExecMs / activationTransactions.
// Y (per run)      = median of the four x values (mean of the two middle values).
//
// This is NOT a measured median activation time. `totalExecMs` is a scenario-wide total of
// statement execution inside PostgreSQL for the worker role: it excludes client round trips,
// embedding, parsing and lock waits outside statements, and it is not attributed to individual
// activations, so no per-activation distribution exists. It only becomes a candidate metric once
// R12 is approved; nothing here is a threshold, exclusion, verdict or statistical comparison.

import { CHECKED } from "./ingestion-bench-server-stats-rules.mjs";
import { get, num, str } from "./ingestion-compare-metrics.mjs";
import { CONTROL_SCENARIOS, failure } from "./ingestion-compare-server.mjs";

/** Classes the activation transaction runs exactly once; the others are batched inserts. */
export const ONCE_PER_ACTIVATION = ["lockDocument", "lockVersion", "markReady", "movePointer"];

function countReasons(m) {
  const [jobs, completed, activations] = ["jobs", "completed", "activations"].map((k) =>
    num(get(m, k)),
  );
  if (jobs === null || completed === null || activations === null)
    return [failure("activation-counts-missing", "jobs, completed or activations")];
  if (activations < 0) return [failure("activation-count-negative", activations)];
  if (activations === 0) return [failure("zero-denominator", activations)];
  if (!Number.isInteger(activations) || jobs !== activations || completed !== activations)
    return [failure("activation-counts-mismatch", `${jobs}/${completed}/${activations}`)];
  return [];
}

const isCount = (v) => Number.isInteger(v) && v >= 0;

/**
 * Statement totals include statements of transactions that later rolled back, so the count
 * invariants cannot prove commits. Require a passed verification, zero rollbacks and errors, and
 * valid commit evidence. `scenarioMetrics` already reads an absent rollback/error key as zero only
 * beside a valid commit count; here every counter must be a non-negative integer.
 *
 * `commit` tallies every committed transaction of the scenario (claims, transitions, activations),
 * not only activations, so it cannot be reconciled for equality. With no rollback or error every
 * activation transaction committed, so it must be at least `activations`.
 */
function commitReasons(m, activations) {
  const verified = get(m, "verified");
  const outcomes = get(get(m, "reliability"), "transactionOutcomes");
  const unverified =
    verified === true
      ? []
      : [failure("scenario-unverified", verified === false ? "false" : "missing")];
  return [...unverified, ...outcomeReasons(outcomes, activations)];
}

function outcomeReasons(outcomes, activations) {
  const [commit, rollback, error] = ["commit", "rollback", "error"].map((k) => get(outcomes, k));
  if (![commit, rollback, error].every(isCount))
    return [failure("transaction-outcomes-invalid", "commit, rollback or error")];
  if (rollback !== 0) return [failure("transaction-rollback", rollback)].concat(errorReason(error));
  if (error !== 0) return errorReason(error);
  return activations !== null && commit < activations
    ? [failure("commit-count-below-activations", `${commit}/${activations}`)]
    : [];
}

const errorReason = (error) => (error !== 0 ? [failure("transaction-error", error)] : []);

function figureReasons(name, c) {
  const match = get(c, "callsMatch");
  const time = num(get(c, "totalExecMs"));
  return [
    ...(match === false ? [failure("calls-mismatch", name)] : []),
    ...(match !== true && match !== false ? [failure("calls-unverified", name)] : []),
    ...(time === null ? [failure("timing-missing", name)] : []),
    ...(time !== null && time < 0 ? [failure("timing-negative", name)] : []),
  ];
}

const calledOnce = (c, activations) =>
  num(get(c, "calls")) === activations && num(get(c, "clientCalls")) === activations;

function classReasons(classes, activations) {
  return CHECKED.flatMap((name) => {
    const c = get(classes, name);
    if (c === null || c === undefined) return [failure("class-missing", name)];
    const once = ONCE_PER_ACTIVATION.includes(name) && activations !== null;
    return [
      ...figureReasons(name, c),
      ...(once && !calledOnce(c, activations) ? [failure("statement-count-mismatch", name)] : []),
    ];
  });
}

const refused = (code, detail = "") => ({ x: null, reasons: [failure(code, detail)] });

/** A reason when the scenario has no usable server statistics at all, else `null`. */
function serverRefusal(m) {
  if (m === undefined) return refused("scenario-missing");
  const server = get(m, "server");
  if (server === null || server === undefined) return refused("server-missing");
  const status = get(server, "status");
  return status === "valid" ? null : refused("server-status-invalid", str(status) ?? "");
}

/** One scenario's `x`, or the reasons it is unavailable. `m` is a `scenarioMetrics` result. */
function scenarioCost(m) {
  const refusal = serverRefusal(m);
  if (refusal) return refusal;
  const classes = get(get(m, "server"), "classes");
  const counts = countReasons(m);
  const activations = counts.length === 0 ? num(get(m, "activations")) : null;
  const reasons = [
    ...commitReasons(m, activations),
    ...counts,
    ...classReasons(classes, activations),
  ];
  if (reasons.length > 0) return { x: null, reasons };
  const total = CHECKED.reduce((sum, name) => sum + get(classes, name).totalExecMs, 0);
  const x = total / activations;
  return Number.isFinite(x) ? { x, reasons } : refused("timing-overflow");
}

const median4 = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[1] + sorted[2]) / 2;
};

/**
 * `scenarios`: the `scenarioMetrics(scenario, validity)` results of one run, where `validity` is
 * the scenario's entry of `validateResult(run).server.scenarios`. Returns `{ y, scenarios }`;
 * `y` is `null` unless all four control scenarios are available. A duplicated name is refused.
 */
export function activationCost(scenarios) {
  const list = Array.isArray(scenarios) ? scenarios : [];
  const byName = new Map();
  for (const m of list) {
    const name = str(get(m, "name"));
    if (name === null) continue;
    byName.set(name, byName.has(name) ? null : m);
  }
  const result = Object.fromEntries(
    CONTROL_SCENARIOS.map((name) => [
      name,
      byName.get(name) === null
        ? { x: null, reasons: [failure("scenario-duplicate", name)] }
        : scenarioCost(byName.get(name)),
    ]),
  );
  const xs = CONTROL_SCENARIOS.map((name) => result[name].x);
  return { y: xs.every((x) => x !== null) ? median4(xs) : null, scenarios: result };
}
