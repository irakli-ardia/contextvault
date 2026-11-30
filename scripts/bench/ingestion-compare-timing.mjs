// Attributes recorded idle gaps (`groupSession().gaps`) to the run that follows them. A gap below
// the proposed minimum, or above the proposed maximum inside a block, is a run timing failure; a
// long gap between blocks is only a warning. Overlaps and unreadable timestamps are structural
// and reported by the session itself. Nothing here infers host stability or background load.

const note = (code, detail) => ({ code, detail });

/** Map of slot to `{ gap, failures, warnings }` for every run that has a recorded gap. */
export function runTimings(gaps, blockOf) {
  const out = new Map();
  for (const g of Array.isArray(gaps) ? gaps : []) {
    const where = `slots ${g.before}-${g.after} (${g.seconds} s)`;
    const sameBlock = blockOf.get(g.before) === blockOf.get(g.after);
    const entry = { gap: g, failures: [], warnings: [] };
    if (g.kind === "short") entry.failures.push(note("idle-gap-short", where));
    else if (g.kind === "long" && sameBlock)
      entry.failures.push(note("idle-gap-long-in-block", where));
    else if (g.kind === "long") entry.warnings.push(note("idle-gap-long-between-blocks", where));
    out.set(g.after, entry);
  }
  return out;
}
