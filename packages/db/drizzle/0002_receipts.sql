CREATE TABLE "receipts" (
	"question_id" text PRIMARY KEY NOT NULL,
	"resident_id" text NOT NULL,
	"question" text NOT NULL,
	"mode" text NOT NULL,
	"answer" text NOT NULL,
	"salt" text NOT NULL,
	"commitment" text NOT NULL,
	"asset" text NOT NULL,
	"amount" text NOT NULL,
	"topic_id" text,
	"consensus_timestamp" text,
	"sequence_number" integer,
	"payer" text,
	"payment_transaction" text,
	"counted" boolean DEFAULT false NOT NULL,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "receipts_resident_idx" ON "receipts" USING btree ("resident_id");