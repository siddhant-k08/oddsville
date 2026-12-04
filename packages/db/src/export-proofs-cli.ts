/**
 * Saves a finished season's proof links to a local file for the README, read only.
 * Usage: SEASON1_DATABASE_URL in .env, then pnpm db:export-proofs [out file]
 */
import { writeFileSync } from "node:fs";
import { z } from "zod";
import { openDb } from "./client";
import { listProofLinks } from "./proof";

const { SEASON1_DATABASE_URL: url } = z.object({ SEASON1_DATABASE_URL: z.string().min(1) }).parse(process.env);
const out = process.argv[2] ?? "docs/season1/proofs.json";
const database = openDb(url);
const links = await listProofLinks(database.db);
writeFileSync(out, `${JSON.stringify(links, null, 1)}\n`);
console.log(`saved ${links.length} proof links to ${out}`);
await database.close();
