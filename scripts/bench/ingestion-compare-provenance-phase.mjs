// Session provenance comparison that tolerates one harness fact: `serverStats` metadata is written
// only after the schema arm was applied and verified AND `startServerStats` succeeded
// (`ingestion-bench-measure.mjs`: prepareSchema, then startServerStats, then the scenarios). A run
// that failed in either step therefore cannot carry it. The loader's own failures show that: the run
// has status and "no scenarios recorded" failures, plus only the codes those two failures cause
// (schema-verified/-column/-ddl for a schema failure, control-missing for the controls never measured). Only the
// `serverStats` field is exempted, and only for such a run; every other recorded field is still
// compared, and any other run missing `serverStats` still mismatches. PROVISIONAL, not an R12 decision.

import { compareProvenance } from "./ingestion-compare-provenance.mjs";

const REQUIRED = ["status", "scenarios"];
// Closed set: any other failure code (environment, container, a recorded scenario's own failure)
// contradicts "stopped before measurement" and keeps the run fully compared.
const PRE_MEASUREMENT = new Set([
  ...REQUIRED,
  "schema-verified",
  "schema-column",
  "schema-ddl",
  "control-missing",
]);

/** True only for a run whose recorded failures prove it stopped before any scenario was measured. */
export function failedBeforeMeasurement(item) {
  const codes = new Set((Array.isArray(item.failures) ? item.failures : []).map((f) => f?.code));
  return (
    item.provenance?.serverStats === null &&
    REQUIRED.every((c) => codes.has(c)) &&
    [...codes].every((c) => PRE_MEASUREMENT.has(c))
  );
}

const withoutServerStats = ({ serverStats: _s, ...rest }) => rest;

/**
 * `items` are described runs (`file`, `provenance`, `failures`). The reference is the first run that
 * did not fail before measurement, so a missing post-setup field is never blamed on healthy runs.
 * Those early failures are compared on every field except `serverStats`, against the reference
 * minus that field. `consistent` keeps its meaning (the compared fields agree); `complete` is false
 * when any run's `serverStats` was not compared, and `serverStatsExempt` names those files, sorted.
 */
export function compareSessionProvenance(items) {
  const early = items.filter(failedBeforeMeasurement);
  const rest = items.filter((i) => !early.includes(i));
  const exempt = early.map((i) => i.file).sort();
  const complete = items.length > 0 && early.length === 0;
  if (early.length === 0)
    return { ...compareProvenance(items), complete, serverStatsExempt: exempt };
  if (rest.length === 0) {
    return { ...compareProvenance(early.map(strip)), complete, serverStatsExempt: exempt };
  }
  const full = compareProvenance(rest);
  const reference = strip(rest[0]);
  const partial = compareProvenance([reference, ...early.map(strip)]);
  const mismatches = [...full.mismatches, ...partial.mismatches];
  return {
    consistent: mismatches.length === 0,
    complete,
    reference: full.reference,
    serverStatsExempt: exempt,
    mismatches,
  };
}

const strip = (i) => ({ file: i.file, provenance: withoutServerStats(i.provenance) });
