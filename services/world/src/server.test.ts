import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer } from "./server";

let web: string;
let server: Awaited<ReturnType<typeof startServer>>;

beforeAll(async () => {
  web = mkdtempSync(join(tmpdir(), "oddsville-web-"));
  mkdirSync(join(web, "assets"));
  writeFileSync(join(web, "index.html"), "<!doctype html><title>Oddsville</title>");
  writeFileSync(join(web, "assets", "app-1a2b.js"), `console.log(${JSON.stringify("x".repeat(4000))});`);
  writeFileSync(join(web, "town.glb"), "glb");
  server = await startServer({
    port: 0,
    web,
    snapshot: async () => ({ clock: { tick: 0, day: 1, minute: 360 }, tickMs: 1, residents: [], businesses: [], markets: [], log: [] }),
    health: async () => ({ ok: true }),
  });
});
afterAll(async () => {
  await server.close();
  rmSync(web, { recursive: true });
});

const get = (path: string, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${server.port}${path}`, { headers });

describe("the web app on the same address", () => {
  it("serves the page at the root, always checked again", async () => {
    const response = await get("/");
    expect(await response.text()).toContain("<title>Oddsville</title>");
    expect(response.headers.get("cache-control")).toBe("no-cache");
  });

  it("lets browsers keep built files for good, and compresses them", async () => {
    const response = await get("/assets/app-1a2b.js", { "accept-encoding": "gzip" });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("immutable");
    expect(response.headers.get("content-encoding")).toBe("gzip");
  });

  it("keeps other files for an hour", async () => {
    expect((await get("/town.glb")).headers.get("cache-control")).toBe("public, max-age=3600");
  });

  it("still answers its own routes first", async () => {
    expect(await (await get("/health")).json()).toEqual({ ok: true });
    expect((await get("/snapshot")).headers.get("content-type")).toContain("json");
    expect((await get("/nope")).status).toBe(404);
  });

  it("refuses paths that climb out of the folder", async () => {
    expect((await get("/..%2f..%2fetc%2fpasswd")).status).toBe(404);
  });
});
