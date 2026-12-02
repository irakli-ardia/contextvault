import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type Account,
  type Api,
  createTenantFixture,
  loginAs,
  seedAccount,
  startApi,
  webOrigin,
} from "../../testing/test-support";
import { RetryLimiter } from "../retry-limiter";
import { seedChunk } from "./chunk-seed-test-support";

// ADR 0012: keyword search over the stored vector returns the rows and scores the former
// per-row to_tsvector expression produced. The legacy statement runs as the fixture role (not subject to
// RLS) over the same workspace; the shipped one runs through the route as the application role (RLS applies).
const fx = await createTenantFixture(2);
let api: Api;
let token: string;
let ws: string;
const corpus: Record<string, string> = {
  "d1.txt": "alpha beta gamma",
  "d2.txt": "beta alpha delta",
  "d3.txt": "alpha alpha alpha epsilon",
  "d4.txt": "Running dogs RUN; alpha-beta",
  "d5.txt": "zeta",
};

const legacy = async (query: string) => {
  const { rows } = await fx.fixture.query<{ chunk_id: string; score: number }>(
    `select * from (
       select c.id as chunk_id,
              ts_rank_cd(to_tsvector('simple', c.content), websearch_to_tsquery('simple', $2)) as score
       from chunks c where c.workspace_id = $1
         and to_tsvector('simple', c.content) @@ websearch_to_tsquery('simple', $2)
     ) r where score > 0 order by score desc, chunk_id`,
    [ws, query],
  );
  return rows.map((r) => ({ chunkId: r.chunk_id, score: Number(r.score) }));
};

beforeAll(async () => {
  api = await startApi(
    {},
    { searchLimiter: new RetryLimiter(Date.now, "search.throttled", 10_000) },
  );
  const account: Account = await seedAccount(fx);
  ws = await fx.createWorkspace(account.id, "equivalence");
  token = (await loginAs(api, account)).token;
  for (const [name, text] of Object.entries(corpus)) {
    await seedChunk(fx, { ws, by: account, name, text });
  }
});
afterAll(async () => {
  await api.app.close();
  await fx.close();
});

describe("keyword search over content_tsv", () => {
  it.each([
    "alpha",
    "alpha beta",
    '"alpha beta"',
    "gamma or delta",
    "alpha -gamma",
    "-gamma",
    "-alpha -zeta",
    "running",
    "RUN",
    "alpha-beta",
    "???",
    '"',
    "the",
  ])("matches the former expression for %j: same rows, order and scores", async (query) => {
    const res = await api.http
      .post(`/workspaces/${ws}/search`)
      .set("Origin", webOrigin)
      .set("Cookie", `cv_session=${token}`)
      .send({ query, mode: "keyword", limit: 20 });
    expect(res.status).toBe(200);
    const shipped = res.body.results.map((r: { chunkId: string; scores: { keyword: number } }) => ({
      chunkId: r.chunkId,
      score: r.scores.keyword,
    }));
    expect(shipped).toEqual(await legacy(query));
  });
});
