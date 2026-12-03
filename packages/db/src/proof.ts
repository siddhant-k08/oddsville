import { asc } from "drizzle-orm";
import type { Db } from "./client";
import { proofLinks } from "./schema";

export type ProofLink = Pick<typeof proofLinks.$inferInsert, "feature" | "network" | "ref" | "url">;

export async function addProofLink(db: Db, link: ProofLink): Promise<void> {
  await db.insert(proofLinks).values(link).onConflictDoNothing({ target: proofLinks.url });
}

export const listProofLinks = (db: Db) => db.select().from(proofLinks).orderBy(asc(proofLinks.id));
