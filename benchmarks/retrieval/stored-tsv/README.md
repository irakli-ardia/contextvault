# Retrieval benchmark: stored `content_tsv` (migrated 0022)

Raw output of `scripts/bench/retrieval-bench.mjs` for keyword and hybrid search after migration `0022` and the keyword SQL switch (`e1609be`). The files are unmodified harness output (byte-identical; Biome does not format them) and carry no credentials, host paths or document text. The earlier per-row `to_tsvector` measurements in the parent directory are the historical baseline and are not touched. Interpretation and limits: [Retrieval performance](../../../docs/retrieval-performance.md).

| Directory | Chunks | Started (UTC) | Duration |
| --- | --- | --- | --- |
| `k1-h1-56k/` | 56,000 | 2026-12-02 12:45 | 4 min 31 s |
| `k2-h2-100k-run1/` | 100,000 | 2026-12-02 16:17 | 7 min 24 s |
| `k2-h2-100k-run2/` | 100,000 | 2026-12-02 16:27 | 7 min 02 s |
| `k2-h2-100k-run3/` | 100,000 | 2026-12-02 16:36 | 7 min 05 s |

Each directory holds `results.json` and the `report.md` rendered from it.

| File | SHA-256 |
| --- | --- |
| `k1-h1-56k/results.json` | `fc799019913c9832a1d27a0af870a6fb752d11709e8ff021e4ee284d5a2bc547` |
| `k1-h1-56k/report.md` | `959097b367916a85357a2be19e3fe567a6234b353f4165d1f57fc0e0fbeb1afe` |
| `k2-h2-100k-run1/results.json` | `2b7775a4c6edb5ebb2ba4c2acc0ca6d13c5e75c22ca3cb2e0970d728e7845fd3` |
| `k2-h2-100k-run1/report.md` | `eb6670aba8eff64c38b303cc44e0352848d39b656d0528616a4d516b7caec3f5` |
| `k2-h2-100k-run2/results.json` | `08bd25be0e0be27407fe60d97bf380d6383cdd656b6caa4f3faf1fcf523b34ad` |
| `k2-h2-100k-run2/report.md` | `f96916d2abecd2b42dc0c66824e5288b346a9205b7d7faa8171c83c6be0ca5c2` |
| `k2-h2-100k-run3/results.json` | `dc67badf48467229e6b137b59cca0ca91d59a594710eb32ab77f1cb78ee988a0` |
| `k2-h2-100k-run3/report.md` | `6cb5f4b06bfa094cb5a2ce72191b3ed9f57f8ec35661eaf974d173925fd11b51` |

## Headline numbers

Wall time in ms (transaction and tenant-context round trips included), median of 7 timed runs unless noted; range = lowest to highest case median over the six keyword and hybrid cases at limit 5 and 50, read from each directory's `report.md`. Zero timeouts in every `results.json`.

| Directory | Keyword | Hybrid | Exact vector | Notes |
| --- | --- | --- | --- | --- |
| `k1-h1-56k/` | 366-603 | 1,234-1,705 | 816-879 | n=7 |
| `k2-h2-100k-run1/` | 657-974 | 2,248-3,760 | 2,004-2,027 | hybrid and vector n=2 (mean of two) |
| `k2-h2-100k-run2/` | 657-1,154 | 2,222-3,769 | 1,839-2,018 | hybrid n=2, vector n=7 or 2 |
| `k2-h2-100k-run3/` | 659-1,032 | 2,224-3,008 | 1,558-1,805 | hybrid n=2, vector n=7 |

Limits: one laptop, warm cache, synthetic text, random vectors, one run at 56,000 chunks. The latency targets for these tiers are provisional proposals from the project plan, not owner-approved. These runs are not a like-for-like comparison with the per-row `to_tsvector` baseline in the parent directory (different tiers, run and harness revision).

Note: each `report.md` still prints the heading "Keyword (`to_tsvector('simple', content) @@ …`)", which is fixed text in the renderer; the `EXPLAIN` plans in `results.json` rank by `content_tsv` (see Provenance).

## Provenance

- **Schema:** the isolated test stack's database after all migrations, including `0022_chunks_content_tsv.sql` (a stored generated `tsvector` column, no index). The `EXPLAIN` plans in every `results.json` rank by `c.content_tsv`.
- **Commit:** this harness version does not record a commit or working-tree state in its output. The runs started on 2026-12-02 after `e1609be` (the keyword SQL switch, 15:55 +04) and before the next commit `be34587`, and no file under `apps/`, `packages/` or `scripts/bench/retrieval*` differs between `e1609be` and `be34587`. The tested commit is therefore **inferred** to be `e1609be`; a clean working tree is **not recorded**.
- **Datasets:** deterministic. Dataset digest `1d1e34cc…6536d2` (56,000 chunks) and `67f3fe8e…1808be0d` (100,000 chunks, identical in all three runs; full values in each `results.json` under `digests`).
- **Environment:** PostgreSQL 18.6 and pgvector 0.8.7 in the stack's container, `shared_buffers` 128 MB, `work_mem` 4 MB, `jit` on, application-role `statement_timeout` 15 s; Apple M1 Pro (8 cores, 16 GB), Node 24.22.1. The database held no chunks or workspaces before seeding.
- **Method:** the production keyword and vector SQL as the application role with tenant context (row-level security included), 7 timed runs after a warm-up, warm cache, limit 5 and 50. Hybrid is two repository calls plus `fuseRrf` in one transaction (limit 50 + 50); a statement slower than 2 s is timed twice, so every 100,000-chunk hybrid case has n=2 and its median is the mean of two runs. Details: [Method](../../../docs/retrieval-performance.md#method).

## Command

```
CV_TEST_ENV_DIR=<dir> node scripts/test-stack/with-test-stack.mjs \
  node scripts/bench/retrieval-bench.mjs --sizes=56000 --out=<output dir>
```

`--sizes=100000` for the 100,000-chunk runs. The exact invocations were not recorded in the output; this is the documented form (`--out` set the directory). Results are measured on one laptop; compare orders of magnitude, not single digits.
