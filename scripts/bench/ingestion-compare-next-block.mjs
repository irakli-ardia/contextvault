// Proposed next-block decision for ABBA BAAB ABBA BAAB ABBA. It reads block usability only; the
// observed A/B difference never enters. PROVISIONAL: every decision is `approved: false` and
// `authorizesExecution: false`, so even `propose-block` is a suggestion for a human, never a go.
//
// After block 3: 3 usable stop-complete; 1 or 2 propose block 4; 0 stop-inconclusive.
// After block 4: 3+ usable stop-complete; 2 propose block 5; 0 or 1 stop-inconclusive.
// After block 5: stop. A block present without a preceding proposal is `unauthorized-block`.

const decide = (decision, extra = {}) => ({
  decision,
  ...extra,
  approved: false,
  authorizesExecution: false,
});

const usableCount = (blocks, upTo) =>
  blocks.filter((b) => b.block <= upTo && b.status === "usable").length;

/** The decision once blocks 1..`n` are complete, from their usable count. */
function afterBlock(n, blocks) {
  const usable = usableCount(blocks, n);
  const info = { afterBlock: n, usableBlocks: usable };
  if (n === 5) return decide(usable >= 3 ? "stop-complete" : "stop-inconclusive", info);
  if (usable >= 3) return decide("stop-complete", info);
  if (n === 3 && usable >= 1) return decide("propose-block", { ...info, block: 4 });
  if (n === 4 && usable === 2) return decide("propose-block", { ...info, block: 5 });
  return decide("stop-inconclusive", info);
}

/** `blocks` are `classifyBlocks` results; `structuralInvalid` is true on any structural failure. */
export function nextBlock(blocks, structuralInvalid) {
  const list = Array.isArray(blocks)
    ? blocks.filter((b) => b !== null && typeof b === "object")
    : [];
  if (structuralInvalid) return decide("stop-invalid");
  if (list.some((b) => b.status === "defect")) return decide("stop-defect");
  const review = list.filter((b) => b.reviewRequired).map((b) => b.block);
  if (review.length > 0)
    return decide("stop-review", { reason: "non-replaceable-block", blocks: review });
  const at = (n) => list.find((b) => b.block === n);
  if (![1, 2, 3].every((n) => at(n)?.complete)) return decide("continue-initial");
  let current = afterBlock(3, list);
  for (const n of [4, 5]) {
    const block = at(n);
    if (block === undefined) return current;
    if (current.decision !== "propose-block" || current.block !== n)
      return decide("stop-review", { reason: "unauthorized-block", blocks: [n] });
    if (!block.complete) return decide("complete-block", { block: n });
    current = afterBlock(n, list);
  }
  return current;
}
