CREATE TABLE "ledger" (
	"id" serial PRIMARY KEY NOT NULL,
	"agent" text NOT NULL,
	"kind" text NOT NULL,
	"item" text NOT NULL,
	"asset" text NOT NULL,
	"amount" text NOT NULL,
	"counterparty" text NOT NULL,
	"ref" text NOT NULL,
	"counted" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_movement_idx" ON "ledger" USING btree ("item","ref");