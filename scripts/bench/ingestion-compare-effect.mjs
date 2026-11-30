// Offline block effect of arm B (stored-tsv) against arm A (baseline), from `assessSession()`
// output only. PROVISIONAL: R12 is NOT approved. Nothing here is a verdict, a winner, an approval
// or evidence that authorizes anything; the instrumentation is uncalibrated and the design is not
// randomized.
//
// Y is a server-execution cost proxy (summed PostgreSQL statement execution per activation), not
// end-to-end activation latency. Within a block with runs A1 B1 B2 A2 (or B1 A1 A2 B2):
//   L = (ln B1 + ln B2) / 2 - (ln A1 + ln A2) / 2,   block ratio = exp(L).
// L > 0: B costs more than A; L < 0: B costs less. Pooling uses only usable blocks of a session
// that is complete, structurally valid, reference-adequate and has at least 3 usable blocks.
// Per-block descriptive effects are reported for every block, eligible session or not. Excluded
// complete blocks appear in a separate pooled sensitivity analysis only when the session is
// eligible, and they never enter the primary estimate. Sensitivity is descriptive: it never
// authorizes a verdict, a winner or a regression call.

import { blockRange, pooled, signCounts, signFlip } from "./ingestion-compare-effect-stats.mjs";

export const EFFECT_METHOD = Object.freeze({
  name: "block-log-ratio-median",
  approved: false,
  measurement: "Y: server-execution cost proxy, not end-to-end activation latency",
  blockEffect: "L = (ln B1 + ln B2)/2 - (ln A1 + ln A2)/2; ratio = exp(L)",
  primary: "median of L over usable blocks; meanRatio is the geometric mean block ratio",
  minUsableBlocks: 3,
});

const FLAGS = Object.freeze({
  approved: false,
  authorizesConclusion: false,
  instrumentation: "uncalibrated",
});
const ORIENTATIONS = new Set(["ABBA", "BAAB"]);
const why = (code, detail = "") => ({ code, detail });
const isList = (v) => Array.isArray(v);
const isObj = (v) => v !== null && typeof v === "object";
const raw = (v) => `${typeof v}:${String(v)}`;

function yReason(y) {
  if (y === null || y === undefined) return "y-missing";
  if (typeof y !== "number") return "y-not-a-number";
  if (!Number.isFinite(y)) return "y-not-finite";
  return y > 0 ? null : "y-not-positive";
}

/** Rounded-away results (`exp` overflow or underflow) are refused rather than emitted. */
const safeRatio = (l) => {
  const r = Math.exp(l);
  return Number.isFinite(r) && r > 0 ? r : null;
};

function shape(runs) {
  const reasons = [];
  if (runs.length !== 4) reasons.push(why("block-run-count", String(runs.length)));
  const positions = runs.map((r) => r.position);
  if (new Set(positions).size !== positions.length) reasons.push(why("duplicate-position"));
  if (![1, 2, 3, 4].every((p) => positions.includes(p)) && runs.length === 4)
    reasons.push(why("invalid-position"));
  return reasons;
}

/** Returns `{ effect, reasons }` for one block's runs sorted by position. */
function computeEffect(runs) {
  const reasons = shape(runs);
  const bad = runs.flatMap((r) => {
    const code = yReason(yOf(r));
    return code ? [why(code, `position ${r.position}`)] : [];
  });
  const orientation = runs.map((r) => r.arm).join("");
  if (reasons.length === 0 && !ORIENTATIONS.has(orientation))
    reasons.push(why("unsupported-orientation", orientation));
  reasons.push(...bad);
  if (reasons.length > 0) return { effect: null, reasons };
  const ln = (arm) =>
    runs.filter((r) => r.arm === arm).map((r) => Math.log(r.evidence.activationCost.y));
  const [a, b] = [ln("A"), ln("B")];
  const logEffect = (b[0] + b[1]) / 2 - (a[0] + a[1]) / 2;
  const ratio = Number.isFinite(logEffect) ? safeRatio(logEffect) : null;
  if (ratio === null) return { effect: null, reasons: [why("ratio-out-of-range")] };
  return { effect: { logEffect, ratio, direction: Math.sign(logEffect) }, reasons: [] };
}

const yOf = (r) => r.evidence?.activationCost?.y;
const finiteOrNull = (y) => (typeof y === "number" && Number.isFinite(y) ? y : null);
const measurement = (r) => ({
  file: r.file ?? null,
  slot: r.slot ?? null,
  position: r.position ?? null,
  arm: r.arm ?? null,
  y: finiteOrNull(yOf(r)),
});

const runReasons = (r) =>
  Object.entries(r.usability?.reasons ?? {}).flatMap(([cat, l]) =>
    (isList(l) ? l : []).map((x) => `${cat}:${x?.code}`),
  );

function blockEntry(b, allRuns) {
  const runs = allRuns
    .filter((r) => r?.block === b.block)
    .sort((x, y) => (x.position ?? 9) - (y.position ?? 9) || (x.slot ?? 0) - (y.slot ?? 0));
  const usable = b.status === "usable";
  const { effect, reasons } = computeEffect(runs);
  return {
    block: b.block,
    orientation: runs.map((r) => r.arm ?? "?").join(""),
    usable,
    status: b.status,
    complete: b.complete === true,
    runs: runs.map(measurement),
    exclusion: usable
      ? null
      : {
          labels: isList(b.labels) ? b.labels : [],
          replaceable: b.replaceable === true,
          reviewRequired: b.reviewRequired === true,
          runReasons: runs.flatMap((r) => runReasons(r).map((c) => `slot ${r.slot}: ${c}`)),
        },
    effect,
    reasons,
  };
}

/** A block entry with no valid integer identity is kept, never pooled and makes the session ineligible. */
const malformedEntry = (b) => ({
  block: null,
  orientation: "",
  usable: false,
  status: isObj(b) ? (b.status ?? null) : null,
  complete: false,
  runs: [],
  exclusion: null,
  effect: null,
  reasons: [why("block-malformed", raw(isObj(b) ? b.block : b))],
});

/** Runs whose `block` matches no valid entry; ids are never coerced. Sorted, so input order is moot. */
function unassignedRuns(runs, blocks) {
  const ids = new Set(blocks.filter((b) => b.block !== null).map((b) => b.block));
  return runs
    .filter((r) => !(isObj(r) && ids.has(r.block)))
    .map((r) =>
      why("run-unassigned", isObj(r) ? `slot ${raw(r.slot)}: block ${raw(r.block)}` : raw(r)),
    )
    .sort((x, y) => (x.detail < y.detail ? -1 : Number(x.detail > y.detail)));
}

/** Valid ids first by number, then malformed; ties by serialized entry, never by input position. */
function byIdentity(x, y) {
  const d = Number(x.block === null) - Number(y.block === null) || (x.block ?? 0) - (y.block ?? 0);
  if (d !== 0) return d;
  const [kx, ky] = [JSON.stringify(x), JSON.stringify(y)];
  return kx < ky ? -1 : Number(kx > ky);
}

/** One reason per extra copy of a block number; such a block is never pooled. */
function duplicateBlocks(blocks) {
  const seen = new Set();
  return blocks.flatMap(({ block }) => {
    if (block === null) return [];
    const dup = seen.has(block);
    seen.add(block);
    return dup ? [why("duplicate-block", `block ${block}`)] : [];
  });
}

function sessionReasons(a) {
  const checks = [
    [a.decision?.decision !== "stop-complete", "decision-not-stop-complete", a.decision?.decision],
    [a.structural?.valid !== true, "structure-invalid", ""],
    [a.reference?.adequate !== true, "reference-inadequate", ""],
    [a.session?.status !== "valid", "session-not-valid", a.session?.status],
  ];
  return checks.filter(([bad]) => bad).map(([, code, detail]) => why(code, String(detail)));
}

function eligibility(a, blocks, unassigned) {
  const reasons = sessionReasons(a);
  reasons.push(...duplicateBlocks(blocks));
  for (const b of blocks.filter((x) => x.block === null)) reasons.push(...b.reasons);
  reasons.push(...unassigned);
  const usable = blocks.filter((b) => b.usable);
  if (usable.length < EFFECT_METHOD.minUsableBlocks)
    reasons.push(why("too-few-usable-blocks", String(usable.length)));
  for (const b of usable.filter((x) => x.effect === null))
    reasons.push(why("usable-block-effect-unavailable", `block ${b.block}`));
  return reasons;
}

function sensitivity(blocks) {
  const logs = (list) => list.filter((b) => b.effect).map((b) => b.effect.logEffect);
  const included = blocks.filter((b) => b.usable);
  const excluded = blocks.filter((b) => !b.usable && b.complete);
  const all = [...included, ...excluded.filter((b) => b.effect)].sort((x, y) => x.block - y.block);
  return {
    descriptiveOnly: true,
    includedBlocks: included.map((b) => b.block),
    excludedCompleteBlocks: excluded.map((b) => ({
      block: b.block,
      status: b.status,
      exclusion: b.exclusion,
      effect: b.effect,
    })),
    blocksWithEffect: all.map((b) => b.block),
    estimate: logs(all).length > 0 ? pooled(logs(all)) : null,
  };
}

const empty = (reasons) => ({
  method: EFFECT_METHOD,
  eligible: false,
  eligibilityReasons: reasons,
  blocks: [],
  primary: null,
  interval: null,
  signCounts: null,
  signFlip: null,
  sensitivity: null,
  ...FLAGS,
});

/** `assessment` is `assessSession()` output. Never throws; never mutates its input. */
export function comparisonEffect(assessment) {
  if (!isList(assessment?.runs) || !isList(assessment?.blocks))
    return empty([why("assessment-malformed")]);
  const runs = assessment.runs.filter(isObj);
  const blocks = assessment.blocks
    .map((b) =>
      isObj(b) && Number.isSafeInteger(b.block) && b.block >= 1
        ? blockEntry(b, runs)
        : malformedEntry(b),
    )
    .sort(byIdentity);
  const reasons = eligibility(assessment, blocks, unassignedRuns(assessment.runs, blocks));
  const out = { ...empty(reasons), blocks };
  if (reasons.length > 0) return out;
  const logs = blocks.filter((b) => b.usable).map((b) => b.effect.logEffect);
  return {
    ...out,
    eligible: true,
    primary: pooled(logs),
    interval: blockRange(logs),
    signCounts: signCounts(logs),
    signFlip: signFlip(logs),
    sensitivity: sensitivity(blocks),
  };
}
