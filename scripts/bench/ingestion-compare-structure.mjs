// Structural validity of a comparison session, separate from run-level validity. A structural
// failure means the session cannot be trusted as a sequence of comparable runs (identity, order,
// time, provenance, arm or file association); a run-level failure only makes one run unusable.
// Loader failure codes are partitioned below; a code in neither set is structural, so a new
// loader check can never be silently treated as a mere run problem. PROVISIONAL, not R12.
//
// Assumed: provenance-bearing fields (gitSha, dirty tree, diff hash, command line, environment,
// containers) and identity/time/arm fields are structural; verification, cleanup, scenario and
// schema-definition failures are run-level (they are also `unresolved` in the run's standing).

import { isRecord } from "./ingestion-compare-provenance.mjs";

const STRUCTURAL_LOADER = new Set([
  "malformed-json",
  "structure",
  "unsupported-file-type",
  "unreadable",
  "run-id",
  "experiment-id",
  "timestamp",
  "benchmark",
  "git-sha",
  "dirty-tree",
  "diff-hash",
  "cli-arguments",
  "cli-command",
  "cli-config",
  "environment",
  "container",
  "schema-arm",
  "legacy",
]);
const RUN_LEVEL_LOADER = new Set([
  "status",
  "cleanup",
  "schema-verified",
  "schema-column",
  "schema-ddl",
  "scenarios",
  "scenario-verification",
  "control-missing",
  "control-invalid",
]);

const note = (code, detail, source) => ({ code, detail, source });
const text = (v) => (typeof v === "string" ? v.slice(0, 120) : typeof v);

/** `session` failures other than the run-level `run-invalid`, as structural notes. */
function sessionNotes(session) {
  const list = Array.isArray(session?.failures) ? session.failures : [];
  return list
    .filter((f) => f?.code !== "run-invalid")
    .map((f) => note(text(f?.code), text(f?.detail), "session"));
}

function loaderNotes(entries) {
  return (Array.isArray(entries) ? entries : []).flatMap((e) => {
    const file = text(e?.file);
    const list = isRecord(e) && Array.isArray(e.failures) ? e.failures : [];
    return list.flatMap((f) => {
      const code = typeof f?.code === "string" ? f.code : null;
      if (code !== null && RUN_LEVEL_LOADER.has(code)) return [];
      const known = code !== null && STRUCTURAL_LOADER.has(code);
      return [
        note(
          known ? "loader-structural" : "loader-unknown-code",
          `${file}: ${text(code)}`,
          "loader",
        ),
      ];
    });
  });
}

const listed = (items, source) =>
  (Array.isArray(items) ? items : []).map((f) => note(text(f?.code), text(f?.detail), source));

/**
 * Every structural failure, in a fixed order: session structure, loader codes, file association,
 * directory-level errors. Empty means structurally valid. Never throws, never mutates.
 */
export function structuralFailures({ session, entries, joinFailures, loadErrors }) {
  return [
    ...sessionNotes(session),
    ...loaderNotes(entries),
    ...listed(joinFailures, "join"),
    ...listed(loadErrors, "directory"),
  ];
}
