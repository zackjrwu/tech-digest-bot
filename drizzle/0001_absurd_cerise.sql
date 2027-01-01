CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
ALTER TABLE "sent_urls" ADD COLUMN "embedding" vector(1536);