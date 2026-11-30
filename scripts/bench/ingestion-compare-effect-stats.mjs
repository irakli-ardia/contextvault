// Pure arithmetic for the offline block effect: pooling of per-block log effects, the block-range
// interval and an exploratory exact sign-flip enumeration. No policy and no verdict live here.
//
// Inputs are finite log effects `L` already checked by the caller. `exp` of a pooled value never
// leaves the range of the block ratios (which the caller proved finite and non-zero), so no
// pooled ratio can overflow or underflow.

/** Numerically safe median: the midpoint of the two middle values is `a + (b - a) / 2`. */
export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m] : s[m - 1] + (s[m] - s[m - 1]) / 2;
}

export const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

/** Pooled estimate. `meanRatio` is the geometric mean block ratio, exp(mean of L). */
export function pooled(logs) {
  const medianLog = median(logs);
  const meanLog = mean(logs);
  return {
    k: logs.length,
    medianLog,
    ratio: Math.exp(medianLog),
    meanLog,
    meanRatio: Math.exp(meanLog),
  };
}

/**
 * Range of the block ratios. Under independent, identically distributed continuous block effects
 * the range covers the median with probability 1 - 2^(1-k). Blocks are not randomized, so this
 * is a nominal figure and never a guarantee.
 */
export function blockRange(logs) {
  return {
    lowerRatio: Math.exp(Math.min(...logs)),
    upperRatio: Math.exp(Math.max(...logs)),
    nominalCoverage: 1 - 2 ** (1 - logs.length),
    assumption: "independent, identically distributed block effects; not randomized",
  };
}

export function signCounts(logs) {
  return {
    positive: logs.filter((l) => l > 0).length,
    negative: logs.filter((l) => l < 0).length,
    zero: logs.filter((l) => l === 0).length,
  };
}

/**
 * Exact enumeration of all 2^k sign assignments of the block effects; the statistic is their sum.
 * Sums within a 1e-12 relative tolerance of the observed one count as ties. This is a conservative
 * numerical approximation, not an exact real-number comparison: it can only raise a p-value (by
 * merging sums that agree to about 12 digits), never lower it.
 * Exploratory: it assumes block effects symmetric about zero under "no difference", which the
 * non-randomized design cannot guarantee, and with k blocks the smallest attainable p is 2^-k.
 */
export function signFlip(logs) {
  const k = logs.length;
  const total = 2 ** k;
  const observed = logs.reduce((a, b) => a + b, 0);
  const tol = 1e-12 * logs.reduce((a, b) => a + Math.abs(b), 0);
  let oneSided = 0;
  let twoSided = 0;
  for (let mask = 0; mask < total; mask++) {
    let sum = 0;
    for (let i = 0; i < k; i++) sum += (mask >> i) & 1 ? logs[i] : -logs[i];
    if (sum >= observed - tol) oneSided += 1;
    if (Math.abs(sum) >= Math.abs(observed) - tol) twoSided += 1;
  }
  return {
    assignments: total,
    oneSidedP: oneSided / total,
    twoSidedP: twoSided / total,
    minAttainableOneSidedP: 1 / total,
    minAttainableTwoSidedP: 2 / total,
    limitations: [
      "exploratory; not an approved test and not inferential approval",
      "assumes effects symmetric about zero under no difference; blocks are not randomized",
      "very few blocks: the p-value is coarse and the minimum attainable p is bounded below",
    ],
  };
}
