import { describe, expect, it } from "vitest";
import { loaded } from "./ingestion-compare-assess-fixtures.mjs";
import { groupSession } from "./ingestion-compare-blocks.mjs";
import { joinByFile } from "./ingestion-compare-join.mjs";

const codesOf = (r) => r.failures.map((f) => f.code);

describe("joinByFile", () => {
  const { entries } = loaded();

  it("pairs by file, not by array position, when orders differ", () => {
    const shuffled = [...entries].reverse();
    const { pairs, failures } = joinByFile(groupSession(entries).runs, shuffled);
    expect(failures).toEqual([]);
    expect(pairs.map((p) => p.file)).toEqual(groupSession(entries).runs.map((r) => r.file));
    expect(pairs.every((p) => p.entry.file === p.run.file)).toBe(true);
  });

  it("joins chronological runs to name-sorted entries (run10 sorts before run2)", () => {
    const named = [...entries].sort((a, b) => (a.file < b.file ? -1 : 1));
    expect(named.findIndex((e) => e.file === "run10.json")).toBeLessThan(
      named.findIndex((e) => e.file === "run2.json"),
    );
    const { pairs } = joinByFile(groupSession(named).runs, named);
    expect(pairs.map((p) => p.file)).toContain("run10.json");
    expect(pairs.every((p) => p.entry.file === p.run.file)).toBe(true);
  });

  it("reports a duplicate loader file and pairs neither copy", () => {
    const runs = groupSession(entries).runs;
    const r = joinByFile(runs, [...entries, entries[0]]);
    expect(codesOf(r)).toEqual(["duplicate-loader-file"]);
    expect(r.pairs.map((p) => p.file)).not.toContain(entries[0].file);
  });

  it("reports a duplicate grouped file", () => {
    const runs = groupSession(entries).runs;
    const r = joinByFile([...runs, runs[0]], entries);
    expect(codesOf(r)).toEqual(["duplicate-grouped-file"]);
    expect(r.pairs).toHaveLength(11);
  });

  it("reports a missing loader entry and an orphan loader entry", () => {
    const runs = groupSession(entries).runs;
    expect(codesOf(joinByFile(runs, entries.slice(1)))).toEqual(["missing-loader-entry"]);
    expect(codesOf(joinByFile(runs.slice(1), entries))).toEqual(["orphan-loader-entry"]);
  });

  it("reports a missing or malformed file identity on either side", () => {
    const r = joinByFile([{ file: 7 }, {}, null], [{ file: "" }, { file: ["a"] }]);
    expect(codesOf(r).filter((c) => c === "file-identity-invalid")).toHaveLength(5);
    expect(r.pairs).toEqual([]);
  });

  it("never throws on hostile input", () => {
    for (const bad of [null, undefined, 1, "x", {}, [null, 1, "a"]]) {
      expect(() => joinByFile(bad, bad)).not.toThrow();
    }
    expect(joinByFile(null, null)).toEqual({ pairs: [], failures: [] });
  });

  it("does not mutate its input", () => {
    const runs = Object.freeze(groupSession(entries).runs.map(Object.freeze));
    expect(() => joinByFile(runs, Object.freeze([...entries]))).not.toThrow();
  });
});
