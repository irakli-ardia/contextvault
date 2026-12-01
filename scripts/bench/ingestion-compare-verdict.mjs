// Offline CANDIDATE verdict for a comparison session, from `assessSession()` and `comparisonEffect()`
// output only. PROPOSED R12 candidate: R12 is NOT approved, the instrumentation is uncalibrated and
// nothing here approves, authorizes or concludes anything. No new threshold, estimator, stopping
// rule or R3 limit lives here; the effect arithmetic is the existing one, read as it is.
//
// Precedence (first tier with a reason names the verdict; reasons of every tier are all kept):
//   1 invalid-experiment        malformed/unknown assessment, stop-invalid, structural failure
//   2 correctness-failure       stop-defect, defect block or run
//   3 manual-review-required    stop-review (incl. unauthorized-block), review block, unresolved run
//   4 session-incomplete        continue-initial, complete-block, propose-block
//   5 insufficient-evidence     stop-inconclusive
//   6 calculation-refused       stop-complete but the effect cannot be trusted or was refused
//   7/8 statistically-inconclusive | increase-supported | decrease-supported
// Directional labels are an exploratory sign rule over block log ratios L (L > 0: B costs more than
// A). They are not significance claims: with 3 usable blocks the nominal coverage is 75% and the
// smallest two-sided sign-flip p is 0.25.

import { comparisonEffect } from "./ingestion-compare-effect.mjs";
import { signCounts } from "./ingestion-compare-effect-stats.mjs";
import {
  descriptiveLayer,
  inferenceLayer,
  LIMITATIONS,
  protocolLayer,
} from "./ingestion-compare-verdict-evidence.mjs";
import { effectSnapshot } from "./ingestion-compare-verdict-snapshot.mjs";

const DECISIONS = Object.freeze({
  "stop-invalid": "invalid",
  "stop-defect": "defect",
  "stop-review": "review",
  "continue-initial": "incomplete",
  "complete-block": "incomplete",
  "propose-block": "incomplete",
  "stop-inconclusive": "insufficient",
  "stop-complete": "complete",
});
const MIN_BLOCKS = 3;
const REVIEW_LABELS = new Set(["unresolved", "missing-y", "stall-unknown"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v.filter(isObj) : []);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const why = (code, detail = "") => ({ code, detail: String(detail) });

const decisionOf = (a) => (isObj(a?.decision) ? a.decision : null);
const kind = (a) => {
  const code = decisionOf(a)?.decision;
  return typeof code === "string" && Object.hasOwn(DECISIONS, code) ? DECISIONS[code] : undefined;
};

function invalidReasons(a) {
  if (!isObj(a)) return [why("assessment-missing")];
  const out = [];
  const d = decisionOf(a);
  if (d === null) out.push(why("decision-missing"));
  else if (kind(a) === undefined) out.push(why("decision-unknown", d.decision));
  else if (kind(a) === "invalid") out.push(why("decision-stop-invalid"));
  if (!isObj(a.structural) || typeof a.structural.valid !== "boolean")
    out.push(why("structural-evidence-missing"));
  else if (!a.structural.valid) {
    out.push(why("structural-invalid"));
    for (const f of list(a.structural.failures)) out.push(why(`structural:${f.code}`, f.detail));
  }
  if (!Array.isArray(a.runs) || !Array.isArray(a.blocks)) out.push(why("assessment-malformed"));
  if (a.approved !== false || a.authorizesExecution !== false)
    out.push(why("assessment-flags-invalid"));
  return out;
}

function defectReasons(a) {
  const out = kind(a) === "defect" ? [why("decision-stop-defect")] : [];
  for (const b of list(a?.blocks).filter((x) => x.status === "defect"))
    out.push(why("block-defect", `block ${b.block}`));
  for (const r of list(a?.runs).filter((x) => list(x.usability?.reasons?.defects).length > 0))
    out.push(why("run-defect", `slot ${r.slot}`));
  return out;
}

function reviewReasons(a) {
  const d = decisionOf(a);
  const out = [];
  if (kind(a) === "review") {
    out.push(why("decision-stop-review", d.reason ?? ""));
    if (d.reason === "unauthorized-block")
      out.push(why("unauthorized-block", String(d.blocks ?? "")));
  }
  for (const b of list(a?.blocks).filter((x) => x.reviewRequired === true))
    out.push(why("block-review-required", `block ${b.block}`));
  for (const r of list(a?.runs).filter((x) => REVIEW_LABELS.has(x.usability?.label)))
    out.push(why(`run-${r.usability.label}`, `slot ${r.slot}`));
  return out;
}

const incompleteReasons = (a) =>
  kind(a) === "incomplete"
    ? [why(`decision-${decisionOf(a).decision}`, decisionOf(a).block ?? "")]
    : [];

const insufficientReasons = (a) =>
  kind(a) === "insufficient"
    ? [why("too-few-usable-blocks", decisionOf(a).usableBlocks ?? "")]
    : [];

/** The usable blocks' log effects, or null when any is unavailable. */
function usableLogs(e) {
  const usable = list(e?.blocks).filter((b) => b.usable === true);
  const logs = usable.map((b) => b.effect?.logEffect);
  return logs.every(finite) ? logs : null;
}

function ineligibleReasons(e) {
  const out = [why("effect-ineligible")];
  for (const r of list(e.eligibilityReasons)) out.push(why(`effect:${r.code}`, r.detail ?? ""));
  for (const b of list(e.blocks).filter((x) => x.usable === true && x.effect === null))
    for (const r of list(b.reasons)) out.push(why(`effect:${r.code}`, `block ${b.block}`));
  return out;
}

/** The effect must be exactly what `comparisonEffect` derives from this assessment (JSON contract). */
function matchesAssessment(a, e) {
  try {
    return JSON.stringify(e) === JSON.stringify(comparisonEffect(a));
  } catch {
    return false;
  }
}

function refusedReasons(a, e) {
  if (kind(a) !== "complete") return [];
  if (!isObj(e)) return [why("effect-missing")];
  const out = matchesAssessment(a, e) ? [] : [why("effect-inconsistent")];
  const flagsOk = e.approved === false && e.authorizesConclusion === false;
  if (!flagsOk || typeof e.eligible !== "boolean" || !Array.isArray(e.blocks))
    out.push(why("effect-malformed"));
  if (e.eligible !== true) out.push(...ineligibleReasons(e));
  if (a.reference?.adequate !== true) out.push(why("reference-inadequate"));
  if (e.eligible === true) out.push(...inferenceReasons(a, e));
  return out;
}

const hasFinite = (o, keys) => isObj(o) && keys.every((k) => finite(o[k]));
const SIGNS = ["positive", "negative", "zero"];

function inferenceReasons(a, e) {
  const out = [];
  if (list(e.eligibilityReasons).length > 0) out.push(why("effect-eligibility-inconsistent"));
  const logs = usableLogs(e);
  if (logs === null) return [...out, why("block-effect-missing")];
  if (logs.length < MIN_BLOCKS) out.push(why("too-few-usable-blocks", logs.length));
  if (decisionOf(a).usableBlocks !== logs.length) out.push(why("usable-block-count-mismatch"));
  const mine = signCounts(logs);
  const missing = [
    ["primary", !hasFinite(e.primary, ["medianLog", "ratio"]) || e.primary.k !== logs.length],
    ["interval", !hasFinite(e.interval, ["nominalCoverage", "lowerRatio", "upperRatio"])],
    ["signFlip", !hasFinite(e.signFlip, ["twoSidedP", "oneSidedP", "minAttainableTwoSidedP"])],
  ];
  for (const [name] of missing.filter(([, bad]) => bad)) out.push(why("inference-missing", name));
  if (!(isObj(e.signCounts) && SIGNS.every((k) => e.signCounts[k] === mine[k])))
    out.push(why("effect-sign-counts-inconsistent"));
  return out;
}

/** Verdict from the gathered reasons; directional only when no tier produced any. */
function directional(e) {
  const c = signCounts(usableLogs(e));
  const k = c.positive + c.negative + c.zero;
  if (c.positive === k)
    return { verdict: "increase-supported", reason: why("all-block-effects-positive") };
  if (c.negative === k)
    return { verdict: "decrease-supported", reason: why("all-block-effects-negative") };
  return {
    verdict: "statistically-inconclusive",
    reason: why("mixed-or-zero-block-effects", JSON.stringify(c)),
  };
}

function classify(a, e) {
  const tiers = [
    ["invalid-experiment", invalidReasons(a)],
    ["correctness-failure", defectReasons(a)],
    ["manual-review-required", reviewReasons(a)],
    ["session-incomplete", incompleteReasons(a)],
    ["insufficient-evidence", insufficientReasons(a)],
    ["calculation-refused", refusedReasons(a, e)],
  ];
  const reasons = tiers.flatMap(([, r]) => r);
  const hit = tiers.find(([, r]) => r.length > 0);
  if (hit) return [hit[0], reasons];
  const { verdict, reason } = directional(e);
  return [verdict, [...reasons, reason]];
}

const nullLayers = { protocol: null, descriptive: null, inference: null };
const FLAGS = Object.freeze({
  classification: "proposed-r12-candidate",
  approved: false,
  authorizesConclusion: false,
  instrumentation: "uncalibrated",
});

function build(assessment, effect) {
  const [verdict, reasons] = classify(assessment, effect);
  return {
    classification: FLAGS.classification,
    verdict,
    reasons,
    eligibility: {
      effectEligible: effect?.eligible === true,
      effectReasons: list(effect?.eligibilityReasons).map((r) => r.code),
      structuralValid: assessment?.structural?.valid === true,
      referenceAdequate: assessment?.reference?.adequate === true,
      decision: decisionOf(assessment)?.decision ?? null,
    },
    evidence: {
      protocol: protocolLayer(assessment),
      descriptive: descriptiveLayer(effect),
      inference: inferenceLayer(effect),
    },
    limitations: [...LIMITATIONS],
    ...FLAGS,
  };
}

/** Never throws, never mutates its input and never approves anything. */
export function candidateVerdict(assessment, effect) {
  try {
    return build(assessment, effectSnapshot(effect));
  } catch {
    return {
      ...FLAGS,
      verdict: "invalid-experiment",
      reasons: [why("input-unreadable")],
      eligibility: null,
      evidence: nullLayers,
      limitations: [...LIMITATIONS],
    };
  }
}
