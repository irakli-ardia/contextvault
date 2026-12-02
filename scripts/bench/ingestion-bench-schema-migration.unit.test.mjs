import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STORED_TSV_DDL } from "./ingestion-bench-schema.mjs";

// Migration 0022 is hand-checked SQL (ADR 0012): drizzle-kit emits only the column. These tests
// pin what a reviewer must see, and that the measured benchmark arm is the shipped migration.
const sql = readFileSync(
  new URL("../../infra/migrations/0022_chunks_content_tsv.sql", import.meta.url),
  "utf8",
);
const statements = sql
  .replace(/^--.*$/gm, "")
  .split("--> statement-breakpoint")
  .map((s) => s.replace(/\s+/g, " ").trim())
  .filter((s) => s !== "");

describe("migration 0022", () => {
  it("sets both provisional timeouts, transaction-locally, before any DDL", () => {
    expect(statements.slice(0, 2)).toEqual([
      "SET LOCAL lock_timeout = '2s';",
      "SET LOCAL statement_timeout = '60s';",
    ]);
  });

  it("contains exactly the timeouts, the column and one app-only grant", () => {
    expect(statements).toHaveLength(4);
    expect(statements[2]).toMatch(/^ALTER TABLE "chunks" ADD COLUMN "content_tsv"/);
    expect(statements[3]).toBe('GRANT SELECT ("content_tsv") ON "chunks" TO "contextvault_app";');
    expect(statements.join(" ")).not.toMatch(
      /contextvault_worker|POLICY|DROP|UPDATE |DELETE |CREATE INDEX|REVOKE/i,
    );
  });

  it("spells STORED, NOT NULL and the simple configuration explicitly", () => {
    expect(statements[2]).toContain(
      "GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, content)) STORED NOT NULL;",
    );
  });

  it("matches the benchmark's stored-tsv arm, so the measured B is the shipped B", () => {
    const normal = (s) => s.replace(/"/g, "").replace(/\s+/g, " ").trim();
    expect(normal(`${statements[2]} ${statements[3]}`)).toBe(
      normal(STORED_TSV_DDL.replace(/\n/g, " ")),
    );
  });
});
