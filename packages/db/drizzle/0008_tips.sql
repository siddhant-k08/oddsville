ALTER TABLE "receipts" ADD COLUMN "market_id" text;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "call" text;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "guest_address" text;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "verdict" text;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "refund_ref" text;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "refunded_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "receipts_market_idx" ON "receipts" USING btree ("market_id");