// Run usability: one label per run from reasons gathered elsewhere, in a fixed precedence. Pure.
// Every reason category is kept in `reasons` whatever label wins, so a lower-priority reason is
// never hidden. The rules are a PROVISIONAL offline policy, not the approved R12 protocol, and
// nothing here authorizes a benchmark run. ANY unresolved outcome reason in ANY scenario makes
// the run unusable ("unresolved"): it is never accepted as a performance measurement because it
// lies outside the four control scenarios.

/** Highest precedence first; each entry is `[label, reason category]`. */
export const PRECEDENCE = Object.freeze([
  ["structural", "structural"],
  ["defect", "defects"],
  ["unresolved", "unresolved"],
  ["missing-y", "missingY"],
  ["pending", "pending"],
  ["stall-unknown", "stallUnknown"],
  ["stalled", "stalled"],
  ["timing", "timing"],
]);

/** Labels whose block may be replaced by an appended one; all others need a stop-review. */
export const REPLACEABLE = Object.freeze(["stalled", "timing"]);

const list = (v) => (Array.isArray(v) ? v : []);

/**
 * `facts` holds one array of reasons per category (see PRECEDENCE). A missing category counts
 * as empty. Returns `{ label, usable, replaceable, reasons }`; `usable` only when every
 * category is empty.
 */
export function runUsability(facts) {
  const reasons = Object.fromEntries(PRECEDENCE.map(([, key]) => [key, list(facts?.[key])]));
  const hit = PRECEDENCE.find(([, key]) => reasons[key].length > 0);
  const label = hit ? hit[0] : "usable";
  return {
    label,
    usable: label === "usable",
    replaceable: REPLACEABLE.includes(label),
    reasons,
  };
}
