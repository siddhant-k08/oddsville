/** A throwaway database on the local Postgres (`pnpm db:up`), for tests and smoke runs. */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { sql } from "drizzle-orm";
import pg from "pg";
import { openDb } from "./client";

/** Only the database address is taken from .env, so tests never see live keys. */
function localDatabaseUrl(): string {
  const url =
    process.env.DATABASE_URL ?? parseEnv(readFileSync(new URL("../../../.env", import.meta.url), "utf8")).DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return url;
}

async function admin(url: string, statement: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

export async function createScratchDb() {
  const base = localDatabaseUrl();
  const name = `oddsville_scratch_${randomBytes(6).toString("hex")}`;
  await admin(base, `create database ${name}`);
  const url = new URL(base);
  url.pathname = `/${name}`;
  const handle = openDb(url.toString());
  await handle.migrate();
  return {
    db: handle.db,
    url: url.toString(),
    reset: async () => {
      await handle.db.execute(sql`truncate events, outbound_queue, proof_links, world_state, receipts, leases, ledger, guests, gifts restart identity`);
    },
    drop: async () => {
      await handle.close();
      await admin(base, `drop database ${name} with (force)`);
    },
  };
}
export type ScratchDb = Awaited<ReturnType<typeof createScratchDb>>;
