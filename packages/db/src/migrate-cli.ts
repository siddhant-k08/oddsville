import { openDb } from "./client";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const handle = openDb(url);
await handle.migrate();
await handle.close();
console.log("database is up to date");
