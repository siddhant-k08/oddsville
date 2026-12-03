import { eq } from "drizzle-orm";
import type { Db } from "./client";
import { worldState } from "./schema";

export async function saveState(db: Db, key: string, value: unknown): Promise<void> {
  const savedAt = new Date();
  await db
    .insert(worldState)
    .values({ key, value, savedAt })
    .onConflictDoUpdate({ target: worldState.key, set: { value, savedAt } });
}

/** The caller validates what comes back. */
export async function loadState(db: Db, key: string): Promise<unknown> {
  const [row] = await db.select().from(worldState).where(eq(worldState.key, key));
  return row?.value;
}
