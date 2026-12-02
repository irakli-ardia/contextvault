import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { withAxisEmbeddings } from "../../testing/embedded-chunk-set";
import { createIngestionHarness } from "../../testing/ingestion-test-support";
import { attempt, openRolePools, ROLES, scalar } from "./role-test-support";

// Migration 0022 (ADR 0012): the stored generated column behind keyword search. Grants are pinned
// in catalog-expected-grants; this proves the column definition and the behaviour around it.
const h = await createIngestionHarness();
const pools = openRolePools();
const { wsA, wsB, userA, userB, run } = h;
afterAll(async () => {
  await pools.close();
  await h.close();
});

const DENIED = "42501";
const GENERATED_WRITE = "428C9";
const text = "alpha running dogs";

/** Activates one ready version with a single chunk of `content` in `ws`. */
async function activateChunk(ws: typeof wsA, content: string): Promise<string> {
  const id = await h.seed(ws);
  const claimed = await run(ws, (r) => r.claim({ versionId: id }));
  if (claimed === null) throw new Error("seed was not claimable");
  const gen = claimed.leaseGeneration;
  await run(ws, (r) =>
    r.transition({ versionId: id, leaseGeneration: gen, from: "parsing", to: "chunking" }),
  );
  const sectionId = randomUUID();
  const chunkSet = withAxisEmbeddings({
    strategyId: "fixed-window",
    strategyVersion: 1,
    sections: [
      { id: sectionId, ordinal: 0, page: null, startOffset: 0, endOffset: content.length },
    ],
    chunks: [
      {
        id: randomUUID(),
        sectionId,
        ordinal: 0,
        content,
        contentSha256: new Uint8Array(32).fill(7),
        tokenCount: 3,
        startOffset: 0,
        endOffset: content.length,
      },
    ],
  });
  expect(await run(ws, (r) => r.activate({ versionId: id, leaseGeneration: gen, chunkSet }))).toBe(
    true,
  );
  return id;
}

describe("chunks.content_tsv definition", () => {
  const column = () =>
    pools.owner
      .query<{ type: string; generated: string; not_null: boolean; expr: string }>(
        `select format_type(a.atttypid, a.atttypmod) as type, a.attgenerated::text as generated,
           a.attnotnull as not_null, pg_get_expr(d.adbin, d.adrelid) as expr
         from pg_attribute a join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
         where a.attrelid = 'public.chunks'::regclass and a.attname = 'content_tsv'`,
      )
      .then((r) => r.rows[0]);

  it("is a STORED, NOT NULL tsvector over the simple configuration", async () => {
    const c = await column();
    expect(c?.type).toBe("tsvector");
    expect(c?.generated).toBe("s"); // 's' stored; PostgreSQL 18 would default to virtual 'v'
    expect(c?.not_null).toBe(true);
    expect(c?.expr.replace(/pg_catalog\./g, "")).toMatch(
      /to_tsvector\('simple'(::regconfig)?, content\)/,
    );
  });

  it("carries no index and leaves the chunks policies as they were", async () => {
    expect(
      await scalar<boolean>(
        pools.owner,
        `select exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid
           and a.attnum = any (i.indkey) where i.indrelid = 'public.chunks'::regclass
           and a.attname = 'content_tsv') as v`,
      ),
    ).toBe(false);
    const policies = await pools.owner.query<{ policyname: string }>(
      "select policyname from pg_policies where tablename = 'chunks' order by policyname",
    );
    expect(policies.rows.map((p) => p.policyname)).toEqual([
      "chunks_app_select",
      "chunks_worker_insert",
      "chunks_worker_purge",
      "chunks_worker_select",
    ]);
  });
});

describe("chunks.content_tsv privileges", () => {
  const can = (role: string, priv: string) =>
    scalar<boolean>(
      pools.bootstrap,
      "select has_column_privilege($1, 'public.chunks', 'content_tsv', $2) as v",
      [role, priv],
    );

  it("is readable by the application role only, and writable by no runtime role", async () => {
    expect(await can(ROLES.app, "SELECT")).toBe(true);
    expect(await can(ROLES.worker, "SELECT")).toBe(false);
    expect(await can(ROLES.app, "UPDATE")).toBe(false);
    expect(await can(ROLES.worker, "UPDATE")).toBe(false);
    expect(await attempt(pools.worker, "select content_tsv from chunks limit 1")).toBe(DENIED);
  });

  it("refuses an explicit value from the worker's insert", async () => {
    const insert = `insert into chunks (id, workspace_id, version_id, section_id, strategy_id,
      strategy_version, ordinal, content, content_sha256, token_count, start_offset, end_offset,
      content_tsv) values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
      gen_random_uuid(), 's', 1, 0, 'x', decode(repeat('00', 32), 'hex'), 1, 0, 1, 'x'::tsvector)`;
    expect(await attempt(pools.worker, insert)).toBe(GENERATED_WRITE);
  });
});

describe("chunks.content_tsv behaviour", () => {
  it("is filled by activation from the chunk content, with no worker involvement", async () => {
    const id = await activateChunk(wsA, text);
    const { rows } = await h.fx.fixture.query<{ same: boolean }>(
      `select content_tsv = to_tsvector('simple', content) as same from chunks where version_id = $1`,
      [id],
    );
    expect(rows).toEqual([{ same: true }]);
    // The simple configuration does not stem: 'running' stays 'running'.
    const lexemes = await h.fx.fixture.query<{ v: string }>(
      "select content_tsv::text as v from chunks where version_id = $1",
      [id],
    );
    expect(lexemes.rows[0]?.v).toContain("'running'");
  });

  it("is invisible across tenants: each workspace's app context sees only its own vectors", async () => {
    const idA = await activateChunk(wsA, "tenantalpha uniquewordone");
    const idB = await activateChunk(wsB, "tenantbeta uniquewordtwo");
    const read = (ws: typeof wsA, userId: string, query: string) =>
      h.fx.queryAs<{ version_id: string }>(
        { userId, workspaceId: ws },
        "select version_id from chunks where content_tsv @@ websearch_to_tsquery('simple', $1)",
        [query],
      );
    expect((await read(wsA, userA, "uniquewordone")).map((r) => r.version_id)).toEqual([idA]);
    expect(await read(wsA, userA, "uniquewordtwo")).toEqual([]);
    expect((await read(wsB, userB, "uniquewordtwo")).map((r) => r.version_id)).toEqual([idB]);
    expect(await read(wsB, userB, "uniquewordone")).toEqual([]);
    // Another workspace's id under this user's membership is refused by the policy, not the query.
    expect(await read(wsB, userA, "uniquewordtwo")).toEqual([]);
  });
});
