# Retrieval performance

The historical baseline below was measured on the repository's isolated test stack with `scripts/bench/retrieval-bench.mjs`. Raw numbers: [`benchmarks/retrieval/results.json`](../benchmarks/retrieval/results.json) (full plans at limit 50) and [`report.md`](../benchmarks/retrieval/report.md), which is rendered from the JSON (a unit test checks that they agree). Everything below is either a measurement or is labelled as inference or not measured.

## Current results: stored `content_tsv` (migration 0022)

The sections from [Method](#method) down are the **historical baseline**: keyword search computed `to_tsvector('simple', content)` for every row. They are kept unchanged and still describe those runs. This section covers the code after migration `0022` and the keyword SQL switch (`e1609be`). Raw files, checksums and provenance: [`benchmarks/retrieval/stored-tsv/`](../benchmarks/retrieval/stored-tsv/README.md) and [`benchmarks/ingestion/`](../benchmarks/ingestion/README.md#migrated-0022-run-stored-content_tsv).

### What changed and why

The baseline showed keyword search scanning the whole workspace and recomputing a tsvector per row, which reached the 15 s `statement_timeout` between 10,000 and 50,000 chunks, and hybrid search inherits that cost. [ADR 0012](adr/0012-keyword-search-storage.md) (status: proposed) chose to store the tsvector: migration `0022` adds `chunks.content_tsv`, a generated stored column with the same expression, and the keyword statement reads it. There is **no index**, and the query, ranking and authorization are unchanged. The tested schema is the isolated test stack after all migrations (called "migrated-0022" in the ingestion harness).

### What was measured

Same harness and method as the baseline ([Method](#method)), run as the application role with row-level security, warm cache, 7 timed runs per statement, one laptop (Apple M1 Pro, PostgreSQL 18.6, pgvector 0.8.7), synthetic text and random vectors, one workspace of 50 documents. Sizes:

- **56,000 chunks (K1/H1):** about a full workspace (50 documents x 1,113 chunks).
- **100,000 chunks (K2/H2):** above the normal single-workspace quota (50 live documents, at most about 71,500 chunks by the text bound). It is a stress tier for the global table, not a state one workspace can reach. Three independent runs.

Query cases: `rare`, `mid`, `common` (50 % of chunks), `and`, `phrase` and `absent`, at limit 5 and 50. Hybrid is vector 50 + keyword 50 plus `fuseRrf`, at repository level (no HTTP, authentication or embedder).

### Keyword and hybrid results (wall time in ms, including the transaction and tenant-context round trips)

| Tier | Keyword, highest case median | Keyword, highest single run | Hybrid, highest case median | Hybrid, highest single run | Timeouts |
| --- | --- | --- | --- | --- | --- |
| 56,000 (K1/H1), 1 run | 603 (`common`, limit 5) | 670 | 1,705 (`rare`) | 1,996 | 0 |
| 100,000 (K2/H2), run 1 | 974 (`common`, limit 50) | 1,111 | 3,760 (`common`) | 3,795 | 0 |
| 100,000, run 2 | 1,154 (`common`, limit 5) | 1,416 | 3,769 (`absent`) | 4,386 | 0 |
| 100,000, run 3 | 1,032 (`common`, limit 50) | 1,322 | 3,008 (`common`) | 3,220 | 0 |

At 56,000 chunks every keyword case had a median of 366-603 ms and every hybrid case 1,234-1,705 ms. At 100,000 chunks every keyword case had a median of 657-1,154 ms and every hybrid case 2,222-3,769 ms across the three runs. Exact vector search, which dominates hybrid, took a median of 816-879 ms at 56,000 chunks and 1,558-2,027 ms at 100,000. Statements over 2 s are timed only twice, so at 100,000 chunks every hybrid case and some vector measurements (limit 5 and 50 in run 1, limit 50 in run 2) have n=2; for those, the reported "median" is the arithmetic mean of the two observations.

All cases completed in every run. Targets K1 (p50 at most 1.5 s, max at most 3 s) and H1 (p50 at most 5 s, max at most 8 s) are met at 56,000 chunks and K2/H2 (no timeout) at 100,000, but those targets are **provisional proposals** from the private rollout plan. No owner has approved a threshold, and no 100,000-chunk latency threshold exists (only "zero timeouts" was proposed).

### Ingestion on the migrated schema (I2)

One clean-tree run of the ingestion harness on the migrated schema (commit `be3458782170898804b3474476744c520bc9146e`, `--server-stats` on): at concurrency 2 (the production default), 20 of 20 maximum-size documents were `ready` in each of three rounds, 60 of 60 overall, with no statement error or timeout. The largest server-side statement over the whole run was 1,199 ms and the largest activation transaction 5,554 ms, both in a concurrency-4 round; in the concurrency-2 rounds they were 1,180 ms and 3,144 ms. This shows ingestion **completes** on the migrated schema. It is one run with statement statistics enabled, so it is **not** a measurement of ingestion speed or of a speedup or slowdown against the [earlier baseline](../benchmarks/ingestion/README.md).

### Context from the baseline, not a controlled comparison

At 50,000 chunks the baseline's keyword cases took 11.2-13.9 s where they finished and `common` timed out, and at 100,000 every keyword and hybrid case timed out. An exploratory run at 100,000 chunks with a different harness ([`benchmarks/keyword-search/`](../benchmarks/keyword-search/README.md)) reported keyword medians of 1,756-2,107 ms. These runs used different code, harnesses, sizes, run counts and measurement methods, so this document does **not** compute a speedup or percentage from them.

### Limits and reproducibility

- Synthetic data, random vectors, warm caches, a single user, one laptop and one PostgreSQL build. No concurrency, write load, cold cache or real text; this is not a production performance claim.
- The 56,000-chunk result is one run; 100,000 chunks has three runs, whose keyword medians vary by up to about 1.2x for the same case (for example `common` at limit 5: 961-1,154 ms) and whose hybrid medians vary by up to about 1.7x (for example `absent`: 2,224-3,769 ms).
- The retrieval harness did not record a commit or working-tree state. The tested commit is inferred to be `e1609be` (see the [provenance note](../benchmarks/retrieval/stored-tsv/README.md#provenance)); a clean tree is not recorded. The ingestion run records its clean commit.
- Not run: the ABBA ingestion comparison and the rewrite rehearsal for any populated database. No before/after ingestion claim is made.
- Data is deterministic (dataset digests match across the three 100,000-chunk runs); timings are not.

### Run it locally

```
CV_TEST_ENV_DIR=<dir> node scripts/test-stack/with-test-stack.mjs \
  node scripts/bench/retrieval-bench.mjs --sizes=56000 --out=<empty dir>
CV_TEST_ENV_DIR=<dir> node scripts/test-stack/with-test-stack.mjs \
  node scripts/bench/retrieval-bench.mjs --sizes=100000 --out=<empty dir>
node scripts/bench/ingestion-bench.mjs run --execute --server-stats --repeats=10 --rounds=3 \
  --schema=migrated-0022 --out=<file>.json
```

The retrieval script runs only inside the test-stack wrapper and writes `results.json` and `report.md`; the ingestion command creates and removes its own containers (Docker required). Neither touches the development database. See [local setup](local-setup.md) for the prerequisites and `benchmarks/*/README.md` for each harness's limits.

## Method

- Run: `CV_TEST_ENV_DIR=<dir> node scripts/test-stack/with-test-stack.mjs node scripts/bench/retrieval-bench.mjs --sizes=1000,10000,50000,100000`. The script refuses to run outside the wrapper and re-checks the stack itself: both database URLs are loopback, off the development port and name one database, and that database carries the stack's identity marker. It creates one user and one workspace per size through the fixture role, removes them afterwards, changes no schema and creates no index.
- What is measured: the SQL of the production `createSearchRepository` (bundled from source, rendered by drizzle, run through `pg`) and the production `fuseRrf`. Queries run as the application role inside a transaction with tenant context, so row-level security is included. `EXPLAIN (ANALYZE, BUFFERS)` of the same statements gives the plans.
- Hybrid figures are **two repository calls plus `fuseRrf`** in one transaction. They do not include the HTTP layer, authentication, the embedder or the unit of work, so they are a lower bound for the full API path.
- Corpus: deterministic (`retrieval-corpus.mjs`): seeded PRNG, md5-derived ids, 50 live documents (the upload quota), chunks of about 1,900 characters of Zipf-like synthetic words (the chunker's 2,000-unit window), random unit vectors of 1,536 dimensions. A smaller corpus is a prefix of a larger one, and the dataset digests in the report show that two runs used identical data. Keyword workloads use planted terms of exact frequency: `rare` (1 in 5,000 chunks), `mid` (1 %), `common` (50 %), `and` (common + mid), `phrase` and `absent`. Vector queries use three fixed vectors.
- Timing: warm cache (reads come from shared buffers, except at 50k and 100k where some blocks are read). Up to 7 timed runs after a warm-up, reported as median and min-max. A statement slower than 2 s is timed only twice (the run count `n` is printed). A statement that hits the application role's 15 s `statement_timeout` is recorded as `timeout`, which is what production would return. Timings vary between runs on a developer laptop: compare orders of magnitude, not single digits. The 1,000-chunk tier ran first and is the noisiest.
- Reproducibility: the data is deterministic; timings are not. Re-running gives the same dataset digests and similar, not identical, timings. The committed files were produced by one 28-minute run (27 min 47 s); they have not been regenerated.

### Historical metadata correction

The committed `results.json` and `report.md` came from an earlier revision of the script whose `environment` block also held `prodLoaded: "function"` (a leftover value that no current script or the report renderer reads; no measurement used it). The field was deleted from both files after confirming that nothing reads it and that `report.md` is exactly `renderReport(results.json)`. No measured value was changed.

### Median definition in the committed results

The committed run computed a "median" as `sorted[floor(n / 2)]`. For an odd number of samples (n=7 or n=5, which covers the vector cases up to 50,000 chunks, every keyword and hybrid case at 1,000 chunks, and the EXPLAIN runs) that is the conventional median. For an **even** number it is the **upper** of the two middle samples, so:

- every statement that was timed twice (n=2: the keyword and hybrid cases at 10,000 and 50,000 chunks, and the vector cases at 100,000 chunks) shows the **slower of its two runs**, not a median; the faster run is in `results.json` (`runs`, `min`);
- the transaction-overhead series (n=20) shows the upper-middle value, a little above the conventional median (see finding 5).

The committed `results.json` and `report.md` keep these values unchanged, so below they are called "slower of two runs" where n=2. `stats()` in `scripts/bench/retrieval-timing.mjs` now averages the two middle samples for an even count (`stats([1, 3]).median === 2`), so a **future** run will report conventional medians and its n=2 entries will differ from these (lower, never higher). `retrieval-report.mjs` computes EXPLAIN medians itself; those series always have an odd count (7 timed runs, or one run for a slow statement), so they are unaffected.

## Environment

PostgreSQL 18.6 and pgvector 0.8.7 in the repository's isolated test stack (a container on the same machine), Apple M1 Pro with 8 cores and 16 GB, macOS 25.6, Node 24.22.1. Server settings: `shared_buffers` 128 MB, `work_mem` 4 MB, `jit` on (never used by these plans), 2 parallel workers per gather, autovacuum on. The test database held other tests' rows (41 workspaces, no chunks) before seeding. Tables were `VACUUM (ANALYZE)`d after seeding.

## Results (wall time includes the transaction and tenant-context round trips; medians, except where n=2, which is the slower of two runs)

| Chunks in workspace | Vector, limit 5 / 50 | Keyword, selective term (`rare`, `absent`) | Keyword, `common` (50 % match) | Hybrid (50 + 50) |
| --- | --- | --- | --- | --- |
| 1,000 | 209 / 196 ms (noisy) | 0.31-0.45 s | 0.88-1.4 s | 0.38-1.3 s |
| 10,000 | 163 / 148 ms | 2.4-5.4 s (n=2, slower of two) | 5.0-8.7 s (n=2, slower of two) | 2.3-4.9 s (n=2, slower of two) |
| 50,000 | 989 / 919 ms | 11.2-13.9 s (n=2, slower of two) | **timeout (15 s)** | 12.0-12.9 s (n=2, slower of two) for selective terms, **timeout** for `mid`, `common`, `and`, `phrase` |
| 100,000 | 2.7 / 3.3 s (n=2, slower of two) | **timeout (15 s) in every case, including no match** | timeout | **timeout** |

A workspace holds at most 50 live documents of at most 2,000,000 characters, and a maximum-size document produced 1,113 chunks when measured (see [ingestion baseline](../benchmarks/ingestion/README.md)), so a full workspace has about 56,000 searchable chunks (a bound derived from the chunker settings is about 71,000). The 100,000 tier is therefore a scale stress above what one workspace can reach, and the 50,000 tier is close to a full workspace.

### Findings

1. **Keyword search is a linear scan and reaches the 15 s limit between 10k and 50k chunks.** Every case reads the whole workspace (`Index Scan chunks_workspace_version_idx`, rows removed by filter equal to the workspace size) and computes `to_tsvector('simple', content)` for each row: roughly 0.23-0.37 ms of EXPLAIN execution time per chunk for every case except `common` (one 1,000-chunk `phrase` run was 0.45), independent of how many chunks match (`absent` costs as much as `rare`). `common` measured 0.49-0.77 ms per chunk; its extra work is a second `to_tsvector` and a `ts_rank_cd` per matching row (inferred from the SQL, not isolated by a measurement). At 50,000 chunks only `rare` and `absent` finished; at 100,000 none did, so keyword search returns a database timeout error there. **Caution at 50,000 chunks:** the statements that finished took 11.2-13.9 s (the slower of two runs; the faster runs took 11.1-12.4 s), about 7-25 % below the 15 s limit. At that distance a few seconds of run-to-run variation can decide whether a run times out, so which of `mid`, `phrase` and `and` timed out while `rare` and `absent` finished is not evidence that ranking or matching those cases costs more. The measurements support the per-chunk scan cost and the 10k-50k crossing, not a ranking-cost difference between cases.
2. **Hybrid search and grounded answers inherit the keyword cost.** The two statements run one after the other in one transaction, so hybrid wall time is about the sum of the separate vector and keyword wall times (0.6 to 1.2 times that sum in the cases that finished, mostly below it); fusion is not a factor. Hybrid and the grounded-answer flow (which uses hybrid) fail whenever keyword times out. This matters for workspaces with tens of thousands of chunks; at 1,000 chunks every case finished in under 1.5 s.
3. **Vector search is an exact scan and also grows linearly**, at 15-33 µs per chunk from 10,000 chunks up (about 200 µs per chunk at 1,000, where the plan differs): about 0.15 s at 10k, 0.9 s at 50k and 2.7-3.3 s at 100k. The plan is a nested loop that looks up `chunk_embeddings` by primary key once per chunk, then sorts all distances (`Sort` + `Limit`). It stayed under the timeout at every measured size. At 1,000 chunks the planner probed the `(workspace_id, model)` index once per chunk instead (500,500 index rows read); that plan disappears by 10,000. An approximate index (HNSW) remains a later decision and was not needed to stay under the timeout at the sizes measured.
4. **Fetching 50 + 50 candidates instead of 5 costs nothing measurable.** The scan dominates: limit 5 and limit 50 differ by run-to-run noise, with no consistent direction (vector wall times within about 20 %; keyword wall times up to 1.7 times apart in the n=2 data, with limit 5 the slower one, which a smaller limit cannot explain; EXPLAIN execution times mostly within 10 %). The 100 candidates carry 0.08-0.16 MB of chunk text and `fuseRrf` takes 0.01-0.15 ms per call, so the pool size is not a performance lever.
5. **Transaction and tenant-context overhead** (begin, two `set_config`, rollback) had a median of 1.2-2.4 ms at 10,000 chunks and above (largest single run 7.6 ms; the committed files show 1.3-2.5 ms, the upper-middle value of 20 runs). The 1,000-chunk tier, which ran first, had a median of 35.4 ms (committed value 37.2 ms; largest run 79.9 ms). That is the whole first tier, not one outlier; the cause was not diagnosed (a cold start of the connection or server is a likely but untested explanation), and it is one more reason to treat the 1,000-chunk figures as noisy.

### How far to trust the 10k figures

At 10,000 chunks the selective keyword cases (`rare`, `absent`) took 2.4-5.4 s and `common` took 5.0-8.7 s. Each is the slower of two runs: for example `common` at limit 5 took 5.0 s and 8.7 s, so the two runs of one statement differed by 1.7 times, and `rare` at limit 5 took 3.2 s and 5.4 s. These are single-user, warm-cache measurements on an idle laptop. They show that 10k is the largest measured size at which every case finished. They are not a reliability guarantee: concurrent searches, a cold cache, a slower disk, a shared database server or real text with different term statistics could each move a statement across the limit, and none of those were measured.

## GIN index decision

Not created (no migration without approval) and **not measured**: the fixture role cannot create temporary tables, and building an index in the shared test database was out of scope. What follows is inference from the measurements, apart from the catalog facts in the next section.

- The cost that breaks the limit is the per-row `to_tsvector` in the match predicate. A GIN expression index on `to_tsvector('simple', content)` (the SQL already uses that exact expression for this reason) could let selective queries (`rare`, `mid`, `phrase`, `absent`) skip the scan, with cost driven by the matching rows; it would still recompute `to_tsvector` for `ts_rank_cd`.
- It would **not** fix `common`-style queries (half the corpus matches): ranking still computes a tsvector per match. A stored `tsvector` column removes that recompute but adds storage and write cost; capping matches is a separate option. Each of these is a separate decision.
- Not measured: index size and build time, write cost during ingestion, and the effect of the `simple` configuration's limits (no stemming; CJK tokenizes poorly).
- Whether the planner would use the index **under row-level security** is open, see below.
- **Recommendation:** treat a GIN index (or a stored tsvector) as justified for workspaces above roughly 10,000 chunks, subject to an ADR, a migration (each separately approved) and a measurement on a throwaway database as the application role. The measured ceiling is: all keyword and hybrid cases finished up to 10,000 chunks per workspace under the conditions above; 50,000 and above can time out.

### GIN and row-level security: confirmed and open

Confirmed by `scripts/bench/retrieval-rls-probe.mjs` (read-only catalog queries, isolated stack, 2026-11-12):

- The application role `contextvault_app` is not a superuser, does not have `BYPASSRLS`, and does not own the tables. `chunks`, `chunk_embeddings`, `documents`, `document_versions` and `memberships` have RLS enabled **and forced**. The `chunks_app_select` policy requires `workspace_id` to equal the `app.workspace_id` setting and the `app.user_id` setting to name a member (an `EXISTS` over `memberships`).
- `to_tsvector`, `websearch_to_tsquery`, `ts_rank_cd` and the `@@` operator's functions (`ts_match_vq`, `ts_match_qv`) are all **not** marked `LEAKPROOF`.
- The fixture role `contextvault_fixture` **does** have `BYPASSRLS`. Anything measured through the fixture role (including a prototype index test) says nothing about the application role's plans.
- `chunks` currently has no text-search index (indexes: primary key, two unique constraints, `chunks_section_idx`, `chunks_workspace_version_idx`).

Not confirmed: PostgreSQL restricts how conditions that are not leakproof can be pushed below row-level-security conditions, which can keep the planner from using an index for them. Catalog metadata alone does not prove that a GIN index would be ignored for the application role, or that it would be used. This needs `EXPLAIN` as `contextvault_app`, with the tenant settings, on a throwaway index, in a throwaway database (not yet run; no index, table or migration was created).

## Limits of the measurement

One machine, one PostgreSQL build, warm cache, synthetic text and random vectors (planner behaviour on real text, and ranking quality, were not measured). Single-user latency only: no concurrency, no write load, no cold cache. Only 1,536-dimension hash-sized vectors were used and no embedding provider was involved. Wall times at 10k and above come from two runs for the slow statements.
