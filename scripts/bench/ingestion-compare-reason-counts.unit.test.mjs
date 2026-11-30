import { describe, expect, it } from "vitest";
import { assessSession } from "./ingestion-compare-assess.mjs";
import { FULL, loaded, withExtra } from "./ingestion-compare-assess-fixtures.mjs";
import { armCounts } from "./ingestion-compare-reliability.mjs";
import { outcomeReasons } from "./ingestion-compare-run-facts.mjs";

const reason = (extra) => ({ kind: "unresolved", code: "x", scope: "s", detail: "d", ...extra });
const one = (r) =>
  outcomeReasons({ valid: true, standing: { standing: "valid", reasons: [r] } }).all[0];

describe("reason counts are preserved as recorded", () => {
  it.each([
    [3, { count: 3 }],
    [0, { count: 0 }],
    [12, { count: 12 }],
  ])("keeps count %s", (n, expected) => {
    expect(one(reason({ count: n }))).toMatchObject(expected);
  });

  it("keeps a missing count as null without inventing one", () => {
    const r = one(reason({}));
    expect(r.count).toBeNull();
    expect(r.countMalformed).toBeUndefined();
  });

  it.each([-1, 1.5, "3", null, Number.NaN, Number.POSITIVE_INFINITY, {}])(
    "flags malformed count %j and does not coerce it",
    (bad) => {
      expect(one(reason({ count: bad }))).toMatchObject({ count: null, countMalformed: true });
    },
  );

  it("keeps kind, code, scope and detail", () => {
    expect(one(reason({ count: 2 }))).toEqual({
      kind: "unresolved",
      code: "x",
      scope: "s",
      detail: "d",
      count: 2,
    });
  });
});

describe("counts survive into per-run evidence", () => {
  const evidenceOf = (edit) => {
    const a = assessSession(loaded(FULL.slice(0, 12), { edits: { 6: edit } }));
    return a.runs[6].evidence.standingReasons;
  };
  const find = (list, code) => list.find((r) => r.code === code);

  it("statement-cancelled-unattributed count 3 within one run", () => {
    const list = evidenceOf(
      withExtra((s) => {
        s.statementErrors = Array.from({ length: 3 }, () => ({ label: "chunks", code: "57014" }));
      }),
    );
    expect(find(list, "statement-cancelled-unattributed")).toMatchObject({
      kind: "unresolved",
      scope: "burst-20-max-c2-r1",
      detail: "chunks:57014",
      count: 3,
    });
  });

  it("version-reattempted keeps the number of versions", () => {
    const list = evidenceOf(
      withExtra((s) => {
        s.verification.statuses = [
          { status: "ready", attempt: 2, error_stage: null, error_code: null, versions: 4 },
        ];
      }),
    );
    expect(find(list, "version-reattempted")).toMatchObject({ kind: "unresolved", count: 4 });
  });

  it("transaction-error and rollback-unexplained keep their occurrences", () => {
    const list = evidenceOf(
      withExtra((s) => {
        s.transactionOutcomes = { commit: 10, error: 2, rollback: 3 };
      }),
    );
    expect(find(list, "transaction-error")).toMatchObject({ count: 2 });
    expect(find(list, "rollback-unexplained")).toMatchObject({ count: 3 });
  });

  it("per-arm counts still count runs, not occurrences", () => {
    const runs = [0, 1].map(() => ({
      arm: "A",
      usability: {
        label: "unresolved",
        reasons: {
          unresolved: [
            { code: "c", count: 5 },
            { code: "c", count: 7 },
          ],
        },
      },
    }));
    expect(armCounts(runs).A.reasons).toEqual({ "unresolved:c": 2 });
  });
});
