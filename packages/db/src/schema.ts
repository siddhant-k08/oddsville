import { boolean, index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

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
    topic: text("topic", { enum: ["world", "receipts", "ledger"] }).notNull(),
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

/** Paid answers. The answer, mode and salt stay private here until the reveal. */
export const receipts = pgTable(
  "receipts",
  {
    questionId: text("question_id").primaryKey(),
    residentId: text("resident_id").notNull(),
    question: text("question").notNull(),
    mode: text("mode", { enum: ["truth", "lie", "refuse"] }).notNull(),
    answer: text("answer").notNull(),
    salt: text("salt").notNull(),
    commitment: text("commitment").notNull(),
    asset: text("asset").notNull(),
    amount: text("amount").notNull(),
    /** The game day the answer was given, which decides when it may be opened. */
    askedDay: integer("asked_day").notNull().default(1),
    topicId: text("topic_id"),
    consensusTimestamp: text("consensus_timestamp"),
    sequenceNumber: integer("sequence_number"),
    payer: text("payer"),
    paymentTransaction: text("payment_transaction"),
    /** False for our own demo payer, whose money is not revenue. */
    counted: boolean("counted").notNull().default(false),
    settledAt: instant("settled_at"),
    revealedAt: instant("revealed_at"),
    createdAt: instant("created_at").notNull().defaultNow(),
    /** A tip: a sealed YES or NO call on this market. Empty for a free-form question. */
    marketId: text("market_id"),
    call: text("call", { enum: ["yes", "no"] }),
    /** For a tip bought in the web app: the visitor's guest wallet, which a refund goes to in ODD. */
    guestAddress: text("guest_address"),
    /** Code's check once the market settled: right, wrong, or void when it was called off. */
    verdict: text("verdict", { enum: ["right", "wrong", "void"] }),
    refundRef: text("refund_ref"),
    refundedAt: instant("refunded_at"),
  },
  (table) => [index("receipts_resident_idx").on(table.residentId), index("receipts_market_idx").on(table.marketId)],
);

/** Who is running something that must only run once, such as the town. */
export const leases = pgTable("leases", {
  name: text("name").primaryKey(),
  holder: text("holder").notNull(),
  expiresAt: instant("expires_at").notNull(),
});

/** Every movement in an agent's own accounts: what it earned and what that cost. */
export const ledger = pgTable(
  "ledger",
  {
    id: serial("id").primaryKey(),
    agent: text("agent").notNull(),
    kind: text("kind", { enum: ["revenue", "cost"] }).notNull(),
    item: text("item", { enum: ["answer_sale", "receipt_fee", "tip", "trade_gas", "refund_in", "refund_out", "data_purchase"] }).notNull(),
    asset: text("asset").notNull(),
    amount: text("amount").notNull(),
    counterparty: text("counterparty").notNull(),
    /** The Hedera transaction that moved it. */
    ref: text("ref").notNull(),
    /** True only for money from someone who is not us. */
    counted: boolean("counted").notNull().default(false),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (table) => [uniqueIndex("ledger_movement_idx").on(table.item, table.ref)],
);

/** Visitors who play with a town-funded guest wallet. The wallet's key is derived from a token only they hold. */
export const guests = pgTable("guests", {
  address: text("address").primaryKey(),
  name: text("name").notNull(),
  /** Where the first claim came from, for the per-address limit. */
  ip: text("ip").notNull(),
  createdAt: instant("created_at").notNull().defaultNow(),
  lastClaimAt: instant("last_claim_at").notNull().defaultNow(),
});

/** Every token the town gave away, so a player's profit is what they hold minus what they were given. */
export const gifts = pgTable(
  "gifts",
  {
    id: serial("id").primaryKey(),
    owner: text("owner").notNull(),
    /** "odd" for the town dollar, else the market id of a YES token. */
    asset: text("asset").notNull(),
    /** In the token's smallest units (18 decimals). */
    amount: text("amount").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (table) => [index("gifts_owner_idx").on(table.owner)],
);
