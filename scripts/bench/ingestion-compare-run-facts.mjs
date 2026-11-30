// Reasons about one run, gathered from its loader entry: outcome standing, activation cost and
// server verification. Total over any input, never throws, never mutates. PROVISIONAL (R12).
// A reason of kind `correctness` is a defect; any other non-`performance` kind, including one this
// code does not know, is `unresolved` (fail closed). `performance` reasons stay evidence only.

import { activationCost } from "./ingestion-compare-activation-cost.mjs";
import { isRecord } from "./ingestion-compare-provenance.mjs";

const note = (code, detail, scope = "run") => ({ code, detail, scope });
const text = (v) => (typeof v === "string" ? v.slice(0, 120) : typeof v);

/** Occurrences as recorded: a non-negative integer or null (absent). A present bad value is flagged. */
const countOf = (r) => {
  const n = r?.count;
  if (n === undefined) return { count: null };
  return Number.isInteger(n) && n >= 0 ? { count: n } : { count: null, countMalformed: true };
};

const asReason = (r) => ({
  kind: typeof r?.kind === "string" ? r.kind : "unknown",
  code: text(r?.code),
  detail: r?.detail === null || r?.detail === undefined ? "" : text(r.detail),
  scope: text(r?.scope),
  ...countOf(r),
});

/** Standing reasons split by kind; absent or malformed standing is itself unresolved. */
export function outcomeReasons(entry) {
  const standing = entry?.standing;
  const raw = isRecord(standing) && Array.isArray(standing.reasons) ? standing.reasons : null;
  const reasons = (raw ?? []).map(asReason);
  const defects = reasons.filter((r) => r.kind === "correctness");
  const unresolved = reasons
    .filter((r) => r.kind !== "correctness" && r.kind !== "performance")
    .map((r) => note(r.code, r.detail, r.scope));
  const seen = new Set(reasons.filter((r) => r.code === "loader-failure").map((r) => r.detail));
  const failures = Array.isArray(entry?.failures) ? entry.failures : [];
  const loader = failures
    .map((f) => text(f?.code))
    .filter((code) => !seen.has(code))
    .map((code) => note("loader-failure", code));
  const standingBad =
    raw === null ||
    (standing.standing !== "valid" && standing.standing !== "outcome") ||
    entry?.valid !== true;
  return {
    all: reasons,
    defects: defects.map((r) => note(r.code, r.detail, r.scope)),
    unresolved: [
      ...unresolved,
      ...loader,
      ...(unresolved.length + loader.length === 0 && standingBad
        ? [note(raw === null ? "standing-missing" : "standing-not-accepted", "")]
        : []),
    ],
  };
}

const finiteCost = (y) => typeof y === "number" && Number.isFinite(y) && y >= 0;

/** Y must be valid and run-level server verification must hold; every failing check is listed. */
export function missingYReasons(entry) {
  const server = entry?.server;
  const cost = activationCost(entry?.metrics);
  const out = [];
  if (!isRecord(server)) out.push(note("server-missing", ""));
  else {
    if (server.enabled !== true) out.push(note("server-not-enabled", ""));
    if (!Array.isArray(server.issues)) out.push(note("server-issues-malformed", ""));
    else if (server.issues.length > 0) out.push(note("server-issues", text(server.issues[0])));
  }
  if (!finiteCost(cost.y)) {
    out.push(note("activation-cost-unavailable", ""));
    for (const [scope, s] of Object.entries(cost.scenarios))
      for (const r of s.reasons) out.push(note(r.code, r.detail, scope));
  }
  return { reasons: out, cost };
}

/** Stall reasons for one run: `diagnostic` is its B1 result (absent if never computed). */
export function stallFacts(diagnostic, adequacy) {
  const unknown = [...adequacy.reasons];
  if (diagnostic === undefined) unknown.push(note("diagnostic-not-computed", ""));
  else if (diagnostic.diagnostic === "unavailable") {
    const own = diagnostic.reasons.map((r) => note(r.code, r.detail));
    unknown.push(...(own.length > 0 ? own : [note("diagnostic-unavailable", "")]));
  }
  const stalled =
    diagnostic?.diagnostic === "stalled"
      ? [note("stalled", `${diagnostic.flaggedControls} controls flagged`)]
      : [];
  return { stallUnknown: unknown, stalled };
}
