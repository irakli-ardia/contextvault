// Evidence layers of the candidate verdict: protocol, descriptive and inference. Read-only copies of
// what the assessment and the effect already say; nothing is recomputed or reinterpreted here.

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v.filter(isObj) : []);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const snap = (v) => (v === undefined ? null : structuredClone(v));

const strings = (v) => (Array.isArray(v) ? v.map(String) : []);
const reasonCodes = (usability) =>
  Object.entries(usability?.reasons ?? {}).flatMap(([cat, l]) =>
    list(l).map((x) => `${cat}:${x.code}`),
  );

const runSummary = (r) => ({
  file: r.file ?? null,
  slot: r.slot ?? null,
  block: r.block ?? null,
  arm: r.arm ?? null,
  label: r.usability?.label ?? null,
  reasons: reasonCodes(r.usability),
  standing: r.evidence?.standing ?? null,
  loaderFailures: list(r.evidence?.loaderFailures).map((f) => f.code ?? null),
  missingEvidence: strings(r.evidence?.missing),
});

export function protocolLayer(a) {
  return {
    decision: snap(isObj(a?.decision) ? a.decision : null),
    structural: snap(a?.structural ?? null),
    session: snap(a?.session ?? null),
    referenceAdequate: a?.reference?.adequate === true,
    blocks: list(a?.blocks).map((b) => ({
      block: b.block ?? null,
      status: b.status ?? null,
      complete: b.complete === true,
      reviewRequired: b.reviewRequired === true,
      replaceable: b.replaceable === true,
      labels: strings(b.labels),
    })),
    runs: list(a?.runs).map(runSummary),
    arms: snap(a?.arms ?? null),
  };
}

export function descriptiveLayer(e) {
  const blocks = list(e?.blocks);
  return {
    usableBlocks: blocks.filter((b) => b.usable === true).length,
    perBlock: blocks.map((b) => ({
      block: b.block ?? null,
      usable: b.usable === true,
      logEffect: finite(b.effect?.logEffect) ? b.effect.logEffect : null,
      ratio: finite(b.effect?.ratio) ? b.effect.ratio : null,
      sign: finite(b.effect?.logEffect) ? Math.sign(b.effect.logEffect) : null,
      reasons: list(b.reasons).map((r) => r.code),
    })),
    primary: snap(e?.primary ?? null),
    signCounts: snap(e?.signCounts ?? null),
    sensitivity: snap(e?.sensitivity ?? null),
  };
}

export const inferenceLayer = (e) => ({
  directionalRule: "all block log ratios > 0 or all < 0; exploratory, not a significance test",
  interval: snap(e?.interval ?? null),
  signFlip: snap(e?.signFlip ?? null),
  conventionalSignificanceClaimed: false,
  r3LimitEvaluated: false,
});

export const LIMITATIONS = Object.freeze([
  "proposed R12 candidate; R12 is not approved and nothing here authorizes a conclusion",
  "instrumentation is uncalibrated; Y is a server-execution cost proxy, not end-to-end latency",
  "directional labels are an exploratory sign rule, not significance claims",
  "block range coverage is nominal: 1 - 2^(1-k) = 75% at k = 3; blocks are not randomized",
  "smallest attainable two-sided sign-flip p is 2^(1-k) = 0.25 at k = 3: no conventional 5% claim",
  "the owner-approved R3 cost limit does not exist yet; no acceptability is evaluated",
]);
