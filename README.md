# ContextVault

An evidence-first retrieval workbench: ingest technical documents, compare keyword, vector, and hybrid retrieval and chunking strategies, and get answers whose citations resolve to source spans, or an explicit abstention when the evidence is insufficient.

**Status:** pre-implementation foundation. The repository holds the toolchain, CI, local infrastructure, validated environment configuration, first-party authentication (operator-created users, sessions, same-origin proxy), and web, API, and worker apps. No document features exist, and **no measured results are published yet**; nothing here is production-ready or security-reviewed for public deployment (see the [threat model](docs/threat-model.md)).

## Architecture

```text
browser ─► web (Next.js) ─► api (NestJS) ─► PostgreSQL + pgvector
                                         └► S3-compatible storage
                            worker (BullMQ) ─► Redis, PostgreSQL, S3
```

Today `web` serves one static page and proxies `/api/*` to the API, `api` serves `GET /health` and operator-created, session-authenticated workspace access ([ADR 0008](docs/adr/0008-first-party-authentication.md)), and `worker` connects to Redis and shuts down cleanly; the data stores run in Docker Compose. Request path, once features exist: UI → feature hook → client DAL → shared HTTP client → controller → application service → port → adapter. Decisions are recorded in the [ADRs](docs/adr/README.md).

## Stack

Next.js · NestJS · PostgreSQL + pgvector · Drizzle · BullMQ + Redis · S3-compatible storage (SeaweedFS locally) · TypeScript (strict) · Zod · Biome + oxlint + fallow · Vitest + Playwright · pnpm on Node.js 24 LTS

## Quickstart

Requires Node.js 24.22.1, pnpm 12.15.0 (see `.node-version` and `package.json`), and Docker with Compose v2.

```bash
pnpm install --frozen-lockfile
cp .env.example .env        # development-only placeholders
pnpm run infra:up           # postgres, redis, s3
pnpm run db:migrate         # schema, then `pnpm run user:create -- --email you@example.com`
pnpm run dev                # web :3000, api :3001, worker
```

Environment variables are listed in `.env.example` and described in [local setup](docs/local-setup.md#environment). Commands: `format:check`, `lint`, `arch`, `dead-code`, `typecheck`, `test`, `test:integration`, `build`, `test:e2e`, `infra:smoke`.

## Performance

Keyword and hybrid search after migration `0022` (stored `content_tsv` column, no index), wall time in ms including the transaction and tenant-context round trips, median of 7 timed runs unless noted. Range = lowest to highest case median over six query cases at limit 5 and 50.

| Chunks | Keyword | Hybrid (vector 50 + keyword 50, then fusion) | Exact vector scan | Timeouts | Source |
| --- | --- | --- | --- | --- | --- |
| 56,000, 1 run | 366-603 | 1,234-1,705 | 816-879 | 0 | [`k1-h1-56k/report.md`](benchmarks/retrieval/stored-tsv/k1-h1-56k/report.md) |
| 100,000, run 1 | 657-974 | 2,248-3,760 | 2,004-2,027 | 0 | [`k2-h2-100k-run1/report.md`](benchmarks/retrieval/stored-tsv/k2-h2-100k-run1/report.md) |
| 100,000, run 2 | 657-1,154 | 2,222-3,769 | 1,839-2,018 | 0 | [`k2-h2-100k-run2/report.md`](benchmarks/retrieval/stored-tsv/k2-h2-100k-run2/report.md) |
| 100,000, run 3 | 659-1,032 | 2,224-3,008 | 1,558-1,805 | 0 | [`k2-h2-100k-run3/report.md`](benchmarks/retrieval/stored-tsv/k2-h2-100k-run3/report.md) |

At 100,000 chunks every hybrid case was timed twice (statements over 2 s are), so its figure is the mean of two runs. Checksums and provenance: [`benchmarks/retrieval/stored-tsv/README.md`](benchmarks/retrieval/stored-tsv/README.md).

**Limits.** One laptop (Apple M1 Pro, 16 GB), warm cache, one user, no concurrency or write load. Synthetic text and random vectors, so ranking quality and real-text query plans were not measured. The 56,000-chunk tier is one run; the 100,000-chunk tier is a stress size above what one workspace can hold. The retrieval harness did not record a commit; the tested commit is inferred. The latency targets for these tiers are provisional proposals from the project plan, not owner-approved thresholds, so this is a measurement, not a pass/fail claim. Hybrid is two repository calls plus fusion, without HTTP, authentication or the embedder.

**Former per-row expression.** The earlier measurement computed `to_tsvector('simple', content)` for every row. At 50,000 chunks its keyword cases took 11.2-13.9 s where they finished and `common` timed out; at 100,000 every keyword and hybrid case timed out ([`benchmarks/retrieval/report.md`](benchmarks/retrieval/report.md)). This is **not a like-for-like comparison**: different tiers (50,000 against 56,000 chunks), a different run, an older harness revision (its n=2 figures are the slower of two runs), and a different date. It shows the order of magnitude, not a measured speed-up factor. Details and the full limits: [`docs/retrieval-performance.md`](docs/retrieval-performance.md).

**Open work** (plan: retrieval performance rollout):

- Step 2: calibration evidence is outside the repository and not published.
- Step 3: the comparison report is split across offline scripts; the planned single report is not confirmed.
- Step R: locking rehearsal of the migration on populated data.
- Step 4: real before/after ingestion comparison.
- Step 7: API-level hybrid measurement under concurrency, and storage per chunk.
- Step 8: owner acceptance decision; ADR 0012 is still proposed.
- Step 9: remaining publication items (glossary terms, build plan and tracker updates).
- R1: deployment status and downtime.
- R3, R4, I1: ingestion limit and migration timeouts, set from steps 4 and R.
- R6: rehearsal and apply on the local development database.
- R7: glossary terms.
- R12: real ABBA comparison run.
- T1: confirm the tenant isolation matrix covers the keyword statement.

## Documentation

[Local setup](docs/local-setup.md) · [Engineering standards](docs/engineering-standards.md) · [Threat model](docs/threat-model.md) · [ADRs](docs/adr/README.md) · [Security policy](SECURITY.md) · [License](LICENSE) (MIT)

Branch, commit, and PR-title conventions are enforced by `scripts/git/conventions.mjs` through the git hooks in `.githooks/` and CI.
