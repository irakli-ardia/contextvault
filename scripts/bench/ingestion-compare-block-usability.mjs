// Block usability from run usability. A block is `usable` only if all four runs are usable.
// Statuses, in precedence: structurally-invalid, defect, incomplete, unusable, usable. A block is
// `replaceable` only when it is unusable exclusively because of stalled or timing runs; any other
// unusable block needs a review (`reviewRequired`) and is never excluded silently. PROVISIONAL.

import { REPLACEABLE } from "./ingestion-compare-usability.mjs";

/** Labels that make a block a stop-review (everything unusable that cannot be replaced). */
const REVIEW_LABELS = new Set(["unresolved", "missing-y", "stall-unknown"]);

/** Statuses that stop everything before any review. */
const HALTED = new Set(["structurally-invalid", "defect"]);

function statusOf({ structuralInvalid, defect, complete, labels }) {
  if (structuralInvalid) return "structurally-invalid";
  if (defect) return "defect";
  if (!complete) return "incomplete";
  return labels.every((l) => l === "usable") ? "usable" : "unusable";
}

function classify(block, runs, structuralInvalid) {
  const mine = runs.filter((r) => r.block === block.block);
  const labels = mine.map((r) => r.usability.label);
  const defect = mine.some((r) => r.usability.reasons.defects.length > 0);
  const complete = block.complete === true && block.orientationOk === true && mine.length === 4;
  const status = statusOf({ structuralInvalid, defect, complete, labels });
  const replaceable = labels.every((l) => l === "usable" || REPLACEABLE.includes(l));
  return {
    block: block.block,
    status,
    complete,
    labels,
    files: mine.map((r) => r.file),
    replaceable: status === "unusable" && replaceable,
    reviewRequired: !HALTED.has(status) && labels.some((l) => REVIEW_LABELS.has(l)),
  };
}

/** One classification per block of the session; `runs` are the assessed runs. */
export function classifyBlocks(blocks, runs, structuralInvalid) {
  const list = Array.isArray(blocks) ? blocks : [];
  return list.map((b) => classify(b, runs, structuralInvalid));
}
