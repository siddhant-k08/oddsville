CREATE TABLE "events" (
	"position" serial PRIMARY KEY NOT NULL,
	"id" text NOT NULL,
	"type" text NOT NULL,
	"tick" integer NOT NULL,
	"day" integer NOT NULL,
	"minute" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"topic_id" text,
	"consensus_timestamp" text,
	"sequence_number" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_id_unique" UNIQUE("id")
);
--> statement-breakpoint
CREATE TABLE "outbound_queue" (
	"id" serial PRIMARY KEY NOT NULL,
	"topic" text NOT NULL,
	"body" text NOT NULL,
	"event_ids" jsonb NOT NULL,
	"feature" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"transaction_id" text,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "proof_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"feature" text NOT NULL,
	"network" text NOT NULL,
	"ref" text NOT NULL,
	"url" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proof_links_url_unique" UNIQUE("url")
);
--> statement-breakpoint
CREATE INDEX "events_type_idx" ON "events" USING btree ("type");--> statement-breakpoint
CREATE INDEX "outbound_pending_idx" ON "outbound_queue" USING btree ("done_at","id");