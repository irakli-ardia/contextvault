import { describe, expect, it } from "vitest";
import { limitationsFor } from "./ingestion-bench-notes.mjs";
import { plan } from "./ingestion-bench-plan.mjs";
import {
  applySchemaArm,
  MIGRATED_ARM,
  RUN_ARMS,
  SCHEMA_ARMS,
  SNAPSHOT_SQL,
} from "./ingestion-bench-schema.mjs";

const APP = ["content", "content_tsv", "id", "workspace_id"];
const WORKER = ["id", "workspace_id"];
const COLUMN = {
  type: "tsvector",
  generated: "s",
  notNull: true,
  expression: "to_tsvector('simple'::regconfig, content)",
};
const snapshot = (over = {}) => ({
  session: { user: "contextvault_owner", super: false, bypassRls: false },
  rls: { enabled: true, forced: true },
  policies: [],
  selectable: { app: APP, worker: WORKER },
  updatable: { app: [], worker: [] },
  column: COLUMN,
  indexed: false,
  ...over,
});

async function apply(snap) {
  const calls = [];
  const owner = {
    query: async (sql) => {
      if (sql.includes("shobj_description")) {
        calls.push("identity");
        return { rows: [{ marker: "m1" }] };
      }
      if (sql === SNAPSHOT_SQL) {
        calls.push("snapshot");
        return { rows: [{ json_build_object: JSON.stringify(snap) }] };
      }
      calls.push("unexpected");
      return { rows: [] };
    },
  };
  const state = {};
  const thrown = await applySchemaArm({ owner, marker: "m1", arm: MIGRATED_ARM, state }).then(
    () => null,
    (error) => error.message,
  );
  return { calls, state, thrown };
}

describe("migrated-0022 arm", () => {
  it("verifies the shipped column and applies no DDL", async () => {
    const { calls, state, thrown } = await apply(snapshot());
    expect(thrown).toBeNull();
    expect(calls).toEqual(["identity", "snapshot", "snapshot"]);
    expect(state.schema).toEqual({ arm: MIGRATED_ARM, verified: true, ddl: [], column: COLUMN });
  });

  it.each([
    ["a missing column", { column: null }, /content_tsv missing/],
    ["a virtual column", { column: { ...COLUMN, generated: "v" } }, /not a stored generated/],
    ["a nullable column", { column: { ...COLUMN, notNull: false } }, /nullable/],
    [
      "another configuration",
      { column: { ...COLUMN, expression: "to_tsvector('english'::regconfig, content)" } },
      /generation expression/,
    ],
    ["an index", { indexed: true }, /indexed/],
    [
      "no app grant",
      { selectable: { app: ["id"], worker: WORKER } },
      /application role cannot read/,
    ],
    [
      "a worker grant",
      { selectable: { app: APP, worker: [...WORKER, "content_tsv"] } },
      /worker role can read/,
    ],
    [
      "an app update privilege",
      { updatable: { app: ["content_tsv"], worker: [] } },
      /can update content_tsv/,
    ],
    ["unforced RLS", { rls: { enabled: true, forced: false } }, /RLS not forced/],
  ])("rejects %s", async (_name, over, message) => {
    const { state, thrown } = await apply(snapshot(over));
    expect(thrown).toMatch(message);
    expect(state.schema.verified).toBe(false);
  });

  it("is never an arm of the A/B comparison and is labelled in plan and limitations", () => {
    expect(RUN_ARMS).toContain(MIGRATED_ARM);
    expect(SCHEMA_ARMS).not.toContain(MIGRATED_ARM);
    const args = { smoke: false, repeats: 10, rounds: 3, serverStats: true, schema: MIGRATED_ARM };
    expect(plan(args).join("\n")).toMatch(/migrated-0022.*no DDL/);
    expect(limitationsFor(true, MIGRATED_ARM).join("\n")).toMatch(/migrated-0022 schema only/);
    expect(limitationsFor(true, "baseline").join("\n")).not.toMatch(/migrated-0022/);
  });
});
