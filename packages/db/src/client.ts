import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { fileURLToPath } from "node:url";
import pg from "pg";
import * as schema from "./schema";

/** Either the database or a transaction on it. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export function openDb(url: string) {
  const pool = new pg.Pool({ connectionString: url });
  // An idle connection dropped by the server must not take the town down.
  pool.on("error", (error) => console.error(`database connection lost: ${error.message}`));
  const db = drizzle(pool, { schema });
  const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
  return {
    db,
    migrate: () => migrate(db, { migrationsFolder }),
    close: () => pool.end(),
  };
}
export type DbHandle = ReturnType<typeof openDb>;
