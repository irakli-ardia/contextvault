-- Custom (ADR 0012): drizzle-kit emits the column; the timeouts and the grant are added by hand.
-- Ships alone in its release. Adding a STORED generated column rewrites chunks under ACCESS
-- EXCLUSIVE, and SET LOCAL lasts to the end of the migrator's single transaction.
-- PROVISIONAL values (R4): confirm against the rehearsal before applying to a populated database.
SET LOCAL lock_timeout = '2s';--> statement-breakpoint
SET LOCAL statement_timeout = '60s';--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "content_tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, content)) STORED NOT NULL;--> statement-breakpoint
-- Keyword search reads the stored vector as the application role only. No worker grant (a worker
-- INSERT cannot supply a generated value), no policy change, no index.
GRANT SELECT ("content_tsv") ON "chunks" TO "contextvault_app";
