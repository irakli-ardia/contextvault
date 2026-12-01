import { assessSession } from "./ingestion-compare-assess.mjs";
import { defective, FULL, loaded, retried } from "./ingestion-compare-assess-fixtures.mjs";
import { A12, withRatios } from "./ingestion-compare-effect-fixtures.mjs";

/** One real assessed session per B2 decision state (plus unauthorized-block). */
export const sessions = {
  "stop-invalid": () => assessSession({ ...loaded(A12), errors: [{ code: "x", detail: "" }] }),
  "stop-defect": () =>
    assessSession(loaded(A12, { edits: { 1: (r) => defective(r.scenarios[0]) } })),
  "stop-review": () => assessSession(loaded(A12, { edits: { 1: (r) => retried(r.scenarios[0]) } })),
  "unauthorized-block": () => assessSession(loaded(FULL.slice(0, 16))),
  "continue-initial": () => assessSession(loaded(FULL.slice(0, 8))),
  "complete-block": () => assessSession(loaded(FULL.slice(0, 14), { gaps: { 5: 60 } })),
  "propose-block": () => assessSession(loaded(A12, { gaps: { 5: 60 } })),
  "stop-inconclusive": () => assessSession(loaded(A12, { gaps: { 1: 60, 5: 60, 9: 60 } })),
  "stop-complete": () => withRatios([1.2, 1.2, 1.2]),
};
