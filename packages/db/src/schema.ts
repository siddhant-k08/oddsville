import { index, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Mirror of the world log. Consensus fields stay empty until Hedera confirms the message. */
export const events = pgTable(
  "events",
  {
    position: serial("position").primaryKey(),
    id: text("id").notNull().unique(),
    type: text("type").notNull(),
    tick: integer("tick").notNull(),
    day: integer("day").notNull(),
    minute: integer("minute").notNull(),
    payload: jsonb("payload").notNull(),
    topicId: text("topic_id"),
    consensusTimestamp: text("consensus_timestamp"),
    sequenceNumber: integer("sequence_number"),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (table) => [index("events_type_idx").on(table.type)],
);

/** Messages waiting to reach Hedera. Nothing is dropped; failures are retried later. */
export const outboundQueue = pgTable(
  "outbound_queue",
  {
    id: serial("id").primaryKey(),
    topic: text("topic", { enum: ["world", "receipts"] }).notNull(),
    body: text("body").notNull(),
    eventIds: jsonb("event_ids").$type<string[]>().notNull(),
    feature: text("feature").notNull(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: instant("next_attempt_at").notNull().defaultNow(),
    lastError: text("last_error"),
    transactionId: text("transaction_id"),
    doneAt: instant("done_at"),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (table) => [index("outbound_pending_idx").on(table.doneAt, table.id)],
);

/** Every on-chain action, for the proof table. */
export const proofLinks = pgTable("proof_links", {
  id: serial("id").primaryKey(),
  feature: text("feature").notNull(),
  network: text("network").notNull(),
  ref: text("ref").notNull(),
  url: text("url").notNull().unique(),
  createdAt: instant("created_at").notNull().defaultNow(),
});

/** Restart snapshots, one row per owner. */
export const worldState = pgTable("world_state", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  savedAt: instant("saved_at").notNull().defaultNow(),
});
