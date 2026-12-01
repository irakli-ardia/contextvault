import { describe, expect, it } from "vitest";
import { comparisonEffect } from "./ingestion-compare-effect.mjs";
import { withRatios } from "./ingestion-compare-effect-fixtures.mjs";
import { candidateVerdict } from "./ingestion-compare-verdict.mjs";
import { sessions } from "./ingestion-compare-verdict-fixtures.mjs";

const DIRECTIONAL = ["increase-supported", "decrease-supported"];
const session = withRatios([1.2, 1.2, 1.2]);
const genuine = () => structuredClone(comparisonEffect(session));
const codes = (v) => v.reasons.map((r) => r.code);

function deepFreeze(o) {
  for (const v of Object.values(o)) if (v !== null && typeof v === "object") deepFreeze(v);
  return Object.freeze(o);
}

/** A negative-effect copy: the values a hostile hook would want classified. */
function reversed() {
  const e = genuine();
  for (const b of e.blocks) b.effect.logEffect = -Math.abs(b.effect.logEffect);
  e.signCounts = { positive: 0, negative: 3, zero: 0 };
  return e;
}

function alternating(target, key, values) {
  let n = 0;
  Object.defineProperty(target, key, { get: () => values[n++ % values.length], enumerable: true });
}

const hostile = {
  "toJSON returning the genuine effect": () => {
    const g = genuine();
    const e = reversed();
    e.toJSON = () => g;
    return e;
  },
  "stateful getter on a log effect": () => {
    const e = reversed();
    alternating(e.blocks[0].effect, "logEffect", [0.18, -0.18]);
    return e;
  },
  "stateful top-level getter": () => {
    const e = genuine();
    alternating(e, "primary", [genuine().primary, null]);
    return e;
  },
  "getter inside a block effect returning the genuine value": () => {
    const e = genuine();
    const value = e.blocks[1].effect.ratio;
    Object.defineProperty(e.blocks[1].effect, "ratio", { get: () => value, enumerable: true });
    return e;
  },
  setter: () => {
    const e = genuine();
    Object.defineProperty(e, "extra", { set() {}, enumerable: true });
    return e;
  },
  "function value": () => ({ ...genuine(), run: () => 1 }),
  "symbol key": () => ({ ...genuine(), [Symbol("x")]: 1 }),
  "inherited toJSON": () => Object.assign(Object.create({ toJSON: () => genuine() }), reversed()),
  "non-finite number": () => {
    const e = genuine();
    e.primary.medianLog = Number.POSITIVE_INFINITY;
    return e;
  },
  cyclic: () => {
    const e = genuine();
    e.self = e;
    return e;
  },
  "effect from another session": () => comparisonEffect(withRatios([0.8, 0.8, 0.8])),
};

describe("hostile or inconsistent effect on a valid stop-complete assessment", () => {
  it.each(Object.entries(hostile))("%s is refused as inconsistent", (_n, make) => {
    const v = candidateVerdict(session, make());
    expect(v.verdict).toBe("calculation-refused");
    expect(codes(v)).toContain("effect-inconsistent");
    expect(DIRECTIONAL).not.toContain(v.verdict);
    expect(v).toMatchObject({
      approved: false,
      authorizesConclusion: false,
      instrumentation: "uncalibrated",
    });
  });

  it("does not read a getter after validation", () => {
    const e = genuine();
    let reads = 0;
    Object.defineProperty(e.blocks[0].effect, "logEffect", {
      get: () => {
        reads += 1;
        return 0.18;
      },
      enumerable: true,
    });
    candidateVerdict(session, e);
    expect(reads).toBe(0);
  });
});

describe("valid effects are unchanged", () => {
  it("accepts a JSON-parsed effect", () => {
    const e = JSON.parse(JSON.stringify(comparisonEffect(session)));
    expect(candidateVerdict(session, e).verdict).toBe("increase-supported");
  });

  it("accepts a deep-frozen effect and mutates nothing", () => {
    const e = deepFreeze(genuine());
    const before = JSON.stringify(e);
    expect(candidateVerdict(session, e).verdict).toBe("increase-supported");
    expect(JSON.stringify(e)).toBe(before);
  });
});

describe("higher tiers keep precedence over a hostile effect", () => {
  it.each([
    ["stop-invalid", "invalid-experiment"],
    ["stop-defect", "correctness-failure"],
    ["stop-review", "manual-review-required"],
    ["continue-initial", "session-incomplete"],
    ["stop-inconclusive", "insufficient-evidence"],
  ])("%s -> %s", (name, verdict) => {
    const a = sessions[name]();
    for (const make of Object.values(hostile)) {
      expect(candidateVerdict(a, make()).verdict).toBe(verdict);
    }
  });
});
