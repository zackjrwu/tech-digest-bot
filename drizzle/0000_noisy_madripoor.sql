CREATE TABLE "logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"event" text NOT NULL,
	"session" text,
	"session_id" text,
	"article_num" integer,
	"title" text,
	"url" text,
	"source" text,
	"translate_mode" text,
	"duration_sec" numeric,
	"status" text,
	"fail_step" text,
	"error_message" text,
	"article_count" integer,
	"notion_page_id" text,
	"input_tokens" integer,
	"output_tokens" integer
);
--> statement-breakpoint
CREATE TABLE "sent_urls" (
	"url" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
