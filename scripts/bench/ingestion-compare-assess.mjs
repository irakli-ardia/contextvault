// Offline assessment of a comparison session: structure, run usability, block usability, the
// proposed next-block decision and reliability evidence. Pure: it takes `loadDirectory()` output,
// reads nothing and mutates nothing. PROVISIONAL offline policy; R12 is NOT approved and no output
// authorizes a benchmark run. It makes no statistical comparison and issues no verdict.
//
// Structure and run validity are separate. A structural failure (order, identity, time,
// provenance, arm, file association, unreadable directory) invalidates the whole session; every
// run then carries it. Any other problem makes only that run unusable, with every reason kept.

import { classifyBlocks } from "./ingestion-compare-block-usability.mjs";
import { groupSession, PROPOSED_PROTOCOL } from "./ingestion-compare-blocks.mjs";
import { joinByFile } from "./ingestion-compare-join.mjs";
import { nextBlock } from "./ingestion-compare-next-block.mjs";
import { referenceAdequacy } from "./ingestion-compare-reference.mjs";
import { armCounts, runEvidence } from "./ingestion-compare-reliability.mjs";
import { missingYReasons, outcomeReasons, stallFacts } from "./ingestion-compare-run-facts.mjs";
import { stallDiagnostics } from "./ingestion-compare-stalls.mjs";
import { structuralFailures } from "./ingestion-compare-structure.mjs";
import { runTimings } from "./ingestion-compare-timing.mjs";
import { runUsability } from "./ingestion-compare-usability.mjs";

const INITIAL_RUNS = 12;
const correctlyPlaced = (r) => r.slot !== null && r.expected !== null && r.label === r.expected;

function assessRun(r, ctx) {
  const entry = ctx.entries.get(r.file);
  const outcome = outcomeReasons(entry);
  const y = missingYReasons(entry);
  const timing = ctx.timings.get(r.slot);
  const diagnostic = ctx.diagnostics.get(r.slot);
  const stall = stallFacts(diagnostic, ctx.reference);
  const usability = runUsability({
    structural: ctx.structural,
    defects: outcome.defects,
    unresolved: outcome.unresolved,
    missingY: y.reasons,
    pending: ctx.pending,
    ...stall,
    timing: timing?.failures,
  });
  return {
    file: r.file ?? null,
    slot: r.slot,
    block: r.block,
    position: r.position,
    arm: r.label,
    usability,
    evidence: runEvidence({ entry, outcome, cost: y.cost, diagnostic, timing }),
  };
}

/** `loaded` is `loadDirectory()` output (`entries`, `errors`). */
export function assessSession(loaded) {
  const entries = Array.isArray(loaded?.entries) ? loaded.entries : [];
  const session = groupSession(entries);
  const { pairs, failures: joinFailures } = joinByFile(session.runs, entries);
  const structural = structuralFailures({
    session,
    entries,
    joinFailures,
    loadErrors: Array.isArray(loaded?.errors)
      ? loaded.errors
      : [{ code: "load-errors-missing", detail: "" }],
  });
  const byFile = new Map(pairs.map((p) => [p.file, p.entry]));
  const fed = session.runs.filter((r) => correctlyPlaced(r) && byFile.has(r.file));
  const stalls = stallDiagnostics(
    fed.map((r) => ({ slot: r.slot, scenarios: byFile.get(r.file).metrics })),
  );
  const reference = referenceAdequacy(stalls, new Map(fed.map((r) => [r.slot, r.label])));
  const placed = session.runs.filter((r) => r.slot !== null).length;
  const ctx = {
    entries: byFile,
    structural,
    reference,
    diagnostics: new Map(stalls.runs.map((d) => [fed[d.index].slot, d])),
    timings: runTimings(session.gaps, new Map(session.runs.map((r) => [r.slot, r.block]))),
    pending:
      placed < INITIAL_RUNS
        ? [{ code: "initial-session-incomplete", detail: `${placed}/12`, scope: "run" }]
        : [],
  };
  const runs = session.runs.map((r) => assessRun(r, ctx));
  const blocks = classifyBlocks(session.blocks, runs, structural.length > 0);
  return {
    protocol: PROPOSED_PROTOCOL,
    approved: false,
    authorizesExecution: false,
    structural: { valid: structural.length === 0, failures: structural },
    session: {
      status: session.status,
      runCount: session.runCount,
      incomplete: session.incomplete,
      warnings: session.warnings,
      provenance: session.provenance,
    },
    reference,
    runs,
    blocks,
    decision: nextBlock(blocks, structural.length > 0),
    arms: armCounts(runs),
  };
}
