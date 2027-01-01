CREATE TABLE "dedup_observations" (
	"id" serial PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"session_id" text,
	"type" text,
	"similarity" numeric(5, 4),
	"kept_title" text,
	"kept_url" text,
	"kept_source" text,
	"dropped_title" text,
	"dropped_url" text,
	"dropped_source" text
);
