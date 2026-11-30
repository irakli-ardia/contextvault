// Sessions for the block effect tests. Real sessions scale the server statement totals (Y is
// linear in them); synthetic ones extend a real assessment to block counts the decision rules
// cannot produce (4 or 5 usable blocks). Nothing here is a measurement.

import { assessSession } from "./ingestion-compare-assess.mjs";
import { FULL, loaded } from "./ingestion-compare-assess-fixtures.mjs";

export const BASE_Y = 35;
export const A12 = FULL.slice(0, 12);

export const scale = (f) => (r) => {
  for (const s of r.scenarios)
    for (const c of Object.values(s.serverStatements.classes)) c.totalExecMs *= f;
};

/** Assessed session whose slot `i` (arm `l`) has Y = BASE_Y * `factorOf(l, i)`. */
export function sessionWithY(labels, factorOf, { gaps = {}, edits = {} } = {}) {
  const all = Object.fromEntries(
    labels.split("").map((l, i) => [
      i,
      (r) => {
        scale(factorOf(l, i))(r);
        edits[i]?.(r);
      },
    ]),
  );
  return assessSession(loaded(labels, { edits: all, gaps }));
}

/** B costs `ratios[block]` times A in every block of a 12-run session. */
export const withRatios = (ratios, opts) =>
  sessionWithY(A12, (l, i) => (l === "B" ? ratios[i >> 2] : 1), opts);

const ORIENT = ["ABBA", "BAAB"];
const stop = { decision: "stop-complete", approved: false, authorizesExecution: false };

/** A session-shaped assessment with `logs.length` usable blocks; A = 100, B = 100 * exp(L). */
export function synthetic(logs) {
  const base = structuredClone(assessSession(loaded(A12)));
  const runs = logs.flatMap((l, b) =>
    ORIENT[b % 2].split("").map((arm, p) => ({
      ...structuredClone(base.runs[0]),
      file: `s${b}${p}.json`,
      slot: b * 4 + p + 1,
      block: b + 1,
      position: p + 1,
      arm,
      evidence: { activationCost: { y: arm === "A" ? 100 : 100 * Math.exp(l) } },
    })),
  );
  const blocks = logs.map((_, b) => ({ ...structuredClone(base.blocks[0]), block: b + 1 }));
  return { ...base, runs, blocks, decision: { ...stop, usableBlocks: logs.length } };
}

/** Overrides Y of the run at `slot` of a cloned assessment. */
export function withY(a, slot, y) {
  const c = structuredClone(a);
  c.runs.find((r) => r.slot === slot).evidence.activationCost.y = y;
  return c;
}
